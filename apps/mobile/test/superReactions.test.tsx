import type { ReactionCount, ReactionSummary, SuperReactionQuota, TimelineItem } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import {
  currentQuota,
  flushSuperSeen,
  isSuperSeen,
  markSuperSeen,
  resetSuperReactionState,
  SEEN_RETRY_MS,
  SUPER_SEEN_LIMIT,
  syncSuperSeen,
  takeReplay,
} from "../src/state/superReactions.js";
import { CHARGE_MS, SLIDE_CANCEL_PX, TAP_MAX_MS } from "../src/ui/press.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const AZHE = { id: "u2", nickname: "阿哲" };
const AQI = { id: "u4", nickname: "阿琪" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const ME: Reply = { body: AZHE };
const T0 = "2026-12-20T13:10:00.000Z";
const MSG = "/api/groups/g1/reactions/message/m1";
const QUOTA_PATH = "GET /api/me/super-reactions";

const GROUP: Reply = {
  body: { id: "g1", name: "深夜食堂", createdAt: T0, members: [AZHE, AQI].map((m) => ({ ...m, joinedAt: T0 })) },
};

function count(emoji: string, n: number, mine = false, supers: ReactionCount["supers"] = []): ReactionCount {
  return { emoji, count: n, mine, codeword: null, supers };
}
const summary = (...counts: ReactionCount[]): ReactionSummary => ({ closed: false, counts });
const quota = (remaining: number): SuperReactionQuota => ({
  limit: 5,
  used: 5 - remaining,
  remaining,
  day: "2026-12-20",
  resetsAt: "2099-01-01T00:00:00.000Z",
});
/** 后端关了次数限制（默认，FEY-C-85）：只记已用几次。 */
const unlimited = (used: number): SuperReactionQuota => ({
  limit: null,
  used,
  remaining: null,
  day: "2026-12-20",
  resetsAt: "2099-01-01T00:00:00.000Z",
});

function text(id: string, author: typeof AZHE, body: string, reactions: ReactionSummary): TimelineItem {
  return { kind: "text", id, groupId: "g1", author, text: body, createdAt: T0, reactions };
}
const timeline = (...items: TimelineItem[]): Reply => ({ body: { items, hasMore: false } });

function openChat(routes: Record<string, Reply | Reply[]>) {
  const server = fakeServer({
    "GET /api/groups/g1": GROUP,
    "GET /api/me": ME,
    "GET /api/groups/g1/messages": timeline(text("m1", AQI, "我十点半才下班", summary(count("😂", 2)))),
    ...routes,
  });
  window.history.replaceState(null, "", "/groups/g1");
  render(<App />);
  return server;
}

const bar = () => screen.getByText("我十点半才下班").closest(".message")?.querySelector(".reactions") as HTMLElement;
const laugh = () => within(bar()).getByRole("button", { name: /😂/ });

/** 按下、按住 held 毫秒、松手；松手后浏览器补发的 click 也发一次。 */
function press(element: HTMLElement, held: number, { slide = 0 } = {}) {
  fireEvent.pointerDown(element, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
  act(() => {
    vi.advanceTimersByTime(held);
  });
  if (slide) fireEvent.pointerMove(window, { pointerId: 1, clientX: 10 + slide, clientY: 10 });
  fireEvent.pointerUp(window, { pointerId: 1 });
  fireEvent.click(element);
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetSuperReactionState();
});

afterEach(() => {
  cleanup();
  resetSuperReactionState();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("长按回应条上的表情发超级回应（FEY-C-26）", () => {
  it("按住蓄满后松手：发超级回应，先按点上了显示，次数以服务器为准；不会再当成点按", async () => {
    const server = openChat({
      [QUOTA_PATH]: { body: quota(4) },
      [`POST ${MSG}/super`]: {
        status: 201,
        body: {
          target: { type: "message", id: "m1" },
          reactions: summary(count("😂", 3, true, [{ id: "s9", user: AZHE, sentAt: T0, seen: true }])),
          quota: quota(3),
        },
      },
    });
    await screen.findByText("我十点半才下班");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    press(laugh(), TAP_MAX_MS + CHARGE_MS + 50);
    expect(laugh().textContent).toBe("😂 3");
    expect(laugh().getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${MSG}/super`)).toBe(true));
    expect(server.calls.find((call) => call.key === `POST ${MSG}/super`)?.body).toEqual({ emoji: "😂" });
    // 补发的 click 被拦下，没有提交普通回应或撤回
    expect(server.calls.some((call) => call.key === `POST ${MSG}` || call.key === `POST ${MSG}/withdraw`)).toBe(false);
    await waitFor(() => expect(laugh().textContent).toBe("😂 3"));
  });

  it("不限次数：已经发过很多次也照常蓄力发出，本地不扣次数（FEY-C-85）", async () => {
    const server = openChat({
      [QUOTA_PATH]: { body: unlimited(40) },
      [`POST ${MSG}/super`]: {
        status: 201,
        body: {
          target: { type: "message", id: "m1" },
          reactions: summary(count("😂", 3, true, [{ id: "s9", user: AZHE, sentAt: T0, seen: true }])),
          quota: unlimited(41),
        },
      },
    });
    await screen.findByText("我十点半才下班");
    fireEvent.pointerDown(laugh(), { pointerId: 1, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    await waitFor(() => expect(currentQuota()).toEqual(unlimited(40)));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    press(laugh(), TAP_MAX_MS + CHARGE_MS + 50);
    expect(currentQuota()).toEqual(unlimited(40));
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${MSG}/super`)).toBe(true));
    await waitFor(() => expect(currentQuota()).toEqual(unlimited(41)));
    expect(laugh().textContent).toBe("😂 3");
  });

  it("没蓄满就松手、手指滑出按钮：都取消，不提交、不算点按", async () => {
    const server = openChat({ [QUOTA_PATH]: { body: quota(4) } });
    await screen.findByText("我十点半才下班");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    press(laugh(), TAP_MAX_MS + CHARGE_MS / 2);
    press(laugh(), TAP_MAX_MS + CHARGE_MS + 50, { slide: 200 + SLIDE_CANCEL_PX });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
    expect(laugh().textContent).toBe("😂 2");
  });

  it("今天用完了：长按不蓄力、不提交", async () => {
    const server = openChat({ [QUOTA_PATH]: { body: quota(0) } });
    await screen.findByText("我十点半才下班");
    // 手指一按下就去读次数；先按一下松开（不算点按），等次数读回来。
    fireEvent.pointerDown(laugh(), { pointerId: 1, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    await waitFor(() => expect(server.calls.some((call) => call.key === QUOTA_PATH)).toBe(true));
    await act(async () => {
      await Promise.resolve();
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    press(laugh(), TAP_MAX_MS + CHARGE_MS + 50);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(server.calls.some((call) => call.key === `POST ${MSG}/super`)).toBe(false);
  });

  it("按下时次数还没读回来、松手前才读到今天用完了：不发出，也不当成点按（FEY-C-50）", async () => {
    const server = openChat({ [QUOTA_PATH]: { body: quota(0) } });
    await screen.findByText("我十点半才下班");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.pointerDown(laugh(), { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    // 到了蓄力的时刻次数还没读回来：照常蓄力。
    act(() => {
      vi.advanceTimersByTime(TAP_MAX_MS + 10);
    });
    expect(currentQuota()).toBeNull();
    await waitFor(() => expect(currentQuota()?.remaining).toBe(0));
    act(() => {
      vi.advanceTimersByTime(CHARGE_MS);
    });
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.click(laugh());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
    expect(laugh().textContent).toBe("😂 2");
  });

  it("没发出去：恢复原状，原位“⚠ 超级回应没发出去 重试”，次数不扣；重试重新提交", async () => {
    const server = openChat({
      [QUOTA_PATH]: { body: quota(4) },
      [`POST ${MSG}/super`]: [
        "network",
        {
          status: 201,
          body: {
            target: { type: "message", id: "m1" },
            reactions: summary(count("😂", 3, true, [{ id: "s9", user: AZHE, sentAt: T0, seen: true }])),
            quota: quota(3),
          },
        },
      ],
    });
    await screen.findByText("我十点半才下班");
    await waitFor(() => undefined);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    press(laugh(), TAP_MAX_MS + CHARGE_MS + 50);
    const failed = await within(bar()).findByRole("alert");
    expect(failed.textContent).toBe("⚠ 超级回应没发出去");
    expect(laugh().textContent).toBe("😂 2");
    // 没扣：次数还是服务器上的 4。
    await waitFor(() => expect(currentQuota()?.remaining).toBe(4));
    expect(laugh().getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(bar()).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(laugh().textContent).toBe("😂 3"));
    expect(within(bar()).queryByRole("alert")).toBeNull();
    expect(server.calls.filter((call) => call.key === `POST ${MSG}/super`)).toHaveLength(2);
  });

  it("服务器说今天用完了（别的设备用掉的）：恢复原状，提示不带重试", async () => {
    openChat({
      [QUOTA_PATH]: { body: quota(1) },
      [`POST ${MSG}/super`]: {
        status: 409,
        body: { error: "super_reaction_limit", message: "今天的超级回应用完了", remaining: 0 },
      },
    });
    await screen.findByText("我十点半才下班");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    press(laugh(), TAP_MAX_MS + CHARGE_MS + 50);
    const failed = await within(bar()).findByRole("alert");
    expect(failed.textContent).toBe("⚠ 今天的超级回应用完了");
    expect(within(bar()).queryByRole("button", { name: "重试" })).toBeNull();
    expect(laugh().textContent).toBe("😂 2");
  });
});

describe("表情面板的次数行", () => {
  it("显示今天还剩几次，右边留着空位；用完时换行写明天 0 点恢复；没有付费入口", async () => {
    openChat({
      [QUOTA_PATH]: [{ body: quota(4) }, { body: quota(0) }],
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
    });
    await screen.findByText("我十点半才下班");
    fireEvent.click(within(bar()).getByRole("button", { name: "添加回应" }));
    const sheet = await screen.findByRole("dialog", { name: "全部表情" });
    await within(sheet).findByText(/剩 4 次/);
    expect(sheet.querySelectorAll(".quota-dots i")).toHaveLength(5);
    expect(sheet.querySelectorAll(".quota-dots i[data-used]")).toHaveLength(1);
    expect(sheet.querySelector(".quota-slot")).not.toBeNull();
    expect(sheet.textContent).not.toMatch(/购买|付费|会员|获取更多/);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(within(bar()).getByRole("button", { name: "添加回应" }));
    const again = await screen.findByRole("dialog", { name: "全部表情" });
    await within(again).findByText("✦ 超级回应 今天用完了");
    expect(within(again).getByText("明天 0 点恢复")).toBeTruthy();
  });

  it("不限次数：次数行写“∞”，不画次数点，也不写剩几次（FEY-C-85）", async () => {
    openChat({
      [QUOTA_PATH]: { body: unlimited(12) },
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
    });
    await screen.findByText("我十点半才下班");
    fireEvent.click(within(bar()).getByRole("button", { name: "添加回应" }));
    const sheet = await screen.findByRole("dialog", { name: "全部表情" });
    await waitFor(() => expect(sheet.querySelector('[data-ui="super-quota"]')?.textContent).toBe("∞"));
    expect(sheet.querySelector('[data-ui="super-quota"]')?.closest(".row")?.textContent).toBe("✦ 超级回应 ∞");
    expect(sheet.querySelector(".quota-dots")).toBeNull();
    expect(sheet.textContent).not.toMatch(/剩 \d+ 次|用完了/);
    expect(sheet.querySelector(".quota-slot")).not.toBeNull();
  });

  it("面板里的表情蓄满松手：关上面板发超级回应；松手补发的 click 落到后面的回应条上也不算点", async () => {
    const server = openChat({
      [QUOTA_PATH]: { body: quota(4) },
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
      [`POST ${MSG}/super`]: {
        status: 201,
        body: {
          target: { type: "message", id: "m1" },
          reactions: summary(count("😂", 2), count("👍", 1, true)),
          quota: quota(3),
        },
      },
    });
    await screen.findByText("我十点半才下班");
    fireEvent.click(within(bar()).getByRole("button", { name: "添加回应" }));
    const sheet = await screen.findByRole("dialog", { name: "全部表情" });
    const key = sheet.querySelector('[data-section="recent"] .emoji-key') as HTMLElement;
    const emoji = key.textContent;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.pointerDown(key, { pointerId: 1, button: 0, clientX: 10, clientY: 10 });
    act(() => {
      vi.advanceTimersByTime(TAP_MAX_MS + CHARGE_MS + 50);
    });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(screen.queryByRole("dialog")).toBeNull();
    // 手指松开处补发的 click：面板已经关了，落在时间线上
    fireEvent.click(laugh());
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${MSG}/super`)).toBe(true));
    expect(server.calls.find((call) => call.key === `POST ${MSG}/super`)?.body).toEqual({ emoji });
    expect(server.calls.filter((call) => call.key.startsWith("POST")).map((call) => call.key)).toEqual([
      `POST ${MSG}/super`,
    ]);
    // 之后用户新按下的一下照常算点
    fireEvent.pointerDown(document.body);
    fireEvent.click(laugh());
    await waitFor(() => expect(server.calls.some((call) => call.key === `POST ${MSG}`)).toBe(true));
  });
});

describe("回应名单里重播", () => {
  it("发了超级回应的人那行有 ✦ 和“重播”；点了回到群聊，回应条取走这次重播", async () => {
    fakeServer({
      "GET /api/me": ME,
      [`GET ${MSG}`]: {
        body: {
          target: { type: "message", id: "m1" },
          closed: false,
          canManage: false,
          removedEmojis: [],
          groups: [
            {
              ...count("😂", 2, false, [{ id: "s1", user: AQI, sentAt: T0, seen: false }]),
              users: [
                { user: AQI, reactedAt: T0, codeword: null, superSentAt: T0 },
                { user: XIAOLU, reactedAt: T0, codeword: null, superSentAt: null },
              ],
            },
          ],
        },
      },
    });
    window.history.replaceState(null, "", "/groups/g1/reactions/message/m1");
    render(<App />);
    await screen.findByText("阿琪");
    expect(screen.getAllByRole("button", { name: "重播" })).toHaveLength(1);
    expect(screen.getByRole("img", { name: "超级回应" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重播" }));
    expect(window.location.pathname).toBe("/groups/g1");
    expect(takeReplay("g1", { type: "message", id: "m1" })).toEqual({
      groupId: "g1",
      target: { type: "message", id: "m1" },
      emoji: "😂",
      who: "阿琪",
    });
  });
});

describe("别人发的超级回应看过没有（跟着账号存，FEY-C-37）", () => {
  const SEEN_PATH = "POST /api/groups/g1/super-reactions/seen";
  const mark = (id: string, seen = false) => ({ id, user: AQI, sentAt: T0, seen });
  const pending = () => JSON.parse(window.localStorage.getItem("fey.superSeenPending") ?? "[]");
  const seenCalls = (server: ReturnType<typeof fakeServer>) => server.calls.filter((call) => call.key === SEEN_PATH);

  it("服务器说看过的就不再播，清掉本机缓存也一样；没看过的仍算没看过", () => {
    window.localStorage.clear();
    expect(isSuperSeen(mark("a", true))).toBe(true);
    expect(isSuperSeen(mark("b"))).toBe(false);
  });

  it("播过以后本机先记，再记到账号上", async () => {
    const server = fakeServer({ [SEEN_PATH]: { body: { seen: ["a", "b"] } } });
    markSuperSeen("g1", ["a", "b"]);
    expect(isSuperSeen(mark("a"))).toBe(true);
    await waitFor(() => expect(seenCalls(server)).toHaveLength(1));
    expect(seenCalls(server)[0]?.body).toEqual({ ids: ["a", "b"] });
    await waitFor(() => expect(pending()).toEqual([]));
  });

  it("服务器暂时不可用：不报错、本机记着不重播；隔一会儿再试，恢复后补记上", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = fakeServer({
      [SEEN_PATH]: [
        "network",
        { status: 503, body: { error: "unavailable", message: "忙" } },
        { body: { seen: ["a"] } },
      ],
    });
    markSuperSeen("g1", ["a"]);
    await flushSuperSeen();
    expect(seenCalls(server)).toHaveLength(1);
    expect(isSuperSeen(mark("a"))).toBe(true);
    expect(pending()).toEqual(["g1 a"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEEN_RETRY_MS);
    });
    // 第二次也失败，再等的时间翻倍。
    expect(seenCalls(server)).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEEN_RETRY_MS);
    });
    expect(seenCalls(server)).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEEN_RETRY_MS);
    });
    expect(seenCalls(server)).toHaveLength(3);
    expect(pending()).toEqual([]);
  });

  it("网络恢复时马上补记；请求本身不对（400、403）的丢掉不再试", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = fakeServer({
      [SEEN_PATH]: ["network", { body: { seen: ["a"] } }],
      "POST /api/groups/g2/super-reactions/seen": { status: 403, body: { error: "forbidden", message: "无权访问" } },
    });
    markSuperSeen("g1", ["a"]);
    await flushSuperSeen();
    expect(pending()).toEqual(["g1 a"]);
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(seenCalls(server)).toHaveLength(2));
    await waitFor(() => expect(pending()).toEqual([]));
    markSuperSeen("g2", ["z"]);
    await flushSuperSeen();
    expect(pending()).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEEN_RETRY_MS * 4);
    });
    expect(server.calls.filter((call) => call.key.includes("/g2/"))).toHaveLength(1);
  });

  it("回应条读到服务器写着没看过、这台手机播过的：补记到账号上，记上之后不再重复补记", async () => {
    window.localStorage.setItem("fey.superSeen", JSON.stringify(["s1"]));
    const server = openChat({
      "GET /api/groups/g1/messages": timeline(
        text("m1", AQI, "我十点半才下班", summary(count("😂", 2, false, [mark("s1"), mark("s2", true)]))),
      ),
      [SEEN_PATH]: { body: { seen: ["s1"] } },
    });
    await screen.findByText("我十点半才下班");
    await waitFor(() => expect(seenCalls(server)).toHaveLength(1));
    expect(seenCalls(server)[0]?.body).toEqual({ ids: ["s1"] });
    await waitFor(() => expect(pending()).toEqual([]));
    // 页面上的回应条还是旧的（写着没看过）：不再重复补记。
    syncSuperSeen("g1", [count("😂", 2, false, [mark("s1")])]);
    await flushSuperSeen();
    expect(seenCalls(server)).toHaveLength(1);
  });

  it("本机最多记这么多条，旧的先丢；本机记录被清掉或改坏时按服务器的算", async () => {
    fakeServer({ [SEEN_PATH]: { body: { seen: [] } } });
    markSuperSeen("g1", ["a", "b"]);
    expect(isSuperSeen(mark("a"))).toBe(true);
    expect(isSuperSeen(mark("c"))).toBe(false);
    markSuperSeen(
      "g1",
      Array.from({ length: SUPER_SEEN_LIMIT }, (_, index) => `x${index}`),
    );
    await flushSuperSeen();
    // 这次打开以来播过的都还记着；重新打开后只剩本机记的最近这么多条。
    expect(isSuperSeen(mark("a"))).toBe(true);
    resetSuperReactionState();
    expect(isSuperSeen(mark("a"))).toBe(false);
    expect(isSuperSeen(mark(`x${SUPER_SEEN_LIMIT - 1}`))).toBe(true);
    markSuperSeen("g1", ["x1"]);
    await flushSuperSeen();
    // 这次打开以来播过的，本机记录没了也不再播；重新打开后按服务器的算。
    window.localStorage.clear();
    expect(isSuperSeen(mark("x1"))).toBe(true);
    resetSuperReactionState();
    expect(isSuperSeen(mark("x1"))).toBe(false);
    expect(isSuperSeen(mark("x1", true))).toBe(true);
    window.localStorage.setItem("fey.superSeen", JSON.stringify(["b"]));
    expect(isSuperSeen(mark("b"))).toBe(true);
    window.localStorage.setItem("fey.superSeen", "坏数据");
    expect(isSuperSeen(mark("c"))).toBe(false);
  });
});
