import type { PhotoInfo, ReactionSummary, TimelineItem } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { WALL_PAGE_SIZE } from "../src/pages/photoWall.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { readGroupView } from "../src/state/groupView.js";
import { resetOutbox } from "../src/state/outbox.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/** FEY-C-89：群聊页在中间左右滑，在“聊天”和“照片墙”之间切换（规范第 7 节）。 */

const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const NONE: ReactionSummary = { closed: false, counts: [] };

const GROUP: Reply = {
  body: {
    id: "g1",
    name: "深夜食堂",
    createdAt: "2026-12-20T10:00:00.000Z",
    members: [XIAOMAN, AZHE].map((member) => ({ ...member, joinedAt: "2026-12-20T10:00:00.000Z" })),
  },
};

const NOODLES: PhotoInfo = {
  id: "p1",
  groupId: "g1",
  author: XIAOMAN,
  caption: "十点吃面吗？",
  createdAt: "2026-12-20T13:10:00.000Z",
  full: { width: 2560, height: 1920 },
  thumb: { width: 480, height: 360 },
  images: [{ id: "p1", full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
  commentCount: 0,
  reactions: NONE,
};

const TIMELINE: TimelineItem[] = [
  {
    kind: "text",
    id: "m1",
    groupId: "g1",
    author: XIAOMAN,
    text: "我十点半才下班",
    createdAt: "2026-12-20T13:00:00.000Z",
    reactions: NONE,
  },
  { kind: "photo", id: "i-p1", groupId: "g1", author: XIAOMAN, createdAt: NOODLES.createdAt, photo: NOODLES },
];

function serve() {
  return fakeServer({
    "GET /api/groups": { body: { groups: [{ id: "g1", name: "深夜食堂" }] } },
    "GET /api/pulls": { body: { pulls: [] } },
    "GET /api/groups/g1": GROUP,
    "GET /api/me": { body: AZHE },
    "GET /api/groups/g1/messages": { body: { items: TIMELINE, hasMore: false } },
    [`GET /api/groups/g1/messages?limit=${WALL_PAGE_SIZE}`]: { body: { items: TIMELINE, hasMore: false } },
  });
}

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

/** 派发一次触摸；at 是事件时间（毫秒），用来算松手速度；others 是另外还按在屏幕上的手指数。 */
function touch(
  type: "touchstart" | "touchmove" | "touchend",
  target: EventTarget,
  x: number,
  y: number,
  at: number,
  others = 0,
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = [{ clientX: x, clientY: y }];
  const rest = Array.from({ length: others }, () => ({ clientX: 300, clientY: 600 }));
  Object.defineProperties(event, {
    touches: { value: type === "touchend" ? rest : [...point, ...rest] },
    changedTouches: { value: point },
    timeStamp: { value: at },
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** 一次拖动：起手、几步移动（每步隔 stepMs），松手。 */
function drag(target: EventTarget, from: [number, number], to: [number, number], stepMs = 100, steps = 4) {
  touch("touchstart", target, from[0], from[1], 0);
  for (let step = 1; step <= steps; step += 1) {
    const x = from[0] + ((to[0] - from[0]) * step) / steps;
    const y = from[1] + ((to[1] - from[1]) * step) / steps;
    touch("touchmove", target, x, y, step * stepMs);
  }
  touch("touchend", target, to[0], to[1], steps * stepMs + 10);
}

const root = document.documentElement;
const mode = (name: string) =>
  within(screen.getByRole("group", { name: "展示模式" })).getByRole("button", { name }) as HTMLButtonElement;
const current = () => (mode("聊天").getAttribute("aria-pressed") === "true" ? "聊天" : "照片墙");
const area = () => document.querySelector<HTMLElement>(".view-swipe");

/** 进场动画放完。jsdom 没有 AnimationEvent，React 改听带前缀的事件名，两个都派发。 */
function endAnimation(element: Element) {
  act(() => {
    for (const type of ["animationend", "webkitAnimationEnd"])
      element.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

async function openChat() {
  openAt("/groups/g1");
  return screen.findByText("我十点半才下班");
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetOutbox();
  resetGroupReactions();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
});

afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
});

describe("群聊左右滑切换聊天 / 照片墙（FEY-C-89，规范第 7 节）", () => {
  it("往左滑：内容跟手，切换条白块按拖过的比例跟着移；过 1/3 宽松手换到照片墙并记住，照片墙从右边进来", async () => {
    serve();
    const message = await openChat();
    touch("touchstart", message, 300, 400, 0);
    touch("touchmove", message, 250, 402, 100);
    const move = touch("touchmove", message, 161, 404, 200);
    expect(move.defaultPrevented).toBe(true);
    expect(root.dataset.viewSwipe).toBe("follow");
    expect(root.style.getPropertyValue("--view-swipe-x")).toBe("-139px");
    expect(Number(root.style.getPropertyValue("--view-swipe-progress"))).toBeCloseTo(139 / 390);
    expect(current()).toBe("聊天");
    touch("touchend", message, 161, 404, 210);
    expect(await screen.findByText("十点吃面吗？")).toBeTruthy();
    expect(current()).toBe("照片墙");
    expect(readGroupView("g1").view).toBe("wall");
    expect(root.dataset.viewSwipe).toBeUndefined();
    expect(root.style.getPropertyValue("--view-swipe-x")).toBe("");
    expect(area()?.dataset.enter).toBe("next");
    // 照片墙不放输入框，和点切换条一样。
    expect(screen.queryByLabelText("发消息")).toBeNull();
  });

  it("照片墙往右滑回聊天，从左边进来；动画放完不再带进场方向，之后点切换条换的不做位移", async () => {
    serve();
    await openChat();
    fireEvent.click(mode("照片墙"));
    const photo = await screen.findByText("十点吃面吗？");
    expect(area()?.dataset.enter).toBeUndefined();
    drag(photo, [100, 400], [260, 410]);
    expect(await screen.findByText("我十点半才下班")).toBeTruthy();
    expect(current()).toBe("聊天");
    const entered = area();
    expect(entered?.dataset.enter).toBe("prev");
    if (entered) endAnimation(entered);
    expect(area()?.dataset.enter).toBeUndefined();
    fireEvent.click(mode("照片墙"));
    await screen.findByText("十点吃面吗？");
    expect(area()?.dataset.enter).toBeUndefined();
  });

  it("没拖够、也没甩快：松手弹回，不切换", async () => {
    serve();
    const message = await openChat();
    drag(message, [300, 400], [220, 400], 200);
    expect(root.dataset.viewSwipe).toBe("cancel");
    expect(root.style.getPropertyValue("--view-swipe-x")).toBe("0px");
    await waitFor(() => expect(root.dataset.viewSwipe).toBeUndefined());
    expect(current()).toBe("聊天");
    expect(readGroupView("g1").view).toBe("timeline");
  });

  it("拖得不多但往左甩得快也切换", async () => {
    serve();
    const message = await openChat();
    drag(message, [300, 400], [200, 400], 20);
    expect(await screen.findByText("十点吃面吗？")).toBeTruthy();
    expect(current()).toBe("照片墙");
  });

  it("聊天再往右、照片墙再往左没有下一种：不跟手、不拦滚动", async () => {
    serve();
    const message = await openChat();
    touch("touchstart", message, 100, 400, 0);
    const move = touch("touchmove", message, 300, 400, 100);
    expect(move.defaultPrevented).toBe(false);
    expect(root.dataset.viewSwipe).toBeUndefined();
    touch("touchend", message, 300, 400, 110);
    expect(current()).toBe("聊天");
    fireEvent.click(mode("照片墙"));
    const photo = await screen.findByText("十点吃面吗？");
    drag(photo, [300, 400], [40, 400]);
    expect(root.dataset.viewSwipe).toBeUndefined();
    expect(current()).toBe("照片墙");
  });

  it("从左边缘起手往右仍是返回上一页，不切换", async () => {
    serve();
    openAt("/chats");
    fireEvent.click(await screen.findByRole("link", { name: /深夜食堂/ }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1"));
    fireEvent.click(await screen.findByRole("button", { name: "照片墙" }));
    const photo = await screen.findByText("十点吃面吗？");
    drag(photo, [8, 400], [260, 400], 200);
    expect(root.dataset.viewSwipe).toBeUndefined();
    await waitFor(() => expect(window.location.pathname).toBe("/chats"));
    expect(readGroupView("g1").view).toBe("wall");
  });

  it("竖着滑是滚动：不跟手、不拦；浏览器已经在滚（移动不能拦）时也不接", async () => {
    serve();
    const message = await openChat();
    touch("touchstart", message, 300, 400, 0);
    const move = touch("touchmove", message, 280, 300, 100);
    expect(move.defaultPrevented).toBe(false);
    touch("touchmove", message, 100, 300, 200);
    touch("touchend", message, 100, 300, 210);
    expect(root.dataset.viewSwipe).toBeUndefined();
    expect(current()).toBe("聊天");
    // 斜着先竖后横：方向在过了 10px 时就定了，之后再横着拖也不切换。
    drag(message, [300, 400], [300, 200]);
    expect(current()).toBe("聊天");
    // 浏览器已经接手滚动：touchmove 不能拦。
    touch("touchstart", message, 300, 400, 0);
    const scrolling = new Event("touchmove", { bubbles: true, cancelable: false });
    Object.defineProperties(scrolling, {
      touches: { value: [{ clientX: 150, clientY: 400 }] },
      timeStamp: { value: 100 },
    });
    act(() => {
      message.dispatchEvent(scrolling);
    });
    expect(root.dataset.viewSwipe).toBeUndefined();
    touch("touchend", message, 150, 400, 110);
    expect(current()).toBe("聊天");
  });

  it("长按卡片或面板开着、起手在导航栏、输入条或输入框上：都不切换", async () => {
    serve();
    const message = await openChat();
    const veil = document.createElement("div");
    veil.className = "press-veil";
    document.body.append(veil);
    drag(message, [300, 400], [40, 400]);
    veil.remove();
    expect(current()).toBe("聊天");
    drag(mode("聊天"), [300, 80], [40, 80]);
    expect(current()).toBe("聊天");
    drag(screen.getByLabelText("发消息"), [300, 800], [40, 800]);
    expect(current()).toBe("聊天");
    expect(root.dataset.viewSwipe).toBeUndefined();
  });

  it("在一批照片的横滑条上、发照片页的照片格子上横着拖：是照片自己左右滑或排顺序，不切换（FEY-C-87）", async () => {
    const batch: PhotoInfo = {
      ...NOODLES,
      images: [...NOODLES.images, { id: "p1-1", full: NOODLES.full, thumb: NOODLES.thumb }],
    };
    const items = [TIMELINE[0] as TimelineItem, { ...(TIMELINE[1] as TimelineItem), photo: batch } as TimelineItem];
    fakeServer({
      "GET /api/groups": { body: { groups: [{ id: "g1", name: "深夜食堂" }] } },
      "GET /api/pulls": { body: { pulls: [] } },
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: AZHE },
      "GET /api/groups/g1/messages": { body: { items, hasMore: false } },
      [`GET /api/groups/g1/messages?limit=${WALL_PAGE_SIZE}`]: { body: { items, hasMore: false } },
      "GET /api/groups/g1/photos/p1": {
        body: { photo: { ...batch, group: { id: "g1", name: "深夜食堂" } }, threads: [] },
      },
    });
    await openChat();
    fireEvent.click(mode("照片墙"));
    const track = (await screen.findByText("1/2")).parentElement?.querySelector(".photo-carousel__track");
    drag(track as Element, [60, 400], [360, 400]);
    expect(current()).toBe("照片墙");
    expect(root.dataset.viewSwipe).toBeUndefined();
  });

  it("照片墙里从右下角的发照片按钮上起手横滑：不切换（FEY-C-93 按钮改成 .fab）", async () => {
    serve();
    await openChat();
    fireEvent.click(mode("照片墙"));
    await screen.findByText("十点吃面吗？");
    const fab = screen.getByRole("link", { name: "发照片" });
    expect(fab.classList.contains("fab")).toBe(true);
    drag(fab, [100, 780], [300, 780]);
    expect(current()).toBe("照片墙");
    expect(root.dataset.viewSwipe).toBeUndefined();
  });

  it("长按成立（弹出卡片）以后再横着拖：不切换", async () => {
    serve();
    const message = await openChat();
    touch("touchstart", message, 300, 400, 0);
    touch("touchmove", message, 296, 400, 100);
    const veil = document.createElement("div");
    veil.className = "press-veil";
    document.body.append(veil);
    touch("touchmove", message, 100, 400, 200);
    touch("touchend", message, 100, 400, 210);
    veil.remove();
    expect(root.dataset.viewSwipe).toBeUndefined();
    expect(current()).toBe("聊天");
  });

  it("拖着的时候第二根手指按下又抬起：手势照常结束", async () => {
    serve();
    const message = await openChat();
    touch("touchstart", message, 300, 400, 0);
    touch("touchmove", message, 200, 400, 100);
    touch("touchstart", message, 200, 400, 150, 1);
    touch("touchend", message, 200, 400, 160, 1);
    expect(root.dataset.viewSwipe).toBe("follow");
    touch("touchmove", message, 120, 400, 300);
    touch("touchend", message, 120, 400, 310);
    expect(await screen.findByText("十点吃面吗？")).toBeTruthy();
    expect(root.dataset.viewSwipe).toBeUndefined();
  });

  it("离开群聊页时收掉拖到一半的状态", async () => {
    serve();
    const message = await openChat();
    touch("touchstart", message, 300, 400, 0);
    touch("touchmove", message, 200, 400, 100);
    expect(root.dataset.viewSwipe).toBe("follow");
    cleanup();
    expect(root.dataset.viewSwipe).toBeUndefined();
    expect(root.style.getPropertyValue("--view-swipe-x")).toBe("");
  });
});
