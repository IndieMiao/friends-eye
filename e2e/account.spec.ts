import { expect, type Page, test } from "@playwright/test";

/**
 * 邮箱注册和登录（FEY-C-60），连真后端走一遍：建群时填邮箱和密码注册（不再先保存恢复码）→ 清掉浏览器数据后在原位登录、
 * 看到原来的群 → 设置里自愿生成恢复码、退出登录 → 忘记密码时凭恢复码找回并设新密码 → 用新密码登回。
 * 两个设备项目共用一个后端，邮箱按项目和时间区分。后端在 playwright.config.ts 里关掉了建群码。
 */

test.use({ serviceWorkers: "block" });

async function clearBrowserData(page: Page) {
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
}

async function signIn(page: Page, email: string, password: string) {
  const form = page.getByRole("form", { name: "登录" });
  await form.getByLabel("邮箱").fill(email);
  await form.getByLabel("密码").fill(password);
  await form.getByRole("button", { name: "登录" }).click();
}

test("邮箱注册、清数据后登回、生成恢复码、退出，再凭恢复码设新密码登回", async ({ page }, testInfo) => {
  const stamp = `${testInfo.project.name}-${Date.now()}-${testInfo.retry}`;
  const email = `e2e-${stamp}@example.com`;
  // 群名最长 20 个字。
  const groupName = `邮箱群${testInfo.project.name.slice(0, 1)}${Date.now().toString(36).slice(-6)}${testInfo.retry}`;

  await page.goto("/groups/new");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("新建群");
  await page.getByLabel("群名").fill(groupName);
  await page.getByLabel("昵称").fill("小满");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill("chili-oil-88");
  await page.getByRole("button", { name: "建好了，去邀请" }).click();
  // 建好了直接去邀请，不再先保存恢复码。
  await expect(page).toHaveURL(/\/groups\/[^/]+\/invite$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("邀请朋友");

  // 清掉浏览器数据：群聊页原位显示登录，不再只写“没有登录”。
  await clearBrowserData(page);
  await page.goto("/chats");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("群聊");
  await expect(page.getByText("没有登录")).toHaveCount(0);
  await signIn(page, email, "wrong-pass-1");
  await expect(page.getByRole("alert")).toHaveText("邮箱或密码不对");
  await signIn(page, email, "chili-oil-88");
  await expect(page.getByRole("list", { name: "群聊" }).getByText(groupName)).toBeVisible();

  // 设置 › 账号：显示邮箱，自愿生成恢复码。
  await page.goto("/me/settings");
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole("button", { name: "生成恢复码" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("保存恢复码");
  const code = (await page.locator(".code-block").textContent()) ?? "";
  expect(code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
  await page.getByLabel("我已保存恢复码").check();
  await page.getByRole("button", { name: "继续" }).click();
  await expect(page.getByRole("button", { name: "重新生成恢复码" })).toBeVisible();

  // 退出登录：确认后回到“关于我”，原位显示登录。
  await page.getByRole("button", { name: "退出登录" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "退出登录" }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByRole("form", { name: "登录" })).toBeVisible();

  // 忘记密码：凭恢复码找回、设新密码，先保存新恢复码。
  await page.getByRole("link", { name: "忘记密码？用恢复码找回" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("用恢复码找回");
  await page.getByLabel("恢复码").fill(code);
  await page.getByLabel("新密码").fill("new-noodles-1");
  await page.getByRole("button", { name: "找回" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("保存恢复码");
  await expect(page.locator(".code-block")).not.toHaveText(code);
  await page.getByLabel("我已保存恢复码").check();
  await page.getByRole("button", { name: "继续" }).click();
  await expect(page).toHaveURL(/\/photos$/);

  // 新密码能登回，旧密码不行。
  await clearBrowserData(page);
  await page.goto("/chats");
  await signIn(page, email, "chili-oil-88");
  await expect(page.getByRole("alert")).toHaveText("邮箱或密码不对");
  await signIn(page, email, "new-noodles-1");
  await expect(page.getByRole("list", { name: "群聊" }).getByText(groupName)).toBeVisible();
});
