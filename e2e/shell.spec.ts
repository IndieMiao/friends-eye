import { expect, type Page, test } from "@playwright/test";

/** 入口首页、交互稿 v2 A–I 组和 FEY-C-30 交互稿 v1 的代表页面（e2e 不引用应用源码，这里单独列）。 */
const PAGES = [
  "/chats",
  "/camera",
  "/me",
  "/groups/new",
  "/groups/g1",
  "/groups/g1/settings",
  "/groups/g1/invite",
  "/groups/g1/invite/link",
  "/groups/g1/invite/contacts",
  "/groups/g1/pull",
  "/groups/g1/codes",
  "/groups/g1/codes/c1",
  "/groups/g1/members/m2",
  "/groups/g1/photos/p1",
  "/groups/g1/reactions/photo/p1",
  "/groups/g1/report?kind=photo&id=p1",
  "/groups/g1/contribute",
  "/groups/g1/contribute/m2",
  "/i/t1",
  "/login",
  "/login/recover",
  "/camera/compose",
  "/me/friends",
  "/me/inbox",
  "/me/inbox/i1",
  "/me/entries/e1",
  "/me/preview",
  "/me/settings",
  "/me/settings/email",
  "/me/settings/password",
  "/me/settings/refused",
  "/me/settings/blocked",
  "/me/settings/reports",
];

function tabBar(page: Page) {
  return page.getByRole("navigation", { name: "主入口" });
}

test("根地址进入群聊首页，三个入口可切换且当前入口高亮（照片先隐藏，FEY-C-66）", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/chats$/);
  const tabs = tabBar(page);
  await expect(tabs.getByRole("link")).toHaveText(["群聊", "拍照", "关于我"]);
  for (const [label, path] of [
    ["拍照", "/camera"],
    ["关于我", "/me"],
    ["群聊", "/chats"],
  ] as const) {
    await tabs.getByRole("link", { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(label);
    await expect(tabs.getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
  }
});

test("直接打开 /photos 跳到群聊，三个入口等宽", async ({ page }) => {
  await page.goto("/photos");
  await expect(page).toHaveURL(/\/chats$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("群聊");
  const widths = await tabBar(page)
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().width));
  expect(widths).toHaveLength(3);
  for (const width of widths) expect(Math.abs(width - (widths[0] ?? 0))).toBeLessThan(1);
});

test("子页能返回：应用内退回上一页，深链接退到上级页面", async ({ page }) => {
  await page.goto("/me");
  await page.getByRole("link", { name: "设置" }).click();
  await expect(page).toHaveURL(/\/me\/settings$/);
  await expect(tabBar(page)).toHaveCount(0);
  await page.getByRole("button", { name: "返回" }).click();
  await expect(page).toHaveURL(/\/me$/);

  await page.goto("/groups/g1/settings");
  await page.getByRole("button", { name: "返回" }).click();
  await expect(page).toHaveURL(/\/groups\/g1$/);
});

test("各页面能打开、浅色背景、没有横向滚动条", async ({ page }) => {
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }), path).not.toHaveText("没有这个页面");
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scheme: getComputedStyle(document.documentElement).colorScheme,
    }));
    expect(metrics.scrollWidth, path).toBeLessThanOrEqual(metrics.clientWidth);
    expect(metrics.scheme, path).toBe("light");
  }
});

test("设置页显示后端连接正常", async ({ page }) => {
  await page.goto("/me/settings");
  const status = page.getByRole("status");
  await expect(status).toHaveText("正常");
  await expect(status).toHaveAttribute("data-state", "ok");
});
