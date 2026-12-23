import type {
  PhotoComment,
  PhotoDiscussionResponse,
  PhotoInfo,
  ReactionCount,
  ReactionSummary,
  TimelineItem,
} from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { WALL_PAGE_SIZE } from "../src/pages/photoWall.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { saveGroupViewMode } from "../src/state/groupView.js";
import { resetOutbox } from "../src/state/outbox.js";
import { GESTURE } from "../src/ui/gestures.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/**
 * FEY-C-43 评论长按（交互稿 v2 F1）：讨论页的评论和照片墙评论缩略里长按一条，弹出菜单。
 * 视角：阿哲（我）。小满发的照片下，阿琪评论“第一个到”，阿哲评论一句，小鹿回复阿哲。
 */
const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const AQI = { id: "u4", nickname: "阿琪" };
const T0 = "2026-12-20T13:10:00.000Z";
const NONE: ReactionSummary = { closed: false, counts: [] };
const count = (emoji: string, n: number, mine = false): ReactionCount => ({
  emoji,
  count: n,
  mine,
  codeword: null,
  supers: [],
});

const AZHE_SAYS = "她每次都说随便吃，收藏夹里有 47 家面馆。";

const PHOTO: PhotoInfo = {
  id: "p1",
  groupId: "g1",
  author: XIAOMAN,
  caption: "十点吃面吗？这家开到两点。",
  createdAt: T0,
  full: { width: 2560, height: 1920 },
  thumb: { width: 480, height: 360 },
  images: [{ id: "p1", full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
  commentCount: 3,
  reactions: NONE,
};

function comment(
  id: string,
  author: typeof AZHE,
  text: string,
  minute: number,
  replyTo: PhotoComment["replyTo"] = null,
) {
  return {
    id,
    photoId: "p1",
    author,
    text,
    withdrawn: false,
    createdAt: `2026-12-20T13:${minute}:00.000Z`,
    parentId: replyTo?.commentId ?? null,
    replyTo,
    reactions: NONE,
  } satisfies PhotoComment;
}

const C1 = comment("c1", AQI, "第一个到", 11);
const C2 = comment("c2", AZHE, AZHE_SAYS, 12);
const C3 = comment("c3", XIAOLU, "还按营业时间分好了组。", 13, { commentId: "c2", author: AZHE });

const discussion = (threads: PhotoDiscussionResponse["threads"]): Reply => ({
  body: { photo: { ...PHOTO, group: { id: "g1", name: "深夜食堂" } }, threads } satisfies PhotoDiscussionResponse,
});
const THREADS = [
  { ...C1, replies: [] },
  { ...C2, replies: [C3] },
];
const roster = (id: string): Reply => ({
  body: { target: { type: "comment", id }, closed: false, removedEmojis: [], canManage: false, groups: [] },
});
const PHOTO_ITEM: TimelineItem = {
  kind: "photo",
  id: "i1",
  groupId: "g1",
  author: XIAOMAN,
  createdAt: T0,
  photo: PHOTO,
};

/** 讨论页和照片墙常用的接口；routes 里的同名项覆盖它。 */
function serve(routes: Parameters<typeof fakeServer>[0] = {}) {
  return fakeServer({
    "GET /api/me": { body: AZHE },
    "GET /api/groups/g1": {
      body: {
        id: "g1",
        name: "深夜食堂",
        createdAt: T0,
        members: [XIAOMAN, AZHE, XIAOLU, AQI].map((member) => ({ ...member, joinedAt: T0 })),
      },
    },
    "GET /api/groups/g1/photos/p1": discussion(THREADS),
    "GET /api/me/sent-entries": { body: { entries: [] } },
    "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
    "GET /api/groups/g1/gestures": {
      body: { quickReaction: null, longPressHint: { shown: 2, limit: 2, used: false, show: false } },
    },
    [`GET /api/groups/g1/messages?limit=${WALL_PAGE_SIZE}`]: { body: { items: [PHOTO_ITEM], hasMore: false } },
    "GET /api/groups/g1/reactions/comment/c1": roster("c1"),
    "GET /api/groups/g1/reactions/comment/c2": roster("c2"),
    "GET /api/groups/g1/reactions/comment/c3": roster("c3"),
    ...routes,
  });
}

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => window.setTimeout(resolve, ms)));
const panel = () => screen.getByRole("dialog");
const actionTitles = () =>
  within(panel())
    .getAllByRole("listitem")
    .map((item) => item.textContent);
