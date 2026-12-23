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
import { postTime } from "../src/pages/chatText.js";
import { WALL_PAGE_SIZE } from "../src/pages/photoWall.js";
import { draftKeys, readDraft } from "../src/state/drafts.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import {
  compareAnchor,
  DEFAULT_GROUP_VIEW,
  readGroupView,
  saveGroupViewMode,
  saveViewAnchor,
  saveWallSeen,
} from "../src/state/groupView.js";
import { queuePhotos, resetOutbox } from "../src/state/outbox.js";
import { GESTURE } from "../src/ui/gestures.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const AQI = { id: "u4", nickname: "阿琪" };
const ME: Reply = { body: AZHE };

const NONE: ReactionSummary = { closed: false, counts: [] };
const count = (emoji: string, n: number, mine = false): ReactionCount => ({
  emoji,
  count: n,
  mine,
  codeword: null,
  supers: [],
});
const summary = (...counts: ReactionCount[]): ReactionSummary => ({ closed: false, counts });

const GROUP: Reply = {
  body: {
    id: "g1",
    name: "深夜食堂",
    createdAt: "2026-12-20T10:00:00.000Z",
    members: [XIAOMAN, AZHE, XIAOLU, AQI].map((member) => ({ ...member, joinedAt: "2026-12-20T10:00:00.000Z" })),
  },
};

function info(id: string, author: typeof AZHE, caption: string | null, at: string, extra: Partial<PhotoInfo> = {}) {
  return {
    id,
    groupId: "g1",
    author,
    caption,
    createdAt: at,
    full: { width: 2560, height: 1920 },
    thumb: { width: 480, height: 360 },
    images: [{ id, full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
    commentCount: 0,
    reactions: NONE,
    ...extra,
  } satisfies PhotoInfo;
}

const photoItem = (photo: PhotoInfo): TimelineItem => ({
  kind: "photo",
  id: `i-${photo.id}`,
  groupId: "g1",
  author: photo.author,
  createdAt: photo.createdAt,
  photo,
});
const textItem = (id: string, author: typeof AZHE, text: string, at: string): TimelineItem => ({
  kind: "text",
  id,
  groupId: "g1",
  author,
  text,
  createdAt: at,
  reactions: NONE,
});

const NOODLES = info("p1", XIAOMAN, "十点吃面吗？这家开到两点。", "2026-12-20T13:10:00.000Z", {
  commentCount: 3,
  reactions: summary(count("🥢", 3, true), count("🔥", 2)),
});
const SKEWERS = info("p2", AZHE, "老板说明天不出摊", "2026-12-19T15:40:00.000Z");

function comment(id: string, author: typeof AZHE, text: string, at: string, replyTo: PhotoComment["replyTo"] = null) {
  return {
    id,
    photoId: "p1",
    author,
    text,
    withdrawn: false,
    createdAt: at,
    parentId: replyTo?.commentId ?? null,
    replyTo,
    reactions: NONE,
  } satisfies PhotoComment;
}

const C1 = comment("c1", AQI, "第一个到", "2026-12-20T13:11:00.000Z");
const C2 = comment("c2", AZHE, "她每次都说随便吃，收藏夹里有 47 家面馆。", "2026-12-20T13:12:00.000Z");
const C3 = comment("c3", XIAOLU, "还按营业时间分好了组。", "2026-12-20T13:13:00.000Z", {
  commentId: "c2",
  author: AZHE,
});

const discussion = (photo: PhotoInfo, threads: PhotoDiscussionResponse["threads"]): Reply => ({
  body: { photo: { ...photo, group: { id: "g1", name: "深夜食堂" } }, threads } satisfies PhotoDiscussionResponse,
});

const TIMELINE: TimelineItem[] = [
  photoItem(SKEWERS),
  textItem("m1", AQI, "我十点半才下班 😭", "2026-12-20T13:00:00.000Z"),
  photoItem(NOODLES),
  textItem("m2", XIAOMAN, "那就十点半，等你", "2026-12-20T13:14:00.000Z"),
];
const WALL = `/api/groups/g1/messages?limit=${WALL_PAGE_SIZE}`;

/** 进群常用的接口；routes 里的同名项覆盖它。 */
function serve(routes: Parameters<typeof fakeServer>[0] = {}) {
  return fakeServer({
    "GET /api/groups/g1": GROUP,
    "GET /api/me": ME,
    "GET /api/groups/g1/messages": { body: { items: TIMELINE, hasMore: false } },
    [`GET ${WALL}`]: { body: { items: TIMELINE, hasMore: false } },
    "GET /api/groups/g1/photos/p1": discussion(NOODLES, [
      { ...C1, replies: [] },
      { ...C2, replies: [C3] },
    ]),
    "GET /api/groups/g1/photos/p2": discussion(SKEWERS, []),
    ...routes,
  });
}

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const modes = () => screen.getByRole("group", { name: "展示模式" });
const mode = (name: string) => within(modes()).getByRole("button", { name }) as HTMLButtonElement;
const post = (caption: string) => screen.getByText(caption).closest("[data-ui='wall-post']") as HTMLElement;
const wait = (ms: number) => act(() => new Promise<void>((resolve) => window.setTimeout(resolve, ms)));

async function openWall() {
  openAt("/groups/g1");
  fireEvent.click(await screen.findByRole("button", { name: "照片墙" }));
  return screen.findByText("十点吃面吗？这家开到两点。");
}

/** 相纸底部的评论行（FEY-C-93）：整行是去讨论页的链接。 */
const commentRow = (card: HTMLElement) => card.querySelector(".card__comments") as HTMLAnchorElement;

/** 卡头 ⋯ 打开操作面板点“回复”：照片墙底部弹出这张照片的评论输入条。 */
async function writeComment(card: HTMLElement) {
  fireEvent.click(within(card).getByRole("button", { name: "更多操作" }));
  fireEvent.click(within(await screen.findByRole("dialog", { name: "操作" })).getByRole("button", { name: /回复/ }));
  return screen.findByLabelText("写评论");
}

const NO_ROSTER = (id: string) => ({
  [`GET /api/groups/g1/reactions/photo/${id}`]: {
    body: { target: { type: "photo", id }, closed: false, removedEmojis: [], canManage: false, groups: [] },
  },
});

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
});

