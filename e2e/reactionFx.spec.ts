import { expect, type Locator, type Page, type Route, test } from "@playwright/test";

/**
 * 表情动效（FEY-C-38、FEY-C-50）：Noto 动态表情、暗号含义字幕的位置、照片卡上的次数气泡；
 * 撤回的退场、次数用完时按住的提示、回应条放满时字幕不盖住旁边的回应块。
 * 接口在浏览器里拦截，用固定的合成数据（一个群，一张照片卡和两条文字消息），不连后端的数据库。
 * iphone 项目（WebKit）以远程预检为准；本机只有 Chromium。
 */

// Service Worker 会绕过 page.route，拦不住接口。
test.use({ serviceWorkers: "block" });

const T0 = "2026-12-20T13:10:00.000Z";
const USERS = {
  u1: { id: "u1", nickname: "小满" },
  u2: { id: "u2", nickname: "阿哲" },
  u3: { id: "u3", nickname: "小鹿" },
  u4: { id: "u4", nickname: "阿琪" },
};
type UserId = keyof typeof USERS;
const ME = USERS.u2;
const CHOP = { codewordId: "cw1", versionId: "cv1", meaning: "算我一个", description: "约饭时点它报名" };
const MOON = { codewordId: "cw2", versionId: "cv2", meaning: "今晚夜爬", description: null };

interface Entry {
  emoji: string;
  users: UserId[];
  codeword: { codewordId: string; versionId: string; meaning: string; description: string | null } | null;
  supers: { id: string; user: { id: string; nickname: string }; sentAt: string }[];
}

const entry = (emoji: string, users: UserId[], codeword: Entry["codeword"] = null): Entry => ({
  emoji,
  users,
  codeword,
  supers: [],
});

interface Fake {
  targets: Record<string, Entry[]>;
  posts: string[];
  used: number;
}

function fake(): Fake {
  return {
    used: 1,
    posts: [],
    targets: {
      "photo/p1": [
        { emoji: "🥢", users: ["u3", "u4"], codeword: CHOP, supers: [] },
        { emoji: "🔥", users: ["u1", "u3"], codeword: null, supers: [] },
      ],
      "message/m2": [
        { emoji: "😂", users: ["u3"], codeword: null, supers: [] },
        { emoji: "🥢", users: ["u3"], codeword: CHOP, supers: [] },
      ],
      "message/m3": [{ emoji: "👍", users: ["u4"], codeword: null, supers: [] }],
    },
  };
}

function summary(state: Fake, key: string) {
  return {
    closed: false,
    counts: (state.targets[key] ?? [])
      .filter((entry) => entry.users.length)
      .map((entry) => ({
        emoji: entry.emoji,
        count: entry.users.length,
        mine: entry.users.includes("u2"),
        codeword: entry.codeword,
        supers: entry.supers,
      })),
  };
}

const quota = (state: Fake) => ({
  limit: 5,
  used: state.used,
  remaining: 5 - state.used,
  day: "2026-12-20",
  resetsAt: "2026-12-20T16:00:00.000Z",
});

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function install(page: Page, state: Fake) {
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();
      if (method === "GET" && path === "/api/me") return json(route, ME);
      if (method === "GET" && path === "/api/groups/g1")
        return json(route, {
          id: "g1",
          name: "深夜食堂",
          createdAt: T0,
          members: Object.values(USERS).map((user) => ({ ...user, joinedAt: T0 })),
        });
      if (method === "GET" && path === "/api/groups/g1/messages") {
        if (url.searchParams.has("after")) return json(route, { items: [], hasMore: false });
        const text = (id: string, author: { id: string; nickname: string }, body: string) => ({
          kind: "text",
          id,
          groupId: "g1",
          author,
          text: body,
          createdAt: T0,
          reactions: summary(state, `message/${id}`),
        });
        return json(route, {
          hasMore: false,
          items: [
            {
              kind: "photo",
              id: "i1",
              groupId: "g1",
              author: USERS.u1,
              createdAt: T0,
              photo: {
                id: "p1",
                groupId: "g1",
                author: USERS.u1,
                caption: "十点吃面吗？这家开到两点。",
                createdAt: T0,
                full: { width: 480, height: 360 },
                thumb: { width: 480, height: 360 },
                commentCount: 2,
                reactions: summary(state, "photo/p1"),
              },
            },
            text("m2", USERS.u4, "我十点半才下班 😭"),
            text("m3", ME, "那就十点半，等你"),
          ],
        });
      }
      if (method === "GET" && path === "/api/me/super-reactions") return json(route, quota(state));
      if (method === "GET" && path === "/api/groups/g1/codewords")
        return json(route, { codewords: [], limit: 6, editableBy: "member", canEdit: true });
      const match = /^\/api\/groups\/g1\/reactions\/(photo|message)\/([^/]+)(?:\/(withdraw|super))?$/.exec(path);
      if (match && method === "POST") {
        const key = `${match[1]}/${match[2]}`;
        state.posts.push(`${key}${match[3] ? `/${match[3]}` : ""}`);
        const { emoji } = JSON.parse(request.postData() ?? "{}") as { emoji: string };
        const list = state.targets[key] ?? [];
        let entry = list.find((candidate) => candidate.emoji === emoji);
        if (!entry) {
          entry = { emoji, users: [], codeword: null, supers: [] };
          list.push(entry);
        }
        if (match[3] === "withdraw") entry.users = entry.users.filter((id) => id !== "u2");
        else if (!entry.users.includes("u2")) entry.users.push("u2");
        const target = { type: match[1], id: match[2] };
        if (match[3] === "super") {
          entry.supers.push({ id: `s${state.posts.length}`, user: ME, sentAt: T0 });
          state.used += 1;
          return json(route, { target, reactions: summary(state, key), quota: quota(state) }, 201);
        }
        return json(route, { target, reactions: summary(state, key) });
      }
      return json(route, { error: "not_found", message: "没有" }, 404);
    },
  );
}

