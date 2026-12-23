import type { PhotoInfo, ReactionSummary, TimelineItem } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdOwner, keep, readKept } from "../src/api/pageCache.js";
import { App } from "../src/app/App.js";
import { WALL_PAGE_SIZE } from "../src/pages/photoWall.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { saveGroupViewMode } from "../src/state/groupView.js";
import { resetOutbox } from "../src/state/outbox.js";
import { sessionChanged } from "../src/state/session.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/**
 * FEY-C-79：回到上一页（点返回、右滑返回、系统返回）时先显示上次读到的内容，后台重读，不闪成空白；
 * 后台重读、下拉刷新一时失败时留着旧内容，弹出带“重试”的出错提示条（规范第 6.12 节）。
 */

const AZHE = { id: "u2", nickname: "阿哲" };
const NONE: ReactionSummary = { closed: false, counts: [] };

const groupsReply = (...names: string[]): Reply => ({
  body: { groups: names.map((name, index) => ({ id: `g${index + 1}`, name })) },
});
const GROUP: Reply = {
  body: {
    id: "g1",
    name: "深夜食堂",
    createdAt: "2026-12-20T10:00:00.000Z",
    members: [{ ...AZHE, joinedAt: "2026-12-20T10:00:00.000Z" }],
  },
};

function photo(id: string, caption: string, at: string): PhotoInfo {
  return {
    id,
    groupId: "g1",
    author: AZHE,
    caption,
    createdAt: at,
    full: { width: 2560, height: 1920 },
    thumb: { width: 480, height: 360 },
    images: [{ id, full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
    commentCount: 0,
    reactions: NONE,
  };
}
const photoItem = (info: PhotoInfo): TimelineItem => ({
  kind: "photo",
  id: `i-${info.id}`,
  groupId: "g1",
  author: info.author,
  createdAt: info.createdAt,
  photo: info,
});
const NOODLES = photo("p1", "十点吃面吗？", "2026-12-20T13:10:00.000Z");
const SKEWERS = photo("p2", "老板说明天不出摊", "2026-12-19T15:40:00.000Z");
const WALL = `GET /api/groups/g1/messages?limit=${WALL_PAGE_SIZE}`;
const wallReply = (...photos: PhotoInfo[]): Reply => ({ body: { items: photos.map(photoItem), hasMore: false } });

/** 打开一个地址（新的一条历史记录）。 */
function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

/**
 * 假后端外面再包一层：hold(key) 以后这个接口的下一次请求先挂着，release() 才回（模拟接口慢）。
 */
function slowServer(routes: Parameters<typeof fakeServer>[0]) {
  const server = fakeServer(routes);
  const inner = server.fetcher;
  let held: { key: string; gate: Promise<void> | null; open: () => void } | null = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      if (held && held.key === key && held.gate) {
        const gate = held.gate;
        held.gate = null;
        await gate;
      }
      return inner(url, init);
    }),
  );
  return {
    ...server,
    reads: (key: string) => server.calls.filter((call) => call.key === key).length,
    hold(key: string) {
      let open = () => {};
      const gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      held = { key, gate, open };
      return async () => {
        await act(async () => {
          open();
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      };
    },
  };
}

/** 点返回，等系统的 popstate 到了、新页挂上。 */
async function goBack() {
  await act(async () => {
    const popped = new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await popped;
  });
}

function touch(type: "touchstart" | "touchmove" | "touchend", x: number, y: number, at: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = [{ clientX: x, clientY: y }];
  Object.defineProperties(event, {
    touches: { value: type === "touchend" ? [] : point },
    changedTouches: { value: point },
    timeStamp: { value: at },
  });
  act(() => {
    document.body.dispatchEvent(event);
  });
}

function drag(from: [number, number], to: [number, number], stepMs = 100, steps = 4) {
  touch("touchstart", from[0], from[1], 0);
  for (let step = 1; step <= steps; step += 1) {
    touch(
      "touchmove",
      from[0] + ((to[0] - from[0]) * step) / steps,
      from[1] + ((to[1] - from[1]) * step) / steps,
      step * stepMs,
    );
  }
  touch("touchend", to[0], to[1], steps * stepMs + 10);
}

/** 下拉刷新：页面登记好以后在顶部往下拉过阈值松手。 */
async function pullToRefresh() {
  await waitFor(() => expect(document.querySelector(".pull-refresh")).not.toBeNull());
  await act(async () => {});
  drag([200, 200], [200, 360]);
}

const errorToast = () => screen.queryByRole("alert");
const groupList = () => screen.queryByRole("list", { name: "群聊" });

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetOutbox();
  resetGroupReactions();
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
});

afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
});

describe("返回上一页时先显示上次的内容", () => {
  const routes = () => ({
    "GET /api/groups": groupsReply("深夜食堂"),
    "GET /api/pulls": { body: { pulls: [] } },
    "GET /api/groups/g1": GROUP,
    "GET /api/me": { body: AZHE },
    "GET /api/groups/g1/messages": { body: { items: [], hasMore: false } },
  });

  it("从群聊列表进群再点返回：列表马上就在，后台重读到新名字后换上", async () => {
    const server = slowServer(routes());
    openAt("/chats");
    fireEvent.click(await screen.findByRole("link", { name: /深夜食堂/ }));
    expect(window.location.pathname).toBe("/groups/g1");
    server.routes["GET /api/groups"] = groupsReply("深夜食堂（改名）");
    const release = server.hold("GET /api/groups");
    await goBack();
    expect(window.location.pathname).toBe("/chats");
    // 接口还没回：列表就是离开时的样子，不是骨架
    expect(within(groupList() as HTMLElement).getByText("深夜食堂")).toBeTruthy();
    expect(document.querySelector(".skeleton")).toBeNull();
    await release();
    expect(await screen.findByText("深夜食堂（改名）")).toBeTruthy();
    expect(server.reads("GET /api/groups")).toBe(2);
    expect(errorToast()).toBeNull();
  });

  it("后台重读连不上：留着旧列表，出带重试的出错条；点重试读到后收起", async () => {
    const server = slowServer(routes());
    openAt("/chats");
    fireEvent.click(await screen.findByRole("link", { name: /深夜食堂/ }));
    server.routes["GET /api/groups"] = ["network", groupsReply("深夜食堂", "周末爬山")];
    await goBack();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("网络连不上");
    expect(within(groupList() as HTMLElement).getByText("深夜食堂")).toBeTruthy();
    // 带重试的出错条不自动消失
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(errorToast()).not.toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    expect(await screen.findByText("周末爬山")).toBeTruthy();
    expect(errorToast()).toBeNull();
    expect(within(groupList() as HTMLElement).getByText("深夜食堂")).toBeTruthy();
  });

  it("后台重读发现没登录了（不是一时失败）：照常换成登录", async () => {
    const server = slowServer(routes());
    openAt("/chats");
    fireEvent.click(await screen.findByRole("link", { name: /深夜食堂/ }));
    server.routes["GET /api/groups"] = { status: 401, body: { error: "unauthorized", message: "请先登录" } };
    await goBack();
    await waitFor(() => expect(groupList()).toBeNull());
    expect(errorToast()).toBeNull();
  });

  it("右滑返回关于我：松手换页时内容一直在", async () => {
    const profile: Reply = {
      body: { user: { id: "u2", nickname: "阿哲" }, pendingCount: 0, entries: [] },
    };
    const server = slowServer({
      "GET /api/me/profile": profile,
      "GET /api/friends": { body: { total: 3, groups: [] } },
      "GET /api/health": { body: { status: "ok" } },
      "GET /api/me/account": { status: 401, body: { error: "unauthorized", message: "请先登录" } },
    });
    openAt("/me");
    expect(await screen.findByText("好友 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "设置" }));
    expect(window.location.pathname).toBe("/me/settings");
    const release = server.hold("GET /api/me/profile");
    await act(async () => {
      const popped = new Promise<void>((resolve) =>
        window.addEventListener("popstate", () => resolve(), { once: true }),
      );
      drag([8, 300], [240, 300], 200);
      await popped;
    });
    expect(window.location.pathname).toBe("/me");
    expect(screen.getByRole("heading", { level: 1, name: "关于我" })).toBeTruthy();
    expect(screen.getByText("好友 3")).toBeTruthy();
    expect(screen.getByText("主页上没有内容")).toBeTruthy();
    expect(document.querySelector(".skeleton")).toBeNull();
    await release();
    expect(errorToast()).toBeNull();
  });

  it("每条历史记录有自己的编号：新开一页换新编号，返回回到原来那条", async () => {
    slowServer(routes());
    openAt("/chats");
    await screen.findByRole("list", { name: "群聊" });
    const listKey = (window.history.state as { key?: unknown }).key;
    expect(typeof listKey).toBe("string");
    fireEvent.click(screen.getByRole("link", { name: /深夜食堂/ }));
    expect((window.history.state as { key?: unknown }).key).not.toBe(listKey);
    await goBack();
    expect((window.history.state as { key?: unknown }).key).toBe(listKey);
  });

  it("换账号以后返回，不再显示上一个账号读到的内容", async () => {
    const server = slowServer(routes());
    openAt("/chats");
    fireEvent.click(await screen.findByRole("link", { name: /深夜食堂/ }));
    act(() => sessionChanged());
    const release = server.hold("GET /api/groups");
    await goBack();
    expect(window.location.pathname).toBe("/chats");
    expect(groupList()).toBeNull();
    await release();
    expect(await screen.findByRole("list", { name: "群聊" })).toBeTruthy();
  });
});

describe("下拉刷新失败时留着旧内容并提示", () => {
  it("群聊列表：连不上时列表还在，出带重试的出错条", async () => {
    const server = slowServer({
      "GET /api/groups": [groupsReply("深夜食堂"), "network"],
      "GET /api/pulls": { body: { pulls: [] } },
    });
    openAt("/chats");
    await screen.findByRole("list", { name: "群聊" });
    await pullToRefresh();
    expect((await screen.findByRole("alert")).textContent).toContain("网络连不上");
    expect(within(groupList() as HTMLElement).getByText("深夜食堂")).toBeTruthy();
    expect(server.reads("GET /api/groups")).toBe(2);
    await waitFor(() => expect(document.querySelector(".page")?.getAttribute("data-pull")).toBeNull());
  });

  it("照片墙：服务器出错时照片还在，出“没刷新成功”和重试；重试读到新照片", async () => {
    saveGroupViewMode("g1", "wall");
    const server = slowServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: AZHE },
      [WALL]: [
        wallReply(NOODLES),
        { status: 503, body: { error: "unavailable", message: "稍后再试" } },
        wallReply(SKEWERS, NOODLES),
      ],
    });
    openAt("/groups/g1");
    expect(await screen.findByText("十点吃面吗？")).toBeTruthy();
    await pullToRefresh();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("没刷新成功");
    expect(screen.getByText("十点吃面吗？")).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    expect(await screen.findByText("老板说明天不出摊")).toBeTruthy();
    expect(screen.getByText("十点吃面吗？")).toBeTruthy();
    expect(errorToast()).toBeNull();
    expect(server.reads(WALL)).toBe(3);
  });

  it("照片墙进讨论页再返回：照片马上就在，后台重读", async () => {
    saveGroupViewMode("g1", "wall");
    const server = slowServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: AZHE },
      [WALL]: wallReply(NOODLES),
      "GET /api/groups/g1/photos/p1": {
        body: { photo: { ...NOODLES, group: { id: "g1", name: "深夜食堂" } }, threads: [] },
      },
      "GET /api/me/sent": { body: { entries: [] } },
    });
    openAt("/groups/g1");
    expect(await screen.findByText("十点吃面吗？")).toBeTruthy();
    act(() => {
      window.history.pushState({ idx: 1, key: "discussion" }, "", "/groups/g1/photos/p1");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/photos/p1"));
    server.routes[WALL] = wallReply(SKEWERS, NOODLES);
    const release = server.hold(WALL);
    await goBack();
    expect(window.location.pathname).toBe("/groups/g1");
    expect(screen.getByText("十点吃面吗？")).toBeTruthy();
    await release();
    expect(await screen.findByText("老板说明天不出摊")).toBeTruthy();
  });

  it("聊天里点了回应再进讨论页、返回：回应条马上就是点过以后的样子，不退回离开前读到的（FEY-C-84）", async () => {
    const fire = (count: number, mine: boolean): ReactionSummary => ({
      closed: false,
      counts: [{ emoji: "🔥", count, mine, codeword: null, supers: [] }],
    });
    const before = { ...NOODLES, reactions: fire(1, false) };
    const after = { ...NOODLES, reactions: fire(2, true) };
    const server = slowServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: AZHE },
      "GET /api/groups/g1/messages": { body: { items: [photoItem(before)], hasMore: false } },
      "POST /api/groups/g1/reactions/photo/p1": {
        body: { target: { type: "photo", id: "p1" }, reactions: after.reactions },
      },
      "GET /api/groups/g1/photos/p1": {
        body: { photo: { ...after, group: { id: "g1", name: "深夜食堂" } }, threads: [] },
      },
      "GET /api/me/sent": { body: { entries: [] } },
    });
    const chip = () => {
      const bar = screen.getByText("十点吃面吗？").closest(".message")?.querySelector(".reactions") as HTMLElement;
      return within(bar).getByRole("button", { name: /🔥/ });
    };
    openAt("/groups/g1");
    await screen.findByText("十点吃面吗？");
    fireEvent.click(chip());
    await waitFor(() => expect(server.reads("POST /api/groups/g1/reactions/photo/p1")).toBe(1));
    await waitFor(() => expect(chip().textContent).toBe("🔥 2"));
    act(() => {
      window.history.pushState({ idx: 1, key: "discussion" }, "", "/groups/g1/photos/p1");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/photos/p1"));
    server.routes["GET /api/groups/g1/messages"] = { body: { items: [photoItem(after)], hasMore: false } };
    const release = server.hold("GET /api/groups/g1/messages");
    await goBack();
    // 后台重读还没回：上次读到的时间线里还是 🔥 1，回应条显示点过以后服务器给的 🔥 2。
    expect(chip().textContent).toBe("🔥 2");
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    await release();
    expect(server.reads("GET /api/groups/g1/messages")).toBe(2);
    expect(chip().textContent).toBe("🔥 2");
  });
});

