import type { ReactionCount, ReactionSummary, SuperReactionMark, TimelineItem } from "@friends-eye/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { WALL_PAGE_SIZE } from "../src/pages/photoWall.js";
import { STICKER_LIMIT, SuperStickers, stickersOf } from "../src/pages/superStickers.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { resetSuperReactionState } from "../src/state/superReactions.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/**
 * FEY-C-94（方案 B 相纸）：回应条的新样子和照片右上角的超级回应贴纸。
 * 数据和设计说明 FEY-C-86 第 4.4 节的示例一致：小鹿的草莓塔，😂 3 人都是超级回应，🔥 2 人里只有我发了超级。
 */

const QIQI = { id: "u1", nickname: "七七" };
const AZHE = { id: "u2", nickname: "阿哲" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const TANG = { id: "u4", nickname: "糖糖" };
const ME: Reply = { body: AZHE };
const T0 = "2026-12-20T13:10:00.000Z";
const at = (minute: number) => `2026-12-20T07:${String(minute).padStart(2, "0")}:00.000Z`;

const mark = (id: string, user: typeof AZHE, minute: number): SuperReactionMark => ({
  id,
  user,
  sentAt: at(minute),
  seen: true,
});
function count(emoji: string, n: number, supers: SuperReactionMark[] = [], mine = false): ReactionCount {
  return { emoji, count: n, mine, codeword: null, supers };
}
const summary = (...counts: ReactionCount[]): ReactionSummary => ({ closed: false, counts });

/** 设计说明 4.4 的示例。 */
const TART = summary(
  count("🤤", 3),
  count("🔥", 2, [mark("s1", AZHE, 33)], true),
  count("😂", 3, [mark("s2", QIQI, 31), mark("s3", TANG, 32), mark("s4", XIAOLU, 34)]),
  count("👍", 1),
);

const GROUP: Reply = {
  body: {
    id: "g1",
    name: "三点半下午茶",
    createdAt: T0,
    members: [QIQI, AZHE, XIAOLU, TANG].map((member) => ({ ...member, joinedAt: T0 })),
  },
};

function photo(id: string, caption: string, reactions: ReactionSummary, count = 1): TimelineItem {
  return {
    kind: "photo",
    id: `i-${id}`,
    groupId: "g1",
    author: XIAOLU,
    createdAt: T0,
    photo: {
      id,
      groupId: "g1",
      author: XIAOLU,
      caption,
      createdAt: T0,
      full: { width: 2560, height: 1920 },
      thumb: { width: 480, height: 360 },
      images: Array.from({ length: count }, (_, index) => ({
        id: index === 0 ? id : `${id}-${index}`,
        full: { width: 2560, height: 1920 },
        thumb: { width: 480, height: 360 },
      })),
      commentCount: 0,
      reactions,
    },
  };
}
const text = (id: string, body: string, reactions: ReactionSummary): TimelineItem => ({
  kind: "text",
  id,
  groupId: "g1",
  author: QIQI,
  text: body,
  createdAt: T0,
  reactions,
});

function open(items: TimelineItem[]) {
  fakeServer({
    "GET /api/groups/g1": GROUP,
    "GET /api/me": ME,
    "GET /api/groups/g1/messages": { body: { items, hasMore: false } },
    [`GET /api/groups/g1/messages?limit=${WALL_PAGE_SIZE}`]: { body: { items, hasMore: false } },
  });
  window.history.replaceState(null, "", "/groups/g1");
  return render(<App />);
}

/** 照片上的贴纸，按从第一张到第三张排（DOM 里倒着排，第一张压在最上面）。 */
const stickersIn = (scope: Element) =>
  [...scope.querySelectorAll<HTMLElement>(".paper__frame .sticker")]
    .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
    .map((sticker) => sticker.textContent);

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetGroupReactions();
  resetSuperReactionState();
});