async function openChat(page: Page, state: Fake) {
  await install(page, state);
  await page.goto("/groups/g1");
  await expect(page.locator(".reactions").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

function chipOf(page: Page, text: string, emoji: string): Locator {
  return page
    .locator(".message, .card")
    .filter({ hasText: text })
    .locator(".reactions .chip")
    .filter({ hasText: emoji })
    .first();
}

/** 按住 ms 毫秒再松手（指针事件模拟手指）。 */
async function longPress(page: Page, chip: Locator, ms = 1000) {
  await chip.scrollIntoViewIfNeeded();
  const box = await chip.boundingBox();
  if (!box) throw new Error("没有找到表情按钮");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

/** 每帧记下浮层的外框（不透明度大于 0.05 的才算）。 */
async function sample(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __fx: unknown[] };
    w.__fx = [];
    const rect = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element || Number(getComputedStyle(element).opacity) <= 0.05) return null;
      const b = element.getBoundingClientRect();
      return { x: b.left, y: b.top, r: b.right, b: b.bottom };
    };
    const tick = () => {
      w.__fx.push({ pill: rect(".fx-pill"), stamp: rect(".fx-stamp") });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

type Rect = { x: number; y: number; r: number; b: number };
const overlap = (a: Rect | null, b: Rect | null) =>
  a && b
    ? Math.max(0, Math.min(a.r, b.r) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.y, b.y))
    : 0;

test("超级回应的大表情是 Noto 动态表情，照常提交", async ({ page }) => {
  const state = fake();
  await openChat(page, state);
  await longPress(page, chipOf(page, "我十点半才下班", "😂"));
  await expect(page.locator(".fx-big[data-art='noto'] canvas")).toBeAttached();
  await expect.poll(() => state.posts).toContain("message/m2/super");
  await expect(chipOf(page, "我十点半才下班", "😂")).toHaveText("😂 2");
});

test("Noto 素材加载失败时大表情退回系统字形，回应照常提交", async ({ page }) => {
  const state = fake();
  await page.route(
    (url) => url.pathname.startsWith("/noto/"),
    (route) => route.fulfill({ status: 503, body: "" }),
  );
  await openChat(page, state);
  await longPress(page, chipOf(page, "我十点半才下班", "😂"));
  await expect(page.locator(".fx-big")).toHaveText("😂");
  await expect(page.locator(".fx-big[data-art]")).toHaveCount(0);
  await expect.poll(() => state.posts).toContain("message/m2/super");
  await expect(chipOf(page, "我十点半才下班", "😂")).toHaveText("😂 2");
});

test("减少动态效果时不加载 Noto、没有大表情，回应照常提交", async ({ page }) => {
  const state = fake();
  const noto: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/noto/")) noto.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openChat(page, state);
  await longPress(page, chipOf(page, "我十点半才下班", "😂"));
  await expect.poll(() => state.posts).toContain("message/m2/super");
  await page.waitForTimeout(400);
  await expect(page.locator(".fx-big")).toHaveCount(0);
  expect(noto).toEqual([]);
});

test("点暗号表情：含义字幕从回应条右侧弹出，过一会儿收起", async ({ page }) => {
  const state = fake();
  await openChat(page, state);
  const bar = page.locator(".message").filter({ hasText: "我十点半才下班" }).locator(".reactions");
  await chipOf(page, "我十点半才下班", "🥢").click();
  const tagline = page.locator(".fx-tagline");
  await expect(tagline).toHaveText("🥢 算我一个");
  // 定格在弹出后停稳的时刻（0.5 秒：缩放 1、不旋转）再量。CI 上的 WebKit 慢，固定等一会儿再量会量到动画的别的时刻，
  // 甚至字幕已经收起。量完接着播。
  const tag = await tagline.evaluate((element) => {
    for (const animation of element.getAnimations()) {
      animation.pause();
      animation.currentTime = 500;
    }
    return element.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number };
  });
  const [chips, tapped, strip] = await Promise.all([
    bar.evaluate((element) =>
      [...element.querySelectorAll(".chip")].map((chip) => chip.getBoundingClientRect().toJSON()),
    ),
    chipOf(page, "我十点半才下班", "🥢").boundingBox(),
    bar.boundingBox(),
  ]);
  if (!tapped || !strip) throw new Error("没有回应条");
  const last = chips.at(-1) as DOMRect;
  const width = page.viewportSize()?.width ?? 0;
  // 留位置按字幕的排版宽度算（弹出动画的缩放不算在内；外框在动画没停稳时会小一点，WebKit 上更明显）。
  const laid = await tagline.evaluate((element) => (element as HTMLElement).offsetWidth);
  expect(tag.x + tag.width).toBeLessThanOrEqual(width);
  if (last.right + 4 + laid * 1.15 <= width - 6) {
    // 紧跟在这一行最后一个按钮右边 8px；挤一点时贴着屏幕右边（离边 6px，按弹出时 1.15 倍的宽度留位置），
    // 和最后一个按钮至少隔 4px；竖直方向和这一行居中对齐。
    expect(tag.x).toBeCloseTo(Math.min(last.right + 8, width - 6 - laid * 1.15), 0);
    expect(tag.x).toBeGreaterThanOrEqual(last.right + 4);
    expect(tag.x).toBeGreaterThanOrEqual(tapped.x + tapped.width);
    expect(Math.abs(tag.y + tag.height / 2 - (last.top + last.height / 2))).toBeLessThan(2);
  } else {
    // 这一行放不下（字体宽一些的浏览器）：在回应条下面新起一行，和回应条左边对齐，不盖住按钮（FEY-C-50）。
    expect(tag.x).toBeCloseTo(strip.x, 0);
    expect(tag.y).toBeGreaterThanOrEqual(strip.y + strip.height);
  }
  await tagline.evaluate((element) => {
    for (const animation of element.getAnimations()) animation.play();
  });
  await expect(page.getByRole("status").filter({ hasText: "算我一个" })).toHaveText("🥢 算我一个 · 约饭时点它报名");
  await expect(tagline).toHaveCount(0, { timeout: 3000 });
  expect(state.posts).toEqual(["message/m2"]);
});

