import type {
  PhotoComment,
  PhotoDiscussionResponse,
  PhotoFeedItem,
  PhotoInfo,
  TextTimelineItem,
  TimelineItem,
} from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { chatPhotoBox } from "../src/pages/chatParts.js";
import { postTime, shortDate } from "../src/pages/chatText.js";
import { releasePhotos } from "../src/state/compose.js";
import { draftKeys, writeDraft } from "../src/state/drafts.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { resetOutbox } from "../src/state/outbox.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const AQI = { id: "u4", nickname: "阿琪" };

const ME: Reply = { body: XIAOMAN };
const FORBIDDEN: Reply = { status: 403, body: { error: "forbidden", message: "没有权限" } };
const SIGNED_OUT: Reply = { status: 401, body: { error: "unauthorized", message: "请先登录" } };

const T0 = "2026-12-20T13:10:00.000Z";
/** 这里的内容都还没有回应；回应条见 reactions.test.tsx。 */
const NO_REACTIONS = { closed: false, counts: [] };

function groupDetail(id: string, name: string, size: number): Reply {
  return {
    body: {
      id,
      name,
      createdAt: T0,
      members: Array.from({ length: size }, (_, index) => ({
        id: `u${index + 1}`,
        nickname: `人${index}`,
        joinedAt: T0,
      })),
    },
  };
}

const MY_GROUPS: Reply = {
  body: {
    groups: [
      { id: "g1", name: "深夜食堂" },
      { id: "g2", name: "404 宿舍" },
    ],
  },
};

function photoInfo(id: string, groupId: string, author: typeof XIAOMAN, caption: string, commentCount = 0): PhotoInfo {
  return {
    id,
    groupId,
    author,
    caption,
    createdAt: T0,
    full: { width: 2560, height: 1920 },
    thumb: { width: 480, height: 360 },
    images: [{ id, full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
    commentCount,
    reactions: NO_REACTIONS,
  };
}

function photoItem(info: PhotoInfo, itemId = `i-${info.id}`, createdAt = info.createdAt): TimelineItem {
  return { kind: "photo", id: itemId, groupId: info.groupId, author: info.author, createdAt, photo: info };
}

function textItem(id: string, author: typeof XIAOMAN, text: string, createdAt: string): TextTimelineItem {
  return { kind: "text", id, groupId: "g1", author, text, createdAt, reactions: NO_REACTIONS };
}

const P1 = photoInfo("p1", "g1", XIAOMAN, "十点吃面吗？这家开到两点。", 2);
const TIMELINE_G1: Reply = {
  body: {
    items: [
      photoItem(P1, "i1", "2026-12-20T13:10:00.000Z"),
      textItem("i2", AQI, "我十点半才下班 😭", "2026-12-20T13:11:00.000Z"),
      textItem("i3", XIAOMAN, "那就十点半，等你", "2026-12-20T13:12:00.000Z"),
    ],
    hasMore: false,
  },
};
const EMPTY_TIMELINE: Reply = { body: { items: [], hasMore: false } };

function comment(
  id: string,
  author: typeof XIAOMAN,
  text: string,
  replyTo: { commentId: string; author: typeof XIAOMAN } | null = null,
): PhotoComment {
  return {
    id,
    photoId: "p1",
    author,
    text,
    withdrawn: false,
    createdAt: T0,
    parentId: replyTo?.commentId ?? null,
    replyTo,
    reactions: NO_REACTIONS,
  };
}

const C1 = comment("c1", AZHE, "她每次都说随便吃，收藏夹里有 47 家面馆。");
const C2 = comment("c2", XIAOLU, "还按营业时间分好了组。", { commentId: "c1", author: AZHE });
const DISCUSSION: PhotoDiscussionResponse = {
  photo: { ...P1, group: { id: "g1", name: "深夜食堂" } },
  threads: [{ ...C1, replies: [C2] }],
};

/** 假的上传请求：记下发出的表单，由测试决定进度、成功或失败。 */
class FakeXhr {
  static sent: FakeXhr[] = [];
  readonly upload = new EventTarget();
  private readonly events = new EventTarget();
  method = "";
  url = "";
  status = 0;
  responseText = "";
  withCredentials = false;
  form: FormData | null = null;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader() {}
  addEventListener(type: string, listener: EventListener) {
    this.events.addEventListener(type, listener);
  }
  send(form: FormData) {
    this.form = form;
    FakeXhr.sent.push(this);
  }
  progress(loaded: number, total: number) {
    act(() => {
      this.upload.dispatchEvent(Object.assign(new Event("progress"), { lengthComputable: true, loaded, total }));
    });
  }
  async respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    await act(async () => {
      this.events.dispatchEvent(new Event("load"));
    });
  }
  async fail() {
    await act(async () => {
      this.events.dispatchEvent(new Event("error"));
    });
  }
}

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const heading = () => screen.getByRole("heading", { level: 1 });
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const page = () => document.querySelector(".page") as HTMLElement;

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetOutbox();
  resetGroupReactions();
  releasePhotos();
  FakeXhr.sent = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(async () => {
  cleanup();
  // 关面板时会退掉它在历史记录里垫的那一条（下一轮事件循环）；等它退完再开始下一个用例。
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
});

describe("B1 群聊列表", () => {
  it("列出我所在的群；有没发出去的消息或评论时显示 [草稿]", async () => {
    fakeServer({ "GET /api/groups": MY_GROUPS });
    writeDraft(draftKeys.comment("g2", "p9"), { text: "还按营业时间分好了", replyTo: null });
    openAt("/chats");
    const list = await screen.findByRole("list", { name: "群聊" });
    const rows = within(list).getAllByRole("link");
    expect(rows.map((row) => row.getAttribute("href"))).toEqual(["/groups/g1", "/groups/g2"]);
    expect(rows[0]?.textContent).toBe("深深夜食堂");
    expect(rows[1]?.textContent).toContain("[草稿]还按营业时间分好了");
  });

  it("没有群时只写“没有群聊”，下面一个“建群”主按钮，和导航栏的“＋”去同一页（FEY-C-73）", async () => {
    fakeServer({ "GET /api/groups": { body: { groups: [] } } });
    openAt("/chats");
    expect(await screen.findByText("没有群聊")).toBeTruthy();
    const create = screen.getByRole("link", { name: "建群" });
    expect(create.getAttribute("href")).toBe("/groups/new");
    expect(screen.getByRole("link", { name: "新建群" }).getAttribute("href")).toBe("/groups/new");
  });

  it("没登录时原位显示登录；网络连不上可以重试", async () => {
    fakeServer({ "GET /api/groups": [SIGNED_OUT] });
    openAt("/chats");
    expect(await screen.findByRole("form", { name: "登录" })).toBeTruthy();
    expect(heading().textContent).toBe("群聊");
    expect(screen.queryByText("没有群聊")).toBeNull();
    cleanup();
    fakeServer({ "GET /api/groups": ["network", MY_GROUPS] });
    openAt("/chats");
    fireEvent.click(await screen.findByRole("button", { name: "重试" }));
    expect(await screen.findByRole("list", { name: "群聊" })).toBeTruthy();
  });
});

describe("聊天里照片的大小（FEY-C-93，规范第 6.13 节）", () => {
  it("先取照片区宽 260、高按比例；最矮 96、最高 240，缩窄不到 160 宽的长图用 160 × 240 从顶部显示", () => {
    // 横图 4:3：260 宽，高按比例
    expect(chatPhotoBox({ width: 1200, height: 900 })).toEqual({ width: 260, height: 195, long: false });
    // 全景 3:1：比 96 还矮，用 96 高、左右居中裁
    expect(chatPhotoBox({ width: 1500, height: 500 })).toEqual({ width: 260, height: 96, long: false });
    // 比 240 还高：先缩窄让高 = 240，不裁
    expect(chatPhotoBox({ width: 1000, height: 1000 })).toEqual({ width: 240, height: 240, long: false });
    expect(chatPhotoBox({ width: 900, height: 1200 })).toEqual({ width: 180, height: 240, long: false });
    // 高宽比正好 1.5：缩到 160 宽，还不算长图
    expect(chatPhotoBox({ width: 1000, height: 1500 })).toEqual({ width: 160, height: 240, long: false });
    // 9:16 竖图、手机长截图（9:19.5）：长图
    expect(chatPhotoBox({ width: 900, height: 1600 })).toEqual({ width: 160, height: 240, long: true });
    expect(chatPhotoBox({ width: 1170, height: 2532 })).toEqual({ width: 160, height: 240, long: true });
    // 没有宽高（异常数据、本机预览还没下来）时按 4:3 占位
    expect(chatPhotoBox({ width: 0, height: 0 })).toEqual({ width: 260, height: 195, long: false });
  });
});

describe("聊天里的长图（FEY-C-93）", () => {
  it("手机长截图按 160 × 240 从顶部显示，左下角“长图”；点开讨论页是不限高的完整原图", async () => {
    const tall = { ...P1, thumb: { width: 390, height: 844 }, full: { width: 1170, height: 2532 } };
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": { body: { items: [photoItem(tall, "i1", T0)], hasMore: false } },
      "GET /api/groups/g1/photos/p1": { body: { ...DISCUSSION, photo: { ...DISCUSSION.photo, ...tall } } },
      "GET /api/me/sent-entries": { body: { entries: [] } },
    });
    openAt("/groups/g1");
    const image = (await screen.findByRole("img", { name: /小满 的照片/ })) as HTMLImageElement;
    expect([image.getAttribute("width"), image.getAttribute("height")]).toEqual(["160", "240"]);
    expect(image.dataset.top).toBe("true");
    expect(within(image.closest(".paper__frame") as HTMLElement).getByText("长图")).toBeTruthy();
    fireEvent.click(image.closest(".message__photo") as HTMLElement);
    const full = (await screen.findByRole("img", { name: /小满 的照片/ })) as HTMLImageElement;
    await waitFor(() => expect(full.getAttribute("src")).toBe("/api/groups/g1/photos/p1/image/full"));
    expect(full.dataset.fit).toBe("full");
  });
});