afterEach(() => {
  cleanup();
  resetSuperReactionState();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("照片上的贴纸和回应条怎么对应（设计说明 FEY-C-86 第 4.4 节）", () => {
  it("每个发过超级回应的表情一张；次数是这个表情的超级回应次数，按次数从多到少排", () => {
    expect(stickersOf(TART.counts)).toEqual([
      { emoji: "😂", times: 3 },
      { emoji: "🔥", times: 1 },
    ]);
  });

  it("次数一样多时最早发的在前；最多 3 张；没有超级回应时没有贴纸", () => {
    const counts = [
      count("❤️", 1, [mark("a", QIQI, 46)]),
      count("👏", 1, [mark("b", QIQI, 47)]),
      count("😍", 1, [mark("c", QIQI, 43)]),
      count("🎉", 5, [mark("d", XIAOLU, 45), mark("e", TANG, 44)]),
      count("👍", 4),
    ];
    expect(stickersOf(counts)).toEqual([
      { emoji: "🎉", times: 2 },
      { emoji: "😍", times: 1 },
      { emoji: "❤️", times: 1 },
    ]);
    expect(STICKER_LIMIT).toBe(3);
    expect(stickersOf([count("👍", 4), count("🔥", 1)])).toEqual([]);
  });
});

describe("FEY-C-94 回应条（方案 B）和照片上的超级回应贴纸", () => {
  it("聊天里的照片：右上角贴纸和回应条一一对应，1 次不写数字；回应条上没有 ✦，超级回应的表情带细圈", async () => {
    open([photo("p1", "新开的那家，草莓塔！", TART), text("m1", "明天谁去看展？", summary(count("😂", 2)))]);
    const paper = (await screen.findByText("新开的那家，草莓塔！")).closest("[data-ui='photo-bubble']") as HTMLElement;
    expect(stickersIn(paper)).toEqual(["😂×3", "🔥"]);
    const stickers = paper.querySelector(".stickers") as HTMLElement;
    // 贴纸在照片上面一层，只是装饰：读屏不念，不挡点按
    expect(stickers.getAttribute("aria-hidden")).toBe("true");
    expect(stickers.parentElement?.classList.contains("paper__frame")).toBe(true);

    const strip = paper.querySelector(".reactions") as HTMLElement;
    const chips = within(strip).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent || chip.getAttribute("aria-label"))).toEqual([
      "🤤 3",
      "🔥 2",
      "😂 3",
      "👍 1",
      "添加回应",
    ]);
    expect(chips.map((chip) => chip.getAttribute("data-tone"))).toEqual([null, "super", "super", null, "add"]);
    expect(strip.textContent).not.toContain("✦");
    expect(strip.textContent).not.toContain("＋");
    // 数字是角标：表情和数字各自一个元素
    expect(chips[1]?.querySelector(".chip__emoji")?.textContent).toBe("🔥");
    expect(chips[1]?.querySelector(".chip__count")?.textContent).toBe("2");

    // 文字消息上没有贴纸
    const message = screen.getByText("明天谁去看展？").closest(".message") as HTMLElement;
    expect(message.querySelector(".sticker")).toBeNull();
  });

  it("照片墙：同样的贴纸；没有超级回应、回应关了的照片上没有贴纸", async () => {
    open([
      photo("p1", "新开的那家，草莓塔！", TART),
      photo("p2", "周末爬山", summary(count("👍", 2))),
      photo("p3", "关了回应", { closed: true, counts: TART.counts }),
    ]);
    await screen.findByText("新开的那家，草莓塔！");
    fireEvent.click(await screen.findByRole("button", { name: "照片墙" }));
    const post = (caption: string) => screen.getByText(caption).closest("[data-ui='wall-post']") as HTMLElement | null;
    await waitFor(() => expect(post("新开的那家，草莓塔！")).toBeTruthy());
    expect(stickersIn(post("新开的那家，草莓塔！") as HTMLElement)).toEqual(["😂×3", "🔥"]);
    expect(post("周末爬山")?.querySelector(".sticker")).toBeNull();
    expect(post("关了回应")?.querySelector(".sticker")).toBeNull();
  });

  it("一批照片（FEY-C-87）：聊天里贴在叠放的第一张上；照片墙横滑时贴纸在横滑条外层（“1/N”下面）", async () => {
    open([photo("p1", "周末爬山", TART, 3)]);
    const paper = (await screen.findByText("周末爬山")).closest("[data-ui='photo-bubble']") as HTMLElement;
    expect(stickersIn(paper)).toEqual(["😂×3", "🔥"]);
    fireEvent.click(await screen.findByRole("button", { name: "照片墙" }));
    await waitFor(() => expect(screen.getByText("周末爬山").closest("[data-ui='wall-post']")).toBeTruthy());
    const post = screen.getByText("周末爬山").closest("[data-ui='wall-post']") as HTMLElement;
    const stickers = post.querySelector(".photo-batch > .stickers") as HTMLElement;
    expect(stickers).toBeTruthy();
    expect(
      [...stickers.querySelectorAll<HTMLElement>(".sticker")]
        .sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
        .map((sticker) => sticker.textContent),
    ).toEqual(["😂×3", "🔥"]);
    // 横滑的每一张上不另贴
    expect(post.querySelectorAll(".photo-carousel .sticker")).toHaveLength(0);
  });

  it("后来才有的贴纸带 data-new（淡入）；一开始就有的不带", async () => {
    const server = open([photo("p1", "新开的那家，草莓塔！", TART)]);
    const paper = (await screen.findByText("新开的那家，草莓塔！")).closest("[data-ui='photo-bubble']") as HTMLElement;
    expect([...paper.querySelectorAll(".sticker")].map((sticker) => sticker.hasAttribute("data-new"))).toEqual([
      false,
      false,
    ]);
    // 同一个组件里多出一个超级表情（🙌 有人发了超级回应）：直接用组件验证。
    server.unmount();
    const view = render(<SuperStickers counts={TART.counts} />);
    view.rerender(<SuperStickers counts={[...TART.counts, count("🙌", 1, [mark("s9", TANG, 50)])]} />);
    const fresh = [...document.querySelectorAll<HTMLElement>(".sticker")].find(
      (sticker) => sticker.dataset.sticker === "🙌",
    );
    expect(fresh?.hasAttribute("data-new")).toBe(true);
    expect(fresh?.dataset.index).toBe("3");
  });
});
