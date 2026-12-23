import type {
  OwnProfileEntry,
  PhotoComment,
  PhotoInfo,
  PrivacySettingsResponse,
  ProfileEntry,
  ReactionRosterResponse,
  SentProfileEntry,
  TimelineItem,
} from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { parseReportSpec, reportInput, reportSearch } from "../src/pages/reportTarget.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { resetInboxCount } from "../src/state/inboxCount.js";
import { resetOutbox } from "../src/state/outbox.js";
import { GESTURE } from "../src/ui/gestures.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/*
 * 隐私、屏蔽、举报与撤回（FEY-C-24，交互稿 v2 G3、G4、H3、I1–I4，消息和照片的入口按 FEY-C-29 v1.2）。
 * 场景同交互稿：小满（我）在深夜食堂、404 宿舍、周三羽毛球；阿哲、小鹿、阿琪、老K 是群友。
 */

const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const AQI = { id: "u4", nickname: "阿琪" };
const LAOK = { id: "u5", nickname: "老K" };
const FOOD = { id: "g1", name: "深夜食堂" };
const DORM = { id: "g2", name: "404 宿舍" };
const BADMINTON = { id: "g3", name: "周三羽毛球" };
const T0 = "2026-12-20T13:10:00.000Z";
const NONE = { closed: false, counts: [] };
const ME: Reply = { body: XIAOMAN };
const NO_CONTENT: Reply = { status: 204, body: null };

const GROUP_FOOD: Reply = {
  body: {
    ...FOOD,
    createdAt: T0,
    members: [XIAOMAN, AZHE, XIAOLU, AQI, LAOK].map((member) => ({ ...member, joinedAt: T0 })),
  },
};

const PRIVACY: PrivacySettingsResponse = {
  groups: [
    { group: FOOD, entriesOpen: true, newMembersSeeEarlier: false },
    { group: DORM, entriesOpen: true, newMembersSeeEarlier: false },
    { group: BADMINTON, entriesOpen: false, newMembersSeeEarlier: false },
  ],
  refused: [LAOK],
  blocked: [],
};

const QUOTE: ProfileEntry = {
  id: "e1",
  kind: "quote",
  group: FOOD,
  author: AZHE,
  text: "她每次都说随便吃，收藏夹里有 47 家面馆。",
  photo: null,
  source: { kind: "comment", id: "c1" },
  tag: "🍜 人形美食地图",
  createdAt: T0,
};
const LENS: OwnProfileEntry = {
  ...QUOTE,
  id: "e2",
  kind: "photo",
  author: XIAOLU,
  text: "蹲在门口看菜单",
  photo: { id: "p9", full: { width: 1600, height: 1200 }, thumb: { width: 480, height: 360 } },
  source: { kind: "photo", id: "p9" },
  tag: null,
  hidden: false,
};

const P1: PhotoInfo = {
  id: "p1",
  groupId: "g1",
  author: AQI,
  caption: "面馆门头",
  createdAt: T0,
  full: { width: 1600, height: 1200 },
  thumb: { width: 480, height: 360 },
  images: [{ id: "p1", full: { width: 1600, height: 1200 }, thumb: { width: 480, height: 360 } }],
  commentCount: 1,
  reactions: NONE,
};

function roster(type: "message" | "photo", id: string): ReactionRosterResponse {
  return {
    target: { type, id },
    closed: false,
    removedEmojis: [],
    canManage: false,
    groups: [
      {
        emoji: "🔥",
        count: 1,
        mine: false,
        codeword: null,
        supers: [],
        users: [{ user: AQI, reactedAt: T0, codeword: null, superSentAt: null }],
      },
      {
        emoji: "😂",
        count: 1,
        mine: true,
        codeword: null,
        supers: [],
        users: [{ user: XIAOMAN, reactedAt: T0, codeword: null, superSentAt: null }],
      },
    ],
  };
}

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const here = () => `${window.location.pathname}${window.location.search}`;
const heading = () => screen.getByRole("heading", { level: 1 });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const dialog = () => screen.getByRole("dialog");
const wait = (ms: number) => act(() => new Promise<void>((resolve) => window.setTimeout(resolve, ms)));

/** 手指按住消息区到出面板再松开；之后的点按是新按下的一下。 */
async function longPress(element: HTMLElement) {
  fireEvent.pointerDown(element, { pointerId: 7, pointerType: "touch", clientX: 50, clientY: 50, button: 0 });
  await wait(GESTURE.longPressMs + 30);
  fireEvent.pointerUp(element, { pointerId: 7, pointerType: "touch", clientX: 50, clientY: 50, button: 0 });
  fireEvent.pointerDown(document.body);
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetOutbox();
  resetGroupReactions();
  resetInboxCount();
});