describe("B2 群聊时间线", () => {
  it("文字和照片混排，照片卡只显示评论数，点照片或评论数进讨论页", async () => {
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": TIMELINE_G1,
      "GET /api/groups/g1/photos/p1": { body: DISCUSSION },
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班 😭");
    expect(heading().textContent).toBe("深夜食堂");
    expect(screen.getByText("6 人")).toBeTruthy();
    const card = screen.getByRole("article");
    const image = within(card).getByRole("img") as HTMLImageElement;
    expect(image.getAttribute("src")).toBe("/api/groups/g1/photos/p1/image/thumb");
    expect(image.alt).toBe("小满 的照片：十点吃面吗？这家开到两点。");
    expect(within(card).getByText("十点吃面吗？这家开到两点。")).toBeTruthy();
    // 相纸底部一行评论：评论图标 + 最新一条 + 条数，整行进讨论页（FEY-C-93）
    const comments = await within(card).findByRole("link", {
      name: "2 条评论，最新 小鹿：还按营业时间分好了组。",
    });
    expect(comments.getAttribute("href")).toBe("/groups/g1/photos/p1");
    expect(comments.querySelector(".card__comments-latest")?.textContent).toBe(
      "小鹿 回复 阿哲：还按营业时间分好了组。",
    );
    expect(comments.querySelector(".card__comments-count")?.textContent).toBe("2");
    expect(within(card).queryByText(/她每次都说/)).toBeNull();
    // 聊天里照片是一张相纸（FEY-C-93）：自己发的靠右、不带名字；照片按 chatPhotoBox 定宽高，配文是相纸里的正文。
    expect(card.classList.contains("message")).toBe(true);
    expect(card.hasAttribute("data-mine")).toBe(true);
    expect(card.querySelector(".message__author")).toBeNull();
    expect(image.dataset.fit).toBe("chat");
    expect([image.getAttribute("width"), image.getAttribute("height")]).toEqual(["260", "195"]);
    const paper = image.closest(".paper") as HTMLElement;
    expect(paper.contains(comments)).toBe(true);
    const photoBubble = image.closest(".message__photo") as HTMLElement;
    expect(photoBubble.getAttribute("href")).toBe("/groups/g1/photos/p1");
    const caption = within(photoBubble).getByText("十点吃面吗？这家开到两点。");
    expect(caption.classList.contains("paper__caption")).toBe(true);
    expect(photoBubble.contains(comments)).toBe(false);
    // 自己发的靠右、不带名字；别人的带名字。没有回应的内容下面什么都没有，不显示“添加”（FEY-C-27）。
    expect(screen.getByText("那就十点半，等你").closest(".message")?.hasAttribute("data-mine")).toBe(true);
    expect(screen.getByText("阿琪")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "添加回应" })).toBeNull();
    // 顺序：从早到晚
    const order = Array.from(page().querySelectorAll(".card, .message__body")).map((node) => node.textContent);
    expect(order.at(-2)).toBe("我十点半才下班 😭");
    expect(order.at(-1)).toBe("那就十点半，等你");
  });

  it("回到前台时补拉别人新发的消息，以服务器为准", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": TIMELINE_G1,
      "GET /api/groups/g1/messages?after=i3": {
        body: { items: [textItem("i4", AZHE, "我也去", "2026-12-20T13:20:00.000Z")], hasMore: true },
      },
      "GET /api/groups/g1/messages?after=i4": {
        body: { items: [textItem("i5", AQI, "我晚点到", "2026-12-20T13:21:00.000Z")], hasMore: false },
      },
    });
    openAt("/groups/g1");
    await screen.findByText("那就十点半，等你");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("我也去")).toBeTruthy();
    // 新消息超过一页时接着拉完。
    expect(await screen.findByText("我晚点到")).toBeTruthy();
    // 照片的评论行回到前台时也重读讨论，这里只看时间线的补拉。
    const pulls = server.calls.filter((call) => call.url.startsWith("/api/groups/g1/messages"));
    expect(pulls.slice(-2).map((call) => call.url)).toEqual([
      "/api/groups/g1/messages?after=i3",
      "/api/groups/g1/messages?after=i4",
    ]);
  });

  it("发消息点了就提交；失败在那条旁边原位提示，重试带同一个 clientId", async () => {
    const sent = textItem("i9", XIAOMAN, "我先去排队", "2026-12-20T13:30:00.000Z");
    const server = fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "POST /api/groups/g1/messages": ["network", { status: 201, body: sent }],
    });
    openAt("/groups/g1");
    await screen.findByText("没有消息");
    expect(button("发送").disabled).toBe(true);
    type("发消息", "我先去排队");
    fireEvent.click(button("发送"));
    expect(field("发消息").value).toBe("");
    expect(screen.getByText("我先去排队")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toBe("⚠ 没发出去");
    const failed = screen.getByText("我先去排队").closest(".message") as HTMLElement;
    expect(failed.dataset.state).toBe("failed");
    fireEvent.click(within(failed).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText("我先去排队").closest(".message")?.getAttribute("data-state")).toBeNull();
    const posts = server.calls.filter((call) => call.key === "POST /api/groups/g1/messages");
    expect(posts).toHaveLength(2);
    expect(posts[0]?.body?.text).toBe("我先去排队");
    expect(posts[1]?.body?.clientId).toBe(posts[0]?.body?.clientId);
  });

  it("没发出去的消息刷新页面后还在原位，可以重试", async () => {
    const sent = textItem("i9", XIAOMAN, "门口见", "2026-12-20T13:30:00.000Z");
    const server = fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "POST /api/groups/g1/messages": ["network", { status: 201, body: sent }],
    });
    openAt("/groups/g1");
    await screen.findByText("没有消息");
    type("发消息", "门口见");
    fireEvent.click(button("发送"));
    await screen.findByRole("alert");
    cleanup();
    resetOutbox({ restore: true });
    openAt("/groups/g1");
    expect((await screen.findByRole("alert")).textContent).toBe("⚠ 没发出去");
    fireEvent.click(button("重试"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    const posts = server.calls.filter((call) => call.key === "POST /api/groups/g1/messages");
    expect(posts[1]?.body?.clientId).toBe(posts[0]?.body?.clientId);
    expect(window.localStorage.getItem("fey.outbox")).toBeNull();
  });

  it("没发出去的消息离开后保留草稿，群列表显示 [草稿]，回来还在", async () => {
    fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
    });
    openAt("/groups/g1");
    await screen.findByText("没有消息");
    type("发消息", "十点半门口见");
    fireEvent.click(button("返回"));
    expect(window.location.pathname).toBe("/chats");
    const row = await screen.findByRole("link", { name: /深夜食堂/ });
    expect(row.textContent).toContain("[草稿]十点半门口见");
    fireEvent.click(row);
    await screen.findByText("没有消息");
    expect(field("发消息").value).toBe("十点半门口见");
  });

  it("群不存在或不是成员时只显示空状态", async () => {
    fakeServer({
      "GET /api/groups/zzz": FORBIDDEN,
      "GET /api/me": ME,
      "GET /api/groups/zzz/messages": FORBIDDEN,
    });
    openAt("/groups/zzz");
    await screen.findByText("没有这个群");
    expect(heading().textContent).toBe("群聊");
    expect(page().textContent).toBe("没有这个群");
    expect(screen.queryByLabelText("发消息")).toBeNull();
  });
});

