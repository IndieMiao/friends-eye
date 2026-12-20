import { expect, type Page, test } from "@playwright/test";

/**
 * “关于我”顶部一排入口（FEY-C-46）：320、390、430 宽都排成一行、文字不折行；
 * 390 和 430 宽五个都完整露出，320 宽放不下时整行横着滑，滑到头能完整看到最后一个；页面本身不横向滚动。
 * 计数用两位数（最宽的情况）。接口用固定的假数据在浏览器里回答（不登录、不写库）。
 */

const T0 = "2026-12-20T13:10:00.000Z";
const ME = { id: "u2", nickname: "阿哲" };
const GROUP = { id: "g1", name: "周末去爬山" };
const HIDDEN = Array.from({ length: 12 }, (_, i) => ({
  id: `h${i}`,
  kind: "text",
  group: GROUP,
  author: { id: "u5", nickname: "大熊" },
  text: "她每次都说随便吃",
  photo: null,
  source: null,
  tag: null,
  createdAt: T0,
  hidden: true,
}));

const SHORTCUTS = [
  ["待收", "/me/inbox"],
  ["好友 23", "/me/friends"],
  ["已隐藏 12", "/me/hidden"],
  ["预览", "/me/preview"],
  ["我发过的", "/me/posts"],
] as const;

test.use({ serviceWorkers: "block" });

async function openMe(page: Page) {
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/me") return route.fulfill({ json: ME });
      if (path === "/api/me/profile") return route.fulfill({ json: { user: ME, pendingCount: 12, entries: HIDDEN } });
      if (path === "/api/friends") return route.fulfill({ json: { total: 23, groups: [] } });
      return route.fulfill({ status: 404, json: { error: "not_found", message: "没有" } });
    },
  );
  await page.goto("/me");
  await expect(page.getByRole("link", { name: "好友 23" })).toBeVisible();
  // 这一排是“我发过的”所在的那个容器。
  return page.getByRole("link", { name: "我发过的" }).locator("..");
}

for (const width of [320, 390, 430]) {
  test(`${width} 宽：入口排成一行、不折字，去的地方不变`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const strip = await openMe(page);
    const links = strip.getByRole("link");
    await expect(links).toHaveCount(SHORTCUTS.length);
    for (const [index, [name, href]] of SHORTCUTS.entries()) {
      await expect(links.nth(index)).toContainText(name);
      await expect(links.nth(index)).toHaveAttribute("href", href);
    }

    const layout = await strip.evaluate((row) => {
      const boxes = [...row.children].map((el) => el.getBoundingClientRect());
      // 胶囊最小高 32，一行字 19.5；折成两行就会被撑高。
      const minHeight = Number.parseFloat(getComputedStyle(row.children[0] as Element).minHeight);
      return {
        tops: boxes.map((box) => Math.round(box.top)),
        heights: boxes.map((box) => box.height),
        minHeight,
        overlaps: boxes.slice(1).some((box, i) => box.left < (boxes[i] as DOMRect).right),
        lefts: boxes.map((box) => box.left),
        rights: boxes.map((box) => box.right),
        page: { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth },
      };
    });
    expect(new Set(layout.tops).size, "同一行").toBe(1);
    for (const height of layout.heights) expect(height, "文字一行").toBeLessThanOrEqual(layout.minHeight);
    expect(layout.overlaps, "互不重叠").toBe(false);
    expect(layout.page.scrollWidth, "页面不横向滚动").toBeLessThanOrEqual(layout.page.clientWidth);

    const last = links.last();
    if (width >= 390) {
      expect(Math.min(...layout.lefts)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...layout.rights)).toBeLessThanOrEqual(width);
    } else {
      await strip.evaluate((row) => {
        row.scrollLeft = row.scrollWidth;
      });
      await expect
        .poll(async () => {
          const box = await last.boundingBox();
          return box ? box.x + box.width : Number.POSITIVE_INFINITY;
        })
        .toBeLessThanOrEqual(width);
      expect((await last.boundingBox())?.x ?? -1).toBeGreaterThanOrEqual(0);
    }

    await last.click();
    await expect(page).toHaveURL(/\/me\/posts$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("我发过的");
  });
}
