// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHAT_PHOTO, THEME_BACKGROUND } from "../src/theme/theme.js";
import { DRAG } from "../src/ui/gestures.js";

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
  return new Map(
    [...css.matchAll(/--(color-[a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1] ?? "", match[2] ?? ""]),
  );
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

describe("浅色主题与设计变量", () => {
  const tokens = readFileSync(join(srcRoot, "theme/tokens.css"), "utf8");

  it("只有浅色：color-scheme 固定为 light，不跟随系统", () => {
    expect(tokens).toMatch(/color-scheme:\s*light;/);
    for (const file of walk(srcRoot)) {
      const text = readFileSync(file, "utf8");
      expect(text, relative(srcRoot, file)).not.toMatch(/prefers-color-scheme|color-scheme:\s*dark/);
    }
    const html = readFileSync(join(appRoot, "index.html"), "utf8");
    expect(html).toContain('<meta name="color-scheme" content="light" />');
    // 浅底：状态栏用默认的深色字，页面不铺到状态栏下面变成白字
    expect(html).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="default" />');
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

  it("浏览器外壳主题色和页面背景一致，都是白底", () => {
    expect(THEME_BACKGROUND).toBe("#ffffff");
    expect(tokens).toContain(`--color-bg: ${THEME_BACKGROUND};`);
    const html = readFileSync(join(appRoot, "index.html"), "utf8");
    expect(html).not.toMatch(COLOR_LITERAL);
    expect(html).toContain("%FEY_THEME_BACKGROUND%");
  });

  it("聊天照片相纸的尺寸和 theme.ts 一致（FEY-C-93）", () => {
    const value = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1];
    expect(value("photo-card-width")).toBe(`${CHAT_PHOTO.cardWidth}px`);
    expect(value("paper-padding")).toBe(`${CHAT_PHOTO.padding}px`);
    expect(value("photo-chat-max-height")).toBe(`${CHAT_PHOTO.maxHeight}px`);
    expect(value("photo-chat-min-height")).toBe(`${CHAT_PHOTO.minHeight}px`);
    expect(value("photo-chat-long-width")).toBe(`${CHAT_PHOTO.longWidth}px`);
  });

  it("页面和组件样式都从 styles.css 引入设计变量", () => {
    const styles = readFileSync(join(srcRoot, "styles.css"), "utf8");
    expect(styles.startsWith('@import "./theme/tokens.css";')).toBe(true);
    const cssFiles = walk(srcRoot).filter((file) => file.endsWith(".css"));
    expect(cssFiles.map((file) => relative(srcRoot, file)).sort()).toEqual(["styles.css", "theme/tokens.css"]);
  });

  /** 按 tokens.css 取颜色；半透明色叠在页面底色上算。 */
  function palette() {
    const colors = readTokens(tokens);
    const bg = parseColor(colors.get("color-bg") ?? "", [0, 0, 0]);
    const get = (name: string) => {
      const value = colors.get(name);
      if (value === undefined) throw new Error(`tokens.css 没有 --${name}`);
      return parseColor(value, bg);
    };
    return { colors, bg, get };
  }

  it("文字颜色在它会出现的背景上对比度达到 WCAG AA 4.5:1（规范第 3.2 节）", () => {
    const { colors, get } = palette();
    // 主色的字一律用 accent-text；accent 在浅灰面上只有 4.47，只做面和图形
    const texts = [
      "color-text",
      "color-text-secondary",
      "color-text-tertiary",
      "color-accent-text",
      "color-danger",
      "color-ok",
      "color-privacy",
    ];
    const backgrounds = [
      "color-bg",
      "color-surface",
      "color-surface-raised",
      "color-surface-pressed",
      "color-accent-soft",
      "color-overlay",
    ];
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
  });

  it("主色面、红色面、头像、超级回应、暗号和出错条上的字达到 4.5:1", () => {
    const { get } = palette();
    const pairs = [
      // 自己的气泡、主按钮（含按下）
      ["color-on-accent", "color-accent"],
      ["color-on-accent", "color-accent-pressed"],
      ["color-on-accent", "color-bubble-mine"],
      // 红色确认按钮、角标
      ["color-on-accent", "color-danger"],
      ["color-on-accent", "color-danger-pressed"],
      // 超级回应的角标底
      ["color-on-accent", "color-super"],
      // 照片上的“长图”标签（半透明底按叠在纯白照片上算，FEY-C-93）
      ["color-on-accent", "color-photo-tag"],
      // 没有照片的头像：白色首字
      ["color-on-accent", "color-avatar-me"],
      ["color-on-accent", "color-avatar-1"],
      ["color-on-accent", "color-avatar-2"],
      ["color-on-accent", "color-avatar-3"],
      ["color-on-accent", "color-avatar-4"],
      ["color-on-accent", "color-avatar-5"],
      // 超级回应胶囊和盖章字、暗号、出错条
      ["color-super-text", "color-super-soft"],
      ["color-codeword-text", "color-codeword-soft"],
      ["color-danger", "color-danger-soft"],
      ["color-text", "color-danger-soft"],
      // 照片上的“N 张”“1/N”标签（叠在白底上算，是最差的情况）
      ["color-on-accent", "color-photo-tag"],
    ];
    for (const [text, background] of pairs) {
      expect(contrast(get(text ?? ""), get(background ?? "")), `${text} / ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("图标、输入框边、细圈和次数点这类非文字元素对比度达到 3:1", () => {
    const { get } = palette();
    const pairs = [
      ["color-border-strong", "color-bg"],
      ["color-accent", "color-bg"],
      ["color-accent", "color-accent-soft"],
      ["color-super-dim", "color-bg"],
      ["color-text-tertiary", "color-bg"],
    ];
    for (const [mark, background] of pairs) {
      expect(contrast(get(mark ?? ""), get(background ?? "")), `${mark} / ${background}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("自己的气泡和选中底色不透明：表情动效的粒子从后面经过时看不到（FEY-C-26）", () => {
    const { colors } = palette();
    for (const name of ["color-bubble-mine", "color-accent-soft", "color-super-soft", "color-codeword-soft"]) {
      expect(colors.get(name), name).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("主色（accent、super、bubble-mine）只做面和图形，字用 accent-text", () => {
    const rules = cssRules(readFileSync(join(srcRoot, "styles.css"), "utf8"));
    const surfaceAsText = /(?<![\w-])color:\s*var\(--color-(?:accent|super|bubble-mine)\)/;
    for (const rule of rules) {
      expect(rule.body, rule.selectors.join(", ")).not.toMatch(surfaceAsText);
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
    // 三级色原则上只用在非文字的图标上（图标要求 ≥3）。入口栏未选中的入口按规范第 6.7 节、列表行行尾数值按第 6.10 节
    // （FEY-C-77）就是三级色字、按下换按下底，所以下面另外核对三级色在按下底上也达到 4.5（规范第 3.2 节表里是 4.55）。
    // 回应条末尾的“添加”只是虚线笑脸图标（FEY-C-94）。
    const iconOnly = new Set([
      ".row__chevron",
      ".tabbar__item",
      ".row__trailing",
      '.reactions > .chip[data-tone="add"]',
    ]);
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
    expect(contrast(parseColor(colors.get("color-text-tertiary") ?? "", bg), pressed)).toBeGreaterThanOrEqual(4.5);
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

  it("玻璃模糊不带前缀的写在带前缀的后面：CSS 压缩把两者当成同一属性，只留后写的那个（FEY-C-73）", () => {
    const rules = cssRules(readFileSync(join(srcRoot, "styles.css"), "utf8"));
    const blurred = rules.filter((rule) => rule.body.includes("backdrop-filter"));
    expect(blurred.length).toBeGreaterThan(0);
    for (const rule of blurred) {
      const prefixed = rule.body.indexOf("-webkit-backdrop-filter");
      const plain = rule.body.search(/(?<![-\w])backdrop-filter:/);
      expect(plain, rule.selectors.join(", ")).toBeGreaterThan(-1);
      if (prefixed > -1) expect(plain, rule.selectors.join(", ")).toBeGreaterThan(prefixed);
    }
  });

  it("动效时长和曲线只用设计变量：没有写死的秒数和 ease、cubic-bezier（规范第 8 节）", () => {
    const styles = readFileSync(join(srcRoot, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const motion = [...styles.matchAll(/(?<![\w-])(transition|animation)(?:-[a-z-]+)?:\s*([^;]+);/g)];
    expect(motion.length).toBeGreaterThan(20);
    for (const [declaration, , value = ""] of motion) {
      // 0s 是“不用等”（骨架延迟出现的那一步），不算时长
      const times = [...value.matchAll(/(?<![\w.-])(\d*\.?\d+)(ms|s)\b/g)].filter((time) => Number(time[1]) !== 0);
      expect(times, declaration).toEqual([]);
      expect(value, declaration).not.toMatch(/(?<![\w-])(?:ease(?:-in|-out|-in-out)?|cubic-bezier)(?![\w-])/);
    }
  });

  it("换页、面板、下拉刷新的时长和曲线和规范第 7、8 节一致，减少动态效果时改成 120 淡入淡出", () => {
    const expected = {
      "duration-fast": "120ms",
      "duration-fade": "200ms",
      "duration-sheet": "280ms",
      "duration-sheet-out": "200ms",
      "duration-page": "300ms",
      "duration-page-out": "250ms",
      "ease-enter": "cubic-bezier(0.16, 1, 0.3, 1)",
      "ease-exit": "cubic-bezier(0.4, 0, 1, 1)",
      "page-behind-shift": "-30%",
      "page-behind-brightness": "0.92",
      "pull-threshold": `${DRAG.pullThresholdPx}px`,
    };
    for (const [name, value] of Object.entries(expected)) {
      expect(new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1], name).toBe(value);
    }
    const styles = readFileSync(join(srcRoot, "styles.css"), "utf8");
    const reducedAt = styles.indexOf("@media (prefers-reduced-motion: reduce)");
    const normal = cssRules(styles.slice(0, reducedAt));
    const reduced = cssRules(styles.slice(reducedAt).replace(/^@media[^{]*\{/, ""));
    const body = (rules: typeof normal, selector: string) =>
      rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
    // 前进：新页推入 300 · ease-enter，旧页同步左移压暗；后退：当前页右移出 250 · ease-exit
    expect(body(normal, 'html[data-page-transition="forward"]::view-transition-new(root)')).toContain(
      "page-push var(--duration-page) var(--ease-enter)",
    );
    expect(body(normal, 'html[data-page-transition="forward"]::view-transition-old(root)')).toContain(
      "page-behind var(--duration-page) var(--ease-enter)",
    );
    expect(body(normal, 'html[data-page-transition="back"]::view-transition-old(root)')).toContain(
      "page-pop var(--duration-page-out) var(--ease-exit)",
    );
    // 面板：滑入 280 · ease-enter，滑出 200 · ease-exit
    expect(body(normal, ".sheet__panel")).toContain("sheet-in var(--duration-sheet) var(--ease-enter)");
    expect(body(normal, ".sheet[data-leaving] .sheet__panel")).toContain(
      "translate var(--duration-sheet-out) var(--ease-exit)",
    );
    // 下拉刷新：刷完 200 收回
    const settling = normal.find((rule) =>
      rule.selectors.some((selector) => selector.startsWith(".page[data-pull]:is(")),
    );
    expect(settling?.body).toContain("top var(--duration-fade)");
    // 减少动态效果：换页交叉淡入 120，面板淡入淡出 120，转圈换成静止图标
    expect(body(reduced, "html[data-page-transition]::view-transition-new(root)")).toContain(
      "fade-in var(--duration-fast)",
    );
    expect(body(reduced, "html[data-page-transition]::view-transition-old(root)")).toContain(
      "fade-out var(--duration-fast)",
    );
    expect(body(reduced, ".sheet__panel")).toContain("fade-in var(--duration-fast)");
    expect(body(reduced, ".sheet[data-leaving] .sheet__panel")).toContain("opacity var(--duration-fast)");
    expect(body(reduced, ".pull-refresh .spinner")).toContain("display: none");
  });

  it("群聊左右滑切换：弹回 250、滑进来 300 · ease-enter，减少动态效果时不移动、淡入 120（FEY-C-89）", () => {
    expect(/--view-switch-shift:\s*([^;]+);/.exec(tokens)?.[1]).toBe("30%");
    const styles = readFileSync(join(srcRoot, "styles.css"), "utf8");
    const reducedAt = styles.indexOf("@media (prefers-reduced-motion: reduce)");
    const normal = cssRules(styles.slice(0, reducedAt));
    const reduced = cssRules(styles.slice(reducedAt).replace(/^@media[^{]*\{/, ""));
    const body = (rules: typeof normal, selector: string) =>
      rules.find((rule) => rule.selectors.includes(selector))?.body ?? "";
    expect(body(normal, ".view-swipe")).toContain("touch-action: pan-y pinch-zoom");
    expect(body(normal, "html[data-view-swipe] .view-swipe")).toContain("translate: var(--view-swipe-x, 0px) 0");
    expect(body(normal, 'html[data-view-swipe="cancel"] .view-swipe')).toContain(
      "translate var(--duration-page-out) var(--ease-enter)",
    );
    expect(body(normal, 'html[data-view-swipe="follow"] .segmented::before')).toContain("transition: none");
    expect(body(normal, '.view-swipe[data-enter="next"]')).toContain(
      "view-enter-next var(--duration-page) var(--ease-enter)",
    );
    expect(body(normal, '.view-swipe[data-enter="prev"]')).toContain(
      "view-enter-prev var(--duration-page) var(--ease-enter)",
    );
    expect(body(reduced, "html[data-view-swipe] .view-swipe")).toContain("translate: none");
    expect(body(reduced, 'html[data-view-swipe="cancel"] .view-swipe')).toContain("opacity var(--duration-fast)");
    for (const from of ["next", "prev"])
      expect(body(reduced, `.view-swipe[data-enter="${from}"]`)).toContain("fade-in var(--duration-fast)");
    expect(body(reduced, "html[data-view-swipe] .segmented::before")).toContain(
      "translateX(calc(100% * var(--segment-index)))",
    );
  });

  it("界面文字不能选中、长按不弹网页菜单；能选的只有输入框、.selectable 和恢复码（FEY-C-85）", () => {
    const rules = cssRules(readFileSync(join(srcRoot, "styles.css"), "utf8"));
    const declares = (body: string, property: string, value: string) =>
      new RegExp(`(?:^|[;\\s])${property}:\\s*${value}\\s*(?:;|$)`).test(body);
    const body = rules.find((rule) => rule.selectors.includes("body"))?.body ?? "";
    for (const property of ["user-select", "-webkit-user-select", "-webkit-touch-callout"])
      expect(declares(body, property, "none"), property).toBe(true);
    const selectable = rules.filter((rule) => !/user-select:\s*none/.test(rule.body) && /user-select:/.test(rule.body));
    expect(selectable.flatMap((rule) => rule.selectors).sort()).toEqual([
      ".code-block",
      ".selectable",
      "input",
      "textarea",
    ]);
    for (const rule of selectable) {
      expect(declares(rule.body, "-webkit-user-select", "(?:text|all)")).toBe(true);
      expect(declares(rule.body, "-webkit-touch-callout", "default")).toBe(true);
    }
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
