import type {
  Codeword,
  CodewordListResponse,
  ReactionCount,
  ReactionRosterResponse,
  ReactionSummary,
  TimelineItem,
} from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { WALL_PAGE_SIZE } from "../src/pages/photoWall.js";
import { CAPTION_MS } from "../src/pages/reactions.js";
import { CODEWORD_HINT_VIEWS, noteCodewordSeen } from "../src/state/codewordHints.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { saveGroupViewMode } from "../src/state/groupView.js";
import { queueMessage, queuePhotos, resetOutbox, useOutbox } from "../src/state/outbox.js";
import { applyIntent, foldCounts } from "../src/state/reactions.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const AQI = { id: "u4", nickname: "阿琪" };
const ME: Reply = { body: AZHE };
const FORBIDDEN: Reply = { status: 403, body: { error: "forbidden", message: "没有权限" } };
const T0 = "2026-12-20T13:10:00.000Z";

const CHOP: Codeword = {
  id: "cw1",
  emoji: "🥢",
  meaning: "算我一个",
  description: "约饭时点它报名",
  versionId: "cv1",
  createdBy: AZHE,
  updatedBy: AZHE,
  createdAt: T0,
  updatedAt: T0,
  useCount: 23,
};
const MOON: Codeword = {
  ...CHOP,
  id: "cw2",
  emoji: "🌙",
  meaning: "今晚通宵",
  description: null,
  versionId: "cv2",
  createdBy: XIAOLU,
  useCount: 4,
};
const CHOP_MEANING = { codewordId: "cw1", versionId: "cv1", meaning: "算我一个", description: "约饭时点它报名" };

function count(emoji: string, n: number, mine = false, codeword: ReactionCount["codeword"] = null): ReactionCount {
  return { emoji, count: n, mine, codeword, supers: [] };
}
const summary = (...counts: ReactionCount[]): ReactionSummary => ({ closed: false, counts });
const NONE = summary();

const GROUP: Reply = {
  body: {
    id: "g1",
    name: "深夜食堂",
    createdAt: T0,
    members: [XIAOMAN, AZHE, XIAOLU, AQI].map((member) => ({ ...member, joinedAt: T0 })),
  },
};

function text(id: string, author: typeof AZHE, body: string, reactions: ReactionSummary): TimelineItem {
  return { kind: "text", id, groupId: "g1", author, text: body, createdAt: T0, reactions };
}

function photo(reactions: ReactionSummary): TimelineItem {
  return {
    kind: "photo",
    id: "i1",
    groupId: "g1",
    author: XIAOMAN,
    createdAt: T0,
    photo: {
      id: "p1",
      groupId: "g1",
      author: XIAOMAN,
      caption: "十点吃面吗？",
      createdAt: T0,
      full: { width: 2560, height: 1920 },
      thumb: { width: 480, height: 360 },
      images: [{ id: "p1", full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
      commentCount: 0,
      reactions,
    },
  };
}

const timeline = (...items: TimelineItem[]): Reply => ({ body: { items, hasMore: false } });
const codewords = (list: Codeword[], extra: Partial<CodewordListResponse> = {}): Reply => ({
  body: { codewords: list, limit: 6, editableBy: "member", canEdit: true, ...extra },
});
const state = (type: string, id: string, reactions: ReactionSummary): Reply => ({
  body: { target: { type, id }, reactions },
});

const MSG = "/api/groups/g1/reactions/message/m1";

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const heading = () => screen.getByRole("heading", { level: 1 });
const page = () => document.querySelector(".page") as HTMLElement;
const bar = (text: string) =>
  screen.getByText(text).closest(".message, .card, .comment")?.querySelector(".reactions") as HTMLElement;
const chip = (scope: HTMLElement, name: RegExp | string) => within(scope).getByRole("button", { name });
/** 回应条上一个按钮念出来的样子：表情和数字；只有图标的（“添加”）用读屏名。 */
const chipText = (button: HTMLElement) => button.textContent || button.getAttribute("aria-label");

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetGroupReactions();
});