afterEach(async () => {
  cleanup();
  // 关面板时会退掉它在历史记录里垫的那一条（下一轮事件循环）；等它退完再开始下一个用例。
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("举报对象写在地址里", () => {
  it("预选的对象来回不变；首条印象和群不带编号", () => {
    const reaction = { kind: "reaction", targetType: "photo", id: "p1", emoji: "🥢", userId: "u4" } as const;
    expect(parseReportSpec(reportSearch(reaction))).toEqual(reaction);
    expect(parseReportSpec(reportSearch({ kind: "entry", id: "e1", owner: "u4" }))).toEqual({
      kind: "entry",
      id: "e1",
      owner: "u4",
    });
    expect(reportSearch({ kind: "entry", id: "e1", owner: null })).toBe("?kind=entry&id=e1");
    expect(reportInput({ kind: "impression" })).toEqual({ kind: "impression" });
    expect(reportInput({ kind: "group" })).toEqual({ kind: "group" });
    expect(parseReportSpec("?kind=photo")).toBeNull();
    expect(parseReportSpec("?kind=reaction&id=m1&type=nope&emoji=x&user=u2")).toBeNull();
  });
});

describe("I1 设置和各群的“送到我主页”开关", () => {
  it("设置里不逐个列群，只有跨群的“不让 TA 送到我主页”；界面上没有“投稿”两个字", async () => {
    fakeServer({ "GET /api/privacy": { body: PRIVACY } });
    const { container } = openAt("/me/settings");
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /不让 TA 送到我主页/ }).textContent).toBe("不让 TA 送到我主页1"),
    );
    expect(screen.getByRole("link", { name: /已屏蔽的人/ }).textContent).toBe("已屏蔽的人0");
    expect(screen.queryAllByRole("switch")).toEqual([]);
    expect(container.textContent).not.toContain("投稿");
    // “新成员能看到我入群前的主页条目”也按群设，在群设置里（FEY-C-41）。
    expect(screen.queryByText(/新成员能看到/)).toBeNull();
  });

  it("群设置里的开关点了就保存；失败回到原来的状态，原因写在那一行，再点就是重试", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
      "GET /api/privacy": { body: PRIVACY },
      "PUT /api/privacy/groups/g1": [
        "network",
        { body: { group: FOOD, entriesOpen: false, newMembersSeeEarlier: false } },
      ],
    });
    const { container } = openAt("/groups/g1/settings");
    const food = await screen.findByRole("switch", { name: /让本群朋友把话送到我主页/ });
    expect(food.getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).not.toContain("投稿");

    fireEvent.click(food);
    // 先按点的样子变
    expect(food.getAttribute("aria-checked")).toBe("false");
    expect((await within(food).findByRole("alert")).textContent).toBe("没保存，网络连不上");
    expect(food.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(food);
    await waitFor(() => expect(within(food).queryByRole("alert")).toBeNull());
    expect(food.getAttribute("aria-checked")).toBe("false");
    expect(server.calls.filter((call) => call.key.startsWith("PUT")).map((call) => call.body)).toEqual([
      { entriesOpen: false },
      { entriesOpen: false },
    ]);
  });

  it("群设置里“新成员能看到我入群前的主页条目”默认关，紧挨着送到我主页；点了就保存，失败回到原来的状态，再点就是重试", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
      "GET /api/privacy": { body: PRIVACY },
      "PUT /api/privacy/groups/g1": [
        "network",
        { body: { group: FOOD, entriesOpen: true, newMembersSeeEarlier: true } },
        { body: { group: FOOD, entriesOpen: true, newMembersSeeEarlier: false } },
      ],
    });
    const { container } = openAt("/groups/g1/settings");
    const earlier = await screen.findByRole("switch", { name: /新成员能看到我入群前的主页条目/ });
    expect(earlier.getAttribute("aria-checked")).toBe("false");
    // 和“让本群朋友把话送到我主页”在同一组，排在它下面。
    expect(
      within(earlier.closest("ul") as HTMLElement)
        .getAllByRole("switch")
        .map((row) => row.textContent),
    ).toEqual(["让本群朋友把话送到我主页", "新成员能看到我入群前的主页条目"]);
    expect(container.textContent).not.toContain("投稿");

    fireEvent.click(earlier);
    expect(earlier.getAttribute("aria-checked")).toBe("true");
    expect((await within(earlier).findByRole("alert")).textContent).toBe("没保存，网络连不上");
    expect(earlier.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(earlier);
    await waitFor(() => expect(within(earlier).queryByRole("alert")).toBeNull());
    expect(earlier.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(earlier);
    await waitFor(() => expect(earlier.getAttribute("aria-checked")).toBe("false"));
    // 只带这一项，送到我主页不动。
    expect(server.calls.filter((call) => call.key.startsWith("PUT")).map((call) => call.body)).toEqual([
      { newMembersSeeEarlier: true },
      { newMembersSeeEarlier: true },
      { newMembersSeeEarlier: false },
    ]);
    expect(screen.getByRole("switch", { name: "让本群朋友把话送到我主页" }).getAttribute("aria-checked")).toBe("true");
  });

  it("打开过的群，进群设置就是打开的（以服务器为准）", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
      "GET /api/privacy": {
        body: { ...PRIVACY, groups: [{ group: FOOD, entriesOpen: true, newMembersSeeEarlier: true }] },
      },
    });
    openAt("/groups/g1/settings");
    const earlier = await screen.findByRole("switch", { name: "新成员能看到我入群前的主页条目" });
    expect(earlier.getAttribute("aria-checked")).toBe("true");
  });

  it("群设置读不到隐私设置时，两个开关的行原位提示，可以重试", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
      "GET /api/privacy": ["network", { body: PRIVACY }],
    });
    openAt("/groups/g1/settings");
    await waitFor(() => expect(screen.getAllByText("网络连不上")).toHaveLength(2));
    expect(screen.getByText("让本群朋友把话送到我主页")).toBeTruthy();
    expect(screen.getByText("新成员能看到我入群前的主页条目")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "重试" })[1] as HTMLElement);
    expect(await screen.findByRole("switch", { name: /让本群朋友把话送到我主页/ })).toBeTruthy();
    expect(screen.getByRole("switch", { name: /新成员能看到我入群前的主页条目/ })).toBeTruthy();
  });

  it("不让 TA 送到我主页：恢复点了就生效，失败原位提示；恢复完是空状态", async () => {
    const server = fakeServer({
      "GET /api/privacy": { body: PRIVACY },
      "DELETE /api/privacy/refusals/u5": ["network", NO_CONTENT],
    });
    openAt("/me/settings/refused");
    await screen.findByText("老K");
    fireEvent.click(button("恢复"));
    expect((await screen.findByRole("alert")).textContent).toBe("没恢复，网络连不上");
    fireEvent.click(button("恢复"));
    await screen.findByText("没有不让送到主页的人");
    expect(server.calls.filter((call) => call.key.startsWith("DELETE")).length).toBe(2);
  });

  it("已屏蔽的人：取消屏蔽", async () => {
    const server = fakeServer({
      "GET /api/privacy": { body: { ...PRIVACY, blocked: [AZHE] } },
      "DELETE /api/privacy/blocks/u2": NO_CONTENT,
    });
    openAt("/me/settings/blocked");
    await screen.findByText("阿哲");
    fireEvent.click(button("取消屏蔽"));
    const empty = await screen.findByText("没有屏蔽的人");
    expect(empty.closest(".empty")?.querySelector(".empty__icon svg")).toBeTruthy();
    expect(server.calls.at(-1)?.key).toBe("DELETE /api/privacy/blocks/u2");
  });

  it("我的举报：举报了什么、原因、群和日期，处理进度“已收到”", async () => {
    fakeServer({
      "GET /api/reports/mine": {
        body: {
          reports: [
            {
              id: "r1",
              group: FOOD,
              targetKind: "caption",
              reason: "offensive",
              note: null,
              excerpt: "面馆门头",
              createdAt: "2026-12-20T05:00:00.000Z",
              status: "received",
            },
          ],
        },
      },
    });
    openAt("/me/settings/reports");
    const row = (await screen.findByText("配文 “面馆门头”")).closest("li") as HTMLElement;
    expect(within(row).getByText("冒犯 / 起哄 · 深夜食堂 · 12/20")).toBeTruthy();
    expect(within(row).getByText("已收到")).toBeTruthy();
  });
});

