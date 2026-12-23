import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * 评论长按（FEY-C-43，交互稿 v2 F1；判定沿用 FEY-C-33）在 iPhone（WebKit）和 Pixel（Chromium）上各跑一遍：
 * 讨论页长按评论出菜单、按住不够不出、双击不回应、系统选字和长按菜单关掉；照片墙评论缩略长按出菜单、单击进讨论页。
 * 接口用固定的假数据在浏览器里回答（不登录、不写库），只测手势判定。
 */

const T0 = "2026-12-20T13:10:00.000Z";
const ME = { id: "u2", nickname: "阿哲" };
const XIONG = { id: "u5", nickname: "大熊" };
const NONE = { closed: false, counts: [] as unknown[] };
const MINE_SAYS = "她每次都说随便吃";
const THEIRS_SAYS = "第一个到";

const PHOTO = {
  id: "p1",
  groupId: "g1",
  author: XIONG,
  caption: "上次山顶日出",
  createdAt: T0,
  full: { width: 480, height: 360 },
  thumb: { width: 480, height: 360 },
  commentCount: 2,
  reactions: NONE,
};

const comment = (id: string, author: typeof ME, text: string, minute: number) => ({
  id,
  photoId: "p1",
  author,
  text,
  withdrawn: false,
  createdAt: `2026-12-20T13:${minute}:00.000Z`,
  parentId: null,
  replyTo: null,
  reactions: NONE,
});

const THREADS = [
  { ...comment("c1", XIONG, THEIRS_SAYS, 11), replies: [] },
  { ...comment("c2", ME, MINE_SAYS, 12), replies: [] },
];

// 假数据走页面里的拦截，不让 Service Worker 接手请求。
test.use({ serviceWorkers: "block" });

interface Call {
  method: string;
  path: string;
}

async function mockApi(page: Page): Promise<Call[]> {
  const calls: Call[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      calls.push({ method: request.method(), path });
      const json = (data: unknown, status = 200) => route.fulfill({ status, json: data });
      if (path.includes("/image/"))
        return route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"/>',
        });
      if (path === "/api/me") return json(ME);
      if (path === "/api/groups/g1")
        return json({
          id: "g1",
          name: "周末去爬山",
          createdAt: T0,
          members: [ME, XIONG].map((m) => ({ ...m, joinedAt: T0 })),
        });
      if (path === "/api/groups/g1/messages")
        return json({
          items: [{ kind: "photo", id: "i1", groupId: "g1", author: XIONG, createdAt: T0, photo: PHOTO }],
          hasMore: false,
        });
      if (path === "/api/groups/g1/codewords")
        return json({ codewords: [], limit: 6, editableBy: "member", canEdit: true });
      if (path === "/api/groups/g1/gestures")
        return json({ quickReaction: null, longPressHint: { shown: 2, limit: 2, used: false, show: false } });
      if (path === "/api/me/sent-entries") return json({ entries: [] });
      if (path.startsWith("/api/groups/g1/reactions/"))
        return json({ target: {}, closed: false, removedEmojis: [], canManage: false, groups: [] });
      if (path === "/api/groups/g1/photos/p1")
        return json({ photo: { ...PHOTO, group: { id: "g1", name: "周末去爬山" } }, threads: THREADS });
      return json({ error: "not_found", message: "没有" }, 404);
    },
  );
  return calls;
}

/** 用触屏的指针事件模拟一根手指：按下、按住 hold 毫秒、抬起。 */
async function touch(page: Page, target: Locator, hold: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error("看不到要按的评论");
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const init = { pointerId: 7, pointerType: "touch", isPrimary: true, button: 0, ...at };
  await target.dispatchEvent("pointerdown", init);
  await page.waitForTimeout(hold);
  await target.dispatchEvent("pointerup", init);
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/**
 * 面板关上后等它垫的那条历史记录退掉、页面回到打开面板前的位置、滚动事件也发完（FEY-C-47）。
 * 面板打开时垫一条同地址的历史记录，并把被长按的那条推到面板上方；关上（返回、Esc、点外面）都是退掉那条记录，
 * 浏览器按历史记录把页面滚回打开前的位置，比面板消失晚一两帧。
 * 按住时页面一滚手势就作废，退记录没完成时跳页会被它打断，所以要等这些都过去再做下一步。
 */
async function settleAfterClose(page: Page, before: number) {
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.history.state?.overlay ?? null)).toBeNull();
  await expect.poll(() => scrollY(page)).toBe(before);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function openDiscussion(page: Page) {
  const calls = await mockApi(page);
  await page.goto("/groups/g1/photos/p1");
  const mine = page.locator(".comment .message__body", { hasText: MINE_SAYS });
  await expect(mine).toBeVisible();
  await mine.scrollIntoViewIfNeeded();
  return { calls, mine, theirs: page.locator(".comment .message__body", { hasText: THEIRS_SAYS }) };
}