afterEach(async () => {
  cleanup();
  // 关面板时会退掉它在历史记录里垫的那一条（下一轮事件循环）；等它退完再开始下一个用例。
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("回应条怎么叠本机的点击（纯函数）", () => {
  it("点上、撤回只改这一个表情；新点的排在最后，撤回到 0 就去掉", () => {
    const base = summary(count("🥢", 2, false, CHOP_MEANING), count("🔥", 1, true));
    expect(applyIntent(base, "🥢", true).counts[0]).toMatchObject({ emoji: "🥢", count: 3, mine: true });
    expect(applyIntent(base, "🔥", false).counts.map((c) => c.emoji)).toEqual(["🥢"]);
    expect(applyIntent(base, "👍", true).counts.at(-1)).toMatchObject({ emoji: "👍", count: 1, mine: true });
    expect(applyIntent(base, "🔥", true)).toBe(base);
  });

  it("折叠时自己点过的表情从折叠区前移到可见部分末尾（D5）", () => {
    const counts = ["🎂", "🎉", "❤️", "🥳", "🍰", "👏", "🫶", "🙏"].map((emoji) => count(emoji, 1, emoji === "🫶"));
    const { shown, hidden } = foldCounts(counts, 5);
    expect(shown.map((c) => c.emoji)).toEqual(["🎂", "🎉", "❤️", "🥳", "🫶"]);
    expect(hidden).toBe(3);
    expect(foldCounts(counts, 8).hidden).toBe(0);
  });
});

describe("新人前几次看到暗号时带含义（E3）", () => {
  it(`同一页里只算一次，打开 ${CODEWORD_HINT_VIEWS} 次页面以后不再带`, () => {
    const first = {};
    expect(noteCodewordSeen(first, "cw1")).toBe(true);
    expect(noteCodewordSeen(first, "cw1")).toBe(true);
    for (let visit = 1; visit < CODEWORD_HINT_VIEWS; visit += 1) expect(noteCodewordSeen({}, "cw1")).toBe(true);
    expect(noteCodewordSeen({}, "cw1")).toBe(false);
    // 别的暗号分开数
    expect(noteCodewordSeen({}, "cw2")).toBe(true);
  });

  it("回应条上的暗号表情后面带含义，看过几次以后只显示表情", async () => {
    for (let visit = 0; visit < CODEWORD_HINT_VIEWS; visit += 1) noteCodewordSeen({}, "cw2");
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(
        text("m1", XIAOLU, "今晚吃面", summary(count("🥢", 3, false, CHOP_MEANING))),
        text("m2", XIAOLU, "通宵吗", summary(count("🌙", 1, false, { ...CHOP_MEANING, codewordId: "cw2" }))),
      ),
    });
    openAt("/groups/g1");
    await screen.findByText("今晚吃面");
    expect(chip(bar("今晚吃面"), /🥢/).textContent).toBe("🥢 3 · 算我一个");
    expect(chip(bar("通宵吗"), /🌙/).textContent).toBe("🌙 1");
  });
});

