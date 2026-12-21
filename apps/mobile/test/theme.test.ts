// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHAT_PHOTO_MAX_HEIGHT, THEME_BACKGROUND } from "../src/theme/theme.js";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const srcRoot = join(appRoot, "src");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** 只有这两个文件允许写颜色字面量。 */
const COLOR_SOURCES = new Set(["theme/tokens.css", "theme/theme.ts"]);
const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|lab|lch)\(/;

type Rgb = readonly [number, number, number];

function readTokens(css: string): Map<string, string> {
  return new Map([...css.matchAll(/--(color-[a-z-]+):\s*([^;]+);/g)].map((match) => [match[1] ?? "", match[2] ?? ""]));
}

/** 解析 #rrggbb 或 rgba()；半透明色按叠在 under 上计算。 */
function parseColor(value: string, under: Rgb): Rgb {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
  if (hex)
    return [Number.parseInt(hex[1] ?? "", 16), Number.parseInt(hex[2] ?? "", 16), Number.parseInt(hex[3] ?? "", 16)];
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(value.trim());
  if (!rgba) throw new Error(`无法解析颜色 ${value}`);
  const alpha = Number(rgba[4]);
  const mix = (channel: string | undefined, base: number) => Math.round(Number(channel) * alpha + base * (1 - alpha));
  return [mix(rgba[1], under[0]), mix(rgba[2], under[1]), mix(rgba[3], under[2])];
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** 把 styles.css 拆成规则（选择器列表 + 声明）；文件里没有嵌套的 @media，正则够用。 */
function cssRules(css: string): { selectors: string[]; body: string }[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^@import[^;]*;/gm, "");
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: (match[1] ?? "")
      .split(",")
      .map((selector) => selector.trim())
      .filter(Boolean),
    body: match[2] ?? "",
  }));
}

/** 选择器是否落在某个组件块（BEM：.row、.row__title 都算 row）上。 */
function inBlock(selector: string, block: string): boolean {
  return new RegExp(`\\.${block}(?:__[a-z0-9-]+)?(?![a-z0-9_-])`).test(selector);
}