describe("I2 举报", () => {
  it("别人的文字：对象预选为这条，也能改选上面的回应；选了原因才能提交，提交后进我的举报", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/groups/g1/reactions/message/m1": { body: roster("message", "m1") },
      "GET /api/groups/g1/messages": { body: { items: [text("m1", AQI, "我十点半才下班 😭")], hasMore: false } },
      "POST /api/groups/g1/reports": ["network", { status: 201, body: {} }],
      "GET /api/reports/mine": { body: { reports: [] } },
    });
    openAt("/groups/g1/report?kind=message&id=m1");
    const options = await screen.findAllByRole("radio");
    // 最上面认出举报的是哪条：原话和是谁的
    const preview = screen.getByRole("blockquote");
    expect(within(preview).getByText("“我十点半才下班 😭”")).toBeTruthy();
    expect(within(preview).getByText("阿琪")).toBeTruthy();
    // 自己点的 😂 不能报，不列出来
    expect(options.map((option) => option.closest("label")?.textContent)).toEqual(["这条消息", "回应（🔥 · 阿琪）"]);
    expect((options[0] as HTMLInputElement).checked).toBe(true);
    // 举报文字没有“未经同意拍我”
    expect(screen.queryByRole("button", { name: "未经同意拍我" })).toBeNull();
    expect(button("提交").disabled).toBe(true);
    fireEvent.click(button("骚扰"));
    fireEvent.change(screen.getByLabelText("补充说明（选填）"), { target: { value: " 半夜一直发 " } });
    fireEvent.click(button("提交"));
    expect((await screen.findByRole("alert")).textContent).toBe("没提交，网络连不上");
    fireEvent.click(button("提交"));
    await waitFor(() => expect(window.location.pathname).toBe("/me/settings/reports"));
    expect(server.calls.filter((call) => call.key === "POST /api/groups/g1/reports").at(-1)?.body).toEqual({
      target: { kind: "message", id: "m1" },
      reason: "harassment",
      note: "半夜一直发",
    });
  });

  it("名单里的回应：预选为那个人的那个表情", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/groups/g1/reactions/message/m1": { body: roster("message", "m1") },
      "POST /api/groups/g1/reports": { status: 201, body: {} },
      "GET /api/reports/mine": { body: { reports: [] } },
    });
    openAt(
      `/groups/g1/report${reportSearch({ kind: "reaction", targetType: "message", id: "m1", emoji: "🔥", userId: "u4" })}`,
    );
    const option = await screen.findByRole("radio", { name: "回应（🔥 · 阿琪）" });
    expect((option as HTMLInputElement).checked).toBe(true);
    fireEvent.click(button("冒犯 / 起哄"));
    fireEvent.click(button("提交"));
    await waitFor(() => expect(window.location.pathname).toBe("/me/settings/reports"));
    expect(server.calls.find((call) => call.key === "POST /api/groups/g1/reports")?.body).toEqual({
      target: { kind: "reaction", targetType: "message", id: "m1", emoji: "🔥", userId: "u4" },
      reason: "offensive",
    });
  });

  it("照片：缩略图认出是哪张；照片、配文、回应分别可报；被拍的人选“未经同意拍我”另给“请求移除群里的原图”，确认后才提交", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/groups/g1/photos/p1": { body: { photo: { ...P1, group: FOOD }, threads: [] } },
      "GET /api/groups/g1/reactions/photo/p1": { body: roster("photo", "p1") },
      // 这张照片送到了我的待收：我是被拍的人
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 1, entries: [] } },
      "GET /api/me/profile/inbox": { body: { entries: [{ ...LENS, photo: { ...LENS.photo, id: "p1" } }] } },
      "POST /api/groups/g1/photos/p1/removal-request": ["network", { body: { status: "removed" } }],
    });
    openAt("/groups/g1/report?kind=photo&id=p1");
    await screen.findByRole("radio", { name: "这张照片" });
    const preview = screen.getByRole("blockquote");
    expect(within(preview).getByRole("img", { name: "阿琪 的照片" }).getAttribute("src")).toBe(
      "/api/groups/g1/photos/p1/image/thumb",
    );
    expect(within(preview).getByText("“面馆门头”")).toBeTruthy();
    expect(screen.getAllByRole("radio").map((option) => option.closest("label")?.textContent)).toEqual([
      "这张照片",
      "配文 “面馆门头”",
      "回应（🔥 · 阿琪）",
    ]);
    // 改选配文时没有“未经同意拍我”
    fireEvent.click(screen.getByRole("radio", { name: "配文 “面馆门头”" }));
    expect(screen.queryByRole("button", { name: "未经同意拍我" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "这张照片" }));
    expect(screen.queryByRole("button", { name: "请求移除群里的原图" })).toBeNull();
    fireEvent.click(button("未经同意拍我"));
    fireEvent.click(button("请求移除群里的原图"));
    expect(within(dialog()).getByRole("heading").textContent).toBe("请求移除群里的原图？");
    expect(server.calls.some((call) => call.key.includes("removal-request"))).toBe(false);
    fireEvent.click(within(dialog()).getByRole("button", { name: "请求移除" }));
    expect((await within(dialog()).findByRole("alert")).textContent).toBe("没请求，网络连不上");
    fireEvent.click(within(dialog()).getByRole("button", { name: "请求移除" }));
    // 被拍的人：照片已下架，回到群里
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1"));
  });

  it("不是被拍的人举报照片：选“未经同意拍我”也没有“请求移除群里的原图”", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/groups/g1/photos/p1": { body: { photo: { ...P1, group: FOOD }, threads: [] } },
      "GET /api/groups/g1/reactions/photo/p1": { body: roster("photo", "p1") },
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [LENS] } },
      "GET /api/me/profile/inbox": { body: { entries: [] } },
    });
    openAt("/groups/g1/report?kind=photo&id=p1");
    await screen.findByRole("radio", { name: "这张照片" });
    fireEvent.click(button("未经同意拍我"));
    expect(screen.queryByRole("button", { name: "请求移除群里的原图" })).toBeNull();
    expect(button("提交").disabled).toBe(false);
  });

  it("别人主页上的条目：原话和署名认出是哪条，这条和它的标签分别可报", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/groups/g1/members/u4/profile": { body: { user: AQI, group: FOOD, entries: [{ ...QUOTE, id: "e7" }] } },
      "POST /api/groups/g1/reports": { body: {} },
      "GET /api/reports/mine": { body: { reports: [] } },
    });
    openAt(`/groups/g1/report${reportSearch({ kind: "entry", id: "e7", owner: "u4" })}`);
    const preview = await screen.findByRole("blockquote");
    expect(within(preview).getByText(`“${QUOTE.text}”`)).toBeTruthy();
    expect(within(preview).getByText("阿哲")).toBeTruthy();
    fireEvent.click(await screen.findByRole("radio", { name: "标签 “🍜 人形美食地图”" }));
    fireEvent.click(button("其它"));
    fireEvent.click(button("提交"));
    await waitFor(() => expect(window.location.pathname).toBe("/me/settings/reports"));
    expect(server.calls.find((call) => call.key === "POST /api/groups/g1/reports")?.body).toEqual({
      target: { kind: "tag", id: "e7" },
      reason: "other",
    });
  });

  it("首条印象：提交的对象不带编号，落在我入群时那张邀请上", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/groups/g1/welcome": {
        body: { via: "invite", inviterNickname: "阿哲", impression: "每次聚餐都是她找的店" },
      },
      "POST /api/groups/g1/reports": { status: 201, body: {} },
      "GET /api/reports/mine": { body: { reports: [] } },
    });
    openAt("/groups/g1/report?kind=impression");
    await screen.findByRole("radio", { name: "首条印象" });
    expect(within(screen.getByRole("blockquote")).getByText("“每次聚餐都是她找的店”")).toBeTruthy();
    fireEvent.click(button("冒犯 / 起哄"));
    fireEvent.click(button("提交"));
    await waitFor(() => expect(window.location.pathname).toBe("/me/settings/reports"));
    expect(server.calls.find((call) => call.key === "POST /api/groups/g1/reports")?.body).toEqual({
      target: { kind: "impression" },
      reason: "offensive",
    });
  });
});