describe("D1–D3 回应条", () => {
  it("没有回应的消息和照片下面什么都没有；有回应时表情在前、“添加”只在末尾，自己点过的高亮", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(
        photo(summary(count("🥢", 3, true, CHOP_MEANING), count("🔥", 1))),
        text("m1", AQI, "我十点半才下班", summary(count("😂", 2))),
        text("m2", AZHE, "那就十点半", NONE),
      ),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    expect(screen.getByText("那就十点半").closest(".message")?.querySelector(".reactions")).toBeNull();
    const photoBar = within(screen.getByRole("article"))
      .getByRole("button", { name: "添加回应" })
      .closest(".reactions") as HTMLElement;
    const buttons = within(photoBar).getAllByRole("button");
    expect(buttons.map(chipText)).toEqual(["🥢 3 · 算我一个", "🔥 1", "添加回应"]);
    // “添加”是虚线笑脸图标，不再写“🙂＋”（FEY-C-94）
    expect(buttons[2]?.querySelector("svg.icon")).toBeTruthy();
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getAllByRole("button", { name: "添加回应" })).toHaveLength(2);
  });

  it("点已有表情直接跟上，再点撤回；以服务器返回为准", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(text("m1", AQI, "我十点半才下班", summary(count("😂", 2)))),
      [`POST ${MSG}`]: state("message", "m1", summary(count("😂", 3, true))),
      [`POST ${MSG}/withdraw`]: state("message", "m1", summary(count("😂", 2))),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    // 先按点的意思变，不等服务器
    expect(chip(bar("我十点半才下班"), /😂/).getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${MSG}`)).toBe(true));
    expect(server.calls.find((call) => call.key === `POST ${MSG}`)?.body).toEqual({ emoji: "😂" });
    await waitFor(() => expect(chip(bar("我十点半才下班"), /😂/).textContent).toBe("😂 3"));
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    await waitFor(() => expect(chip(bar("我十点半才下班"), /😂/).textContent).toBe("😂 2"));
    expect(server.calls.at(-1)).toMatchObject({ key: `POST ${MSG}/withdraw`, body: { emoji: "😂" } });
    expect(chip(bar("我十点半才下班"), /😂/).getAttribute("aria-pressed")).toBe("false");
  });

  it("点表情失败：数字和高亮恢复到点之前，在那条回应旁原位“⚠ 没点上 重试”；重试成功后标记消失", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(
        text("m1", AQI, "我十点半才下班", summary(count("😂", 2))),
        text("m9", XIAOLU, "我也是", summary(count("👍", 1))),
      ),
      [`POST ${MSG}`]: ["network", state("message", "m1", summary(count("😂", 3, true)))],
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    const failed = await within(bar("我十点半才下班")).findByRole("alert");
    expect(failed.textContent).toBe("⚠ 没点上");
    expect(chip(bar("我十点半才下班"), /😂/).textContent).toBe("😂 2");
    expect(chip(bar("我十点半才下班"), /😂/).getAttribute("aria-pressed")).toBe("false");
    // 只有失败的那条带标记，没有底部浮条
    expect(within(bar("我也是")).queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(within(bar("我十点半才下班")).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(chip(bar("我十点半才下班"), /😂/).textContent).toBe("😂 3"));
    expect(within(bar("我十点半才下班")).queryByRole("alert")).toBeNull();
    expect(server.calls.filter((call) => call.key === `POST ${MSG}`)).toHaveLength(2);
  });

  it("撤回失败写“没撤回”；关了回应这种重试也没用的写明原因、不给重试", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(text("m1", AQI, "我十点半才下班", summary(count("😂", 2, true)))),
      [`POST ${MSG}/withdraw`]: { status: 500, body: { error: "internal", message: "出错了" } },
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    expect((await within(bar("我十点半才下班")).findByRole("alert")).textContent).toBe("⚠ 没撤回");
    expect(chip(bar("我十点半才下班"), /😂/).textContent).toBe("😂 2");
    expect(chip(bar("我十点半才下班"), /😂/).getAttribute("aria-pressed")).toBe("true");
    cleanup();

    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(text("m1", AQI, "我十点半才下班", summary(count("😂", 2)))),
      [`POST ${MSG}`]: { status: 409, body: { error: "reactions_closed", message: "作者关闭了这条内容的回应" } },
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    expect((await within(bar("我十点半才下班")).findByRole("alert")).textContent).toBe(
      "⚠ 没点上，作者关闭了这条内容的回应",
    );
    expect(within(bar("我十点半才下班")).queryByRole("button", { name: "重试" })).toBeNull();
  });

  it("连续快点同一个表情只按最后一次的意思提交", async () => {
    let release: (() => void) | null = null;
    const calls: string[] = [];
    const respond = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? "GET"} ${url}`;
        if (key === "GET /api/groups/g1") return respond(GROUP.body);
        if (key === "GET /api/me") return respond(AZHE);
        if (key === "GET /api/groups/g1/welcome")
          return respond({ via: "created", inviterNickname: null, impression: null });
        if (key === "GET /api/groups/g1/messages")
          return respond({ items: [text("m1", AQI, "我十点半才下班", summary(count("😂", 2)))], hasMore: false });
        if (!key.startsWith("POST")) throw new TypeError("network down");
        calls.push(key);
        if (key === `POST ${MSG}`) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return respond({ target: { type: "message", id: "m1" }, reactions: summary(count("😂", 3, true)) });
        }
        return respond({ target: { type: "message", id: "m1" }, reactions: summary(count("😂", 2)) });
      }),
    );
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    expect(chip(bar("我十点半才下班"), /😂/).textContent).toBe("😂 2");
    await waitFor(() => expect(release).not.toBeNull());
    await act(async () => release?.());
    await waitFor(() => expect(calls).toEqual([`POST ${MSG}`, `POST ${MSG}/withdraw`]));
    await waitFor(() => expect(chip(bar("我十点半才下班"), /😂/).textContent).toBe("😂 2"));
    expect(chip(bar("我十点半才下班"), /😂/).getAttribute("aria-pressed")).toBe("false");
  });

  it("点上暗号表情时弹出它的含义字幕，过一会儿消失；撤回时不弹", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(
        text("m1", AQI, "今晚吃面", summary(count("🥢", 3, false, CHOP_MEANING), count("😂", 1))),
      ),
      [`POST ${MSG}`]: (body) =>
        state("message", "m1", body?.emoji === "🥢" ? summary(count("🥢", 4, true, CHOP_MEANING)) : NONE),
      [`POST ${MSG}/withdraw`]: state("message", "m1", summary(count("🥢", 3, false, CHOP_MEANING))),
    });
    openAt("/groups/g1");
    await screen.findByText("今晚吃面");
    fireEvent.click(chip(bar("今晚吃面"), /😂/));
    expect(screen.queryByRole("status")).toBeNull();
    // 只在点的这一下记下定时器，到时间就收起：直接执行那个定时器，不真的等。
    const timers = vi.spyOn(window, "setTimeout");
    fireEvent.click(chip(bar("今晚吃面"), /🥢/));
    const hide = timers.mock.calls.find(([, delay]) => delay === CAPTION_MS)?.[0];
    timers.mockRestore();
    expect(screen.getByRole("status").textContent).toBe("🥢 算我一个 · 约饭时点它报名");
    expect(hide).toBeTypeOf("function");
    await waitFor(() => expect(chip(bar("今晚吃面"), /🥢/).getAttribute("aria-pressed")).toBe("true"));
    act(() => (hide as () => void)());
    expect(screen.queryByRole("status")).toBeNull();
    // 撤回暗号表情时不弹
    fireEvent.click(chip(bar("今晚吃面"), /🥢/));
    expect(screen.queryByRole("status")).toBeNull();
    await waitFor(() => expect(chip(bar("今晚吃面"), /🥢/).getAttribute("aria-pressed")).toBe("false"));
  });

  it("超过两行折叠成“+N”，自己点过的前移；展开后末尾“收起”", async () => {
    // jsdom 不排版：按“一行放 4 个胶囊”假装量出来的位置。
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      const parent = this.parentElement;
      if (!parent?.classList.contains("reactions")) return 0;
      const chips = [...parent.children].filter((child) => child.classList.contains("chip"));
      return Math.floor(chips.indexOf(this) / 4) * 44;
    });
    const emojis = ["🎂", "🎉", "❤️", "🥳", "🍰", "👏", "🌹", "✨", "😭", "🫶", "🙏", "🎈"];
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(
        text("m1", XIAOLU, "今天谁生日", summary(...emojis.map((emoji) => count(emoji, 1, emoji === "🫶")))),
      ),
    });
    openAt("/groups/g1");
    await screen.findByText("今天谁生日");
    const labels = () => within(bar("今天谁生日")).getAllByRole("button").map(chipText);
    await waitFor(() => expect(labels()).toEqual(["🎂 1", "🎉 1", "❤️ 1", "🥳 1", "🍰 1", "🫶 1", "+6", "添加回应"]));
    fireEvent.click(within(bar("今天谁生日")).getByRole("button", { name: "展开另外 6 个表情" }));
    expect(labels()).toEqual([...emojis.map((emoji) => `${emoji} 1`), "添加回应", "收起"]);
    fireEvent.click(within(bar("今天谁生日")).getByRole("button", { name: "收起" }));
    expect(labels()).toHaveLength(8);
  });

  it("展开以后表情种类变了：收起、重新折叠，“收起”不留着（V-43）", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      const parent = this.parentElement;
      if (!parent?.classList.contains("reactions")) return 0;
      const chips = [...parent.children].filter((child) => child.classList.contains("chip"));
      return Math.floor(chips.indexOf(this) / 4) * 44;
    });
    const emojis = ["🎂", "🎉", "❤️", "🥳", "🍰", "👏", "🌹", "✨", "😭", "🫶", "🙏", "🎈"];
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(
        text("m1", XIAOLU, "今天谁生日", summary(...emojis.map((emoji) => count(emoji, 1)))),
      ),
      [`POST ${MSG}`]: state("message", "m1", summary(...emojis.map((emoji) => count(emoji, 1)), count("🍜", 1, true))),
    });
    openAt("/groups/g1");
    await screen.findByText("今天谁生日");
    const labels = () =>
      within(bar("今天谁生日"))
        .getAllByRole("button")
        .map((button) => button.textContent);
    await waitFor(() => expect(labels()).toContain("+6"));
    fireEvent.click(within(bar("今天谁生日")).getByRole("button", { name: "展开另外 6 个表情" }));
    expect(labels().at(-1)).toBe("收起");
    // 多了一种表情（从全部表情面板点 🍜）
    fireEvent.click(within(bar("今天谁生日")).getByRole("button", { name: "添加回应" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索表情" }), { target: { value: "吃面" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "🍜" }));
    // 重新折叠：自己刚点的 🍜 前移到看得见的地方，其余收进“+N”，没有“收起”
    await waitFor(() => expect(labels()).toContain("🍜 1"));
    expect(labels().some((label) => /^\+\d+$/.test(label ?? ""))).toBe(true);
    expect(labels()).not.toContain("收起");
  });

  it("服务器回来成功但结果没按点的意思变：以服务器为准，不再重发（V-43）", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(text("m1", AQI, "我十点半才下班", summary(count("😂", 2)))),
      // 比如作者刚关了又开回应：返回成功，但我的 😂 没点上
      [`POST ${MSG}`]: state("message", "m1", summary(count("😂", 2))),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    fireEvent.click(chip(bar("我十点半才下班"), /😂/));
    await waitFor(() => expect(chip(bar("我十点半才下班"), /😂/).getAttribute("aria-pressed")).toBe("false"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.calls.filter((call) => call.key === `POST ${MSG}`)).toHaveLength(1);
    expect(within(bar("我十点半才下班")).queryByRole("alert")).toBeNull();
  });
});