async function openWall(page: Page) {
  const calls = await mockApi(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("fey.groupView.g1", JSON.stringify({ view: "wall", anchors: {}, wallSeen: null }));
  });
  await page.goto("/groups/g1");
  const line = page.locator(".wall-comments__text", { hasText: MINE_SAYS });
  await expect(line).toBeVisible();
  await line.scrollIntoViewIfNeeded();
  return { calls, line };
}

test("讨论页长按自己的评论 0.45 秒出 F1 菜单、整行高亮；按住不够不出；返回关上不提交", async ({ page }) => {
  const { calls, mine, theirs } = await openDiscussion(page);
  await touch(page, mine, 250);
  await page.waitForTimeout(400);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const before = await scrollY(page);
  await touch(page, mine, 600);
  const sheet = page.getByRole("dialog", { name: "操作" });
  await expect(sheet).toBeVisible();
  await expect(page.locator(".comment[data-focused]")).toHaveCount(1);
  await expect(sheet.getByRole("listitem")).toHaveText(["写进朋友主页", "回复", "复制", "撤回这条评论"]);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/groups\/g1\/photos\/p1$/);
  await settleAfterClose(page, before);

  await touch(page, theirs, 600);
  await expect(page.getByRole("dialog", { name: "操作" }).getByRole("listitem")).toHaveText(["回复", "举报"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
});

test("讨论页双击评论不回应、不出菜单", async ({ page }) => {
  const { calls, theirs } = await openDiscussion(page);
  await touch(page, theirs, 30);
  await page.waitForTimeout(60);
  await touch(page, theirs, 30);
  await page.waitForTimeout(500);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
});

test("评论气泡和照片墙评论缩略关掉系统选字和长按菜单", async ({ page }) => {
  const computed = (target: Locator) =>
    target.evaluate((element) => {
      const style = getComputedStyle(element) as CSSStyleDeclaration & {
        webkitTouchCallout?: string;
        webkitUserSelect?: string;
      };
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return {
        userSelect: style.userSelect || style.webkitUserSelect,
        callout: CSS.supports("-webkit-touch-callout", "none") ? style.webkitTouchCallout : "none",
        touchAction: style.touchAction,
        prevented: event.defaultPrevented,
      };
    });
  const expected = { userSelect: "none", callout: "none", touchAction: "manipulation", prevented: true };
  const { theirs } = await openDiscussion(page);
  const before = await scrollY(page);
  // 拦下的 contextmenu 按鼠标右键打开了菜单：Esc 关上，等它退完历史记录再跳页
  expect(await computed(theirs)).toEqual(expected);
  await page.keyboard.press("Escape");
  await settleAfterClose(page, before);
  // 相纸评论行整行（链接，FEY-C-93）关掉系统菜单；touch-action 不继承，但浏览器按祖先的取交集，所以量在整行上。
  const { line } = await openWall(page);
  const list = page.locator(".card__comments", { has: line });
  expect({ ...(await computed(list)), prevented: true }).toEqual(expected);
  await page.keyboard.press("Escape");
  expect((await computed(line)).prevented).toBe(true);
});

test("照片墙长按缩略里自己的评论出菜单（不跳讨论页），单击照常进讨论页", async ({ page }) => {
  const { calls, line } = await openWall(page);
  await touch(page, line, 600);
  const sheet = page.getByRole("dialog", { name: "操作" });
  await expect(sheet).toBeVisible();
  await expect(page.locator(".wall-comments__text[data-focused]")).toHaveCount(1);
  await expect(sheet.getByRole("listitem")).toHaveText(["写进朋友主页", "回复", "复制", "撤回这条评论"]);
  await expect(page).toHaveURL(/\/groups\/g1$/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await touch(page, line, 30);
  await expect(page).toHaveURL(/\/groups\/g1\/photos\/p1$/);
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
});

test("真实触摸长按照片墙评论后松手：菜单留着，松手补发的点按不跳讨论页", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "只有 Chromium 能用 CDP 派发真实触摸");
  const { line } = await openWall(page);
  const cdp = await page.context().newCDPSession(page);
  const box = await line.boundingBox();
  if (!box) throw new Error("看不到评论");
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(650);
  await expect(page.getByRole("dialog", { name: "操作" })).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(600);
  await expect(page.getByRole("dialog", { name: "操作" })).toBeVisible();
  await expect(page).toHaveURL(/\/groups\/g1$/);
  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(selected).toBe("");
});
