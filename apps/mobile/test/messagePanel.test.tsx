import type { Codeword, GestureSettings, ReactionCount, ReactionSummary, TimelineItem } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { EMOJI_CATEGORIES, searchEmojis } from "../src/pages/emojiCatalog.js";
import { LONG_PRESS_HINT_MS } from "../src/pages/groupChat.js";
import { QUICK_EMOJI_DEFAULTS, QUICK_ROW_KEYS, quickEmojis } from "../src/pages/reactionSheet.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { resetOutbox } from "../src/state/outbox.js";
import { noteEmojiUsed } from "../src/state/recentEmojis.js";
import { GESTURE } from "../src/ui/gestures.js";
import { TAP_MAX_MS } from "../src/ui/press.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const AQI = { id: "u4", nickname: "阿琪" };
const ME: Reply = { body: AZHE };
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
const MOON: Codeword = { ...CHOP, id: "cw2", emoji: "🌙", meaning: "今晚通宵", description: null, versionId: "cv2" };
const CHOP_MEANING = { codewordId: "cw1", versionId: "cv1", meaning: "算我一个", description: "约饭时点它报名" };

function count(emoji: string, n: number, mine = false, codeword: ReactionCount["codeword"] = null): ReactionCount {
  return { emoji, count: n, mine, codeword, supers: [] };
}
const summary = (...counts: ReactionCount[]): ReactionSummary => ({ closed: false, counts });
const NONE = summary();

const GROUP: Reply = {
  body: {
    id: "g1",
    name: "周末去爬山",
    createdAt: T0,
    members: [XIAOMAN, AZHE, AQI].map((member) => ({ ...member, joinedAt: T0 })),
  },
};

function text(id: string, author: typeof AZHE, body: string, reactions: ReactionSummary = NONE): TimelineItem {
  return { kind: "text", id, groupId: "g1", author, text: body, createdAt: T0, reactions };
}

function photo(
  author: typeof AZHE,
  reactions: ReactionSummary = NONE,
  caption: string | null = "山顶日出",
): TimelineItem {
  return {
    kind: "photo",
    id: "i1",
    groupId: "g1",
    author,
    createdAt: T0,
    photo: {
      id: "p1",
      groupId: "g1",
      author,
      caption,
      createdAt: T0,
      full: { width: 2560, height: 1920 },
      thumb: { width: 480, height: 360 },
      images: [{ id: "p1", full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
      commentCount: 2,
      reactions,
    },
  };
}

const timeline = (...items: TimelineItem[]): Reply => ({ body: { items, hasMore: false } });
const codewords = (list: Codeword[]): Reply => ({
  body: { codewords: list, limit: 6, editableBy: "member", canEdit: true },
});
const gestures = (change: Partial<GestureSettings> = {}): GestureSettings => ({
  quickReaction: null,
  longPressHint: { shown: 2, limit: 2, used: false, show: false },
  ...change,
});
const state = (type: string, id: string, reactions: ReactionSummary): Reply => ({
  body: { target: { type, id }, reactions },
});
const roster = (people: number, emoji = "😂", mine = false): Reply => ({
  body: {
    target: { type: "message", id: "m1" },
    closed: false,
    removedEmojis: [],
    canManage: false,
    groups: people
      ? [
          {
            ...count(emoji, people, mine),
            users: Array.from({ length: people }, (_, index) => ({
              user: { id: `x${index}`, nickname: `人${index}` },
              reactedAt: T0,
              codeword: null,
              superSentAt: null,
            })),
          },
        ]
      : [],
  },
});

const MSG = "/api/groups/g1/reactions/message/m1";
const PHOTO = "/api/groups/g1/reactions/photo/p1";
const GESTURES = "/api/groups/g1/gestures";

/** 进群聊天页常用的接口；routes 里的同名项覆盖它。 */
function serve(items: TimelineItem[], routes: Parameters<typeof fakeServer>[0] = {}) {
  return fakeServer({
    "GET /api/groups/g1": GROUP,
    "GET /api/me": ME,
    "GET /api/groups/g1/messages": timeline(...items),
    "GET /api/groups/g1/codewords": codewords([CHOP, MOON]),
    [`GET ${GESTURES}`]: { body: gestures() },
    [`GET ${MSG}`]: roster(0),
    [`GET ${PHOTO}`]: roster(0),
    ...routes,
  });
}

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => window.setTimeout(resolve, ms)));
const bubble = (body: string) => screen.getByText(body).closest(".message__body, .card__link") as HTMLElement;
const row = (body: string) => screen.getByText(body).closest(".message, .card") as HTMLElement;
const bar = (body: string) => row(body).querySelector(".reactions") as HTMLElement;
const panel = () => screen.getByRole("dialog");
const actionTitles = () =>
  within(panel())
    .getAllByRole("listitem")
    .map((item) => item.textContent);