/** 假的照片上传：发出就按 reply 成功返回（进度、失败见 chat.test.tsx）。 */
function instantUpload(reply: TimelineItem) {
  class InstantXhr {
    readonly upload = new EventTarget();
    private readonly events = new EventTarget();
    status = 0;
    responseText = "";
    withCredentials = false;
    open() {}
    setRequestHeader() {}
    addEventListener(type: string, listener: EventListener) {
      this.events.addEventListener(type, listener);
    }
    send() {
      this.status = 201;
      this.responseText = JSON.stringify(reply);
      queueMicrotask(() => this.events.dispatchEvent(new Event("load")));
    }
  }
  vi.stubGlobal("XMLHttpRequest", InstantXhr);
}

/** 本机发出记录现在的样子。 */
let outboxSeen: ReturnType<typeof useOutbox> = [];
function OutboxProbe() {
  outboxSeen = useOutbox();
  return null;
}

describe("重新进群时回应条以服务器为准（FEY-C-84）", () => {
  // 自己刚发的消息和照片，本机留着发出时服务器回的那份（当时还没有回应）；
  // 之后别人点了回应，退出再进群时重新读到的时间线带着回应，回应条要直接显示，不能被发出时那份盖掉。
  const mineText = (reactions: ReactionSummary) => text("m1", XIAOMAN, "我先到了", reactions);
  const minePhoto = photo;
  const reacted = summary(count("🔥", 2), count("😂", 1));

  beforeEach(() => {
    resetOutbox();
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
  });

  async function sendBoth() {
    instantUpload(minePhoto(NONE));
    await act(async () => {
      queueMessage("g1", "我先到了");
      queuePhotos("g1", [new Blob(["jpg"], { type: "image/jpeg" })], "十点吃面吗？");
    });
    // 两条都发出去了（发出时服务器回的那份还没有回应）。
    const probe = render(<OutboxProbe />);
    await waitFor(() => expect(outboxSeen.map((entry) => entry.status)).toEqual(["sent", "sent"]));
    probe.unmount();
  }

  it("聊天模式：退出再进群，自己发过的照片和消息上别人后来点的回应直接显示", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: XIAOMAN },
      "POST /api/groups/g1/messages": { status: 201, body: mineText(NONE) },
      "GET /api/groups/g1/messages": [timeline(), timeline(minePhoto(reacted), mineText(reacted))],
    });
    openAt("/groups/g1");
    await screen.findByText("没有消息");
    await sendBoth();
    expect(await screen.findByText("我先到了")).toBeTruthy();
    // 退出群聊，再进来。
    cleanup();
    openAt("/groups/g1");
    await screen.findByText("十点吃面吗？");
    await waitFor(() => expect(bar("十点吃面吗？")).toBeTruthy());
    expect(within(bar("十点吃面吗？")).getAllByRole("button").map(chipText)).toEqual(["🔥 2", "😂 1", "添加回应"]);
    expect(within(bar("我先到了")).getAllByRole("button").map(chipText)).toEqual(["🔥 2", "😂 1", "添加回应"]);
  });

  it("照片墙：退出再进群也直接显示；关掉 App 再打开（本机发出记录清空）同样显示", async () => {
    const wall = `GET /api/groups/g1/messages?limit=${WALL_PAGE_SIZE}`;
    const routes = {
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: XIAOMAN },
      "POST /api/groups/g1/messages": { status: 201, body: mineText(NONE) },
      // 照片墙上的照片离屏幕近了才读讨论（读到后以讨论里那份为准）；这里一直读不到，只看时间线那份。
      "GET /api/groups/g1/photos/p1": () => "network" as const,
    };
    saveGroupViewMode("g1", "wall");
    fakeServer({ ...routes, [wall]: [timeline(), timeline(minePhoto(reacted))] });
    openAt("/groups/g1");
    await screen.findByText("还没有照片");
    await sendBoth();
    cleanup();
    openAt("/groups/g1");
    await screen.findByText("十点吃面吗？");
    await waitFor(() => expect(bar("十点吃面吗？")).toBeTruthy());
    expect(within(bar("十点吃面吗？")).getByRole("button", { name: /🔥/ }).textContent).toBe("🔥 2");

    // 关掉 App 再打开：内存里的发出记录没了，照常按服务器读到的显示。
    cleanup();
    resetOutbox({ restore: true });
    resetGroupReactions();
    fakeServer({ ...routes, [wall]: timeline(minePhoto(reacted)) });
    openAt("/groups/g1");
    await screen.findByText("十点吃面吗？");
    await waitFor(() => expect(bar("十点吃面吗？")).toBeTruthy());
    expect(within(bar("十点吃面吗？")).getByRole("button", { name: /🔥/ }).textContent).toBe("🔥 2");
  });
});