test("照片上蓄力：次数气泡不盖住评论入口；自己发暗号时次数气泡和盖章字不重叠", async ({ page }) => {
  const state = fake();
  await openChat(page, state);
  // 聊天模式里照片是气泡（FEY-C-58）
  const card = page.locator('[data-ui="photo-bubble"]').filter({ hasText: "十点吃面吗" });
  const comments = card.locator(".card__comments");

  // 蓄力中途滑走取消：只看次数气泡的位置
  const fire = chipOf(page, "十点吃面吗", "🔥");
  await fire.scrollIntoViewIfNeeded();
  const fireBox = await fire.boundingBox();
  if (!fireBox) throw new Error("没有 🔥");
  await page.mouse.move(fireBox.x + fireBox.width / 2, fireBox.y + fireBox.height / 2);
  await page.mouse.down();
  await expect(page.locator(".fx-pill")).toBeVisible();
  await page.waitForTimeout(700);
  const [pill, link] = await Promise.all([page.locator(".fx-pill").boundingBox(), comments.boundingBox()]);
  if (!pill || !link) throw new Error("没有次数气泡或评论入口");
  // 相纸的评论行在回应条下面另起一行（FEY-C-93）：次数气泡和它不相交
  const apart =
    pill.x + pill.width <= link.x ||
    link.x + link.width <= pill.x ||
    pill.y + pill.height <= link.y ||
    link.y + link.height <= pill.y;
  expect(apart).toBe(true);
  await page.mouse.move(fireBox.x + 120, fireBox.y - 120, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator(".fx-pill")).toHaveCount(0);
  expect(state.posts).toEqual([]);

  // 发暗号超级回应：逐帧比较次数气泡和盖章字
  await sample(page);
  await longPress(page, chipOf(page, "十点吃面吗", "🥢"));
  await expect(page.locator(".fx-stamp")).toBeAttached();
  await page.waitForTimeout(1800);
  const frames = (await page.evaluate(() => (window as unknown as { __fx: unknown[] }).__fx)) as {
    pill: Rect | null;
    stamp: Rect | null;
  }[];
  expect(frames.some((frame) => frame.stamp)).toBe(true);
  expect(frames.filter((frame) => frame.pill && frame.stamp)).toEqual([]);
  expect(Math.max(0, ...frames.map((frame) => overlap(frame.pill, frame.stamp)))).toBe(0);
  expect(state.posts).toEqual(["photo/p1/super"]);
});