function text(id: string, author: typeof AZHE, body: string): TimelineItem {
  return { kind: "text", id, groupId: "g1", author, text: body, createdAt: T0, reactions: NONE };
}

const SENT: SentProfileEntry = {
  ...QUOTE,
  id: "s1",
  author: XIAOMAN,
  text: "那就十点半，等你",
  source: { kind: "message", id: "m2" },
  tag: "⏰ 守时王",
  recipient: AQI,
  status: "shown",
};

/** 群聊页常用的接口；routes 里的同名项覆盖它。 */
function serveChat(routes: Parameters<typeof fakeServer>[0] = {}) {
  return fakeServer({
    "GET /api/groups/g1": GROUP_FOOD,
    "GET /api/me": ME,
    "GET /api/groups/g1/messages": {
      body: { items: [text("m1", AQI, "我十点半才下班 😭"), text("m2", XIAOMAN, "那就十点半，等你")], hasMore: false },
    },
    "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
    "GET /api/groups/g1/gestures": {
      body: { quickReaction: null, longPressHint: { shown: 2, limit: 2, used: true, show: false } },
    },
    "GET /api/groups/g1/reactions/message/m2": { body: { ...roster("message", "m2"), groups: [] } },
    "GET /api/me/sent-entries": { body: { entries: [SENT] } },
    ...routes,
  });
}