describe("聊天里的时间行和自己的头像（FEY-C-92）", () => {
  /** 按本地时区造时间（月份从 1 起）。今天是 2026 年 12 月 22 日，周二。 */
  const at = (month: number, day: number, hour: number, minute: number) =>
    new Date(2026, month - 1, day, hour, minute).toISOString();
  const LATEST = [
    textItem("t3", AZHE, "还有人醒着吗", at(12, 21, 23, 58)),
    textItem("t4", XIAOMAN, "醒着", at(12, 22, 0, 1)),
    textItem("t5", XIAOMAN, "刚下班", at(12, 22, 0, 3)),
    textItem("t6", AQI, "早！", at(12, 22, 9, 12)),
  ];
  const OLDER = [
    textItem("t1", XIAOLU, "早！", at(12, 19, 9, 12)),
    // 和下一批的第一条只隔 2 分钟：那一条上面的时间行也不能因为往上翻而没了。
    textItem("t2", XIAOLU, "睡不着", at(12, 21, 23, 56)),
  ];

  /** 时间线从上到下：时间行写“· 时间”，消息写气泡里的字。 */
  const lines = () =>
    Array.from(page().querySelectorAll(".timeline > .chat-time, .timeline > .message")).map((node) =>
      node.classList.contains("chat-time")
        ? `· ${node.textContent}`
        : (node.querySelector(".message__body")?.textContent ?? ""),
    );
  const row = (text: string) => screen.getByText(text).closest(".message") as HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 22, 9, 30));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("按间隔插时间行；往上翻、新消息到来、自己发消息时不重复、不错位；自己的消息头像在右", async () => {
    const sent = textItem("t9", XIAOMAN, "我先去排队", at(12, 22, 9, 30));
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": { body: { items: LATEST, hasMore: true } },
      "GET /api/groups/g1/messages?before=t3": { body: { items: OLDER, hasMore: false } },
      "GET /api/groups/g1/messages?after=t6": {
        body: {
          items: [
            textItem("t7", AQI, "今天谁带伞了", at(12, 22, 9, 16)),
            textItem("t8", AZHE, "我", at(12, 22, 9, 18)),
          ],
          hasMore: false,
        },
      },
      "POST /api/groups/g1/messages": { status: 201, body: sent },
    });
    openAt("/groups/g1");
    await screen.findByText("早！");
    // 打开聊天：第一条上面一定有时间；跨天只隔 3 分钟也插；2 分钟不插。
    expect(lines()).toEqual(["· 昨天 23:58", "还有人醒着吗", "· 00:01", "醒着", "刚下班", "· 09:12", "早！"]);

    // 自己的消息：靠右，头像在右边（“我”的主色头像，首字是自己的昵称），不写名字；连着的第二条不再显示头像。
    const mine = row("醒着");
    expect(mine.hasAttribute("data-mine")).toBe(true);
    const avatar = mine.querySelector(":scope > .avatar") as HTMLElement;
    expect(avatar.dataset.tone).toBe("me");
    expect(avatar.textContent).toBe("小");
    expect(avatar.previousElementSibling?.classList.contains("message__stack")).toBe(true);
    expect(mine.querySelector(".message__author")).toBeNull();
    expect(mine.hasAttribute("data-follow")).toBe(false);
    expect(row("刚下班").hasAttribute("data-follow")).toBe(true);
    // 时间行打断连续：同一个人隔着时间行的下一条重新显示头像和名字。
    expect(row("还有人醒着吗").hasAttribute("data-follow")).toBe(false);

    // 往上翻：更早的一批单独算，已经显示的时间行一条不少、不多。
    fireEvent.click(button("更早的消息"));
    await screen.findByText("睡不着");
    expect(lines()).toEqual([
      "· 周六 09:12",
      "早！",
      "· 昨天 23:56",
      "睡不着",
      "· 昨天 23:58",
      "还有人醒着吗",
      "· 00:01",
      "醒着",
      "刚下班",
      "· 09:12",
      "早！",
    ]);
    expect(row("还有人醒着吗").hasAttribute("data-follow")).toBe(false);

    // 新消息到来：接着最新一批往下算，09:16 离 09:12 只有 4 分钟不插，09:18 插。
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await screen.findByText("今天谁带伞了");
    expect(lines().slice(-5)).toEqual(["· 09:12", "早！", "今天谁带伞了", "· 09:18", "我"]);
    expect(row("今天谁带伞了").hasAttribute("data-follow")).toBe(true);

    // 自己发消息：正在发时就按现在的时间插好时间行，发出去后换成服务器的那条，时间行不重复、不挪位置。
    type("发消息", "我先去排队");
    fireEvent.click(button("发送"));
    expect(lines().slice(-3)).toEqual(["我", "· 09:30", "我先去排队"]);
    await waitFor(() => expect(row("我先去排队").dataset.state).toBeUndefined());
    expect(lines().slice(-3)).toEqual(["我", "· 09:30", "我先去排队"]);
    expect(lines().filter((line) => line === "· 09:30")).toHaveLength(1);
    expect(row("我先去排队").hasAttribute("data-follow")).toBe(false);
    expect((row("我先去排队").querySelector(":scope > .avatar") as HTMLElement).dataset.tone).toBe("me");
  });

  it("时间行里是 <time>，带完整时间", async () => {
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": { body: { items: LATEST, hasMore: false } },
    });
    openAt("/groups/g1");
    await screen.findByText("早！");
    const times = Array.from(page().querySelectorAll(".chat-time time"));
    expect(times.map((node) => node.getAttribute("datetime"))).toEqual([
      LATEST[0]?.createdAt,
      LATEST[1]?.createdAt,
      LATEST[3]?.createdAt,
    ]);
  });
});