describe("深色主题与设计变量", () => {
  const tokens = readFileSync(join(srcRoot, "theme/tokens.css"), "utf8");

  it("只有深色：color-scheme 固定为 dark，不跟随系统", () => {
    expect(tokens).toMatch(/color-scheme:\s*dark;/);
    for (const file of walk(srcRoot)) {
      const text = readFileSync(file, "utf8");
      expect(text, relative(srcRoot, file)).not.toMatch(/prefers-color-scheme|color-scheme:\s*light/);
    }
    const html = readFileSync(join(appRoot, "index.html"), "utf8");
    expect(html).toContain('<meta name="color-scheme" content="dark" />');
  });

  it("颜色字面量只出现在设计变量文件里", () => {
    for (const file of walk(srcRoot)) {
      const name = relative(srcRoot, file).replaceAll("\\", "/");
      if (COLOR_SOURCES.has(name)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        expect(line, `${name}:${index + 1}`).not.toMatch(COLOR_LITERAL);
      });
    }
  });

  it("index.html 的网站图标指向已有的 PWA 图标", () => {
    const html = readFileSync(join(appRoot, "index.html"), "utf8");
    const href = /<link rel="icon" [^>]*href="\/([^"]+)"/.exec(html)?.[1];
    expect(href).toBe("pwa-192.png");
    expect(statSync(join(appRoot, "public", href ?? "")).isFile()).toBe(true);
  });

  it("浏览器外壳主题色和页面背景一致", () => {
    expect(tokens).toContain(`--color-bg: ${THEME_BACKGROUND};`);
    const html = readFileSync(join(appRoot, "index.html"), "utf8");
    expect(html).not.toMatch(COLOR_LITERAL);
    expect(html).toContain("%FEY_THEME_BACKGROUND%");
  });

  it("聊天模式照片的最高高度和 theme.ts 一致（FEY-C-58）", () => {
    expect(/--chat-photo-max-height:\s*([^;]+);/.exec(tokens)?.[1]).toBe(`${CHAT_PHOTO_MAX_HEIGHT}px`);
  });

  it("页面和组件样式都从 styles.css 引入设计变量", () => {
    const styles = readFileSync(join(srcRoot, "styles.css"), "utf8");
    expect(styles.startsWith('@import "./theme/tokens.css";')).toBe(true);
    const cssFiles = walk(srcRoot).filter((file) => file.endsWith(".css"));
    expect(cssFiles.map((file) => relative(srcRoot, file)).sort()).toEqual(["styles.css", "theme/tokens.css"]);
  });

  it("文字颜色在它会出现的背景上对比度达到 WCAG AA 4.5:1", () => {
    const colors = readTokens(tokens);
    const bg = parseColor(colors.get("color-bg") ?? "", [0, 0, 0]);
    const get = (name: string) => parseColor(colors.get(name) ?? "", bg);
    const texts = [
      "color-text",
      "color-text-secondary",
      "color-text-tertiary",
      "color-accent",
      "color-danger",
      "color-ok",
      "color-privacy",
    ];
    const backgrounds = ["color-bg", "color-surface", "color-surface-raised", "color-overlay"];
    for (const text of texts) {
      for (const background of backgrounds) {
        expect(contrast(get(text), get(background)), `${text} / ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // 可见范围预览页换了整页底色，导航栏的半透明色叠在它上面
    const previewBg = get("color-bg-preview");
    const previewOverlay = parseColor(colors.get("color-overlay-preview") ?? "", previewBg);
    for (const text of texts) {
      for (const [name, background] of [
        ["color-bg-preview", previewBg],
        ["color-overlay-preview", previewOverlay],
      ] as const) {
        expect(contrast(get(text), background), `${text} / ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // 角标：深色字在危险色底上
    expect(contrast(get("color-on-accent"), get("color-danger"))).toBeGreaterThanOrEqual(4.5);
    // 次级以上文字在按下态和选中底色上也要达标；三级文字只用于不会被按下的位置和图标
    for (const text of ["color-text", "color-text-secondary", "color-accent", "color-danger"]) {
      for (const background of ["color-surface-pressed", "color-accent-soft"]) {
        expect(contrast(get(text), get(background)), `${text} / ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(get("color-on-accent"), get("color-accent"))).toBeGreaterThanOrEqual(4.5);
  });

  it("超级回应的次数气泡、用完提示和盖章字对比度达到 4.5:1（FEY-C-26）", () => {
    const colors = readTokens(tokens);
    const bg = parseColor(colors.get("color-bg") ?? "", [0, 0, 0]);
    const get = (name: string) => parseColor(colors.get(name) ?? "", bg);
    const pairs = [
      ["color-super-text", "color-super-soft"],
      ["color-danger", "color-danger-soft"],
      ["color-on-accent", "color-super"],
      ["color-on-accent", "color-super-pink"],
      ["color-accent", "color-accent-soft-opaque"],
      ["color-text", "color-accent-soft-opaque"],
    ];
    for (const [text, background] of pairs) {
      expect(contrast(get(text ?? ""), get(background ?? "")), `${text} / ${background}`).toBeGreaterThanOrEqual(4.5);
    }
    // 不透明的选中底色和 accent-soft 叠在页面底色上一样（每个通道差不超过 1）
    const soft = get("color-accent-soft");
    const opaque = get("color-accent-soft-opaque");
    for (const [index, channel] of soft.entries()) {
      expect(Math.abs(channel - (opaque[index] ?? 0))).toBeLessThanOrEqual(1);
    }
  });

  it("会按下变色的可点元素里，文字不用三级色（箭头图标除外）", () => {
    const rules = cssRules(readFileSync(join(srcRoot, "styles.css"), "utf8"));
    // 按下态：带 :active 且换成按下底色的规则，取它的组件块，如 a.row:active → row
    const pressable = new Set(
      rules
        .filter((rule) => rule.body.includes("var(--color-surface-pressed)"))
        .flatMap((rule) => rule.selectors.filter((selector) => selector.includes(":active")))
        .map((selector) => /\.([a-z][a-z0-9-]*)/.exec(selector)?.[1] ?? ""),
    );
    expect([...pressable].sort()).toEqual(expect.arrayContaining(["icon-button", "row"]));
    // 三级色在按下底色上只有 4.24，只允许用在非文字的图标上（图标要求 ≥3）
    const iconOnly = new Set([".row__chevron"]);
    const tertiaryText = /(?<![\w-])color:\s*var\(--color-text-tertiary\)/;
    for (const rule of rules.filter((candidate) => tertiaryText.test(candidate.body))) {
      for (const selector of rule.selectors) {
        const block = [...pressable].find((name) => inBlock(selector, name));
        if (block) expect(iconOnly.has(selector), `${selector} 在可按下的 .${block} 里用了三级色`).toBe(true);
      }
    }
    const colors = readTokens(tokens);
    const bg = parseColor(colors.get("color-bg") ?? "", [0, 0, 0]);
    const pressed = parseColor(colors.get("color-surface-pressed") ?? "", bg);
    expect(contrast(parseColor(colors.get("color-text-tertiary") ?? "", bg), pressed)).toBeGreaterThanOrEqual(3);
  });

  it("角标只占一行：两位数和 99+ 按内容变宽，不竖着叠", () => {
    const rules = cssRules(readFileSync(join(srcRoot, "styles.css"), "utf8"));
    const badge = rules.find((rule) => rule.selectors.includes(".badge"));
    expect(badge?.body).toMatch(/white-space:\s*nowrap/);
    expect(badge?.body).toMatch(/min-width:\s*var\(--badge-size\)/);
    // 入口栏里的角标只定左边和上边，不限宽度
    const placed = rules.find((rule) => rule.selectors.includes(".tabbar__icon .badge"));
    expect(placed?.body).not.toMatch(/(?<![-\w])(width|right):/);
  });

  it("页面不写内联样式", () => {
    for (const file of walk(srcRoot).filter((path) => path.endsWith(".tsx"))) {
      expect(readFileSync(file, "utf8"), relative(srcRoot, file)).not.toMatch(/style=\{/);
    }
  });

  it("安全区只在设计变量里读取一次", () => {
    expect(tokens).toContain("env(safe-area-inset-top");
    expect(tokens).toContain("env(safe-area-inset-bottom");
    const styles = readFileSync(join(srcRoot, "styles.css"), "utf8");
    expect(styles).not.toContain("env(");
    expect(styles).toContain("var(--safe-top)");
    expect(styles).toContain("var(--safe-bottom)");
  });
});