test("设置页“关于”里有 Noto 动态表情的署名", async ({ page }) => {
  await page.goto("/me/settings");
  await expect(page.getByText("Animated Noto Emoji © Google · CC BY 4.0")).toBeVisible();
});

for (const reduced of [false, true]) {
  test(`撤回只有自己点的回应：按钮原处退场，旁边的按钮等一会儿再让位${reduced ? "（减少动态效果：淡出）" : ""}`, async ({
    page,
  }) => {
    const state = fake();
    state.targets["message/m2"] = [entry("👀", ["u2"]), ...(state.targets["message/m2"] ?? [])];
    if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
    await openChat(page, state);
    const laugh = chipOf(page, "我十点半才下班", "😂");
    const was = await laugh.boundingBox();
    await chipOf(page, "我十点半才下班", "👀").click();
    const ghost = page.locator(".fx-ghost");
    await expect(ghost).toHaveCount(1);
    const [exit, room] = await Promise.all([
      ghost.evaluate((element) =>
        element.getAnimations().map((animation) => ({
          duration: Number(animation.effect?.getComputedTiming().duration),
          moves: (animation.effect as KeyframeEffect).getKeyframes().some((frame) => frame.transform),
        })),
      ),
      laugh.evaluate((element) =>
        element
          .getAnimations()
          .filter((animation) => animation.id === "fx-make-room")
          .map((animation) => ({
            delay: Number(animation.effect?.getComputedTiming().delay),
            from: String((animation.effect as KeyframeEffect).getKeyframes()[0]?.transform ?? ""),
            fades: (animation.effect as KeyframeEffect).getKeyframes()[0]?.opacity === "0",
          })),
      ),
    ]);
    if (reduced) {
      // 原地淡出，不缩放、不滑动；旁边的按钮在新位置淡入。
      expect(exit).toEqual([{ duration: 320, moves: false }]);
      expect(room).toEqual([{ delay: 0, from: "", fades: true }]);
    } else {
      // 退场 0.48 秒；旁边的按钮先在原处停 0.24 秒，再从原来的位置滑过去。
      expect(exit).toContainEqual({ duration: 480, moves: true });
      expect(room).toHaveLength(1);
      expect(room[0]?.delay).toBe(240);
      expect(room[0]?.from).toMatch(/^translate\([1-9]/);
    }
    await expect(ghost).toHaveCount(0, { timeout: 2000 });
    const now = await laugh.boundingBox();
    if (!was || !now) throw new Error("没有 😂");
    expect(now.x).toBeLessThan(was.x);
    await expect(chipOf(page, "我十点半才下班", "👀")).toHaveCount(0);
    expect(state.posts).toEqual(["message/m2/withdraw"]);
  });
}

/** 按住 locator 期间（不松手）做 during，再松手。 */
async function holding(page: Page, target: Locator, during: () => Promise<void>) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("没有找到表情");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await during();
  await page.mouse.up();
}