describe("撤回了的内容只留一行占位（FEY-C-23，交互稿 I3）", () => {
  it("时间线上撤回的消息、照片和被拍的人移除的照片只写一行，不带原文；讨论里撤回的评论也一样", async () => {
    const withdrawn = (id: string, was: "text" | "photo", withdrawnBy: "author" | "subject"): TimelineItem => ({
      kind: "withdrawn",
      id,
      groupId: "g1",
      author: AZHE,
      createdAt: T0,
      was,
      withdrawnBy,
    });
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": {
        body: {
          items: [
            withdrawn("w1", "text", "author"),
            withdrawn("w2", "photo", "author"),
            withdrawn("w3", "photo", "subject"),
            textItem("i4", AQI, "我十点半才下班 😭", T0),
          ],
          hasMore: false,
        },
      },
    });
    openAt("/groups/g1");
    await screen.findByText("我十点半才下班 😭");
    expect(screen.getByText("阿哲撤回了一条消息")).toBeTruthy();
    expect(screen.getByText("阿哲撤回了一张照片")).toBeTruthy();
    expect(screen.getByText("一张照片已按被拍的人要求移除")).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.queryByRole("button", { name: "添加回应" })).toBeNull();
    cleanup();

    const gone: PhotoComment = { ...C1, text: null, withdrawn: true };
    fakeServer({
      "GET /api/groups/g1/photos/p1": { body: { ...DISCUSSION, threads: [{ ...gone, replies: [] }] } },
      "GET /api/me": ME,
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText("阿哲撤回了一条评论");
    expect(screen.queryByText(/47 家面馆/)).toBeNull();
    expect(screen.queryByRole("button", { name: "回复" })).toBeNull();
  });
});

describe("C 拍照、配文、选群发送", () => {
  const photoFile = () => new File(["jpeg"], "noodles.jpg", { type: "image/jpeg" });

  it("从群聊进入时自动选中该群并常驻显示范围；发送后进群时间线带进度，失败原位重试不用重选", async () => {
    const server = fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
      "GET /api/me": ME,
      "GET /api/groups/g2/messages": EMPTY_TIMELINE,
    });
    openAt("/groups/g2");
    await screen.findByText("没有消息");
    fireEvent.click(screen.getByRole("link", { name: "发照片" }));
    expect(`${window.location.pathname}${window.location.search}`).toBe("/camera/compose?group=g2");
    expect(heading().textContent).toBe("发照片");
    const target = (await screen.findByLabelText(/404 宿舍/)) as HTMLInputElement;
    expect(target.checked).toBe(true);
    expect(screen.getByText("只有 404 宿舍 的 4 人能看到")).toBeTruthy();
    expect(button("发送").disabled).toBe(true);

    fireEvent.change(field("相册"), { target: { files: [photoFile()] } });
    const picks = screen.getByRole("list", { name: "要发的照片" });
    expect(
      within(picks)
        .getAllByRole("listitem")
        .map((tile) => tile.getAttribute("aria-label")),
    ).toEqual(["第 1 张，共 1 张", null]);
    expect(picks.querySelector("img")?.getAttribute("src")).toBe("blob:preview");
    type("配文", "宿舍阳台");
    fireEvent.click(button("发送"));

    expect(window.location.pathname).toBe("/groups/g2");
    await screen.findByText("宿舍阳台");
    expect(FakeXhr.sent).toHaveLength(1);
    const first = FakeXhr.sent[0] as FakeXhr;
    expect(first.url).toBe("/api/groups/g2/photos");
    expect(first.form?.get("caption")).toBe("宿舍阳台");
    expect(first.form?.get("photo")).toBeInstanceOf(Blob);
    first.progress(62, 100);
    expect(screen.getByText("上传中 62%")).toBeTruthy();
    // 发送中的照片也是靠右的气泡（FEY-C-58）
    const sending = screen.getByText("宿舍阳台").closest("[data-ui]") as HTMLElement;
    expect(sending.dataset.ui).toBe("photo-bubble");
    expect(sending.hasAttribute("data-mine")).toBe(true);
    expect(sending.dataset.state).toBe("sending");
    await first.fail();
    expect(screen.getByRole("alert").textContent).toBe("⚠ 没发出去");

    fireEvent.click(button("重试"));
    expect(FakeXhr.sent).toHaveLength(2);
    const second = FakeXhr.sent[1] as FakeXhr;
    expect(second.form?.get("clientId")).toBe(first.form?.get("clientId"));
    expect(second.form?.get("caption")).toBe("宿舍阳台");
    const posted = photoInfo("p9", "g2", XIAOMAN, "宿舍阳台");
    await second.respond(201, photoItem(posted, "i9"));
    const card = screen.getByRole("article");
    expect(within(card).getByRole("img").getAttribute("src")).toBe("/api/groups/g2/photos/p9/image/thumb");
    // 发出去以后仍是自己的照片气泡，靠右
    expect(card.dataset.ui).toBe("photo-bubble");
    expect(card.hasAttribute("data-mine")).toBe(true);
    expect(within(card).getByRole("link", { name: "评论" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    // 配文草稿发出去以后就清掉了。
    expect(window.localStorage.getItem(`fey.draft.${draftKeys.compose}`)).toBeNull();
    expect(server.calls.some((call) => call.key.startsWith("POST"))).toBe(false);
  });

  it("内容本身不对（太大）时只能删掉，不给重试", async () => {
    fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
    });
    openAt("/camera");
    fireEvent.change(field("拍照"), { target: { files: [photoFile()] } });
    expect(window.location.pathname).toBe("/camera/compose");
    await screen.findByText("只有 深夜食堂 的 6 人能看到");
    fireEvent.click(button("发送"));
    await screen.findByText("上传中 0%");
    await (FakeXhr.sent[0] as FakeXhr).respond(413, { error: "photo_too_large", message: "照片太大" });
    expect(screen.getByRole("alert").textContent).toBe("⚠ 没发出去，照片太大");
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    fireEvent.click(button("删除"));
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText("没有消息")).toBeTruthy();
  });

  it("预选的群不存在时选第一个群；配文和所选群离开后保留草稿", async () => {
    fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
    });
    openAt("/camera/compose?group=zzz");
    expect(await screen.findByText("只有 深夜食堂 的 6 人能看到")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/404 宿舍/));
    expect(screen.getByText("只有 404 宿舍 的 4 人能看到")).toBeTruthy();
    type("配文", "十点吃面吗？");
    cleanup();
    openAt("/camera/compose");
    expect(await screen.findByText("只有 404 宿舍 的 4 人能看到")).toBeTruthy();
    expect(field("配文").value).toBe("十点吃面吗？");
  });
});