/** 讨论页里一条评论的气泡（长按区）和整行。 */
const bubble = (text: string) => screen.getByText(text).closest(".message__body") as HTMLElement;
const line = (text: string) => screen.getByText(text).closest(".comment") as HTMLElement;
/** 照片墙相纸评论行里的最新一条（“阿琪 第一个到”，FEY-C-93）。 */
const preview = (text: string) => screen.getByText(new RegExp(text)).closest(".wall-comments__text") as HTMLElement;

let pointer = 1;
function press(element: HTMLElement, at = { x: 50, y: 50 }) {
  pointer += 1;
  fireEvent.pointerDown(element, { pointerId: pointer, pointerType: "touch", clientX: at.x, clientY: at.y, button: 0 });
  return pointer;
}
function release(element: HTMLElement, id: number, at = { x: 50, y: 50 }) {
  fireEvent.pointerUp(element, { pointerId: id, pointerType: "touch", clientX: at.x, clientY: at.y, button: 0 });
}
function tap(element: HTMLElement, at = { x: 50, y: 50 }) {
  release(element, press(element, at), at);
}
/** 长按出菜单再松手，之后的点按是用户新按下的一下。 */
async function longPress(element: HTMLElement) {
  const id = press(element);
  await wait(GESTURE.longPressMs + 30);
  release(element, id);
  fireEvent.pointerDown(document.body);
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
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("讨论页长按评论（v2 F1）", () => {
  it("长按自己的评论：整行高亮，顶部快捷表情加“全部表情”，没有双击提示；写进朋友主页、回复、复制 ｜ 撤回这条评论", async () => {
    serve();
    openAt("/groups/g1/photos/p1");
    await screen.findByText(AZHE_SAYS);
    await longPress(bubble(AZHE_SAYS));
    expect(panel().getAttribute("aria-label")).toBe("操作");
    expect(line(AZHE_SAYS).hasAttribute("data-focused")).toBe(true);
    expect(line("第一个到").hasAttribute("data-focused")).toBe(false);
    expect(within(panel()).getByRole("button", { name: /全部表情/ })).toBeTruthy();
    expect(within(panel()).queryByText(/双击/)).toBeNull();
    expect(actionTitles()).toEqual(["写进朋友主页", "回复", "复制", "撤回这条评论"]);
    expect(within(panel()).getAllByRole("list")).toHaveLength(2);
    expect(document.body.textContent).not.toContain("投稿");
  });

  it("菜单里“写进朋友主页”走现有流程：选朋友、确认后送出，带的是这条评论；之前什么都不提交", async () => {
    const server = serve({
      "GET /api/groups/g1/entry-recipients": {
        body: {
          members: [
            { user: XIAOMAN, open: true },
            { user: XIAOLU, open: true },
          ],
        },
      },
      "GET /api/groups/g1/members/u1/profile": {
        body: { user: XIAOMAN, group: { id: "g1", name: "深夜食堂" }, entries: [] },
      },
      "POST /api/groups/g1/members/u1/profile/entries": {
        status: 201,
        body: {
          id: "e1",
          author: AZHE,
          group: { id: "g1", name: "深夜食堂" },
          source: { kind: "comment", id: "c2" },
          text: AZHE_SAYS,
          photo: null,
          tag: null,
          createdAt: T0,
          recipient: XIAOMAN,
          status: "waiting",
        },
      },
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText(AZHE_SAYS);
    await longPress(bubble(AZHE_SAYS));
    fireEvent.click(within(panel()).getByRole("button", { name: "写进朋友主页" }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/contribute"));
    expect(window.location.search).toBe("?photo=p1&comment=c2");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click((await screen.findAllByRole("radio"))[0] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    await screen.findByText(`“${AZHE_SAYS}”`);
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "送给 小满" }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/photos/p1"));
    const posts = server.calls.filter((call) => call.key === "POST /api/groups/g1/members/u1/profile/entries");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toMatchObject({ source: { kind: "comment", id: "c2" } });
  });

  it("长按别人的评论只有回复 ｜ 举报：举报预选这条评论；回复带上“回复 某人：原话”并聚焦评论框", async () => {
    serve();
    openAt("/groups/g1/photos/p1");
    await screen.findByText("第一个到");
    await longPress(bubble("第一个到"));
    expect(actionTitles()).toEqual(["回复", "举报"]);
    expect(within(panel()).queryByText("写进朋友主页")).toBeNull();
    fireEvent.click(within(panel()).getByRole("button", { name: "回复" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("回复 阿琪：第一个到")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("写评论"));

    await longPress(bubble("还按营业时间分好了组。"));
    fireEvent.click(within(panel()).getByRole("button", { name: "举报" }));
    expect(`${window.location.pathname}${window.location.search}`).toBe("/groups/g1/report?kind=comment&id=c3");
  });

  it("菜单里点表情就回应这条评论，评论下的回应条跟着变；复制后底部轻提示“已复制”", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const server = serve({
      "POST /api/groups/g1/reactions/comment/c2": {
        body: { target: { type: "comment", id: "c2" }, reactions: { closed: false, counts: [count("👍", 1, true)] } },
      },
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText(AZHE_SAYS);
    await longPress(bubble(AZHE_SAYS));
    fireEvent.click(within(panel()).getByRole("button", { name: "👍" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(server.calls.find((call) => call.key === "POST /api/groups/g1/reactions/comment/c2")?.body).toEqual({
        emoji: "👍",
      }),
    );
    await waitFor(() => expect(within(line(AZHE_SAYS)).getByRole("button", { name: /👍/ })).toBeTruthy());

    await longPress(bubble(AZHE_SAYS));
    fireEvent.click(within(panel()).getByRole("button", { name: "复制" }));
    expect(writeText).toHaveBeenCalledWith(AZHE_SAYS);
    expect((await screen.findByRole("status")).textContent).toBe("已复制");
  });

  it("菜单里“撤回这条评论”换成确认，这条保持高亮；确认后换成占位，回复一起去掉", async () => {
    const server = serve({
      "POST /api/groups/g1/photos/p1/comments/c2/withdraw": { body: { ...C2, text: null, withdrawn: true } },
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText(AZHE_SAYS);
    await longPress(bubble(AZHE_SAYS));
    fireEvent.click(within(panel()).getByRole("button", { name: "撤回这条评论" }));
    expect(within(panel()).getByRole("heading").textContent).toBe("撤回这条评论？");
    expect(line(AZHE_SAYS).hasAttribute("data-focused")).toBe(true);
    expect(server.calls.some((call) => call.key.endsWith("/withdraw"))).toBe(false);
    fireEvent.click(within(panel()).getByRole("button", { name: "撤回" }));
    await screen.findByText("阿哲撤回了一条评论");
    expect(screen.queryByText("还按营业时间分好了组。")).toBeNull();
  });

  it("点外面、按 Esc、按返回都关上，什么都不提交；按住不到 0.45 秒、单击、双击评论都不出菜单也不回应", async () => {
    const server = serve();
    openAt("/groups/g1/photos/p1");
    await screen.findByText("第一个到");
    const id = press(bubble("第一个到"));
    await wait(300);
    release(bubble("第一个到"), id);
    tap(bubble("第一个到"));
    tap(bubble("第一个到"), { x: 55, y: 52 });
    await wait(GESTURE.longPressMs);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.pathname).toBe("/groups/g1/photos/p1");

    await longPress(bubble("第一个到"));
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(line("第一个到").hasAttribute("data-focused")).toBe(false);

    await longPress(bubble("第一个到"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    await longPress(bubble("第一个到"));
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe("/groups/g1/photos/p1");
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
  });

  it("评论气泡关掉系统长按菜单：contextmenu 被拦下；键盘回车、菜单键也能打开菜单", async () => {
    serve();
    openAt("/groups/g1/photos/p1");
    await screen.findByText("第一个到");
    const target = bubble("第一个到");
    expect(target.tagName).toBe("BUTTON");
    expect(target.getAttribute("aria-haspopup")).toBe("dialog");
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      target.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog", { name: "操作" })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(target);
    expect(screen.getByRole("dialog", { name: "操作" })).toBeTruthy();
  });
});

describe("照片墙评论行里最新一条长按（v2 F1，FEY-C-29 v1.2 第 5.1 节；FEY-C-93 只留最新一条）", () => {
  /** 自己的评论是最新一条。 */
  const MINE_LATEST = {
    "GET /api/groups/g1/photos/p1": discussion([
      { ...C1, replies: [] },
      { ...C2, replies: [] },
    ]),
  };

  async function openWall(latest = "还按营业时间分好了组。") {
    saveGroupViewMode("g1", "wall");
    openAt("/groups/g1");
    await screen.findByText("十点吃面吗？这家开到两点。");
    await screen.findByText(new RegExp(latest));
  }

  it("长按自己的评论：这一行高亮，菜单只有操作项（缩略没有回应条，不放表情）；写进朋友主页带这条评论", async () => {
    serve(MINE_LATEST);
    await openWall(AZHE_SAYS);
    await longPress(preview(AZHE_SAYS));
    expect(panel().getAttribute("aria-label")).toBe("操作");
    expect(preview(AZHE_SAYS).hasAttribute("data-focused")).toBe(true);
    expect(within(panel()).queryByRole("button", { name: /全部表情/ })).toBeNull();
    expect(actionTitles()).toEqual(["写进朋友主页", "回复", "复制", "撤回这条评论"]);
    fireEvent.click(within(panel()).getByRole("button", { name: "写进朋友主页" }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/contribute"));
    expect(window.location.search).toBe("?photo=p1&comment=c2");
  });

  it("长按别人的评论：回复 ｜ 举报；回复在照片墙底部弹出评论输入条并带上“回复 某人”，发出去回复那一条", async () => {
    const mine = comment("c9", AZHE, "我也去", 20, { commentId: "c3", author: XIAOLU });
    const server = serve({ "POST /api/groups/g1/photos/p1/comments": { status: 201, body: mine } });
    await openWall();
    await longPress(preview("还按营业时间分好了组。"));
    expect(actionTitles()).toEqual(["回复", "举报"]);
    fireEvent.click(within(panel()).getByRole("button", { name: "回复" }));
    const input = await screen.findByLabelText("写评论");
    expect(screen.getByText("回复 小鹿：还按营业时间分好了组。")).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(window.location.pathname).toBe("/groups/g1");
    fireEvent.change(input, { target: { value: "我也去" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(server.calls.find((call) => call.key === "POST /api/groups/g1/photos/p1/comments")?.body).toMatchObject({
        text: "我也去",
        replyTo: "c3",
      }),
    );
  });

  it("单击缩略里的评论照常进讨论页；双击不回应", async () => {
    const server = serve();
    await openWall();
    const target = preview("还按营业时间分好了组。");
    tap(target);
    tap(target, { x: 55, y: 52 });
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/photos/p1"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
    // 进讨论页后一小会儿的点按不响应（FEY-C-42）：等它过去，不拦下一条用例的点按。
    await wait(GESTURE.afterNavigateMs + 20);
  });

  it("举报别人的评论预选这条；撤回自己的评论确认后从缩略里去掉，重读讨论", async () => {
    const server = serve({
      ...MINE_LATEST,
      "POST /api/groups/g1/photos/p1/comments/c2/withdraw": { body: { ...C2, text: null, withdrawn: true } },
    });
    await openWall(AZHE_SAYS);
    await longPress(preview(AZHE_SAYS));
    fireEvent.click(within(panel()).getByRole("button", { name: "撤回这条评论" }));
    expect(within(panel()).getByRole("heading").textContent).toBe("撤回这条评论？");
    expect(preview(AZHE_SAYS).hasAttribute("data-focused")).toBe(true);
    const reads = server.calls.filter((call) => call.key === "GET /api/groups/g1/photos/p1").length;
    server.routes["GET /api/groups/g1/photos/p1"] = discussion([
      { ...C1, replies: [] },
      { ...C2, text: null, withdrawn: true, replies: [] },
    ]);
    fireEvent.click(within(panel()).getByRole("button", { name: "撤回" }));
    await waitFor(() => expect(screen.queryByText(new RegExp(AZHE_SAYS))).toBeNull());
    await waitFor(() =>
      expect(server.calls.filter((call) => call.key === "GET /api/groups/g1/photos/p1").length).toBeGreaterThan(reads),
    );
    // 撤回以后评论行换成再早的一条。
    await screen.findByText(/第一个到/);

    await longPress(preview("第一个到"));
    fireEvent.click(within(panel()).getByRole("button", { name: "举报" }));
    expect(`${window.location.pathname}${window.location.search}`).toBe("/groups/g1/report?kind=comment&id=c1");
  });
});