describe("同一页上两个读取名字撞了（代码审核 V-144）", () => {
  it("邀请朋友 → 生成一份邀请链接 → 返回：群详情和邀请列表各显示各的，不崩", async () => {
    const server = fakeServer({
      "GET /api/me": { body: { id: "u1", nickname: "我" } },
      "GET /api/groups/g1": GROUP,
      "GET /api/groups/g1/invites": { body: { invites: [] } },
    });
    const inner = server.fetcher;
    // 群详情比邀请列表晚回来
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/groups/g1") await new Promise((resolve) => setTimeout(resolve, 30));
        return inner(url, init);
      }),
    );
    openAt("/groups/g1/invite");
    await screen.findByText("没有发出的邀请");
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    fireEvent.click(screen.getByRole("link", { name: "生成一份邀请链接" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    await goBack();
    // 两份都存过：回来马上就有邀请列表和群名
    expect(screen.getByText("没有发出的邀请")).toBeTruthy();
    expect(screen.getAllByText(/深夜食堂/).length).toBeGreaterThan(0);
  });

  it("名字撞了、读到的不一样时这一份作废，回来照常从头读；读到一样的、或上一个已经卸掉时照常存", () => {
    const entry = "entry-test";
    const a = {};
    const b = {};
    const releaseA = holdOwner(a);
    const releaseB = holdOwner(b);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    keep(entry, "same", { invites: [] }, a);
    keep(entry, "same", { invites: [] }, b);
    expect(readKept(entry, "same")).toEqual({ invites: [] });
    keep(entry, "same", { name: "深夜食堂" }, a);
    expect(readKept(entry, "same")).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    // 作废以后不再存
    keep(entry, "same", { invites: [] }, b);
    expect(readKept(entry, "same")).toBeUndefined();
    // 上一个读取已经卸掉（回到这页后新挂的读取）：接着存
    keep(entry, "other", { n: 1 }, a);
    releaseA();
    keep(entry, "other", { n: 2 }, b);
    expect(readKept(entry, "other")).toEqual({ n: 2 });
    releaseB();
    error.mockRestore();
  });
});