describe("I3 撤回自己的内容", () => {
  it("长按自己的文字点“撤回”：先确认，写明主页上由它而来的条目一起下架；失败原位提示，成功后时间线只留占位", async () => {
    const withdrawn: TimelineItem = {
      kind: "withdrawn",
      id: "m2",
      groupId: "g1",
      author: XIAOMAN,
      createdAt: T0,
      was: "text",
      withdrawnBy: "author",
    };
    const server = serveChat({
      "POST /api/groups/g1/messages/m2/withdraw": ["network", { body: withdrawn }],
    });
    openAt("/groups/g1");
    const bubble = (await screen.findByText("那就十点半，等你")).closest(".message__body") as HTMLElement;
    await longPress(bubble);
    fireEvent.click(within(dialog()).getByRole("button", { name: "撤回" }));
    expect(within(dialog()).getByRole("heading").textContent).toBe("撤回这条消息？");
    expect(await within(dialog()).findByText("阿琪主页上由它而来的 “⏰ 守时王” 会一起下架。")).toBeTruthy();
    // 被长按的那条保持高亮
    expect(bubble.closest("[data-focused]")).not.toBeNull();
    expect(server.calls.some((call) => call.key.endsWith("/withdraw"))).toBe(false);

    fireEvent.click(within(dialog()).getByRole("button", { name: "撤回" }));
    expect((await within(dialog()).findByRole("alert")).textContent).toBe("没撤回，网络连不上");
    fireEvent.click(within(dialog()).getByRole("button", { name: "撤回" }));
    await screen.findByText("小满撤回了一条消息");
    expect(screen.queryByText("那就十点半，等你")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("取消不提交，回到时间线", async () => {
    const server = serveChat();
    openAt("/groups/g1");
    await longPress((await screen.findByText("那就十点半，等你")).closest(".message__body") as HTMLElement);
    fireEvent.click(within(dialog()).getByRole("button", { name: "撤回" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("那就十点半，等你")).toBeTruthy();
    expect(server.calls.some((call) => call.key.endsWith("/withdraw"))).toBe(false);
  });

  it("讨论页里自己的评论可以撤回，没有关联条目时只问一句；它下面的回复一起去掉", async () => {
    const mine: PhotoComment = {
      id: "c1",
      photoId: "p1",
      author: XIAOMAN,
      text: "还按营业时间分好了",
      withdrawn: false,
      createdAt: T0,
      parentId: null,
      replyTo: null,
      reactions: NONE,
    };
    const reply: PhotoComment = {
      ...mine,
      id: "c2",
      author: AZHE,
      text: "收藏了",
      parentId: "c1",
      replyTo: { commentId: "c1", author: XIAOMAN },
    };
    const server = fakeServer({
      "GET /api/me": ME,
      "GET /api/groups/g1/photos/p1": {
        body: { photo: { ...P1, group: FOOD }, threads: [{ ...mine, replies: [reply] }] },
      },
      "GET /api/me/sent-entries": { body: { entries: [] } },
      "GET /api/groups/g1/reactions/photo/p1": { body: roster("photo", "p1") },
      "POST /api/groups/g1/photos/p1/comments/c1/withdraw": { body: { ...mine, text: null, withdrawn: true } },
    });
    openAt("/groups/g1/photos/p1");
    await screen.findByText("还按营业时间分好了");
    // 别人的评论旁没有撤回
    const withdrawButtons = screen.getAllByRole("button", { name: "撤回" });
    expect(withdrawButtons.length).toBe(1);
    fireEvent.click(withdrawButtons[0] as HTMLElement);
    expect(within(dialog()).getByRole("heading").textContent).toBe("撤回这条评论？");
    await waitFor(() => expect(server.calls.some((call) => call.key === "GET /api/me/sent-entries")).toBe(true));
    expect(dialog().querySelector(".sheet__detail")).toBeNull();
    fireEvent.click(within(dialog()).getByRole("button", { name: "撤回" }));
    await screen.findByText("小满撤回了一条评论");
    expect(screen.queryByText("收藏了")).toBeNull();
  });

  it("讨论页里撤回自己的照片：照片下自己评论送出、对方已收下的条目也写进确认；撤回后回到群聊", async () => {
    const photo = { ...P1, author: XIAOMAN };
    const mine: PhotoComment = {
      id: "c5",
      photoId: "p1",
      author: XIAOMAN,
      text: "下次一起去",
      withdrawn: false,
      createdAt: T0,
      parentId: null,
      replyTo: null,
      reactions: NONE,
    };
    const fromComment: SentProfileEntry = {
      ...SENT,
      id: "s5",
      text: "下次一起去",
      source: { kind: "comment", id: "c5" },
      tag: null,
      recipient: AZHE,
    };
    // 别的照片下的评论送出的条目不算
    const elsewhere: SentProfileEntry = {
      ...fromComment,
      id: "s6",
      source: { kind: "comment", id: "c99" },
      tag: "别处",
    };
    fakeServer({
      "GET /api/me": ME,
      "GET /api/groups/g1/photos/p1": {
        body: { photo: { ...photo, group: FOOD }, threads: [{ ...mine, replies: [] }] },
      },
      "GET /api/me/sent-entries": { body: { entries: [fromComment, elsewhere] } },
      "GET /api/groups/g1/reactions/photo/p1": { body: { ...roster("photo", "p1"), groups: [] } },
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
      "GET /api/groups/g1/gestures": {
        body: { quickReaction: null, longPressHint: { shown: 2, limit: 2, used: true, show: false } },
      },
      "POST /api/groups/g1/photos/p1/withdraw": {
        body: {
          kind: "withdrawn",
          id: "i1",
          groupId: "g1",
          author: XIAOMAN,
          createdAt: T0,
          was: "photo",
          withdrawnBy: "author",
        },
      },
    });
    // 从群聊进来的讨论页：撤回后退回群聊
    window.history.replaceState({ idx: 0 }, "", "/groups/g1");
    window.history.pushState({ idx: 1 }, "", "/groups/g1/photos/p1");
    render(<App />);
    // 自己的照片右上没有举报
    await screen.findByText("面馆门头");
    expect(screen.queryByRole("link", { name: "举报" })).toBeNull();
    await longPress(screen.getByText("面馆门头").closest(".card__link") as HTMLElement);
    fireEvent.click(within(dialog()).getByRole("button", { name: "撤回" }));
    expect(within(dialog()).getByRole("heading").textContent).toBe("撤回这张照片？");
    expect(await within(dialog()).findByText("阿哲主页上由它而来的 “下次一起去” 会一起下架。")).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole("button", { name: "撤回" }));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1"));
    await wait(30);
    // 面板垫的那条和讨论页一起退掉，没有多退
    expect(window.location.pathname).toBe("/groups/g1");
  });
});

describe("G3、G4 本人确认和移除", () => {
  const INBOX: Reply = { body: { entries: [QUOTE] } };

  it("预览右上 ⋯：不让这个人送到我主页（回到待收）、不让本群朋友送到我主页（点了就保存）、举报这条", async () => {
    const server = fakeServer({
      "GET /api/me/profile/inbox": INBOX,
      "GET /api/privacy": { body: PRIVACY },
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups": { body: { groups: [FOOD, DORM] } },
      "PUT /api/privacy/groups/g1": { body: { group: FOOD, entriesOpen: false, newMembersSeeEarlier: false } },
      "PUT /api/privacy/refusals/u2": ["network", NO_CONTENT],
    });
    window.history.replaceState({ idx: 0 }, "", "/me/inbox");
    window.history.pushState({ idx: 1 }, "", "/me/inbox/e1");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "更多操作" }));
    await waitFor(() => expect(server.calls.some((call) => call.key === "GET /api/privacy")).toBe(true));
    expect(
      within(dialog())
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["不让 阿哲 送到我主页", "不让 深夜食堂 的朋友送到我主页", "举报这条"]);

    fireEvent.click(within(dialog()).getByRole("button", { name: "不让 深夜食堂 的朋友送到我主页" }));
    expect((await screen.findByRole("status")).textContent).toBe("深夜食堂 的朋友不能再送到我主页");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(server.calls.find((call) => call.key === "PUT /api/privacy/groups/g1")?.body).toEqual({
      entriesOpen: false,
    });

    fireEvent.click(button("更多操作"));
    fireEvent.click(within(dialog()).getByRole("button", { name: "不让 阿哲 送到我主页" }));
    expect((await within(dialog()).findByRole("alert")).textContent).toBe("没保存，网络连不上");
    fireEvent.click(within(dialog()).getByRole("button", { name: "不让 阿哲 送到我主页" }));
    await waitFor(() => expect(window.location.pathname).toBe("/me/inbox"));
  });

  it("举报这条：举报页预选这条，也能报它的标签", async () => {
    fakeServer({
      "GET /api/me/profile/inbox": INBOX,
      "GET /api/privacy": { body: PRIVACY },
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups": { body: { groups: [FOOD] } },
      "GET /api/me": ME,
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 1, entries: [] } },
    });
    openAt("/me/inbox/e1");
    fireEvent.click(await screen.findByRole("button", { name: "更多操作" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "举报这条" }));
    expect(here()).toBe(`/groups/g1/report${reportSearch({ kind: "entry", id: "e1", owner: null })}`);
    expect(((await screen.findByRole("radio", { name: "这条" })) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("radio", { name: "标签 “🍜 人形美食地图”" })).toBeTruthy();
  });

  it("照片条目多一项“请求移除群里的原图…”，确认后提交，原图下架后回到关于我", async () => {
    const server = fakeServer({
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [LENS] } },
      "POST /api/groups/g1/photos/p9/removal-request": { body: { status: "removed" } },
    });
    window.history.replaceState({ idx: 0 }, "", "/me");
    window.history.pushState({ idx: 1 }, "", "/me/entries/e2");
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "请求移除群里的原图…" }));
    expect(within(dialog()).getByRole("heading").textContent).toBe("请求移除群里的原图？");
    fireEvent.click(within(dialog()).getByRole("button", { name: "请求移除" }));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    expect(server.calls.some((call) => call.key === "POST /api/groups/g1/photos/p9/removal-request")).toBe(true);
  });

  it("文字条目没有“请求移除群里的原图…”", async () => {
    fakeServer({
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [{ ...QUOTE, hidden: false }] } },
    });
    openAt("/me/entries/e1");
    await screen.findByText("从主页隐藏");
    expect(screen.queryByText("请求移除群里的原图…")).toBeNull();
    expect(screen.getByRole("link", { name: "举报" }).getAttribute("href")).toBe(
      `/groups/g1/report${reportSearch({ kind: "entry", id: "e1", owner: null })}`,
    );
  });
});

