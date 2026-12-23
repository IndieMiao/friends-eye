import { expect, type Locator, type Page, test } from "@playwright/test";

/**
 * 消息手势（FEY-C-33，交互补稿 FEY-C-29 v1.2 第 5 节）在 iPhone（WebKit）和 Pixel（Chromium）上各跑一遍：
 * 长按出操作面板、按住不够不出、双击只加不撤、单击照片确认不是双击再进讨论页、系统选字和长按菜单关掉。
 * 接口用固定的假数据在浏览器里回答（不登录、不写库），只测手势判定。
 */

const T0 = "2026-12-20T13:10:00.000Z";
const ME = { id: "u2", nickname: "阿哲" };
const XIONG = { id: "u5", nickname: "大熊" };
const NONE = { closed: false, counts: [] as unknown[] };
const QUOTA = { limit: 5, used: 0, remaining: 5, day: "2026-12-20", resetsAt: "2099-01-01T00:00:00.000Z" };

const PHOTO = {
  id: "p1",
  groupId: "g1",
  author: XIONG,
  caption: "上次山顶日出",
  createdAt: T0,
  full: { width: 480, height: 360 },
  thumb: { width: 480, height: 360 },
  commentCount: 0,
  reactions: NONE,
};

const ITEMS = [
  { kind: "photo", id: "i1", groupId: "g1", author: XIONG, createdAt: T0, photo: PHOTO },
  { kind: "text", id: "m2", groupId: "g1", author: XIONG, text: "那我先去占位置", createdAt: T0, reactions: NONE },
];

// 假数据走页面里的拦截，不让 Service Worker 接手请求。
test.use({ serviceWorkers: "block" });

interface Call {
  method: string;
  path: string;
  body: { emoji?: string } | null;
}

/** 照片下的一条评论（照片墙的评论缩略、讨论页里的“回复”）。 */
const COMMENT = {
  id: "c1",
  photoId: "p1",
  author: ME,
  text: "我也想去",
  withdrawn: false,
  createdAt: T0,
  parentId: null,
  replyTo: null,
  reactions: NONE,
  replies: [],
};

async function mockApi(page: Page, threads: unknown[] = []): Promise<Call[]> {
  const calls: Call[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const body = request.postData() ? (JSON.parse(request.postData() ?? "{}") as Call["body"]) : null;
      calls.push({ method: request.method(), path, body });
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
      if (path === "/api/groups/g1/messages") return json({ items: ITEMS, hasMore: false });
      if (path === "/api/groups/g1/codewords")
        return json({ codewords: [], limit: 6, editableBy: "member", canEdit: true });
      if (path === "/api/groups/g1/gestures")
        return json({ quickReaction: null, longPressHint: { shown: 2, limit: 2, used: false, show: false } });
      if (path === "/api/me/super-reactions") return json(QUOTA);
      if (path.startsWith("/api/groups/g1/reactions/") && request.method() === "POST") {
        const [, , , , , type, id] = path.split("/");
        const mine = !path.endsWith("/withdraw");
        return json({
          target: { type, id },
          reactions: {
            closed: false,
            counts: mine ? [{ emoji: body?.emoji, count: 1, mine: true, codeword: null, supers: [] }] : [],
          },
          ...(path.endsWith("/super") ? { quota: { ...QUOTA, used: 1, remaining: 4 } } : {}),
        });
      }
      if (path.startsWith("/api/groups/g1/reactions/"))
        return json({ target: {}, closed: false, removedEmojis: [], canManage: false, groups: [] });
      if (path === "/api/groups/g1/photos/p1")
        return json({
          photo: { ...PHOTO, commentCount: threads.length, group: { id: "g1", name: "周末去爬山" } },
          threads,
        });
      return json({ error: "not_found", message: "没有" }, 404);
    },
  );
  return calls;
}

/** 用触屏的指针事件模拟一根手指：按下、按住 hold 毫秒、抬起。 */
async function touch(page: Page, target: Locator, hold: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error("看不到要按的消息");
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const init = { pointerId: 7, pointerType: "touch", isPrimary: true, button: 0, ...at };
  await target.dispatchEvent("pointerdown", init);
  await page.waitForTimeout(hold);
  await target.dispatchEvent("pointerup", init);
}