describe("一次发几张照片（FEY-C-87）", () => {
  const files = (count: number, prefix = "p") =>
    Array.from(
      { length: count },
      (_, index) => new File([`jpeg-${index}`], `${prefix}${index + 1}.jpg`, { type: "image/jpeg" }),
    );
  const tiles = () =>
    within(screen.getByRole("list", { name: "要发的照片" }))
      .queryAllByRole("listitem")
      .flatMap((tile) => (tile.getAttribute("aria-label") ? [tile] : []));
  /** 每张方格是哪个文件：预览地址按文件名编出来。 */
  const order = () => tiles().map((tile) => tile.querySelector("img")?.getAttribute("src"));

  /** 第 index 个上传请求传的是哪个文件（内容是 jpeg-序号）。 */
  const uploaded = (index: number) => (((FakeXhr.sent[index] as FakeXhr).form as FormData).get("photo") as File).text();

  /** 一批照片：第一张就是照片本身，其余几张编号 id-1、id-2…… */
  function batchInfo(id: string, count: number, caption: string, author = XIAOMAN): PhotoInfo {
    const base = photoInfo(id, "g1", author, caption);
    const images = Array.from({ length: count }, (_, index) => ({
      id: index === 0 ? id : `${id}-${index}`,
      full: { width: 1200, height: 900 },
      thumb: { width: 480, height: 360 },
    }));
    return { ...base, images };
  }

  beforeEach(() => {
    URL.createObjectURL = vi.fn((file: Blob) => `blob:${(file as File).name}`);
  });

  it("相册一次选几张；拖不了时用方向键排顺序，✕ 去掉某张，末尾“＋”接着选，超过 9 张提示多的没加上", async () => {
    fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
    });
    openAt("/camera");
    fireEvent.change(field("相册"), { target: { files: files(3) } });
    expect(window.location.pathname).toBe("/camera/compose");
    await screen.findByText("只有 深夜食堂 的 6 人能看到");
    expect(tiles().map((tile) => tile.getAttribute("aria-label"))).toEqual([
      "第 1 张，共 3 张",
      "第 2 张，共 3 张",
      "第 3 张，共 3 张",
    ]);
    expect(order()).toEqual(["blob:p1.jpg", "blob:p2.jpg", "blob:p3.jpg"]);

    fireEvent.keyDown(tiles()[0] as HTMLElement, { key: "ArrowRight" });
    expect(order()).toEqual(["blob:p2.jpg", "blob:p1.jpg", "blob:p3.jpg"]);
    fireEvent.keyDown(tiles()[2] as HTMLElement, { key: "ArrowLeft" });
    expect(order()).toEqual(["blob:p2.jpg", "blob:p3.jpg", "blob:p1.jpg"]);

    fireEvent.click(button("去掉第 1 张"));
    expect(order()).toEqual(["blob:p3.jpg", "blob:p1.jpg"]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:p2.jpg");

    fireEvent.change(field("再选几张"), { target: { files: files(9, "q") } });
    expect(tiles()).toHaveLength(9);
    expect(screen.getByRole("status").textContent).toContain("一次最多 9 张，多的 2 张没加上");
    expect(screen.queryByLabelText("再选几张")).toBeNull();
  });

  it("从拍照页多选超过 9 张：只留前 9 张，到发照片页提示一次", async () => {
    fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
    });
    openAt("/camera");
    fireEvent.change(field("相册"), { target: { files: files(11) } });
    await screen.findByText("只有 深夜食堂 的 6 人能看到");
    expect(tiles()).toHaveLength(9);
    expect(order().at(-1)).toBe("blob:p9.jpg");
    expect(screen.getByRole("status").textContent).toContain("多的 2 张没加上");
    expect(window.location.search).toBe("");
  });

  it("选了照片还没发就离开：先问一句；不放弃就留在原页，放弃了这批照片就清掉", async () => {
    fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    openAt("/camera");
    fireEvent.change(field("相册"), { target: { files: files(2) } });
    await screen.findByText("只有 深夜食堂 的 6 人能看到");
    fireEvent.click(button("返回"));
    expect(confirm).toHaveBeenCalledWith("放弃已选的照片？");
    expect(window.location.pathname).toBe("/camera/compose");
    expect(tiles()).toHaveLength(2);

    confirm.mockReturnValue(true);
    fireEvent.click(button("返回"));
    await waitFor(() => expect(window.location.pathname).toBe("/camera"));
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:p2.jpg"));
    cleanup();
    openAt("/camera/compose");
    await screen.findByText("只有 深夜食堂 的 6 人能看到");
    expect(screen.queryByRole("list", { name: "要发的照片" })).toBeNull();
    expect(button("发送").disabled).toBe(true);
  });

  it("发一批：逐张先传，哪张没传上就标出那一张，重试只重传那一张；全部传上后按顺序整批发出", async () => {
    const posted = batchInfo("u-a", 3, "一桌菜");
    const server = fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "POST /api/groups/g1/photo-batches": { status: 201, body: photoItem(posted, "i9") },
    });
    openAt("/camera");
    fireEvent.change(field("相册"), { target: { files: files(3) } });
    await screen.findByText("只有 深夜食堂 的 6 人能看到");
    fireEvent.keyDown(tiles()[2] as HTMLElement, { key: "ArrowLeft" });
    type("配文", "一桌菜");
    fireEvent.click(button("发送"));
    expect(window.location.pathname).toBe("/groups/g1");
    await screen.findByText("一桌菜");
    const sending = screen.getByText("一桌菜").closest("[data-ui]") as HTMLElement;
    expect(within(sending).getByText("3 张")).toBeTruthy();
    expect(within(sending).getByRole("img").getAttribute("alt")).toBe("小满 的 3 张照片：一桌菜");

    // 一张一张传，按排好的顺序：p1、p3、p2。
    const upload = async (index: number, ok: boolean, id = `up-${index}`) => {
      const request = FakeXhr.sent[index] as FakeXhr;
      expect(request.url).toBe("/api/groups/g1/photo-uploads");
      if (ok)
        await request.respond(201, { id, full: { width: 1200, height: 900 }, thumb: { width: 480, height: 360 } });
      else await request.fail();
    };
    expect(await uploaded(0)).toBe("jpeg-0");
    expect(FakeXhr.sent[0]?.form?.get("caption")).toBeNull();
    (FakeXhr.sent[0] as FakeXhr).progress(50, 100);
    expect(screen.getByText("上传中 17%")).toBeTruthy();
    await upload(0, true);
    expect(await uploaded(1)).toBe("jpeg-2");
    await upload(1, false);
    expect(await uploaded(2)).toBe("jpeg-1");
    await upload(2, true);
    expect(screen.getByRole("alert").textContent).toBe("⚠ 第 2 张没传上");
    const strip = screen.getByRole("list", { name: "这批照片" });
    expect(
      within(strip)
        .getAllByRole("img")
        .map((image) => image.getAttribute("alt")),
    ).toEqual(["第 1 张", "第 2 张，没传上", "第 3 张"]);
    expect(server.calls.some((call) => call.key === "POST /api/groups/g1/photo-batches")).toBe(false);

    fireEvent.click(button("重试"));
    expect(FakeXhr.sent).toHaveLength(4);
    expect(await uploaded(3)).toBe("jpeg-2");
    await upload(3, true, "up-1b");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    const commit = server.calls.find((call) => call.key === "POST /api/groups/g1/photo-batches");
    expect(commit?.body).toMatchObject({ uploads: ["up-0", "up-1b", "up-2"], caption: "一桌菜" });
    expect(typeof commit?.body?.clientId).toBe("string");

    // 发出去以后：聊天里叠放、标“3 张”，地址是第一张的缩略图。
    const card = await screen.findByRole("article");
    expect(card.dataset.ui).toBe("photo-bubble");
    expect(within(card).getByText("3 张")).toBeTruthy();
    const image = within(card).getByRole("img");
    expect(image.getAttribute("src")).toBe("/api/groups/g1/photos/u-a/image/thumb");
    expect(image.closest(".paper-stack")?.getAttribute("data-layers")).toBe("2");
    expect(screen.queryByRole("list", { name: "这批照片" })).toBeNull();
  });

  it("有一张内容本身不对：不给重试，✕ 去掉那一张以后剩下的再发；放太久过期的那几张自动重传", async () => {
    const posted = batchInfo("u-b", 2, "");
    const server = fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/groups/g2": groupDetail("g2", "404 宿舍", 4),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "POST /api/groups/g1/photo-batches": [
        {
          status: 409,
          body: { error: "photo_upload_missing", message: "有照片要重新上传", missingUploads: ["up-0"] },
        },
        { status: 201, body: photoItem(posted, "i9") },
      ],
    });
    openAt("/camera");
    fireEvent.change(field("相册"), { target: { files: files(3) } });
    await screen.findByText("只有 深夜食堂 的 6 人能看到");
    fireEvent.click(button("发送"));
    await screen.findByText("上传中 0%");
    const ok = (id: string) => ({ id, full: { width: 1200, height: 900 }, thumb: { width: 480, height: 360 } });
    await (FakeXhr.sent[0] as FakeXhr).respond(201, ok("up-0"));
    await (FakeXhr.sent[1] as FakeXhr).respond(413, { error: "photo_too_large", message: "照片太大了" });
    await (FakeXhr.sent[2] as FakeXhr).respond(201, ok("up-2"));
    expect(screen.getByRole("alert").textContent).toBe("⚠ 第 2 张没传上，照片太大了");
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();

    fireEvent.click(button("去掉第 2 张"));
    expect(screen.getByRole("alert").textContent).toBe("⚠ 没发出去");
    expect(screen.queryByRole("list", { name: "这批照片" })).toBeNull();
    fireEvent.click(button("重试"));
    // 第一张过期了：重传那一张再发。
    await waitFor(() => expect(FakeXhr.sent).toHaveLength(4));
    expect(await uploaded(3)).toBe("jpeg-0");
    await (FakeXhr.sent[3] as FakeXhr).respond(201, ok("up-0b"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    const commits = server.calls.filter((call) => call.key === "POST /api/groups/g1/photo-batches");
    expect(commits.map((call) => call.body?.uploads)).toEqual([
      ["up-0", "up-2"],
      ["up-0b", "up-2"],
    ]);
    expect(commits[1]?.body?.clientId).toBe(commits[0]?.body?.clientId);
    expect(commits[0]?.body).not.toHaveProperty("caption");
  });

  it("照片墙里一批左右滑、标“1/N”，每张链到讨论页从这一张看起；讨论页按 ?image= 停在那一张", async () => {
    const batch = batchInfo("pb", 3, "山里走了一天", AZHE);
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": { body: { items: [photoItem(batch, "i1")], hasMore: false } },
      "GET /api/groups/g1/messages?limit=100": { body: { items: [photoItem(batch, "i1")], hasMore: false } },
      "GET /api/groups/g1/photos/pb": {
        body: { photo: { ...batch, group: { id: "g1", name: "深夜食堂" } }, threads: [] },
      },
    });
    openAt("/groups/g1");
    const bubble = await screen.findByRole("article");
    expect(within(bubble).getByText("3 张")).toBeTruthy();
    expect(within(bubble).getByRole("img").getAttribute("alt")).toBe("阿哲 的 3 张照片：山里走了一天");
    fireEvent.click(screen.getByRole("button", { name: "照片墙" }));
    const post = (await screen.findByText("1/3")).closest("[data-ui='wall-post']") as HTMLElement;
    expect(within(post).getByText("1/3")).toBeTruthy();
    const images = within(post).getAllByRole("img");
    expect(images.map((image) => image.getAttribute("src"))).toEqual([
      "/api/groups/g1/photos/pb/image/thumb",
      "/api/groups/g1/photos/pb/images/pb-1/thumb",
      "/api/groups/g1/photos/pb/images/pb-2/thumb",
    ]);
    expect(images[1]?.getAttribute("alt")).toBe("阿哲 的 3 张照片：山里走了一天，第 2 张，共 3 张");
    expect(images.map((image) => image.closest("a")?.getAttribute("href"))).toEqual([
      "/groups/g1/photos/pb",
      "/groups/g1/photos/pb?image=1",
      "/groups/g1/photos/pb?image=2",
    ]);
    // 某一张没加载出来：只在那一张原位重试。
    fireEvent.error(images[1] as HTMLElement);
    const failed = within(post).getByRole("img", { name: /第 2 张，共 3 张/ });
    expect(failed.textContent).toContain("图片没加载出来");
    expect(failed.closest("a")).toBeNull();
    fireEvent.click(within(failed).getByRole("button", { name: "↻ 重试" }));
    expect(within(post).getAllByRole("img")).toHaveLength(3);
    cleanup();

    openAt("/groups/g1/photos/pb?image=2");
    await screen.findByText("3/3");
    const full = screen.getAllByRole("img").filter((image) => image.tagName === "IMG");
    expect(full.map((image) => image.getAttribute("src"))).toEqual([
      "/api/groups/g1/photos/pb/image/full",
      "/api/groups/g1/photos/pb/images/pb-1/full",
      "/api/groups/g1/photos/pb/images/pb-2/full",
    ]);
  });

  it("长按一批照片：“保存这批照片”整批保存", async () => {
    const batch = batchInfo("pb", 2, "两张", AZHE);
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": { body: { items: [photoItem(batch, "i1")], hasMore: false } },
    });
    openAt("/groups/g1");
    const bubble = await screen.findByRole("article");
    fireEvent.contextMenu(within(bubble).getByRole("img").closest(".message__photo") as HTMLElement);
    expect(await screen.findByRole("button", { name: "保存这批照片" })).toBeTruthy();
  });
});