describe("H3 同群访客视图", () => {
  const VISITOR: Reply = { body: { user: AQI, group: FOOD, entries: [{ ...QUOTE, id: "e7" }] } };

  it("每条署名行末尾 ⋯ 举报这条；右上 ⋯ 屏蔽要确认，屏蔽后不再显示主页，取消屏蔽恢复", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/privacy": { body: PRIVACY },
      "GET /api/groups/g1/members/u4/profile": VISITOR,
      "PUT /api/privacy/blocks/u4": ["network", NO_CONTENT],
      "DELETE /api/privacy/blocks/u4": NO_CONTENT,
    });
    openAt("/groups/g1/members/u4");
    await screen.findByText(`“${QUOTE.text}”`);
    expect(screen.getByRole("link", { name: "举报这条" }).getAttribute("href")).toBe(
      `/groups/g1/report${reportSearch({ kind: "entry", id: "e7", owner: "u4" })}`,
    );

    fireEvent.click(button("屏蔽或举报"));
    expect(
      within(dialog())
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["屏蔽 阿琪", "举报 阿琪"]);
    fireEvent.click(within(dialog()).getByRole("button", { name: "屏蔽 阿琪" }));
    expect(within(dialog()).getByRole("heading").textContent).toBe("屏蔽 阿琪？");
    fireEvent.click(within(dialog()).getByRole("button", { name: "屏蔽" }));
    expect((await within(dialog()).findByRole("alert")).textContent).toBe("没屏蔽，网络连不上");
    fireEvent.click(within(dialog()).getByRole("button", { name: "屏蔽" }));
    await screen.findByText("已屏蔽");
    expect(screen.queryByText(`“${QUOTE.text}”`)).toBeNull();
    expect(screen.queryByRole("link", { name: /写一句给/ })).toBeNull();

    fireEvent.click(button("屏蔽或举报"));
    fireEvent.click(within(dialog()).getByRole("button", { name: "取消屏蔽 阿琪" }));
    await screen.findByText(`“${QUOTE.text}”`);
    expect(server.calls.filter((call) => call.key.includes("/blocks/")).map((call) => call.key)).toEqual([
      "PUT /api/privacy/blocks/u4",
      "PUT /api/privacy/blocks/u4",
      "DELETE /api/privacy/blocks/u4",
    ]);
  });

  it("举报这个人", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/me": ME,
      "GET /api/privacy": { body: PRIVACY },
      "GET /api/groups/g1/members/u4/profile": VISITOR,
    });
    openAt("/groups/g1/members/u4");
    fireEvent.click(await screen.findByRole("button", { name: "屏蔽或举报" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "举报 阿琪" }));
    expect(here()).toBe("/groups/g1/report?kind=member&id=u4");
    expect(await screen.findByRole("radio", { name: "阿琪" })).toBeTruthy();
  });

  it("自己的预览里没有举报", async () => {
    fakeServer({
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [{ ...QUOTE, hidden: false }] } },
      "GET /api/groups": { body: { groups: [FOOD] } },
      "GET /api/groups/g1/members/u1/profile": { body: { user: XIAOMAN, group: FOOD, entries: [QUOTE] } },
    });
    openAt("/me/preview");
    await screen.findByText(`“${QUOTE.text}”`);
    expect(screen.queryByRole("link", { name: "举报这条" })).toBeNull();
  });
});