describe("每个群记住的模式和位置（只存本机）", () => {
  it("新群默认聊天模式；记下的模式、位置、看过的最新一张按群分开，内容不对时按新群处理", () => {
    expect(DEFAULT_GROUP_VIEW).toBe("timeline");
    expect(readGroupView("g1")).toEqual({ view: "timeline", anchors: {}, wallSeen: null });
    saveGroupViewMode("g1", "wall");
    saveViewAnchor("g1", "wall", { itemId: "i-p2", createdAt: SKEWERS.createdAt });
    saveWallSeen("g1", { itemId: "i-p1", createdAt: NOODLES.createdAt });
    expect(readGroupView("g1")).toEqual({
      view: "wall",
      anchors: { wall: { itemId: "i-p2", createdAt: SKEWERS.createdAt } },
      wallSeen: { itemId: "i-p1", createdAt: NOODLES.createdAt },
    });
    expect(readGroupView("g2").view).toBe("timeline");
    window.localStorage.setItem("fey.groupView.g3", "{oops");
    expect(readGroupView("g3").view).toBe("timeline");
    window.localStorage.setItem("fey.groupView.g4", JSON.stringify({ view: "grid", anchors: { wall: 3 } }));
    expect(readGroupView("g4")).toEqual({ view: "timeline", anchors: {}, wallSeen: null });
    expect(compareAnchor({ itemId: "a", createdAt: "2" }, { itemId: "b", createdAt: "1" })).toBeGreaterThan(0);
  });
});

