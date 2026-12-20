import { expect, type Page, test } from "@playwright/test";

/** 四个入口首页和交互稿 v2 A–I 组的代表页面（e2e 不引用应用源码，这里单独列）。 */
const PAGES = [
  "/photos",
  "/chats",
  "/camera",
  "/me",
  "/groups/new",
  "/groups/g1",
  "/groups/g1/settings",
  "/groups/g1/invite",
  "/groups/g1/invites",
  "/groups/g1/codes",
  "/groups/g1/codes/c1",
  "/groups/g1/members/m2",
  "/groups/g1/photos/p1",
  "/groups/g1/photos/p1/withdraw",
  "/groups/g1/messages/p1/reactions",
  "/groups/g1/contribute",
  "/groups/g1/contribute/m2",
  "/invite/FEY7Q2K",
  "/invite/FEY7Q2K/impression",
  "/invite/FEY7Q2K/joined",
  "/camera/compose",
  "/me/inbox",
  "/me/inbox/i1",
  "/me/entries/e1",
  "/me/preview",
  "/me/settings",
  "/me/settings/refused",
  "/me/settings/blocked",
  "/report/photo/p1",
];

function tabBar(page: Page) {
  return page.getByRole("navigation", { name: "主入口" });
}

test("根地址进入照片首页，四个入口可切换且当前入口高亮", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/photos$/);
  const tabs = tabBar(page);
  await expect(tabs.getByRole("link")).toHaveText(["照片", "群聊", "拍照", "关于我"]);
  for (const [label, path] of [
    ["群聊", "/chats"],
    ["拍照", "/camera"],
    ["关于我", "/me"],
    ["照片", "/photos"],
  ] as const) {
    await tabs.getByRole("link", { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(label);
    await expect(tabs.getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
  }
});

test("子页能返回：应用内退回上一页，深链接退到上级页面", async ({ page }) => {
  await page.goto("/chats");
  await page.getByRole("link", { name: /深夜食堂/ }).click();
  await expect(page).toHaveURL(/\/groups\/g1$/);
  await expect(tabBar(page)).toHaveCount(0);
  await page.getByRole("button", { name: "返回" }).click();
  await expect(page).toHaveURL(/\/chats$/);

  await page.goto("/groups/g1/settings");
  await page.getByRole("button", { name: "返回" }).click();
  await expect(page).toHaveURL(/\/groups\/g1$/);
});

test("各页面能打开、深色背景、没有横向滚动条", async ({ page }) => {
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }), path).not.toHaveText("没有这个页面");
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scheme: getComputedStyle(document.documentElement).colorScheme,
    }));
    expect(metrics.scrollWidth, path).toBeLessThanOrEqual(metrics.clientWidth);
    expect(metrics.scheme, path).toBe("dark");
  }
});

test("设置页显示后端连接正常", async ({ page }) => {
  await page.goto("/me/settings");
  const status = page.getByRole("status");
  await expect(status).toHaveText("正常");
  await expect(status).toHaveAttribute("data-state", "ok");
});