test("今天的超级回应用完了：面板里和回应条上按住表情马上提示用完了，不发出", async ({ page }) => {
  const state = fake();
  state.used = 5;
  await openChat(page, state);

  // 全部表情面板（打开时读到今天用完了）：提示弹在按住的表情上方，在面板里看得见；面板不关。
  await page
    .locator(".message")
    .filter({ hasText: "我十点半才下班" })
    .getByRole("button", { name: "添加回应" })
    .click();
  const sheet = page.locator(".sheet");
  await expect(sheet.getByText("✦ 超级回应 今天用完了")).toBeVisible();
  const key = sheet.locator(".emoji-key").filter({ hasText: "😭" }).first();
  await holding(page, key, async () => {
    const pill = sheet.locator(".fx-pill[data-tone='out']");
    await expect(pill).toHaveText("今天的超级回应用完了", { timeout: 600 });
    await page.waitForTimeout(250);
    const [tip, under] = await Promise.all([pill.boundingBox(), key.boundingBox()]);
    if (!tip || !under) throw new Error("没有提示");
    expect(tip.y + tip.height).toBeLessThanOrEqual(under.y);
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.x + tip.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
    await page.waitForTimeout(500);
  });
  await expect(sheet).toBeVisible();
  expect(state.posts).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // 回应条上：提示弹在那一行，不蓄力。
  await holding(page, chipOf(page, "我十点半才下班", "😂"), async () => {
    await expect(page.locator(".fx-pill[data-tone='out']")).toHaveText("今天的超级回应用完了", { timeout: 600 });
    await expect(page.locator(".fx-ring")).toHaveCount(0);
    await page.waitForTimeout(800);
  });
  await page.waitForTimeout(300);
  expect(state.posts).toEqual([]);
  await expect(chipOf(page, "我十点半才下班", "😂")).toHaveText("😂 1");
});

test("回应条放满时，暗号含义字幕不盖住旁边的回应块：别人的消息、照片卡、自己的消息", async ({ page }) => {
  const state = fake();
  state.targets["message/m2"] = [
    entry("😂", ["u3"]),
    entry("🔥", ["u1", "u3"]),
    entry("👍", ["u1"]),
    entry("🎉", ["u4"]),
    entry("🥢", ["u3"], CHOP),
    entry("❤️", ["u3"]),
    entry("👀", ["u1"]),
    entry("🙏", ["u4"]),
  ];
  state.targets["photo/p1"] = [
    entry("🔥", ["u1", "u3"]),
    entry("😂", ["u4"]),
    entry("🥢", ["u3", "u4"], CHOP),
    entry("👍", ["u1"]),
    entry("🎉", ["u4"]),
    entry("❤️", ["u3"]),
  ];
  state.targets["message/m3"] = [
    entry("🥢", ["u3"], CHOP),
    entry("🌙", ["u4"], MOON),
    entry("👍", ["u1"]),
    entry("🔥", ["u3"]),
    entry("😂", ["u4"]),
    entry("🎉", ["u1"]),
  ];
  await openChat(page, state);
  const cases = [
    { text: "我十点半才下班", emoji: "🥢", meaning: "算我一个" },
    { text: "十点吃面吗", emoji: "🥢", meaning: "算我一个" },
    { text: "那就十点半", emoji: "🌙", meaning: "今晚夜爬" },
  ];
  for (const { text, emoji, meaning } of cases) {
    await chipOf(page, text, emoji).scrollIntoViewIfNeeded();
    await chipOf(page, text, emoji).click();
    const tagline = page.locator(".fx-tagline");
    await expect(tagline).toHaveText(`${emoji} ${meaning}`);
    await page.waitForTimeout(600);
    // 停住时的字幕和页面上所有按钮、气泡、名字、头像、评论入口都不重叠，不出屏幕，不被输入条挡住。
    const layout = await page.evaluate(() => {
      const tag = document.querySelector(".fx-tagline")?.getBoundingClientRect();
      if (!tag) return null;
      const covered = [
        ...document.querySelectorAll(
          ".page .chip, .page .message__body, .page .message__author, .page .avatar, .page .card__comments",
        ),
      ]
        .map((element) => ({ text: element.textContent ?? "", box: element.getBoundingClientRect() }))
        .filter(
          ({ box }) =>
            Math.min(tag.right, box.right) - Math.max(tag.left, box.left) > 0.5 &&
            Math.min(tag.bottom, box.bottom) - Math.max(tag.top, box.top) > 0.5,
        )
        .map(({ text }) => text);
      const footer = document.querySelector(".page-footer")?.getBoundingClientRect().top ?? window.innerHeight;
      return {
        covered,
        inside: tag.left >= 0 && tag.right <= document.documentElement.clientWidth,
        aboveFooter: tag.bottom <= footer,
        scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      };
    });
    expect(layout).toEqual({ covered: [], inside: true, aboveFooter: true, scroll: true });
    await expect(tagline).toHaveCount(0, { timeout: 3000 });
  }
  expect(state.posts).toEqual(["message/m2", "photo/p1", "message/m3"]);
});