describe("FEY-C-10 方案 A 照片墙", () => {
  it("群名下面有“聊天 / 照片墙”切换，新群是聊天；点照片墙立即切换并记住，只列本群照片，最新的在上", async () => {
    const server = serve();
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班 😭");
    expect(mode("聊天").getAttribute("aria-pressed")).toBe("true");
    expect(mode("照片墙").getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector(".navbar")?.contains(modes())).toBe(true);
    fireEvent.click(mode("照片墙"));
    await screen.findByText("十点吃面吗？这家开到两点。");
    expect(mode("照片墙").getAttribute("aria-pressed")).toBe("true");
    expect(readGroupView("g1").view).toBe("wall");
    expect(screen.queryByText("我十点半才下班 😭")).toBeNull();
    const posts = screen.getAllByRole("article");
    expect(posts.map((node) => node.dataset.photoId)).toEqual(["p1", "p2"]);
    // 照片墙平时不放输入框，右下角“发照片”进发照片，已选好本群。
    expect(screen.queryByLabelText("发消息")).toBeNull();
    // 右下角 56 的圆形主色按钮，只有线条相机图标，读屏念“发照片”，没有 emoji（FEY-C-93）。
    const fab = screen.getByRole("link", { name: "发照片" });
    expect(fab.getAttribute("href")).toBe("/camera/compose?group=g1");
    expect(fab.classList.contains("fab")).toBe(true);
    expect(fab.textContent).toBe("");
    expect(fab.querySelector("svg.icon")).toBeTruthy();
    expect(server.calls.some((call) => call.url === WALL)).toBe(true);
    // 再进群回到照片墙；没切换过的群仍是聊天。
    cleanup();
    openAt("/groups/g1");
    expect(await screen.findByText("十点吃面吗？这家开到两点。")).toBeTruthy();
    expect(mode("照片墙").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(mode("聊天"));
    expect(await screen.findByText("我十点半才下班 😭")).toBeTruthy();
    expect(readGroupView("g1").view).toBe("timeline");
    expect(screen.getByLabelText("发消息")).toBeTruthy();
  });

  it("每条是卡头和一张相纸：大图、配文、回应条、评论行（评论图标 + 最新一条 + 条数）；没有单独的“写评论”，没有回应的不显示“添加”", async () => {
    serve();
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    expect(within(noodles).getByText("小满")).toBeTruthy();
    expect(within(noodles).getByText(postTime(NOODLES.createdAt))).toBeTruthy();
    const image = within(noodles).getByRole("img") as HTMLImageElement;
    expect(image.getAttribute("src")).toBe("/api/groups/g1/photos/p1/image/thumb");
    expect(image.alt).toBe("小满 的照片：十点吃面吗？这家开到两点。");
    // 卡头在相纸外面，照片、配文、回应条、评论行在相纸里（FEY-C-93 方案 B）。
    const paper = noodles.querySelector(".paper") as HTMLElement;
    expect(paper.contains(noodles.querySelector(".card__meta"))).toBe(false);
    expect(paper.contains(image)).toBe(true);
    expect(within(paper).getByText("十点吃面吗？这家开到两点。").classList.contains("paper__caption")).toBe(true);
    const strip = paper.querySelector(".reactions") as HTMLElement;
    expect(
      within(strip)
        .getAllByRole("button")
        .map((chip) => chip.textContent || chip.getAttribute("aria-label")),
    ).toEqual(["🥢 3", "🔥 2", "添加回应"]);
    // 评论行：最新一条（回复写明回谁）和条数，整行去讨论页。
    const row = await within(paper).findByRole("link", { name: "3 条评论，最新 小鹿：还按营业时间分好了组。" });
    expect(row).toBe(commentRow(noodles));
    expect(row.getAttribute("href")).toBe("/groups/g1/photos/p1");
    expect(row.querySelector(".card__comments-latest")?.textContent).toBe("小鹿 回复 阿哲：还按营业时间分好了组。");
    expect(row.querySelector(".card__comments-count")?.textContent).toBe("3");
    expect(within(noodles).queryByText(/第一个到|她每次都说/)).toBeNull();
    expect(within(noodles).queryByText(/写评论/)).toBeNull();
    const skewers = post("老板说明天不出摊");
    expect(within(skewers).getByText("阿哲（我）")).toBeTruthy();
    expect(skewers.querySelector(".reactions")).toBeNull();
    expect(within(skewers).queryByRole("button", { name: "添加回应" })).toBeNull();
    // 没有评论：只写“评论”，不写条数。
    expect(commentRow(skewers).getAttribute("aria-label")).toBe("评论");
    expect(commentRow(skewers).textContent).toBe("评论");
    expect(within(skewers).queryByText(/写评论/)).toBeNull();
  });

  it("单击配文或大图进同一个讨论页；评论缩略是去讨论页的链接，不响应双击", async () => {
    const server = serve();
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    const list = await within(noodles).findByRole("link", { name: /^3 条评论/ });
    expect(list.hasAttribute("data-pressing")).toBe(false);
    expect(list.onpointerdown).toBeNull();
    // 双击评论缩略不快速回应。
    const before = server.calls.length;
    for (const _ of [1, 2]) {
      fireEvent.pointerDown(list, { pointerId: 9, pointerType: "touch", clientX: 10, clientY: 10, button: 0 });
      fireEvent.pointerUp(list, { pointerId: 9, pointerType: "touch", clientX: 10, clientY: 10, button: 0 });
    }
    await wait(GESTURE.doubleTapGapMs + 40);
    expect(server.calls.slice(before).filter((call) => call.key.startsWith("POST"))).toEqual([]);
    // 读屏的“激活”配文：进讨论页。
    fireEvent.click(within(noodles).getByText("十点吃面吗？这家开到两点。"));
    expect(await screen.findByRole("heading", { level: 1, name: "照片" })).toBeTruthy();
    expect(window.location.pathname).toBe("/groups/g1/photos/p1");
  });

  it("点评论缩略立即进讨论页；之后一小会儿的点按不响应，双击的第二下不落到讨论页的“回复”上", async () => {
    const server = serve();
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    fireEvent.click(await within(noodles).findByRole("link", { name: /^3 条评论，最新/ }));
    expect(window.location.pathname).toBe("/groups/g1/photos/p1");
    const first = (await screen.findByText("第一个到")).closest(".comment") as HTMLElement;
    const reply = within(first).getByRole("button", { name: "回复" });
    const quoted = () => document.querySelector(".composer__quote-text")?.textContent ?? null;
    fireEvent.click(reply);
    expect(quoted()).toBeNull();
    expect(server.calls.filter((call) => !call.key.startsWith("GET"))).toEqual([]);
    // 过了这段时间照常响应。
    await wait(GESTURE.afterNavigateMs + 20);
    fireEvent.click(reply);
    expect(quoted()).toBe("回复 阿琪：第一个到");
  });

  it("评论行的最新一条还没读到：先写“评论”和条数，读到以后换成最新一条", async () => {
    serve({
      "GET /api/groups/g1/photos/p1": "network",
      "GET /api/groups/g1/photos/p2": "network",
    });
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    const row = within(noodles).getByRole("link", { name: "3 条评论" });
    expect(row.getAttribute("href")).toBe("/groups/g1/photos/p1");
    expect(row.textContent).toBe("评论3");
    expect(commentRow(post("老板说明天不出摊")).textContent).toBe("评论");
  });

  it("发照片按钮往下滚时缩小（data-compact），往上滚、回到顶部恢复；手指抖一下不变", async () => {
    serve();
    await openWall();
    const fab = screen.getByRole("link", { name: "发照片" });
    let y = 0;
    const scrollY = vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
    const scrollTo = (next: number) => {
      y = next;
      fireEvent.scroll(window);
    };
    scrollTo(4);
    expect(fab.hasAttribute("data-compact")).toBe(false);
    scrollTo(200);
    expect(fab.hasAttribute("data-compact")).toBe(true);
    scrollTo(196);
    expect(fab.hasAttribute("data-compact")).toBe(true);
    scrollTo(120);
    expect(fab.hasAttribute("data-compact")).toBe(false);
    scrollTo(400);
    expect(fab.hasAttribute("data-compact")).toBe(true);
    scrollTo(0);
    expect(fab.hasAttribute("data-compact")).toBe(false);
    scrollY.mockRestore();
  });

  it("长图（高宽比 > 1.5）在照片墙从顶部显示，左下角写“长图”；普通照片没有", async () => {
    const tall = info("p5", XIAOLU, "这关终于过了", "2026-12-20T14:00:00.000Z", {
      thumb: { width: 390, height: 844 },
      full: { width: 1170, height: 2532 },
    });
    serve({
      [`GET ${WALL}`]: { body: { items: [...TIMELINE, photoItem(tall)], hasMore: false } },
      "GET /api/groups/g1/photos/p5": discussion(tall, []),
    });
    await openWall();
    const shot = post("这关终于过了");
    expect((within(shot).getByRole("img") as HTMLImageElement).dataset.top).toBe("true");
    expect(within(shot).getByText("长图")).toBeTruthy();
    const noodles = post("十点吃面吗？这家开到两点。");
    expect((within(noodles).getByRole("img") as HTMLImageElement).dataset.top).toBeUndefined();
    expect(within(noodles).queryByText("长图")).toBeNull();
  });

  it("照片墙里正在发、没发出去的照片也是相纸：卡头在相纸外，照片和配文在相纸里，上传进度和失败重试在相纸底部", async () => {
    // 上传一直不回：停在“上传中”；再换成马上失败的，看“没发出去”。
    const requests: { fail: () => void }[] = [];
    class HangingXhr {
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
        requests.push({ fail: () => this.events.dispatchEvent(new Event("error")) });
      }
    }
    vi.stubGlobal("XMLHttpRequest", HangingXhr);
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
    serve();
    await openWall();
    act(() => {
      queuePhotos("g1", [new Blob(["x"], { type: "image/jpeg" })], "上传中的这张");
    });
    const pending = (await screen.findByText("上传中的这张")).closest("[data-ui='wall-post']") as HTMLElement;
    expect(pending.dataset.state).toBe("sending");
    const paper = pending.querySelector(".paper") as HTMLElement;
    expect(paper).toBeTruthy();
    expect(paper.contains(pending.querySelector(".card__meta"))).toBe(false);
    expect(within(pending).getByText("阿哲（我）")).toBeTruthy();
    expect(within(paper).getByRole("img", { name: "阿哲 的照片：上传中的这张" }).getAttribute("src")).toBe(
      "blob:preview",
    );
    expect(within(paper).getByText("上传中的这张").classList.contains("paper__caption")).toBe(true);
    expect(within(paper).getByText("上传中 0%")).toBeTruthy();
    expect(paper.querySelector(".message__progress")).toBeTruthy();
    await act(async () => {
      requests[0]?.fail();
    });
    expect((await within(paper).findByRole("alert")).textContent).toBe("⚠ 没发出去");
    expect(within(paper).getByRole("button", { name: "重试" })).toBeTruthy();
  });

  it("卡头：头像、名字、时间一行，右边 ⋯ 打开和长按同一个操作面板（FEY-C-10 A1，规范第 6.5 节）", async () => {
    serve({
      "GET /api/groups/g1/reactions/photo/p1": {
        body: { target: { type: "photo", id: "p1" }, closed: false, removedEmojis: [], canManage: false, groups: [] },
      },
    });
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    const meta = noodles.querySelector(".card__meta") as HTMLElement;
    expect(Array.from(meta.querySelectorAll(".card__author, .card__time")).map((node) => node.textContent)).toEqual([
      "小满",
      postTime(NOODLES.createdAt),
    ]);
    expect(meta.querySelector(".avatar")?.getAttribute("data-size")).toBe("card");
    const more = within(noodles).getByRole("button", { name: "更多操作" });
    expect(more.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(more);
    const panel = await screen.findByRole("dialog", { name: "操作" });
    expect(noodles.hasAttribute("data-focused")).toBe(true);
    expect(within(panel).getByRole("button", { name: /回复/ })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: /举报/ })).toBeTruthy();
    // 自己的照片：同一个面板里有撤回。
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(within(post("老板说明天不出摊")).getByRole("button", { name: "更多操作" }));
    expect(
      within(await screen.findByRole("dialog", { name: "操作" })).getByRole("button", { name: /撤回/ }),
    ).toBeTruthy();
  });

  it("长按大图：整张卡片高亮，弹出底部操作面板；面板里“回复”在照片墙底部弹出评论输入条", async () => {
    serve({
      "GET /api/groups/g1/reactions/photo/p1": {
        body: { target: { type: "photo", id: "p1" }, closed: false, removedEmojis: [], canManage: false, groups: [] },
      },
    });
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    const image = within(noodles).getByRole("img").closest(".card__link") as HTMLElement;
    fireEvent.pointerDown(image, { pointerId: 3, pointerType: "touch", clientX: 50, clientY: 50, button: 0 });
    await wait(GESTURE.longPressMs + 30);
    fireEvent.pointerUp(image, { pointerId: 3, pointerType: "touch", clientX: 50, clientY: 50, button: 0 });
    fireEvent.pointerDown(document.body);
    const panel = await screen.findByRole("dialog", { name: "操作" });
    expect(noodles.hasAttribute("data-focused")).toBe(true);
    fireEvent.click(within(panel).getByRole("button", { name: /回复/ }));
    const input = await screen.findByLabelText("写评论");
    expect(screen.getByText("评论 小满 的照片")).toBeTruthy();
    expect(document.activeElement).toBe(input);
  });

  it("面板里“回复”在底部弹出输入条，草稿和讨论页同一份；发出去马上成为评论行里最新一条，评论数加一，不离开照片墙", async () => {
    const mine = comment("c9", AZHE, "我也去", "2026-12-20T13:20:00.000Z");
    const server = serve({ "POST /api/groups/g1/photos/p1/comments": { status: 201, body: mine }, ...NO_ROSTER("p1") });
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    await within(noodles).findByRole("link", { name: /^3 条评论，最新/ });
    const input = await writeComment(noodles);
    expect(screen.queryByRole("link", { name: "发照片" })).toBeNull();
    fireEvent.change(input, { target: { value: "我也去" } });
    expect(readDraft(draftKeys.comment("g1", "p1"))).toEqual({ text: "我也去", replyTo: null });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    // 发出后输入条收起，发照片回来；草稿清掉。
    expect(screen.queryByLabelText("写评论")).toBeNull();
    expect(screen.getByRole("link", { name: "发照片" })).toBeTruthy();
    expect(readDraft(draftKeys.comment("g1", "p1"))).toBeNull();
    const row = await within(noodles).findByRole("link", { name: "4 条评论，最新 阿哲：我也去" });
    expect(row.querySelector(".wall-comments__text")?.textContent).toBe("阿哲 我也去");
    const post_ = server.calls.find((call) => call.key === "POST /api/groups/g1/photos/p1/comments");
    expect(post_?.body).toMatchObject({ text: "我也去" });
    expect(post_?.body?.replyTo).toBeUndefined();
    expect(window.location.pathname).toBe("/groups/g1");
  });

  it("发评论失败：那条在评论行下面原位“没发出去 重试”；✕ 收起输入条，没发出的字留作草稿", async () => {
    const mine = comment("c9", AZHE, "我也去", "2026-12-20T13:20:00.000Z");
    serve({
      "POST /api/groups/g1/photos/p2/comments": ["network", { status: 201, body: { ...mine, photoId: "p2" } }],
      ...NO_ROSTER("p2"),
    });
    await openWall();
    const skewers = post("老板说明天不出摊");
    fireEvent.change(await writeComment(skewers), { target: { value: "我也去" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    const failed = await within(skewers).findByRole("alert");
    expect(failed.textContent).toBe("⚠ 没发出去");
    const line = failed.closest(".wall-comments__line") as HTMLElement;
    expect(line.querySelector(".wall-comments__text")?.textContent).toBe("阿哲 我也去");
    fireEvent.click(within(line).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(within(skewers).queryByRole("alert")).toBeNull());
    const sent = within(skewers).getByRole("link", { name: /我也去/ });
    expect(sent.querySelector(".wall-comments__text")?.textContent).toBe("阿哲 我也去");
    // ✕ 收起：没发的字留着，下次打开还在。
    fireEvent.change(await writeComment(skewers), { target: { value: "明天呢" } });
    fireEvent.click(screen.getByRole("button", { name: "收起评论" }));
    expect(screen.queryByLabelText("写评论")).toBeNull();
    expect(((await writeComment(skewers)) as HTMLInputElement).value).toBe("明天呢");
  });

  it("切回聊天模式：同一张照片的评论数以服务器为准，和照片墙里一样", async () => {
    const mine = comment("c9", AZHE, "我也去", "2026-12-20T13:20:00.000Z");
    const after = TIMELINE.map((item) =>
      item.kind === "photo" && item.photo.id === "p1" ? { ...item, photo: { ...item.photo, commentCount: 4 } } : item,
    );
    const threads = [
      { ...C1, replies: [] },
      { ...C2, replies: [C3] },
    ];
    serve({
      "POST /api/groups/g1/photos/p1/comments": { status: 201, body: mine },
      "GET /api/groups/g1/messages": { body: { items: after, hasMore: false } },
      // 第一次读讨论在照片墙里，发出去以后聊天里再读到的已经带上这一条。
      "GET /api/groups/g1/photos/p1": [
        discussion(NOODLES, threads),
        discussion({ ...NOODLES, commentCount: 4 }, [...threads, { ...mine, replies: [] }]),
      ],
      ...NO_ROSTER("p1"),
    });
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    await within(noodles).findByRole("link", { name: /^3 条评论/ });
    fireEvent.change(await writeComment(noodles), { target: { value: "我也去" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await within(noodles).findByRole("link", { name: /^4 条评论/ });
    fireEvent.click(mode("聊天"));
    expect(await screen.findByRole("link", { name: "4 条评论，最新 阿哲：我也去" })).toBeTruthy();
  });

  it("照片加载失败：只在那张图位“图片没加载出来 ↻ 重试”，点了只重载这一张；配文、回应照常", async () => {
    serve();
    await openWall();
    const noodles = post("十点吃面吗？这家开到两点。");
    fireEvent.error(within(noodles).getByRole("img"));
    const box = within(noodles).getByRole("img", { name: "小满 的照片：十点吃面吗？这家开到两点。" });
    expect(box.textContent).toContain("图片没加载出来");
    expect(within(noodles).getByText("十点吃面吗？这家开到两点。")).toBeTruthy();
    expect(noodles.querySelector(".reactions")).toBeTruthy();
    expect(post("老板说明天不出摊").querySelector("img")).toBeTruthy();
    fireEvent.click(within(box).getByRole("button", { name: "↻ 重试" }));
    expect((within(noodles).getByRole("img") as HTMLElement).tagName).toBe("IMG");
    expect(within(noodles).queryByText("图片没加载出来")).toBeNull();
  });

  it("点表情失败：在那条回应旁原位“⚠ 没点上 重试”，数字和高亮恢复到点之前", async () => {
    serve({ "POST /api/groups/g1/reactions/photo/p1": "network" });
    await openWall();
    const strip = post("十点吃面吗？这家开到两点。").querySelector(".reactions") as HTMLElement;
    fireEvent.click(within(strip).getByRole("button", { name: /🔥/ }));
    const failed = await within(strip).findByRole("alert");
    expect(failed.textContent).toBe("⚠ 没点上");
    expect(within(strip).getByRole("button", { name: /🔥/ }).textContent).toBe("🔥 2");
    expect(within(strip).getByRole("button", { name: /🔥/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("还没有照片：只写“还没有照片”，切换和发照片照常；最新一页没有照片时接着往前翻", async () => {
    const server = serve({
      [`GET ${WALL}`]: { body: { items: [textItem("m5", AQI, "有人吗", "2026-12-20T13:00:00.000Z")], hasMore: true } },
      [`GET /api/groups/g1/messages?before=m5&limit=${WALL_PAGE_SIZE}`]: {
        body: { items: [], hasMore: false },
      },
    });
    saveGroupViewMode("g1", "wall");
    openAt("/groups/g1");
    expect(await screen.findByText("还没有照片")).toBeTruthy();
    expect(server.calls.some((call) => call.url.includes("before=m5"))).toBe(true);
    expect(screen.getByRole("link", { name: "发照片" })).toBeTruthy();
    expect(mode("聊天")).toBeTruthy();
  });

  it("往前翻没读到：显示“没读到，重试”，点了接着翻", async () => {
    serve({
      [`GET ${WALL}`]: { body: { items: [textItem("m5", AQI, "有人吗", "2026-12-20T13:00:00.000Z")], hasMore: true } },
      [`GET /api/groups/g1/messages?before=m5&limit=${WALL_PAGE_SIZE}`]: [
        "network",
        { body: { items: [photoItem(SKEWERS)], hasMore: false } },
      ],
    });
    saveGroupViewMode("g1", "wall");
    openAt("/groups/g1");
    fireEvent.click(await screen.findByRole("button", { name: "没读到，重试" }));
    expect(await screen.findByText("老板说明天不出摊")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /更早的照片|没读到/ })).toBeNull();
  });

  it("回来时停在上次那张；那张撤回了就停在后面相邻的一张；离开期间别人的新照片只在顶部提示，点了回到最上面", async () => {
    const fresh = info("p3", XIAOLU, "夜宵外卖", "2026-12-20T14:00:00.000Z");
    const mineNew = info("p4", AZHE, "我刚拍的", "2026-12-20T14:05:00.000Z");
    const withdrawn: TimelineItem = {
      kind: "withdrawn",
      id: "i-p9",
      groupId: "g1",
      author: AQI,
      createdAt: "2026-12-20T12:00:00.000Z",
      was: "photo",
      withdrawnBy: "author",
    };
    serve({
      [`GET ${WALL}`]: {
        body: {
          items: [photoItem(SKEWERS), withdrawn, ...TIMELINE.slice(1), photoItem(fresh), photoItem(mineNew)],
          hasMore: false,
        },
      },
      "GET /api/groups/g1/photos/p3": discussion(fresh, []),
      "GET /api/groups/g1/photos/p4": discussion(mineNew, []),
    });
    saveGroupViewMode("g1", "wall");
    saveViewAnchor("g1", "wall", { itemId: "i-p9", createdAt: "2026-12-20T12:00:00.000Z" });
    saveWallSeen("g1", { itemId: "i-p1", createdAt: NOODLES.createdAt });
    const scrolled = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    // 滚回去以后不在最上面（jsdom 不会真的滚动）。
    vi.spyOn(window, "scrollY", "get").mockReturnValue(600);
    openAt("/groups/g1");
    await screen.findByText("老板说明天不出摊");
    // 撤回的那张不在照片墙里，停在它后面（更早）的那张。
    await waitFor(() =>
      expect(scrolled.mock.contexts.some((node) => (node as HTMLElement).dataset?.photoId === "p2")).toBe(true),
    );
    expect(screen.queryByText(/撤回了/)).toBeNull();
    // 只数别人发的。
    const pill = screen.getByRole("button", { name: "↑ 1 张新照片" });
    fireEvent.click(pill);
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
    expect(screen.queryByRole("button", { name: /张新照片/ })).toBeNull();
    expect(readGroupView("g1").wallSeen?.itemId).toBe("i-p4");
    vi.restoreAllMocks();
  });

  it("聊天模式：在最下面时回到最新处；上次往上翻着离开的，回来回到那条", async () => {
    serve();
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班 😭");
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, document.documentElement.scrollHeight);
    cleanup();
    saveViewAnchor("g1", "timeline", { itemId: "m1", createdAt: "2026-12-20T13:00:00.000Z" });
    const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班 😭");
    await waitFor(() =>
      expect(rects.mock.contexts.some((node) => (node as HTMLElement).dataset?.itemId === "m1")).toBe(true),
    );
    expect(screen.getByText("我十点半才下班 😭").closest("[data-item-id]")?.getAttribute("data-item-id")).toBe("m1");
    vi.restoreAllMocks();
  });
});