describe("H2 以新成员看", () => {
  const PREVIEW_ROUTES = {
    "GET /api/me/profile": {
      body: {
        user: XIAOMAN,
        pendingCount: 0,
        entries: [{ ...QUOTE, hidden: false }, LENS, { ...QUOTE, id: "e3", group: DORM, hidden: false }],
      },
    },
    "GET /api/groups": { body: { groups: [FOOD, DORM] } },
    "GET /api/groups/g1/members/u1/profile": { body: { user: XIAOMAN, group: FOOD, entries: [QUOTE, LENS] } },
  };
  const viewer = (name: string) =>
    within(screen.getByRole("group", { name: "以哪种成员看" })).getByRole("button", { name });

  it("没打开时新成员一条也看不到，只数出入群前几条；打开后和现在的成员看到的一样", async () => {
    const server = fakeServer({
      ...PREVIEW_ROUTES,
      "GET /api/privacy": [
        { body: PRIVACY },
        { body: { ...PRIVACY, groups: [{ group: FOOD, entriesOpen: true, newMembersSeeEarlier: true }] } },
      ],
    });
    openAt("/me/preview");
    await screen.findByText(`“${QUOTE.text}”`);
    expect(heading().textContent).toBe("以 深夜食堂 成员看");
    expect(viewer("现在的成员").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("404 宿舍 的 1 条不显示")).toBeTruthy();

    fireEvent.click(viewer("新成员"));
    await waitFor(() => expect(heading().textContent).toBe("以 深夜食堂 新成员看"));
    expect(await screen.findByText("主页上没有内容")).toBeTruthy();
    expect(screen.queryByText(`“${QUOTE.text}”`)).toBeNull();
    expect(screen.getByText("入群前的 2 条不显示 · 404 宿舍 的 1 条不显示")).toBeTruthy();

    // 去群设置打开以后回来：每次切过来重读设置，新成员也看得到了。
    fireEvent.click(viewer("现在的成员"));
    await screen.findByText(`“${QUOTE.text}”`);
    fireEvent.click(viewer("新成员"));
    expect(await screen.findByText(`“${QUOTE.text}”`)).toBeTruthy();
    expect(screen.queryByText("主页上没有内容")).toBeNull();
    expect(screen.getByText("404 宿舍 的 1 条不显示")).toBeTruthy();
    expect(server.calls.filter((call) => call.key === "GET /api/privacy")).toHaveLength(2);
  });

  it("读不到设置时新成员视角原位提示，可以重试", async () => {
    fakeServer({ ...PREVIEW_ROUTES, "GET /api/privacy": ["network", { body: PRIVACY }] });
    openAt("/me/preview");
    await screen.findByText(`“${QUOTE.text}”`);
    fireEvent.click(viewer("新成员"));
    expect(await screen.findByText("网络连不上")).toBeTruthy();
    fireEvent.click(button("重试"));
    expect(await screen.findByText("入群前的 2 条不显示 · 404 宿舍 的 1 条不显示")).toBeTruthy();
  });
});

