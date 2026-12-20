import { expect, test } from "@playwright/test";

test("占位首页显示后端健康检查结果", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "朋友眼里的我" })).toBeVisible();
  const status = page.getByRole("status");
  await expect(status).toHaveText("后端正常");
  await expect(status).toHaveAttribute("data-state", "ok");
});