let pointer = 1;

function press(element: HTMLElement, at = { x: 50, y: 50 }) {
  pointer += 1;
  fireEvent.pointerDown(element, { pointerId: pointer, pointerType: "touch", clientX: at.x, clientY: at.y, button: 0 });
  return pointer;
}

function release(element: HTMLElement, id: number, at = { x: 50, y: 50 }) {
  fireEvent.pointerUp(element, { pointerId: id, pointerType: "touch", clientX: at.x, clientY: at.y, button: 0 });
}

/** 手指按住到出面板再松开（松手时浏览器补发的 click 由面板吞掉）。 */
async function holdAndRelease(element: HTMLElement) {
  const id = press(element);
  await wait(GESTURE.longPressMs + 30);
  release(element, id);
}

/** 长按出面板，之后的点按是用户新按下的一下（先有 pointerdown）。 */
async function longPress(element: HTMLElement) {
  await holdAndRelease(element);
  fireEvent.pointerDown(document.body);
}

function tap(element: HTMLElement, at = { x: 50, y: 50 }) {
  release(element, press(element, at), at);
}

function doubleTap(element: HTMLElement) {
  tap(element);
  tap(element, { x: 60, y: 55 });
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetOutbox();
  resetGroupReactions();
});

afterEach(async () => {
  cleanup();
  // 关面板时会退掉它在历史记录里垫的那一条（下一轮事件循环）；等它退完再开始下一个用例。
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("快捷表情、表情目录（纯函数）", () => {
  it("长按卡片第一行：最近用过的在前，再用默认的补，不重复；本群第一个暗号单独一格（常用 6 个），没有暗号时常用 7 个", () => {
    expect(QUICK_ROW_KEYS).toBe(8);
    expect(quickEmojis(["🥢", "🌙"], ["👍", "🍜", "🥢"])).toEqual({
      common: ["👍", "🍜", "❤️", "😂", "🔥", "😮"],
      codeword: "🥢",
    });
    expect(quickEmojis([], [])).toEqual({ common: [...QUICK_EMOJI_DEFAULTS], codeword: null });
    expect(QUICK_EMOJI_DEFAULTS).toHaveLength(7);
  });

  it("系统表情 8 类，每个都是后端收的单个 RGI Emoji、不重复；按中文名、关键词和暗号含义搜", () => {
    expect(EMOJI_CATEGORIES.map((category) => category.name)).toEqual([
      "笑脸与情感",
      "手势与人物",
      "动物与自然",
      "食物与饮料",
      "活动",
      "旅行与地点",
      "物品",
      "符号",
    ]);
    const all = EMOJI_CATEGORIES.flatMap((category) => category.emojis);
    // 编译目标是 ES2023，不认 v 标志的正则字面量，和后端一样用构造函数。
    // biome-ignore lint/complexity/useRegexLiterals: 见上
    const rgi = new RegExp("^\\p{RGI_Emoji}$", "v");
    for (const emoji of all) expect(rgi.test(emoji), emoji).toBe(true);
    expect(new Set(all).size).toBe(all.length);
    expect(searchEmojis("笑")).toContain("😂");
    expect(searchEmojis("吃面")).toEqual(["🍜"]);
    expect(searchEmojis("算我", new Map([["🥢", ["算我一个"]]]))).toEqual(["🥢"]);
    expect(searchEmojis("火星人")).toEqual([]);
    expect(searchEmojis("  ")).toEqual([]);
  });
});

describe("长按消息：浮起，贴着消息弹出操作卡片（FEY-C-29 v1.2 第 2 节，规范第 6.9 节）", () => {
  it("长按别人的文字：这一条浮在白纱上，卡片第一行 6 个常用表情、本群暗号、＋全部表情，下面回复、复制文字，举报单独一块", async () => {
    noteEmojiUsed("🍜");
    serve([text("m1", AQI, "我十点半才下班")]);
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await waitFor(() => expect(row("我十点半才下班")).toBeTruthy());
    await longPress(bubble("我十点半才下班"));
    expect(panel().getAttribute("aria-label")).toBe("操作");
    expect(row("我十点半才下班").hasAttribute("data-focused")).toBe(true);
    const keys = Array.from(panel().querySelectorAll(".emoji-key")).map(
      (key) => key.getAttribute("aria-label") ?? key.textContent,
    );
    expect(keys).toEqual(["🍜", "❤️", "😂", "🔥", "👍", "😮", "🥢 算我一个", "全部表情"]);
    expect(panel().querySelector(".emoji-key[data-accent]")?.textContent).toBe("🥢");
    // 双击用的表情不在卡片里写，改到全部表情面板
    expect(within(panel()).queryByText(/双击/)).toBeNull();
    expect(actionTitles()).toEqual(["回复", "复制文字", "举报"]);
    expect(panel().querySelector(".press-card__danger")?.textContent).toBe("举报");
    expect(document.querySelector(".press-veil")).not.toBeNull();
    expect(within(panel()).queryByText("转发")).toBeNull();
  });

  it("长按自己的文字：回复、写进朋友主页、复制文字 ｜ 管理回应 ｜ 撤回；管理回应进名单页，返回直接回到群聊", async () => {
    serve([text("m1", AZHE, "那我先去占位置")], {
      "GET /api/groups/g1/reactions/message/m1": roster(0),
    });
    openAt("/chats");
    window.history.pushState({ idx: 1 }, "", "/groups/g1");
    cleanup();
    openAt("/groups/g1");
    await screen.findByText("那我先去占位置");
    await longPress(bubble("那我先去占位置"));
    expect(actionTitles()).toEqual(["回复", "写进朋友主页", "复制文字", "管理回应", "撤回"]);
    // 撤回和举报一样单独一块
    expect(within(panel()).getAllByRole("list")).toHaveLength(2);
    expect(panel().querySelector(".press-card__danger")?.textContent).toBe("撤回");
    fireEvent.click(within(panel()).getByRole("button", { name: "管理回应" }));
    expect(window.location.pathname).toBe("/groups/g1/reactions/message/m1");
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByText("没有回应");
  });

  it("长按别人的照片：回复、复制文字（配文）｜ 保存图片 ｜ 举报；自己的照片多写进朋友主页、管理回应、撤回", async () => {
    serve([photo(AQI)]);
    openAt("/groups/g1");
    await screen.findByText("山顶日出");
    // 聊天模式里别人的照片是靠左的气泡，带名字（FEY-C-58）
    expect(row("山顶日出").hasAttribute("data-mine")).toBe(false);
    expect(row("山顶日出").querySelector(".message__author")).not.toBeNull();
    await longPress(bubble("山顶日出"));
    expect(actionTitles()).toEqual(["回复", "复制文字", "保存图片", "举报"]);
    fireEvent.click(within(panel()).getByRole("button", { name: "举报" }));
    expect(`${window.location.pathname}${window.location.search}`).toBe("/groups/g1/report?kind=photo&id=p1");
    cleanup();

    resetGroupReactions();
    serve([photo(AZHE, NONE, null)]);
    openAt("/groups/g1");
    await screen.findByRole("article");
    // 聊天模式里照片是气泡（FEY-C-58）：长按照片气泡
    expect(screen.getByRole("article").hasAttribute("data-mine")).toBe(true);
    await longPress(screen.getByRole("article").querySelector(".message__photo") as HTMLElement);
    // 没有配文时没有“复制文字”
    expect(actionTitles()).toEqual(["回复", "写进朋友主页", "保存图片", "管理回应", "撤回"]);
    fireEvent.click(within(panel()).getByRole("button", { name: "写进朋友主页" }));
    expect(`${window.location.pathname}${window.location.search}`).toBe("/groups/g1/contribute?photo=p1");
  });

  it("点快捷表情就回应并关上面板，记下“用长按回应过”；我回应过的高亮，再点是撤回", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班", summary(count("👍", 1, true)))], {
      [`GET ${MSG}`]: roster(1, "👍", true),
      [`POST ${MSG}`]: state("message", "m1", summary(count("👍", 1, true), count("🥢", 1, true, CHOP_MEANING))),
      [`POST ${MSG}/withdraw`]: state("message", "m1", NONE),
      [`POST ${GESTURES}/long-press-hint`]: {
        body: gestures({ longPressHint: { ...gestures().longPressHint, used: true } }),
      },
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await longPress(bubble("我十点半才下班"));
    expect(within(panel()).getByRole("button", { name: "👍" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(panel()).getByRole("button", { name: /算我一个/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${MSG}`)).toBe(true));
    expect(server.calls.find((call) => call.key === `POST ${MSG}`)?.body).toEqual({ emoji: "🥢" });
    expect(server.calls.find((call) => call.key === `POST ${GESTURES}/long-press-hint`)?.body).toEqual({
      event: "used",
    });
    await waitFor(() => expect(within(bar("我十点半才下班")).getByRole("button", { name: /🥢/ })).toBeTruthy());

    await longPress(bubble("我十点半才下班"));
    fireEvent.click(within(panel()).getByRole("button", { name: "👍" }));
    await waitFor(() =>
      expect(server.calls.at(-1)).toMatchObject({ key: `POST ${MSG}/withdraw`, body: { emoji: "👍" } }),
    );
  });

  it("点面板外面、按 Esc、按返回都关上，什么都不提交；按住不到 0.45 秒松手不出面板", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班")]);
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    const id = press(bubble("我十点半才下班"));
    await wait(300);
    release(bubble("我十点半才下班"), id);
    await wait(GESTURE.longPressMs);
    expect(screen.queryByRole("dialog")).toBeNull();

    await longPress(bubble("我十点半才下班"));
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row("我十点半才下班").hasAttribute("data-focused")).toBe(false);

    await longPress(bubble("我十点半才下班"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    await longPress(bubble("我十点半才下班"));
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe("/groups/g1");
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
  });

  it("长按松手时浏览器补发的 click 落在遮罩或操作项上，不关面板、不执行操作；之后正常点外面才关", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    serve([text("m1", AQI, "我十点半才下班")]);
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await holdAndRelease(bubble("我十点半才下班"));
    // 手指松开处补发的 click：先落到遮罩上，再落到操作项上
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "操作" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await holdAndRelease(bubble("我十点半才下班"));
    fireEvent.click(within(panel()).getByRole("button", { name: "复制文字" }));
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "操作" })).toBeTruthy();
    // 之后用户自己点：按下再抬起
    fireEvent.pointerDown(within(panel()).getByRole("button", { name: "复制文字" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "复制文字" }));
    expect(writeText).toHaveBeenCalledWith("我十点半才下班");
    await holdAndRelease(bubble("我十点半才下班"));
    await wait(GESTURE.swallowClickMs + 20);
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("按住时移动超过 10 像素就取消，不出面板", async () => {
    serve([text("m1", AQI, "我十点半才下班")]);
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    const id = press(bubble("我十点半才下班"));
    fireEvent.pointerMove(bubble("我十点半才下班"), { pointerId: id, clientX: 50, clientY: 70 });
    await wait(GESTURE.longPressMs + 30);
    release(bubble("我十点半才下班"), id);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("发送中、没发出去的消息长按只有“复制文字”，没有表情行；复制后底部轻提示“已复制”", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    serve([], { "POST /api/groups/g1/messages": "network" });
    openAt("/groups/g1");
    await screen.findByText("没有消息");
    fireEvent.change(screen.getByLabelText("发消息"), { target: { value: "到山脚了" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await screen.findByText(/没发出去|网络/);
    await longPress(bubble("到山脚了"));
    expect(actionTitles()).toEqual(["复制文字"]);
    expect(within(panel()).queryByText("全部表情")).toBeNull();
    fireEvent.click(within(panel()).getByRole("button", { name: "复制文字" }));
    expect(writeText).toHaveBeenCalledWith("到山脚了");
    const toast = await screen.findByRole("status");
    expect(toast.textContent).toBe("已复制");
    // 画面上看得见的轻提示，不是只给读屏的暗号字幕
    expect(toast.className).toBe("toast");
  });

  it("复制失败时提示条用出错样式（浅红底、ⓘ），不显示成功的 ✓（FEY-C-73）", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    serve([], { "POST /api/groups/g1/messages": "network" });
    openAt("/groups/g1");
    await screen.findByText("没有消息");
    fireEvent.change(screen.getByLabelText("发消息"), { target: { value: "到山脚了" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await screen.findByText(/没发出去|网络/);
    await longPress(bubble("到山脚了"));
    fireEvent.click(within(panel()).getByRole("button", { name: "复制文字" }));
    const toast = await screen.findByText("没复制成功");
    const bar = toast.closest(".toast") as HTMLElement;
    expect(bar.getAttribute("data-tone")).toBe("error");
    expect(bar.getAttribute("role")).toBe("alert");
  });
});

describe("双击消息：快速回应（第 4 节）", () => {
  it("双击用本群第一个暗号回应，回应条上弹一下；已经回应过时只弹一下，不撤回", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班")], {
      [`POST ${MSG}`]: state("message", "m1", summary(count("🥢", 1, true, CHOP_MEANING))),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await waitFor(() => expect(server.calls.some((call) => call.key === "GET /api/groups/g1/codewords")).toBe(true));
    await wait(0);
    doubleTap(bubble("我十点半才下班"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(server.calls.find((call) => call.key === `POST ${MSG}`)?.body).toEqual({ emoji: "🥢" }));
    await waitFor(() => expect(within(bar("我十点半才下班")).getByRole("button", { name: /🥢 1/ })).toBeTruthy());
    expect(bar("我十点半才下班").querySelector(".chip__burst")?.textContent).toBe("🥢");
    doubleTap(bubble("我十点半才下班"));
    await wait(50);
    expect(server.calls.filter((call) => call.key.startsWith("POST"))).toHaveLength(1);
  });

  it("双击回应没点上：原位“没点上 重试”，不弹暗号含义字幕", async () => {
    serve([text("m1", AQI, "我十点半才下班")], { [`POST ${MSG}`]: "network" });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await waitFor(() => expect(screen.queryByText("我十点半才下班")).toBeTruthy());
    await wait(20);
    doubleTap(bubble("我十点半才下班"));
    expect((await within(row("我十点半才下班")).findByRole("alert")).textContent).toBe("⚠ 没点上");
    expect(screen.queryByText(/约饭时点它报名/)).toBeNull();
  });

  it("本群没有暗号时双击用 ❤️；我选过的双击表情优先；两下隔太久不算双击", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班")], {
      "GET /api/groups/g1/codewords": codewords([]),
      [`POST ${MSG}`]: (body) => state("message", "m1", summary(count(String(body?.emoji), 1, true))),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await waitFor(() => expect(server.calls.some((call) => call.key === `GET ${GESTURES}`)).toBe(true));
    await wait(0);
    tap(bubble("我十点半才下班"));
    await wait(GESTURE.doubleTapGapMs + 40);
    tap(bubble("我十点半才下班"));
    await wait(GESTURE.doubleTapGapMs + 40);
    expect(server.calls.some((call) => call.key === `POST ${MSG}`)).toBe(false);
    doubleTap(bubble("我十点半才下班"));
    await waitFor(() => expect(server.calls.find((call) => call.key === `POST ${MSG}`)?.body).toEqual({ emoji: "❤️" }));
    cleanup();

    resetGroupReactions();
    const again = serve([text("m1", AQI, "我十点半才下班")], {
      [`GET ${GESTURES}`]: { body: gestures({ quickReaction: "🔥" }) },
      [`POST ${MSG}`]: state("message", "m1", summary(count("🔥", 1, true))),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await waitFor(() => expect(again.calls.some((call) => call.key === `GET ${GESTURES}`)).toBe(true));
    await wait(0);
    doubleTap(bubble("我十点半才下班"));
    await waitFor(() => expect(again.calls.find((call) => call.key === `POST ${MSG}`)?.body).toEqual({ emoji: "🔥" }));
  });

  it("单击照片等 0.28 秒确认不是双击再进讨论页；双击照片只回应、不进讨论页", async () => {
    const server = serve([photo(AQI)], {
      [`POST ${PHOTO}`]: state("photo", "p1", summary(count("🥢", 1, true, CHOP_MEANING))),
      "GET /api/groups/g1/photos/p1": "network",
    });
    openAt("/groups/g1");
    await screen.findByText("山顶日出");
    await wait(0);
    doubleTap(bubble("山顶日出"));
    await wait(GESTURE.doubleTapGapMs + 40);
    expect(window.location.pathname).toBe("/groups/g1");
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${PHOTO}`)).toBe(true));
    tap(bubble("山顶日出"));
    expect(window.location.pathname).toBe("/groups/g1");
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/photos/p1"));
  });

  it("全部表情面板里“双击用的表情”选了就保存、立即生效，回到全部表情面板；没改成时那一行原位“⚠ 没改成 原表情 重试”", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班")], {
      [`PUT ${GESTURES}/quick-reaction`]: [
        { body: gestures({ quickReaction: "🔥" }) },
        { status: 500, body: { error: "internal", message: "出错了" } },
        { body: gestures({ quickReaction: "🍜" }) },
      ],
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await longPress(bubble("我十点半才下班"));
    fireEvent.click(within(panel()).getByRole("button", { name: "全部表情" }));
    const quickRow = () => within(panel()).getByRole("button", { name: /双击用的表情/ });
    expect(quickRow().textContent).toContain("🥢");
    fireEvent.click(quickRow());
    expect(panel().getAttribute("aria-label")).toBe("双击用的表情");
    expect(within(panel()).getByText(/双击用的表情/).textContent).toContain("🥢");
    fireEvent.click(within(panel()).getAllByRole("button", { name: "🔥" })[0] as HTMLElement);
    expect(panel().getAttribute("aria-label")).toBe("全部表情");
    expect(quickRow().textContent).toContain("🔥");
    await waitFor(() => expect(server.calls.at(-1)).toMatchObject({ body: { emoji: "🔥" } }));

    fireEvent.click(quickRow());
    fireEvent.change(within(panel()).getByRole("searchbox", { name: "搜索表情" }), { target: { value: "吃面" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "🍜" }));
    expect((await within(panel()).findByRole("alert")).textContent).toBe("⚠ 没改成 🔥");
    fireEvent.click(within(panel()).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(quickRow().textContent).toContain("🍜"));
    expect(server.calls.filter((call) => call.key === `PUT ${GESTURES}/quick-reaction`)).toHaveLength(3);
  });
});

describe("全部表情面板（第 3 节）", () => {
  it("点 🙂＋ 打开：回应人数和查看回应、搜索、常用、本群暗号、8 类系统表情和分类栏；点了就回应并关上", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班", summary(count("😂", 3)))], {
      [`GET ${MSG}`]: roster(3),
      [`POST ${MSG}`]: state("message", "m1", summary(count("😂", 3), count("🍺", 1, true))),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    fireEvent.click(within(bar("我十点半才下班")).getByRole("button", { name: "添加回应" }));
    expect(panel().getAttribute("aria-label")).toBe("全部表情");
    expect(row("我十点半才下班").hasAttribute("data-focused")).toBe(true);
    const link = await within(panel()).findByRole("link", { name: /回应 · 3 人/ });
    expect(link.getAttribute("href")).toBe("/groups/g1/reactions/message/m1");
    for (const title of ["常用", "本群暗号", ...EMOJI_CATEGORIES.map((category) => category.name)])
      expect(within(panel()).getByRole("heading", { name: title })).toBeTruthy();
    expect(within(panel()).getByRole("button", { name: /算我一个/ })).toBeTruthy();
    const tabs = within(within(panel()).getByRole("navigation", { name: "表情分类" })).getAllByRole("button");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["🕘", "🥢", ...EMOJI_CATEGORIES.map((c) => c.icon)]);
    expect(tabs[0]?.getAttribute("aria-current")).toBe("true");
    fireEvent.click(tabs[5] as HTMLElement);
    expect(tabs[5]?.getAttribute("aria-current")).toBe("true");

    // 搜索：名单行收起；搜不到写“没有找到”；清空后回来
    const search = within(panel()).getByRole("searchbox", { name: "搜索表情" });
    fireEvent.focus(search);
    expect(within(panel()).queryByRole("link", { name: /回应 · 3 人/ })).toBeNull();
    fireEvent.change(search, { target: { value: "火星人" } });
    expect(within(panel()).getByText("没有找到")).toBeTruthy();
    fireEvent.change(search, { target: { value: "啤酒" } });
    expect(within(panel()).getByRole("heading", { name: "搜索结果" })).toBeTruthy();
    fireEvent.click(within(panel()).getByRole("button", { name: "🍺" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(server.calls.at(-1)).toMatchObject({ key: `POST ${MSG}`, body: { emoji: "🍺" } }));
    // 从 🙂＋ 点的不算长按回应
    expect(server.calls.some((call) => call.key === `POST ${GESTURES}/long-press-hint`)).toBe(false);
  });

  it("从长按面板点“全部表情”直接换成全部表情面板，那一条保持高亮；本群没有暗号时没有这一节和这一格", async () => {
    serve([text("m1", AQI, "我十点半才下班")], { "GET /api/groups/g1/codewords": codewords([]) });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await longPress(bubble("我十点半才下班"));
    fireEvent.click(within(panel()).getByRole("button", { name: /全部表情/ }));
    expect(panel().getAttribute("aria-label")).toBe("全部表情");
    expect(row("我十点半才下班").hasAttribute("data-focused")).toBe(true);
    expect(within(panel()).queryByRole("heading", { name: "本群暗号" })).toBeNull();
    // 这条还没有回应：没有名单行
    expect(within(panel()).queryByRole("link", { name: /回应/ })).toBeNull();
    const tabs = within(within(panel()).getByRole("navigation", { name: "表情分类" })).getAllByRole("button");
    expect(tabs).toHaveLength(9);
  });
});

describe("回应条上的表情（第 5 节）", () => {
  it("按住超过 0.22 秒松手不算点（留给超级回应），短按照常跟上", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班", summary(count("😂", 2)))], {
      [`POST ${MSG}`]: state("message", "m1", summary(count("😂", 3, true))),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    const chip = within(bar("我十点半才下班")).getByRole("button", { name: /😂/ });
    fireEvent.pointerDown(chip, { pointerId: 9, pointerType: "touch" });
    await wait(TAP_MAX_MS + 40);
    fireEvent.pointerUp(chip, { pointerId: 9, pointerType: "touch" });
    fireEvent.click(chip);
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
    fireEvent.pointerDown(chip, { pointerId: 10, pointerType: "touch" });
    fireEvent.pointerUp(chip, { pointerId: 10, pointerType: "touch" });
    fireEvent.click(chip);
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${MSG}`)).toBe(true));
    // 回应条上的表情不出长按面板
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("回复（第 2.3 节）", () => {
  it("回复文字消息：输入条上方“回复 某人：原话”，发出去提到原作者", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班")], {
      "POST /api/groups/g1/messages": (body) => ({ body: text("m9", AZHE, String(body?.text)) }),
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await longPress(bubble("我十点半才下班"));
    fireEvent.click(within(panel()).getByRole("button", { name: "回复" }));
    expect(screen.getByText("回复 阿琪：我十点半才下班")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("发消息"), { target: { value: "那我等你" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(server.calls.find((call) => call.key === "POST /api/groups/g1/messages")?.body).toMatchObject({
        text: "@阿琪 那我等你",
        mentions: ["u4"],
      }),
    );
    expect(screen.queryByText("回复 阿琪：我十点半才下班")).toBeNull();
  });

  it("回复照片：输入条带“回复 某人：[照片] 配文”，发出去是这张照片的评论，卡片上的评论数加一", async () => {
    const server = serve([photo(AQI)], {
      "POST /api/groups/g1/photos/p1/comments": (body) => ({
        body: {
          id: "c9",
          photoId: "p1",
          author: AZHE,
          text: String(body?.text),
          withdrawn: false,
          createdAt: T0,
          parentId: null,
          replyTo: null,
          reactions: NONE,
        },
      }),
    });
    openAt("/groups/g1");
    await screen.findByText("山顶日出");
    expect(screen.getByRole("link", { name: "2 条评论" })).toBeTruthy();
    await longPress(bubble("山顶日出"));
    fireEvent.click(within(panel()).getByRole("button", { name: "回复" }));
    expect(screen.getByText("回复 阿琪：[照片] 山顶日出")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("发消息"), { target: { value: "好美" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(server.calls.find((call) => call.key === "POST /api/groups/g1/photos/p1/comments")?.body).toMatchObject({
        text: "好美",
      }),
    );
    // 刚发出去的那条马上成为评论行里最新的一条（FEY-C-93）。
    await waitFor(() =>
      expect(document.querySelector(".card__comments")?.getAttribute("aria-label")).toBe("3 条评论，最新 阿哲：好美"),
    );
    expect(server.calls.some((call) => call.key === "POST /api/groups/g1/messages")).toBe(false);
  });
});

describe("新人提示“长按消息可以回应”（第 6 节）", () => {
  const hint = (change: Partial<GestureSettings["longPressHint"]>) =>
    gestures({ longPressHint: { shown: 0, limit: 2, used: false, show: true, ...change } });

  it("服务器说要提示时，在最下面那条别人发的消息上方出现一次并记下；点任意处消失", async () => {
    const server = serve([text("m1", AQI, "我十点半才下班"), text("m2", AZHE, "我也是")], {
      [`GET ${GESTURES}`]: { body: hint({}) },
      [`POST ${GESTURES}/long-press-hint`]: { body: hint({ shown: 1 }) },
    });
    openAt("/groups/g1");
    const bubbleHint = await screen.findByText("长按消息可以回应");
    // 紧挨在那条消息前面
    expect(bubbleHint.nextElementSibling).toBe(row("我十点半才下班"));
    expect(server.calls.filter((call) => call.key === `POST ${GESTURES}/long-press-hint`)).toEqual([
      expect.objectContaining({ body: { event: "shown" } }),
    ]);
    fireEvent.pointerDown(document.body);
    // 先淡出、占着位置（双击的第二下不会因为消息挪位置点空），过一会儿再收起
    expect(bubbleHint.hasAttribute("data-leaving")).toBe(true);
    expect(bubbleHint.nextElementSibling).toBe(row("我十点半才下班"));
    await waitFor(() => expect(screen.queryByText("长按消息可以回应")).toBeNull());
  });

  it(`过 ${LONG_PRESS_HINT_MS / 1000} 秒自己消失；不用提示、或本群还没有别人的消息时不出现也不计数`, async () => {
    const timers = vi.spyOn(window, "setTimeout");
    serve([text("m1", AQI, "我十点半才下班")], {
      [`GET ${GESTURES}`]: { body: hint({}) },
      [`POST ${GESTURES}/long-press-hint`]: { body: hint({ shown: 1 }) },
    });
    openAt("/groups/g1");
    await screen.findByText("长按消息可以回应");
    const hide = timers.mock.calls.find(([, delay]) => delay === LONG_PRESS_HINT_MS)?.[0];
    timers.mockRestore();
    act(() => (hide as () => void)());
    await waitFor(() => expect(screen.queryByText("长按消息可以回应")).toBeNull());
    cleanup();

    resetGroupReactions();
    const used = serve([text("m1", AQI, "我十点半才下班")], {
      [`GET ${GESTURES}`]: { body: hint({ used: true, show: false }) },
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班");
    await waitFor(() => expect(used.calls.some((call) => call.key === `GET ${GESTURES}`)).toBe(true));
    await wait(10);
    expect(screen.queryByText("长按消息可以回应")).toBeNull();
    cleanup();

    resetGroupReactions();
    const alone = serve([text("m2", AZHE, "我先到了")], { [`GET ${GESTURES}`]: { body: hint({}) } });
    openAt("/groups/g1");
    await screen.findByText("我先到了");
    await waitFor(() => expect(alone.calls.some((call) => call.key === `GET ${GESTURES}`)).toBe(true));
    await wait(10);
    expect(screen.queryByText("长按消息可以回应")).toBeNull();
    expect(alone.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
  });
});