describe("D1 表情面板（FEY-C-33 起是全部表情面板）", () => {
  it("🙂＋ 打开全部表情面板：第一行“查看回应”，本群暗号带含义，再是常用和系统表情；点了就回应并关上", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(text("m1", AQI, "今晚吃面", summary(count("😂", 1)))),
      "GET /api/groups/g1/codewords": codewords([CHOP, MOON]),
      [`POST ${MSG}`]: (body) =>
        state("message", "m1", summary(count("😂", 1), count(String(body?.emoji), 1, true, CHOP_MEANING))),
    });
    openAt("/groups/g1");
    await screen.findByText("今晚吃面");
    fireEvent.click(within(bar("今晚吃面")).getByRole("button", { name: "添加回应" }));
    const sheet = screen.getByRole("dialog", { name: "全部表情" });
    expect(
      within(sheet)
        .getByRole("link", { name: /查看回应/ })
        .getAttribute("href"),
    ).toBe("/groups/g1/reactions/message/m1");
    await within(sheet).findByText("算我一个");
    expect(within(sheet).getByText("今晚通宵")).toBeTruthy();
    expect(within(sheet).getAllByRole("button", { name: "👍" }).length).toBeGreaterThan(0);
    fireEvent.click(within(sheet).getByRole("button", { name: /算我一个/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // 暗号点了也弹含义字幕
    expect(screen.getByRole("status").textContent).toContain("算我一个");
    await waitFor(() => expect(server.calls.at(-1)).toMatchObject({ key: `POST ${MSG}`, body: { emoji: "🥢" } }));
    await waitFor(() => expect(chip(bar("今晚吃面"), /🥢/).getAttribute("aria-pressed")).toBe("true"));
  });

  it("读不到暗号时普通表情照常可用；点面板外面或按 Esc 关上，什么都不提交", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": timeline(text("m1", AQI, "今晚吃面", summary(count("😂", 1)))),
      "GET /api/groups/g1/codewords": "network",
      [`POST ${MSG}`]: state("message", "m1", summary(count("😂", 1), count("👍", 1, true))),
    });
    openAt("/groups/g1");
    await screen.findByText("今晚吃面");
    fireEvent.click(within(bar("今晚吃面")).getByRole("button", { name: "添加回应" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(bar("今晚吃面")).getByRole("button", { name: "添加回应" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);

    fireEvent.click(within(bar("今晚吃面")).getByRole("button", { name: "添加回应" }));
    const sheet = screen.getByRole("dialog", { name: "全部表情" });
    await waitFor(() => expect(server.calls.some((call) => call.key === "GET /api/groups/g1/codewords")).toBe(true));
    expect(within(sheet).queryByText("本群暗号")).toBeNull();
    fireEvent.click(within(sheet).getAllByRole("button", { name: "👍" })[0] as HTMLElement);
    await waitFor(() => expect(chip(bar("今晚吃面"), /👍/).textContent).toBe("👍 1"));
  });

  it("照片讨论页里评论、回复各自有回应条，点的是这条评论", async () => {
    const comment = {
      id: "c1",
      photoId: "p1",
      author: XIAOLU,
      text: "还按营业时间分好了组。",
      withdrawn: false,
      createdAt: T0,
      parentId: null,
      replyTo: null,
      reactions: summary(count("😂", 1)),
    };
    const item = photo(NONE);
    const server = fakeServer({
      "GET /api/groups/g1/photos/p1": {
        body: {
          photo: { ...(item.kind === "photo" ? item.photo : null), group: { id: "g1", name: "深夜食堂" } },
          threads: [{ ...comment, replies: [] }],
        },
      },
      "GET /api/me": ME,
      "POST /api/groups/g1/reactions/comment/c1": state("comment", "c1", summary(count("😂", 2, true))),
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText("还按营业时间分好了组。");
    expect(screen.getByRole("article").querySelector(".reactions")).toBeNull();
    fireEvent.click(chip(bar("还按营业时间分好了组。"), /😂/));
    await waitFor(() => expect(chip(bar("还按营业时间分好了组。"), /😂/).textContent).toBe("😂 2"));
    expect(server.calls.at(-1)?.key).toBe("POST /api/groups/g1/reactions/comment/c1");
  });
});

const ROSTER: ReactionRosterResponse = {
  target: { type: "message", id: "m1" },
  closed: false,
  removedEmojis: [],
  canManage: false,
  groups: [
    {
      ...count("🥢", 2, true, CHOP_MEANING),
      users: [
        { user: AZHE, reactedAt: T0, codeword: CHOP_MEANING, superSentAt: null },
        { user: XIAOLU, reactedAt: T0, codeword: CHOP_MEANING, superSentAt: null },
      ],
    },
    { ...count("🔥", 1), users: [{ user: AQI, reactedAt: T0, codeword: null, superSentAt: null }] },
  ],
};

describe("D4 回应名单", () => {
  it("按表情分组列出成员，暗号写出含义；可以只看某个表情；别人那行 ⋯ 举报这个回应", async () => {
    fakeServer({ "GET /api/groups/g1/reactions/message/m1": { body: ROSTER }, "GET /api/me": ME });
    openAt("/groups/g1/reactions/message/m1");
    await screen.findByText("🥢 算我一个 · 2");
    expect(heading().textContent).toBe("回应");
    expect(screen.getByText("3 人")).toBeTruthy();
    expect(screen.getByText("阿哲（我）")).toBeTruthy();
    expect(screen.getByRole("link", { name: "举报 小鹿 的回应" }).getAttribute("href")).toBe(
      `/groups/g1/report?kind=reaction&id=m1&type=message&emoji=${encodeURIComponent("🥢")}&user=u3`,
    );
    expect(screen.queryByRole("link", { name: "举报 阿哲 的回应" })).toBeNull();
    expect(screen.getByRole("button", { name: "全部 3" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "🔥 1" }));
    expect(screen.queryByText("🥢 算我一个 · 2")).toBeNull();
    expect(screen.getByText("阿琪")).toBeTruthy();
  });

  it("别人看不到“关闭回应”“移除某个表情”；作者本人在名单页顶部有这两个按钮，没人回应时也有", async () => {
    fakeServer({
      "GET /api/groups/g1/reactions/message/m1": [
        { body: ROSTER },
        { body: { ...ROSTER, canManage: true, groups: [] } },
      ],
      "GET /api/me": ME,
    });
    openAt("/groups/g1/reactions/message/m1");
    await screen.findByText("🥢 算我一个 · 2");
    expect(screen.queryByRole("button", { name: "关闭回应" })).toBeNull();
    expect(screen.queryByRole("button", { name: "移除某个表情" })).toBeNull();
    cleanup();
    openAt("/groups/g1/reactions/message/m1");
    expect(await screen.findByText("没有回应")).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭回应" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "移除某个表情" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("作者关闭回应、重新打开、移除某个表情：提交后以服务器重读的名单为准，失败原位提示", async () => {
    const mine = { ...ROSTER, canManage: true };
    const server = fakeServer({
      "GET /api/groups/g1/reactions/message/m1": [
        { body: mine },
        { body: { ...mine, closed: true, groups: [] } },
        { body: mine },
        { body: { ...mine, groups: mine.groups.slice(0, 1), removedEmojis: ["🔥"] } },
      ],
      "GET /api/me": ME,
      "PUT /api/groups/g1/reactions/message/m1/closed": [
        state("message", "m1", { closed: true, counts: [] }),
        { status: 500, body: { error: "internal", message: "出错了" } },
        state("message", "m1", summary(count("🥢", 2, true, CHOP_MEANING), count("🔥", 1))),
      ],
      "POST /api/groups/g1/reactions/message/m1/remove": state("message", "m1", summary(count("🥢", 2, true))),
    });
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    openAt("/groups/g1/reactions/message/m1");
    fireEvent.click(await screen.findByRole("button", { name: "关闭回应" }));
    expect(await screen.findByText("回应已关闭")).toBeTruthy();
    expect(server.calls.find((call) => call.key.endsWith("/closed"))?.body).toEqual({ closed: true });
    fireEvent.click(screen.getByRole("button", { name: "打开回应" }));
    expect((await screen.findByRole("alert")).textContent).toBe("出错了");
    expect(screen.getByText("回应已关闭")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打开回应" }));
    await screen.findByText("🥢 算我一个 · 2");
    expect(server.calls.filter((call) => call.key.endsWith("/closed")).at(-1)?.body).toEqual({ closed: false });

    fireEvent.click(screen.getByRole("button", { name: "移除某个表情" }));
    const sheet = screen.getByRole("dialog", { name: "移除某个表情" });
    fireEvent.click(within(sheet).getByRole("button", { name: /🔥/ }));
    // 先在确认面板里问一句（规范第 6.9 节），取消不提交，确认才移除。
    const ask = screen.getByRole("dialog", { name: "移除 🔥？" });
    fireEvent.click(within(ask).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog", { name: "移除 🔥？" })).toBeNull();
    expect(server.calls.some((call) => call.key.endsWith("/remove"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "移除某个表情" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "移除某个表情" })).getByRole("button", { name: /🔥/ }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "移除 🔥？" })).getByRole("button", { name: "移除" }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("🔥 1")).toBeNull());
    expect(server.calls.find((call) => call.key.endsWith("/remove"))?.body).toEqual({ emoji: "🔥" });
  });

  it("没有回应、作者关了回应、地址不对或看不到时只写事实", async () => {
    fakeServer({
      "GET /api/groups/g1/reactions/message/m1": { body: { ...ROSTER, groups: [] } },
      "GET /api/groups/g1/reactions/photo/p1": { body: { ...ROSTER, closed: true, groups: [] } },
      "GET /api/groups/g1/reactions/message/zzz": FORBIDDEN,
      "GET /api/me": ME,
    });
    openAt("/groups/g1/reactions/message/m1");
    expect(await screen.findByText("没有回应")).toBeTruthy();
    expect(page().querySelector(".empty .empty__icon svg")).toBeTruthy();
    cleanup();
    openAt("/groups/g1/reactions/photo/p1");
    expect(await screen.findByText("回应已关闭")).toBeTruthy();
    cleanup();
    openAt("/groups/g1/reactions/message/zzz");
    await waitFor(() => expect(page().textContent).toBe("没有这条内容"));
    cleanup();
    openAt("/groups/g1/reactions/video/v1");
    expect(page().textContent).toBe("没有这条内容");
  });
});

describe("E1、E2 本群暗号", () => {
  it("列出表情、含义、谁设的、用过几次；能改的人点进去改，满了不显示新建", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/groups/g1/codewords": [codewords([CHOP, MOON]), codewords([CHOP, MOON], { limit: 2 })],
    });
    openAt("/groups/g1/codes");
    await screen.findByText("算我一个");
    expect(screen.getByText("深夜食堂")).toBeTruthy();
    expect(screen.getByText("阿哲 设 · 用过 23 次")).toBeTruthy();
    expect(screen.getByRole("link", { name: /算我一个/ }).getAttribute("href")).toBe("/groups/g1/codes/cw1");
    expect(screen.getByRole("link", { name: "新建暗号" }).getAttribute("href")).toBe("/groups/g1/codes/new");
    cleanup();
    openAt("/groups/g1/codes");
    await screen.findByText("算我一个");
    expect(screen.queryByRole("link", { name: "新建暗号" })).toBeNull();
  });

  it("只有建群的人能改时，其他人只能看，不能点进去也不能新建；没有暗号只写事实；群不存在只显示空状态", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/groups/g1/codewords": [codewords([CHOP], { canEdit: false, editableBy: "creator" }), codewords([])],
      "GET /api/groups/zzz": FORBIDDEN,
      "GET /api/groups/zzz/codewords": FORBIDDEN,
    });
    openAt("/groups/g1/codes");
    await screen.findByText("算我一个");
    expect(screen.queryByRole("link", { name: /算我一个/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "新建暗号" })).toBeNull();
    cleanup();
    openAt("/groups/g1/codes");
    expect(await screen.findByText("没有暗号")).toBeTruthy();
    expect(page().querySelector(".empty .empty__icon svg")).toBeTruthy();
    cleanup();
    openAt("/groups/zzz/codes");
    await waitFor(() => expect(page().textContent).toBe("没有这个群"));
  });

  it("新建：点保存就提交，失败在保存按钮下方原位提示，成功回到暗号列表", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/groups/g1/codewords": codewords([CHOP]),
      "POST /api/groups/g1/codewords": [
        { status: 409, body: { error: "codeword_taken", message: "这个表情已经是本群暗号了" } },
        { status: 201, body: MOON },
      ],
    });
    openAt("/groups/g1/codes");
    fireEvent.click(await screen.findByRole("link", { name: "新建暗号" }));
    await screen.findByLabelText("表情");
    expect(heading().textContent).toBe("新建暗号");
    const save = screen.getByRole("button", { name: "保存" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "🔥" }));
    expect((screen.getByLabelText("表情") as HTMLInputElement).value).toBe("🔥");
    fireEvent.change(screen.getByLabelText("含义"), { target: { value: " 今晚通宵 " } });
    fireEvent.click(save);
    expect((await screen.findByRole("alert")).textContent).toBe("这个表情已经是本群暗号了");
    expect(window.location.pathname).toBe("/groups/g1/codes/new");
    fireEvent.change(screen.getByLabelText("表情"), { target: { value: "🌙" } });
    fireEvent.click(save);
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/codes"));
    expect(server.calls.filter((call) => call.key === "POST /api/groups/g1/codewords").at(-1)?.body).toEqual({
      emoji: "🌙",
      meaning: "今晚通宵",
      description: null,
    });
  });

  it("改了没保存就离开先问是否放弃：不放弃留在本页，放弃就离开；没改过直接离开", async () => {
    fakeServer({ "GET /api/groups/g1/codewords": codewords([CHOP]), "GET /api/groups/g1": GROUP });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    openAt("/groups/g1/codes/cw1");
    await screen.findByDisplayValue("算我一个");
    expect(heading().textContent).toBe("修改暗号");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/codes"));
    cleanup();

    openAt("/groups/g1/codes/cw1");
    fireEvent.change(await screen.findByDisplayValue("算我一个"), { target: { value: "算我俩" } });
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    expect(confirm).toHaveBeenCalledWith("放弃没保存的修改？");
    expect(window.location.pathname).toBe("/groups/g1/codes/cw1");
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/codes"));
  });

  it("改了没保存时系统返回（浏览器后退、侧滑）也先问，不放弃就留在本页", async () => {
    fakeServer({ "GET /api/groups/g1/codewords": codewords([CHOP]), "GET /api/groups/g1": GROUP });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    openAt("/groups/g1/codes");
    fireEvent.click(await screen.findByRole("link", { name: /算我一个/ }));
    fireEvent.change(await screen.findByDisplayValue("算我一个"), { target: { value: "算我俩" } });
    const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    window.history.back();
    await act(async () => popped);
    expect(confirm).toHaveBeenCalledWith("放弃没保存的修改？");
    expect(window.location.pathname).toBe("/groups/g1/codes/cw1");
    expect(screen.getByDisplayValue("算我俩")).toBeTruthy();
  });

  it("修改用 PUT，删除先确认再删；成功都回到列表、不再问是否放弃", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/groups/g1/codewords": codewords([CHOP]),
      "PUT /api/groups/g1/codewords/cw1": { body: { ...CHOP, meaning: "算我俩" } },
      "DELETE /api/groups/g1/codewords/cw1": { status: 204, body: null },
    });
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    openAt("/groups/g1/codes/cw1");
    fireEvent.change(await screen.findByDisplayValue("算我一个"), { target: { value: "算我俩" } });
    fireEvent.change(screen.getByLabelText("说明（选填）"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/codes"));
    expect(confirm).not.toHaveBeenCalled();
    expect(server.calls.find((call) => call.key === "PUT /api/groups/g1/codewords/cw1")?.body).toEqual({
      emoji: "🥢",
      meaning: "算我俩",
      description: null,
    });
    cleanup();

    openAt("/groups/g1/codes/cw1");
    fireEvent.click(await screen.findByRole("button", { name: "删除暗号" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "删除这个暗号？" })).getByRole("button", { name: "删除" }),
    );
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/codes"));
    expect(server.calls.some((call) => call.key === "DELETE /api/groups/g1/codewords/cw1")).toBe(true);
  });

  it("暗号不存在、群不存在时只显示空状态；群设置里显示暗号个数", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/groups/g1/codewords": codewords([CHOP, MOON]),
      "GET /api/groups/zzz/codewords": FORBIDDEN,
    });
    openAt("/groups/g1/codes/zzz");
    await waitFor(() => expect(page().textContent).toBe("没有这个暗号"));
    cleanup();
    openAt("/groups/zzz/codes/new");
    await waitFor(() => expect(page().textContent).toBe("没有这个群"));
    cleanup();
    openAt("/groups/g1/settings");
    await waitFor(() => expect(screen.getByRole("link", { name: /本群暗号/ }).textContent).toContain("2"));
  });
});