async function openChat(page: Page) {
  const calls = await mockApi(page);
  await page.goto("/groups/g1");
  const bubble = page.locator(".message__body", { hasText: "那我先去占位置" });
  await expect(bubble).toBeVisible();
  await bubble.scrollIntoViewIfNeeded();
  return { calls, bubble };
}

test("长按消息 0.45 秒出贴着消息的操作卡片、这一条浮在白纱上；按住不够就松手不出；返回关上", async ({ page }) => {
  const { bubble } = await openChat(page);
  await touch(page, bubble, 250);
  await page.waitForTimeout(400);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await touch(page, bubble, 600);
  await expect(page.getByRole("dialog", { name: "操作" })).toBeVisible();
  await expect(page.locator(".message[data-focused]")).toHaveCount(1);
  await expect(page.getByRole("dialog").getByRole("button", { name: "举报" })).toBeVisible();
  // 其余内容（连同导航栏）盖白纱，被长按的那条浮在白纱上面，卡片在最上面（规范第 6.9 节，FEY-C-74）
  const veil = page.locator(".press-veil");
  await expect(veil).toBeVisible();
  await expect(veil).toHaveCSS("background-color", "rgba(255, 255, 255, 0.72)");
  const layers = await page.evaluate(() =>
    [".navbar", ".press-veil", ".message[data-focused]", ".press-card"].map(
      (selector) => Number(getComputedStyle(document.querySelector(selector) as Element).zIndex) || 0,
    ),
  );
  expect(layers).toEqual([40, 60, 70, 80]);
  // 卡片贴着消息（下方放不下时翻到上方），隔 12，不出屏（等放出的动画播完再量）
  await page.waitForTimeout(300);
  const [message, card] = await Promise.all([
    page.locator(".message[data-focused]").boundingBox(),
    page.locator(".press-card").boundingBox(),
  ]);
  if (!message || !card) throw new Error("看不到消息或卡片");
  const below = card.y >= message.y + message.height;
  const gap = below ? card.y - (message.y + message.height) : message.y - (card.y + card.height);
  expect(Math.round(gap)).toBe(12);
  expect(card.y).toBeGreaterThanOrEqual(0);
  expect(card.y + card.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/groups\/g1$/);
});