describe("B3 照片讨论、B4 定向回复", () => {
  it("回复缩进一级并写明回复谁；点“回复”带引用条，发出去带 replyTo；失败原位重试", async () => {
    const reply = comment("c3", XIAOMAN, "真的，上次还给我发了表格", { commentId: "c1", author: AZHE });
    const server = fakeServer({
      "GET /api/groups/g1/photos/p1": { body: DISCUSSION },
      "GET /api/me": ME,
      "POST /api/groups/g1/photos/p1/comments": ["network", { status: 201, body: reply }],
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText("她每次都说随便吃，收藏夹里有 47 家面馆。");
    expect(heading().textContent).toBe("照片");
    expect(screen.getByText("深夜食堂")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("src")).toBe("/api/groups/g1/photos/p1/image/full");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("评论 2");
    const nested = screen.getByText("还按营业时间分好了组。").closest(".comment") as HTMLElement;
    expect(nested.hasAttribute("data-reply")).toBe(true);
    expect(within(nested).getByText("回复 阿哲")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "回复" })[0] as HTMLElement);
    expect(screen.getByText(/^回复 阿哲：她每次都说随便吃/)).toBeTruthy();
    const target = screen.getByText("她每次都说随便吃，收藏夹里有 47 家面馆。").closest(".comment") as HTMLElement;
    expect(target.hasAttribute("data-targeted")).toBe(true);
    expect(document.activeElement).toBe(field("写评论"));

    type("写评论", "真的，上次还给我发了表格");
    fireEvent.click(button("发送"));
    expect(screen.queryByText(/^回复 阿哲：/)).toBeNull();
    const pending = screen.getByText("真的，上次还给我发了表格").closest(".comment") as HTMLElement;
    expect(pending.hasAttribute("data-reply")).toBe(true);
    expect(within(pending).getByText("回复 阿哲")).toBeTruthy();
    expect((await within(pending).findByRole("alert")).textContent).toBe("⚠ 没发出去");
    fireEvent.click(within(pending).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("评论 3");
    const posts = server.calls.filter((call) => call.key === "POST /api/groups/g1/photos/p1/comments");
    expect(posts[0]?.body).toMatchObject({ text: "真的，上次还给我发了表格", replyTo: "c1" });
    expect(posts[1]?.body?.clientId).toBe(posts[0]?.body?.clientId);
    // 刚发出的回复挂在阿哲那条讨论下面，排在小鹿的回复后面。
    const texts = Array.from(page().querySelectorAll(".comment .message__body")).map((node) => node.textContent);
    expect(texts).toEqual([
      "她每次都说随便吃，收藏夹里有 47 家面馆。",
      "还按营业时间分好了组。",
      "真的，上次还给我发了表格",
    ]);
  });

  it("发评论后把新评论滚到底部输入条上方，失败提示看得见", async () => {
    const box = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.matches(".page-footer")) return box(792, 844);
      if (this.matches(".navbar")) return box(0, 45);
      if (this.matches("[data-client-id]")) return box(900, 960);
      return box(0, 0);
    });
    window.scrollBy = vi.fn();
    fakeServer({
      "GET /api/groups/g1/photos/p1": { body: DISCUSSION },
      "GET /api/me": ME,
      "POST /api/groups/g1/photos/p1/comments": "network",
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText("还按营业时间分好了组。");
    type("写评论", "再来一条");
    fireEvent.click(button("发送"));
    await screen.findByRole("alert");
    // 新评论底边 960 + 留空 16 - 输入条顶 792 = 往下滚 184；发送中、失败各滚一次。
    expect(window.scrollBy).toHaveBeenCalledWith(0, 184);
    expect(vi.mocked(window.scrollBy).mock.calls.length).toBeGreaterThanOrEqual(2);
    vi.mocked(Element.prototype.getBoundingClientRect).mockRestore();
  });

  it("没发出去的评论连同回复对象离开后保留，回来恢复引用条；取消引用变成普通评论", async () => {
    const server = fakeServer({
      "GET /api/groups/g1/photos/p1": { body: DISCUSSION },
      "GET /api/me": ME,
      "POST /api/groups/g1/photos/p1/comments": { status: 201, body: comment("c4", XIAOMAN, "我也想去") },
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText("还按营业时间分好了组。");
    fireEvent.click(screen.getAllByRole("button", { name: "回复" })[1] as HTMLElement);
    type("写评论", "我也想去");
    cleanup();
    openAt("/groups/g1/photos/p1");
    await screen.findByText("还按营业时间分好了组。");
    expect(field("写评论").value).toBe("我也想去");
    expect(screen.getByText("回复 小鹿：还按营业时间分好了组。")).toBeTruthy();
    fireEvent.click(button("取消回复"));
    expect(screen.queryByText(/^回复 小鹿：/)).toBeNull();
    fireEvent.click(button("发送"));
    await screen.findByText("我也想去");
    const posts = server.calls.filter((call) => call.key.startsWith("POST"));
    expect(posts[0]?.body).not.toHaveProperty("replyTo");
    const added = screen.getByText("我也想去").closest(".comment") as HTMLElement;
    await waitFor(() => expect(added.dataset.state).toBeUndefined());
    expect(added.hasAttribute("data-reply")).toBe(false);
  });

  it("照片不在这个群或看不到时只显示空状态", async () => {
    fakeServer({ "GET /api/groups/g1/photos/zzz": FORBIDDEN, "GET /api/me": ME });
    openAt("/groups/g1/photos/zzz");
    await screen.findByText("没有这张照片");
    expect(page().textContent).toBe("没有这张照片");
  });
});

describe("B5 照片流（打开照片流开关，FEY-C-66）", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_FEY_PHOTO_FEED", "on");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("各群照片从新到旧，群名标签在左上，点进对应群的讨论；还有更早的可以接着翻", async () => {
    const photo = (info: PhotoInfo, name: string): PhotoFeedItem => ({ ...info, group: { id: info.groupId, name } });
    const server = fakeServer({
      "GET /api/photos": {
        body: { photos: [photo(P1, "深夜食堂")], hasMore: true },
      },
      "GET /api/photos?before=p1": {
        body: { photos: [photo(photoInfo("p0", "g2", XIAOLU, "宿舍阳台"), "404 宿舍")], hasMore: false },
      },
    });
    openAt("/photos");
    const first = await screen.findByRole("article");
    expect(within(first).getByText("深夜食堂").className).toBe("card__group");
    expect(within(first).getByText(postTime(T0))).toBeTruthy();
    expect(within(first).getAllByRole("link")[0]?.getAttribute("href")).toBe("/groups/g1/photos/p1");
    fireEvent.click(button("更早的照片"));
    await screen.findByText("404 宿舍");
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "更早的照片" })).toBeNull();
    // 入口栏另外读一次待收条数（角标），不算照片流的请求。
    const feed = server.calls.map((call) => call.url).filter((url) => url.startsWith("/api/photos"));
    expect(feed).toEqual(["/api/photos", "/api/photos?before=p1"]);
  });

  it("没登录时原位显示登录，没照片时只写事实", async () => {
    fakeServer({ "GET /api/photos": SIGNED_OUT });
    openAt("/photos");
    expect(await screen.findByRole("form", { name: "登录" })).toBeTruthy();
    expect(screen.queryByText("没有登录")).toBeNull();
    cleanup();
    fakeServer({ "GET /api/photos": { body: { photos: [], hasMore: false } } });
    openAt("/photos");
    expect(await screen.findByText("没有照片")).toBeTruthy();
  });
});

