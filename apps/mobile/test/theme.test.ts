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

  it("安全区只在设计变量里读取一次", () => {
    expect(tokens).toContain("env(safe-area-inset-top");
    expect(tokens).toContain("env(safe-area-inset-bottom");
    const styles = readFileSync(join(srcRoot, "styles.css"), "utf8");
    expect(styles).not.toContain("env(");
    expect(styles).toContain("var(--safe-top)");
    expect(styles).toContain("var(--safe-bottom)");
  });
});