test("双击消息用双击表情快速回应，再双击不撤回", async ({ page }) => {
  const { calls, bubble } = await openChat(page);
  // 等本群暗号和手势设置读到（双击表情按它们定）
  await expect.poll(() => calls.some((call) => call.path === "/api/groups/g1/gestures")).toBe(true);
  for (let round = 0; round < 2; round += 1) {
    await touch(page, bubble, 30);
    await page.waitForTimeout(60);
    await touch(page, bubble, 30);
    await page.waitForTimeout(400);
  }
  const posts = calls.filter((call) => call.method === "POST");
  expect(posts.map((call) => [call.path, call.body?.emoji])).toEqual([["/api/groups/g1/reactions/message/m2", "❤️"]]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("单击照片等确认不是双击才进讨论页", async ({ page }) => {
  await openChat(page);
  const photo = page.locator(".message__photo").first();
  await photo.scrollIntoViewIfNeeded();
  await touch(page, photo, 30);
  await photo.dispatchEvent("click");
  await expect(page).toHaveURL(/\/groups\/g1$/);
  await expect(page).toHaveURL(/\/groups\/g1\/photos\/p1$/);
});

test("照片墙双击评论缩略：只进一次讨论页，第二下不点中讨论页里的东西，也不发回应", async ({ page }) => {
  const calls = await mockApi(page, [COMMENT]);
  await page.addInitScript(() =>
    localStorage.setItem("fey.groupView.g1", JSON.stringify({ view: "wall", anchors: {}, wallSeen: null })),
  );
  await page.goto("/groups/g1");
  // 相纸底部的评论行（FEY-C-93）：评论图标 + 最新一条 + 条数，整行进讨论页
  const preview = page.locator(".card__comments");
  await expect(preview).toContainText("我也想去");
  await preview.scrollIntoViewIfNeeded();
  const box = await preview.boundingBox();
  if (!box) throw new Error("看不到评论缩略");
  // 手指点两下：每下都按到当时在那个位置上的元素（第二下时页面可能已经换成讨论页）
  const tapAt = (x: number, y: number) =>
    page.evaluate(
      ([px, py]) => {
        const target = document.elementFromPoint(px, py);
        if (!target) return null;
        const init = { bubbles: true, cancelable: true, composed: true, clientX: px, clientY: py, button: 0 };
        const pointer = { ...init, pointerId: 7, pointerType: "touch", isPrimary: true };
        target.dispatchEvent(new PointerEvent("pointerdown", pointer));
        target.dispatchEvent(new PointerEvent("pointerup", pointer));
        target.dispatchEvent(new MouseEvent("click", init));
        return target.tagName;
      },
      [x, y] as const,
    );
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await tapAt(x, y);
  await page.waitForTimeout(150);
  await tapAt(x, y);
  await expect(page).toHaveURL(/\/groups\/g1\/photos\/p1$/);
  await expect(page.getByText("我也想去")).toBeVisible();
  // 讨论页里点“回复”会在输入条上方带“回复 某人”；第二下没有点中它，也没有发回应
  await page.waitForTimeout(600);
  await expect(page.locator(".composer__quote")).toHaveCount(0);
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  // 只进了一次：返回一次就回到照片墙
  await page.goBack();
  await expect(page).toHaveURL(/\/groups\/g1$/);
  // 过了那一小会儿，讨论页照常响应
  await page.goForward();
  await page.getByRole("button", { name: "回复" }).click();
  await expect(page.locator(".composer__quote")).toContainText("回复 阿哲");
});

test("消息区关掉系统选字和长按菜单", async ({ page }) => {
  const { bubble } = await openChat(page);
  const styles = await bubble.evaluate((element) => {
    const style = getComputedStyle(element) as CSSStyleDeclaration & {
      webkitTouchCallout?: string;
      webkitUserSelect?: string;
    };
    return {
      userSelect: style.userSelect || style.webkitUserSelect,
      callout: CSS.supports("-webkit-touch-callout", "none") ? style.webkitTouchCallout : "none",
      touchAction: style.touchAction,
    };
  });
  expect(styles).toEqual({ userSelect: "none", callout: "none", touchAction: "manipulation" });
  const prevented = await bubble.evaluate((element) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
});

test("长按面板“复制文字”后底部轻提示看得见", async ({ page }) => {
  const { bubble } = await openChat(page);
  await touch(page, bubble, 600);
  const sheet = page.getByRole("dialog", { name: "操作" });
  await expect(sheet).toBeVisible();
  // 部分浏览器不给写剪贴板：成功、失败都要有看得见的轻提示
  await page.waitForTimeout(450);
  await sheet.getByRole("button", { name: "复制文字" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".toast")).toBeVisible();
  await expect(page.locator(".toast")).toHaveText(/^(已复制|没复制成功)$/);
});

test("真实触摸长按后松手：面板留着，松手补发的点按不关面板、不执行操作项", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "只有 Chromium 能用 CDP 派发真实触摸");
  const { calls, bubble } = await openChat(page);
  const cdp = await page.context().newCDPSession(page);
  const hold = async (x: number, y: number) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    await page.waitForTimeout(650);
    await expect(page.getByRole("dialog", { name: "操作" })).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(600);
  };
  const box = await bubble.boundingBox();
  if (!box) throw new Error("看不到要按的消息");
  await hold(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole("dialog", { name: "操作" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 照片卡的下半部：面板弹出后手指下面正好是操作项
  const photo = page.locator(".message__photo").first();
  await photo.scrollIntoViewIfNeeded();
  const card = await photo.boundingBox();
  if (!card) throw new Error("看不到照片");
  await hold(card.x + card.width / 2, Math.min(card.y + card.height - 20, 700));
  await expect(page.getByRole("dialog", { name: "操作" })).toBeVisible();
  await expect(page).toHaveURL(/\/groups\/g1$/);
  await expect(page.getByText("已复制")).toHaveCount(0);
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
});

test("真实触摸在面板里按住表情蓄满松手：关面板发一次超级回应，补发的点按不落到时间线上", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "只有 Chromium 能用 CDP 派发真实触摸");
  const { calls, bubble } = await openChat(page);
  const cdp = await page.context().newCDPSession(page);
  const hold = async (target: Locator, ms: number) => {
    const box = await target.boundingBox();
    if (!box) throw new Error("看不到要按的地方");
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.waitForTimeout(ms);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(800);
  };
  // 回应的写请求（记“用长按回应过”的那次不算）
  const supers = () =>
    calls.filter((call) => call.method === "POST" && call.path.includes("/reactions/")).map((call) => call.path);

  // 长按面板的快捷表情
  await hold(bubble, 650);
  const sheet = page.getByRole("dialog", { name: "操作" });
  await expect(sheet).toBeVisible();
  await hold(sheet.locator('.emoji-grid[data-variant="quick"] .emoji-key').first(), 1200);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/groups\/g1$/);
  expect(supers()).toEqual(["/api/groups/g1/reactions/message/m2/super"]);

  // 全部表情面板的“常用”
  await page.locator(".message", { has: bubble }).getByRole("button", { name: "添加回应" }).click();
  const all = page.getByRole("dialog", { name: "全部表情" });
  await expect(all).toBeVisible();
  // 等面板滑上来停稳再量位置，不然手指落点会跟着面板移动
  await page.waitForTimeout(400);
  await hold(all.locator('[data-section="recent"] .emoji-key').first(), 1200);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(/\/groups\/g1$/);
  expect(supers()).toEqual(["/api/groups/g1/reactions/message/m2/super", "/api/groups/g1/reactions/message/m2/super"]);
});

test("真实触摸在群聊中间左右滑：聊天和照片墙互相切换，切换条跟着动；竖着滑和长按卡片开着时不切换（FEY-C-89）", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "只有 Chromium 能用 CDP 派发真实触摸");
  const { bubble } = await openChat(page);
  const box = await bubble.boundingBox();
  if (!box) throw new Error("看不到要按的消息");
  // 在内容上起手（这条消息所在的高度）
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const width = page.viewportSize()?.width ?? 390;
  const drag = async (from: [number, number], to: [number, number], release = true) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: from[0], y: from[1], id: 1 }],
    });
    for (let step = 1; step <= 10; step += 1) {
      const x = from[0] + ((to[0] - from[0]) * step) / 10;
      const y = from[1] + ((to[1] - from[1]) * step) / 10;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(16);
    }
    if (release) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const mode = (name: string) => page.getByRole("group", { name: "展示模式" }).getByRole("button", { name });
  const swipeState = () =>
    page.evaluate(() => ({
      phase: document.documentElement.dataset.viewSwipe ?? null,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));

  // 往左拖到一半：跟手、不撑宽页面；松手换到照片墙
  await drag([width - 60, y], [width - 220, y + 4], false);
  expect(await swipeState()).toEqual({ phase: "follow", scrollWidth: width, clientWidth: width });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(mode("照片墙")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("上次山顶日出")).toBeVisible();
  await page.waitForTimeout(400);

  // 往右滑回聊天
  await drag([60, y], [280, y + 4]);
  await expect(mode("聊天")).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(400);

  // 竖着滑不切换
  await drag([width / 2, 600], [width / 2 - 40, 300]);
  await page.waitForTimeout(400);
  await expect(mode("聊天")).toHaveAttribute("aria-pressed", "true");

  // 长按出卡片以后横着拖：不切换
  const now = await bubble.boundingBox();
  if (!now) throw new Error("看不到要按的消息");
  const center = { x: now.x + now.width / 2, y: now.y + now.height / 2, id: 1 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [center] });
  await page.waitForTimeout(650);
  await expect(page.getByRole("dialog", { name: "操作" })).toBeVisible();
  for (let step = 1; step <= 8; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ ...center, x: Math.max(30, center.x - step * 20) }],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
  expect((await swipeState()).phase).toBeNull();
  await expect(mode("聊天")).toHaveAttribute("aria-pressed", "true");
});