describe("I4 群设置", () => {
  it("群名和人数读后端，群不存在时只显示空状态", async () => {
    fakeServer({ "GET /api/groups/g1": groupDetail("g1", "深夜食堂", 6), "GET /api/groups/zzz": FORBIDDEN });
    openAt("/groups/g1/settings");
    await waitFor(() => expect(heading().textContent).toBe("深夜食堂"));
    expect(screen.getByRole("link", { name: /成员/ }).textContent).toContain("6");
    cleanup();
    openAt("/groups/zzz/settings");
    await screen.findByText("没有这个群");
    expect(page().textContent).toBe("没有这个群");
  });
});

describe("群设置 › 群名（FEY-C-88）", () => {
  /** 假后端上的群：改名成功后再读到的是新名字。 */
  function serveRename(put: Reply[], options: { offlineAfter?: boolean } = {}) {
    let name = "深夜食堂";
    let renamed = false;
    const detail = () => (groupDetail("g1", name, 6) as { body: Record<string, unknown> }).body;
    return fakeServer({
      "GET /api/me": ME,
      // offlineAfter：改好以后再读群就连不上，页面只能显示本机记下的。
      "GET /api/groups/g1": () => (renamed && options.offlineAfter ? "network" : { body: detail() }),
      "GET /api/groups": () => ({ body: { groups: [{ id: "g1", name }] } }),
      "PUT /api/groups/g1/name": (body) => {
        const reply = put.shift() as Reply;
        if (reply !== "network" && (reply.status ?? 200) < 300) {
          name = String(body?.name);
          renamed = true;
          return { body: detail() };
        }
        return reply;
      },
    });
  }
  const OK: Reply = { body: null };
  const nameField = () => screen.getByLabelText("群名") as HTMLInputElement;

  it("群设置最上面是群名，点进去改了点保存才提交，成功回到群设置、标题换成新名字", async () => {
    const server = serveRename([OK], { offlineAfter: true });
    window.history.replaceState(null, "", "/groups/g1/settings");
    render(<App />);
    const row = await screen.findByRole("link", { name: /群名/ });
    expect(row.textContent).toContain("深夜食堂");
    expect(row.getAttribute("href")).toBe("/groups/g1/name");
    fireEvent.click(row);
    await waitFor(() => expect(heading().textContent).toBe("群名"));
    expect(nameField().value).toBe("深夜食堂");
    // 没改时不能保存；输入框 16 号字由 Field 统一。
    expect(button("保存").disabled).toBe(true);
    fireEvent.change(nameField(), { target: { value: "  周末爬山 " } });
    expect(server.calls.some((call) => call.key.startsWith("PUT"))).toBe(false);
    fireEvent.click(button("保存"));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/settings"));
    expect(server.calls.filter((call) => call.key === "PUT /api/groups/g1/name").map((call) => call.body)).toEqual([
      { name: "周末爬山" },
    ]);
    // 回到群设置时直接是新名字，不先闪旧的（后台重读连不上也一样）。
    expect(heading().textContent).toBe("周末爬山");
    expect(screen.getByRole("link", { name: /群名/ }).textContent).toContain("周末爬山");
  });

  it("空名字、超长名字不提交，在输入框下面说原因；改了字原因就收起", async () => {
    const server = serveRename([OK]);
    openAt("/groups/g1/name");
    await waitFor(() => expect(nameField().value).toBe("深夜食堂"));
    fireEvent.change(nameField(), { target: { value: "   " } });
    fireEvent.click(button("保存"));
    expect(await screen.findByText("群名不能为空")).toBeTruthy();
    expect(nameField().getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(nameField(), { target: { value: "一".repeat(21) } });
    expect(screen.queryByText("群名不能为空")).toBeNull();
    fireEvent.click(button("保存"));
    expect(await screen.findByText("群名最多 20 个字")).toBeTruthy();
    // 按字符计：20 个表情可以。
    fireEvent.change(nameField(), { target: { value: "🍜".repeat(20) } });
    fireEvent.click(button("保存"));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/settings"));
    expect(server.calls.filter((call) => call.key.startsWith("PUT")).map((call) => call.body)).toEqual([
      { name: "🍜".repeat(20) },
    ]);
  });

  it("保存失败弹出出错条，输入留着；连不上时带重试，后端拒绝时只写原因；再保存成功回到群设置", async () => {
    const server = serveRename([
      "network",
      { status: 400, body: { error: "invalid_input", message: "群名里有不能显示的字符" } },
      { status: 403, body: { error: "forbidden", message: "没有权限" } },
      OK,
    ]);
    openAt("/groups/g1/name");
    await waitFor(() => expect(nameField().value).toBe("深夜食堂"));
    fireEvent.change(nameField(), { target: { value: "周末爬山" } });
    fireEvent.click(button("保存"));
    const toast = await screen.findByRole("alert");
    expect(toast.textContent).toContain("网络连不上，没保存");
    expect(nameField().value).toBe("周末爬山");
    expect(window.location.pathname).toBe("/groups/g1/name");
    // 改了字再点重试，按输入框里现在的字提交。
    fireEvent.change(nameField(), { target: { value: "周末爬山 " } });
    fireEvent.click(within(toast).getByRole("button", { name: "重试" }));
    // 后端说名字不对、不在群里了：只说原因，不给“重试”（重试也没用）。
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("群名里有不能显示的字符"));
    expect(within(screen.getByRole("alert")).queryByRole("button", { name: "重试" })).toBeNull();
    fireEvent.click(button("保存"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("你已经不在这个群里"));
    expect(within(screen.getByRole("alert")).queryByRole("button", { name: "重试" })).toBeNull();
    expect(nameField().value).toBe("周末爬山 ");
    fireEvent.change(nameField(), { target: { value: "周六爬山" } });
    fireEvent.click(button("保存"));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/settings"));
    expect(server.calls.filter((call) => call.key.startsWith("PUT")).map((call) => call.body?.name)).toEqual([
      "周末爬山",
      "周末爬山",
      "周末爬山",
      "周六爬山",
    ]);
  });

  it("没保存就离开直接丢掉，不问；再进来是原来的名字", async () => {
    const server = serveRename([OK]);
    window.history.replaceState(null, "", "/groups/g1/settings");
    render(<App />);
    fireEvent.click(await screen.findByRole("link", { name: /群名/ }));
    await waitFor(() => expect(nameField().value).toBe("深夜食堂"));
    fireEvent.change(nameField(), { target: { value: "周末爬山" } });
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/settings"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByRole("link", { name: /群名/ }));
    await waitFor(() => expect(nameField().value).toBe("深夜食堂"));
    expect(server.calls.some((call) => call.key.startsWith("PUT"))).toBe(false);
  });

  it("群里显示“某某把群名改成了……”，自己改的写“你”；不能长按回应", async () => {
    const notice = (id: string, author: typeof XIAOMAN, name: string, createdAt: string): TimelineItem => ({
      kind: "notice",
      id,
      groupId: "g1",
      author,
      createdAt,
      notice: "group_renamed",
      name,
    });
    fakeServer({
      "GET /api/groups/g1": groupDetail("g1", "周末爬山", 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": {
        body: {
          items: [
            textItem("i1", AZHE, "改个名吧", "2026-12-20T13:10:00.000Z"),
            notice("i2", AZHE, "爬山小分队", "2026-12-20T13:11:00.000Z"),
            notice("i3", XIAOMAN, "周末爬山", "2026-12-20T13:12:00.000Z"),
          ],
          hasMore: false,
        },
      },
    });
    openAt("/groups/g1");
    const first = await screen.findByText("阿哲把群名改成了“爬山小分队”");
    const second = screen.getByText("你把群名改成了“周末爬山”");
    expect(first.className).toBe("note");
    expect(first.getAttribute("data-item-id")).toBe("i2");
    expect(second.getAttribute("data-item-id")).toBe("i3");
    expect(within(first).queryByRole("button")).toBeNull();
  });

  it("开着群聊时别人改了群名：补拉到改名提示后标题跟着换", async () => {
    let name = "深夜食堂";
    fakeServer({
      "GET /api/groups/g1": () => groupDetail("g1", name, 6),
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": TIMELINE_G1,
      "GET /api/groups/g1/messages?after=i3": () => {
        name = "周末爬山";
        return {
          body: {
            items: [
              {
                kind: "notice",
                id: "i4",
                groupId: "g1",
                author: AZHE,
                createdAt: "2026-12-20T13:20:00.000Z",
                notice: "group_renamed",
                name: "周末爬山",
              },
            ],
            hasMore: false,
          },
        };
      },
    });
    openAt("/groups/g1");
    await screen.findByText("那就十点半，等你");
    expect(heading().textContent).toBe("深夜食堂");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("阿哲把群名改成了“周末爬山”")).toBeTruthy();
    await waitFor(() => expect(heading().textContent).toBe("周末爬山"));
  });
});

describe("shortDate", () => {
  const now = new Date(2026, 11, 20, 22, 0);
  it.each([
    [new Date(2026, 11, 20, 21, 10), "12/20"],
    [new Date(2026, 0, 3, 9, 0), "1/3"],
    [new Date(2025, 11, 31, 23, 0), "2025/12/31"],
  ])("%s → %s", (date, text) => {
    expect(shortDate(date.toISOString(), now)).toBe(text);
  });
});