describe("I4 群设置", () => {
  it("“让本群朋友把话送到我主页”点了就保存；举报这个群；退群要确认，写明主页上几条一起下架，成功回到群聊列表", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/codewords": { body: { codewords: [], limit: 6, editableBy: "member", canEdit: true } },
      "GET /api/privacy": { body: PRIVACY },
      "PUT /api/privacy/groups/g1": { body: { group: FOOD, entriesOpen: false, newMembersSeeEarlier: false } },
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [{ ...QUOTE, hidden: false }, LENS] } },
      "POST /api/groups/g1/leave": ["network", NO_CONTENT],
      "GET /api/groups": { body: { groups: [DORM] } },
      "GET /api/pulls": { body: { pulls: [] } },
    });
    openAt("/groups/g1/settings");
    const allow = await screen.findByRole("switch", { name: "让本群朋友把话送到我主页" });
    expect(allow.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(allow);
    await waitFor(() => expect(server.calls.at(-1)?.key).toBe("PUT /api/privacy/groups/g1"));
    expect(screen.getByRole("link", { name: "举报" }).getAttribute("href")).toBe("/groups/g1/report?kind=group");

    fireEvent.click(button("退出群"));
    expect(within(dialog()).getByRole("heading").textContent).toBe("退出 深夜食堂？");
    expect(await within(dialog()).findByText("你主页上来自 深夜食堂 的 2 条会一起下架。")).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole("button", { name: "退出" }));
    expect((await within(dialog()).findByRole("alert")).textContent).toBe("没退出，网络连不上");
    fireEvent.click(within(dialog()).getByRole("button", { name: "退出" }));
    await waitFor(() => expect(window.location.pathname).toBe("/chats"));
    expect(heading().textContent).toBe("群聊");
  });
});
