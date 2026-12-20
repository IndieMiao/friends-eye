// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { THEME_BACKGROUND } from "../src/theme/theme.js";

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

  it("浏览器外壳主题色和页面背景一致", () => {
    expect(tokens).toContain(`--color-bg: ${THEME_BACKGROUND};`);
    const html = readFileSync(join(appRoot, "index.html"), "utf8");
    expect(html).not.toMatch(COLOR_LITERAL);
    expect(html).toContain("%FEY_THEME_BACKGROUND%");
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
    // 次级以上文字在按下态和选中底色上也要达标；三级文字只用于不会被按下的位置和图标
    for (const text of ["color-text", "color-text-secondary", "color-accent", "color-danger"]) {
      for (const background of ["color-surface-pressed", "color-accent-soft"]) {
        expect(contrast(get(text), get(background)), `${text} / ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(get("color-on-accent"), get("color-accent"))).toBeGreaterThanOrEqual(4.5);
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
