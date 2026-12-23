import type {
  OwnProfileEntry,
  PhotoComment,
  PhotoDiscussionResponse,
  PhotoInfo,
  ProfileEntry,
  SentProfileEntry,
} from "@friends-eye/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api/client.js";
import { App } from "../src/app/App.js";
import { shortDate } from "../src/pages/chatText.js";
import { resetInboxCount } from "../src/state/inboxCount.js";
import { resetOutbox } from "../src/state/outbox.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/*
 * 朋友投稿与关于我（FEY-C-22，交互稿 v2 F、G、H 组）。场景同交互稿：
 * 深夜食堂里有小满、阿哲、小鹿、阿琪；阿哲把自己在小满照片下的评论送给小满，小满决定收不收。
 */

const XIAOMAN = { id: "u1", nickname: "小满" };
const AZHE = { id: "u2", nickname: "阿哲" };
const XIAOLU = { id: "u3", nickname: "小鹿" };
const AQI = { id: "u4", nickname: "阿琪" };
const LAOK = { id: "u5", nickname: "老K" };
const FOOD = { id: "g1", name: "深夜食堂" };
const DORM = { id: "g2", name: "404 宿舍" };

const T0 = "2026-12-20T13:10:00.000Z";
const NO_REACTIONS = { closed: false, counts: [] };
const FORBIDDEN: Reply = { status: 403, body: { error: "forbidden", message: "没有权限" } };

const GROUP_FOOD: Reply = {
  body: {
    ...FOOD,
    createdAt: T0,
    members: [XIAOMAN, AZHE, XIAOLU, AQI, LAOK, { id: "u6", nickname: "阿七" }].map((member) => ({
      ...member,
      joinedAt: T0,
    })),
  },
};
const MY_GROUPS: Reply = { body: { groups: [FOOD, DORM] } };

const P1: PhotoInfo = {
  id: "p1",
  groupId: "g1",
  author: XIAOMAN,
  caption: "面馆门头",
  createdAt: T0,
  full: { width: 2560, height: 1920 },
  thumb: { width: 480, height: 360 },
  images: [{ id: "p1", full: { width: 2560, height: 1920 }, thumb: { width: 480, height: 360 } }],
  commentCount: 2,
  reactions: NO_REACTIONS,
};

function comment(id: string, author: typeof AZHE, text: string, parentId: string | null = null): PhotoComment {
  return {
    id,
    photoId: "p1",
    author,
    text,
    withdrawn: false,
    createdAt: T0,
    parentId,
    replyTo: parentId ? { commentId: parentId, author: AZHE } : null,
    reactions: NO_REACTIONS,
  };
}

const AZHE_SAYS = "她每次都说随便吃，收藏夹里有 47 家面馆。";
const C1 = comment("c1", AZHE, AZHE_SAYS);
const C2 = comment("c2", XIAOLU, "还按营业时间分好了组。", "c1");
const DISCUSSION: PhotoDiscussionResponse = {
  photo: { ...P1, group: FOOD },
  threads: [{ ...C1, replies: [C2] }],
};

function entry(id: string, overrides: Partial<ProfileEntry> = {}): ProfileEntry {
  return {
    id,
    kind: "quote",
    group: FOOD,
    author: AZHE,
    text: AZHE_SAYS,
    photo: null,
    source: { kind: "comment", id: "c1" },
    tag: "🍜 人形美食地图",
    createdAt: T0,
    ...overrides,
  };
}

const own = (base: ProfileEntry, hidden = false): OwnProfileEntry => ({ ...base, hidden });

const QUOTE = entry("e1");
const LENS = entry("e2", {
  kind: "photo",
  author: XIAOLU,
  text: "蹲在门口看菜单",
  photo: { id: "p9", full: { width: 1600, height: 1200 }, thumb: { width: 480, height: 360 } },
  source: { kind: "photo", id: "p9" },
  tag: null,
});
const STORY = entry("e3", {
  kind: "story",
  group: DORM,
  author: AQI,
  text: "大雨那天她带了三把伞。",
  source: null,
  tag: "📸 全员摄影师",
});
const HIDDEN = entry("e4", { text: "藏起来的一句", tag: null, source: { kind: "message", id: "m1" } });

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const heading = () => screen.getByRole("heading", { level: 1 });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const page = () => document.querySelector(".page") as HTMLElement;

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetOutbox();
  resetInboxCount();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("F1–F4 把自己的话写进朋友主页", () => {
  function sentTo(status: SentProfileEntry["status"]): Reply {
    return { body: { entries: [{ ...QUOTE, recipient: XIAOMAN, status }] } };
  }

  it("只有自己的评论有“写进朋友主页”；选人时没开放的置灰；原话锁定只带入自己的话；失败原位重试；送出后回到讨论看到状态", async () => {
    const server = fakeServer({
      "GET /api/me": { body: AZHE },
      "GET /api/groups/g1/photos/p1": { body: DISCUSSION },
      "GET /api/me/sent-entries": [{ body: { entries: [] } }, sentTo("waiting")],
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/members/u1/profile": {
        body: { user: XIAOMAN, group: FOOD, entries: [QUOTE, entry("e5", { tag: "🌙 夜猫子" })] },
      },
      "GET /api/groups/g1/entry-recipients": {
        body: {
          members: [
            { user: XIAOMAN, open: true },
            { user: XIAOLU, open: true },
            { user: LAOK, open: false },
          ],
        },
      },
      "POST /api/groups/g1/members/u1/profile/entries": [
        "network",
        { status: 201, body: { ...QUOTE, recipient: XIAOMAN, status: "waiting" } },
      ],
    });
    openAt("/groups/g1/photos/p1");

    // F1：阿哲自己的评论有入口；小鹿的回复没有。
    const mine = (await screen.findByText(AZHE_SAYS)).closest(".comment") as HTMLElement;
    const theirs = screen.getByText("还按营业时间分好了组。").closest(".comment") as HTMLElement;
    await waitFor(() => expect(within(mine).getByRole("button", { name: "写进朋友主页" })).toBeTruthy());
    expect(within(theirs).queryByRole("button", { name: "写进朋友主页" })).toBeNull();
    fireEvent.click(within(mine).getByRole("button", { name: "写进朋友主页" }));

    // F2：只列同群的别人；没开放投稿的置灰写明，不能选。
    await waitFor(() => expect(heading().textContent).toBe("写进谁的主页"));
    expect(window.location.search).toBe("?photo=p1&comment=c1");
    const radios = (await screen.findAllByRole("radio")) as HTMLInputElement[];
    expect(radios.map((radio) => radio.closest("label")?.textContent)).toEqual(["小小满", "小小鹿", "老老K没开放"]);
    expect(radios.map((radio) => radio.disabled)).toEqual([false, false, true]);
    expect(button("下一步").disabled).toBe(true);
    fireEvent.click(radios[0] as HTMLInputElement);
    fireEvent.click(button("下一步"));

    // F3：原话锁定只读，只有阿哲自己的话，写明出处不可改；列出不会带上的别人的内容。
    await waitFor(() => expect(heading().textContent).toBe("写给 小满"));
    expect(window.location.pathname).toBe("/groups/g1/contribute/u1");
    await screen.findByText(`“${AZHE_SAYS}”`);
    expect(screen.getByText("🔒 你在 深夜食堂 的评论 · 不可改")).toBeTruthy();
    expect(screen.queryByText("还按营业时间分好了组。")).toBeNull();
    expect(screen.getByText("不会带上：小满的原照 · 小鹿的回复")).toBeTruthy();
    expect(screen.queryByLabelText("写一句")).toBeNull();
    // 可见范围一行：privacy 色的线条 👁 图标加字（规范第 6.11 节，FEY-C-77 去掉 🔒 字符）。
    const scope = screen.getByText("小满 收下前，只有你们两人能看到");
    expect(scope.className).toBe("scope");
    expect(scope.querySelector(".icon")).toBeTruthy();
    // 标签：小满主页上已有的标签做成胶囊，加“＋ 新标签”；没有“比如：”这样的占位提示。
    await waitFor(() =>
      expect(screen.getAllByRole("button", { pressed: false }).map((chip) => chip.textContent)).toEqual([
        "🍜 人形美食地图",
        "🌙 夜猫子",
        "＋ 新标签",
      ]),
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/比如/)).toBeNull();
    fireEvent.click(button("🍜 人形美食地图"));
    expect(button("🍜 人形美食地图").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button("送给 小满"));
    const sendAlert = await screen.findByRole("alert");
    expect(sendAlert.textContent).toBe("没送出，网络连不上");
    // 失败提示在“送给 小满”上方，紧挨着它。
    expect(sendAlert.nextElementSibling).toBe(button("送给 小满"));
    expect(button("🍜 人形美食地图").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button("送给 小满"));

    // 送出后回到讨论页（F2 那一步已被替换掉），评论下显示状态，只有作者自己看得到。
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/photos/p1"));
    expect(await screen.findByText("已送给 小满 · 等对方收下")).toBeTruthy();
    const posts = server.calls.filter((call) => call.key.startsWith("POST /api/groups/g1/members/u1"));
    expect(posts).toHaveLength(2);
    expect(posts[1]?.body).toEqual({
      source: { kind: "comment", id: "c1" },
      tag: "🍜 人形美食地图",
      clientId: expect.any(String),
    });
    // 重试带同一个 clientId，后端不会重复送出。
    expect(posts[0]?.body?.clientId).toBe(posts[1]?.body?.clientId);
    expect(window.localStorage.length).toBe(0);
  });

  it("写了一半离开，回来草稿还在（含写到一半的新标签）", async () => {
    fakeServer({
      "GET /api/me": { body: AZHE },
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/members/u1/profile": { body: { user: XIAOMAN, group: FOOD, entries: [QUOTE] } },
    });
    openAt("/groups/g1/contribute/u1");
    await waitFor(() => expect(heading().textContent).toBe("写给 小满"));
    type("写一句", "每次聚餐都是她找的店");
    // 对方的标签读回来以后才能选标签。
    await screen.findByRole("button", { name: "🍜 人形美食地图" });
    fireEvent.click(button("＋ 新标签"));
    expect(field("新标签").placeholder).toBe("");
    type("新标签", "🧭 活地图");
    cleanup();
    openAt("/groups/g1/contribute/u1");
    await waitFor(() => expect(heading().textContent).toBe("写给 小满"));
    expect(field("写一句").value).toBe("每次聚餐都是她找的店");
    // 新标签输入框等对方标签读回、判定出是新标签后才展开。
    expect(((await screen.findByLabelText("新标签")) as HTMLInputElement).value).toBe("🧭 活地图");
    expect(button("＋ 新标签").getAttribute("aria-pressed")).toBe("true");
    // 改选已有标签，新标签输入框收起。
    fireEvent.click(await screen.findByRole("button", { name: "🍜 人形美食地图" }));
    expect(screen.queryByLabelText("新标签")).toBeNull();
    expect(button("🍜 人形美食地图").getAttribute("aria-pressed")).toBe("true");
  });

  it("对方没开放投稿时原样提示；不是自己的内容不能送", async () => {
    fakeServer({
      "GET /api/me": { body: AZHE },
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/photos/p1": { body: DISCUSSION },
      "POST /api/groups/g1/members/u1/profile/entries": {
        status: 403,
        body: { error: "entries_closed", message: "对方没有开放投稿" },
      },
    });
    openAt("/groups/g1/contribute/u1");
    await waitFor(() => expect(heading().textContent).toBe("写给 小满"));
    expect(button("送给 小满").disabled).toBe(true);
    type("写一句", "每次聚餐都是她找的店");
    fireEvent.click(button("送给 小满"));
    expect((await screen.findByRole("alert")).textContent).toBe("没送出，对方没有开放投稿");
    cleanup();

    openAt("/groups/g1/contribute/u1?photo=p1&comment=c2");
    await waitFor(() => expect(page().textContent).toBe("没有这条内容"));
  });
});

describe("G1–G4 本人预览后收下、隐藏或移除", () => {
  it("待收只列送来的；预览写明署名、出处和可见范围；收下后进主页", async () => {
    const server = fakeServer({
      "GET /api/me/profile/inbox": { body: { entries: [QUOTE, LENS] } },
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups": MY_GROUPS,
      "POST /api/me/profile/inbox/e1/accept": ["network", { body: own(QUOTE) }],
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 1, entries: [own(QUOTE)] } },
    });
    openAt("/me/inbox");
    await waitFor(() => expect(heading().textContent).toBe("待收"));
    const cards = await screen.findAllByRole("article");
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toContain(`“${AZHE_SAYS}”`);
    fireEvent.click(within(cards[0] as HTMLElement).getByRole("link"));

    await waitFor(() => expect(heading().textContent).toBe("预览"));
    expect(await screen.findByText(`阿哲 · 来自 深夜食堂 的照片评论 · ${shortDate(T0)}`)).toBeTruthy();
    expect(screen.getByText("🍜 人形美食地图")).toBeTruthy();
    // 可见范围：👁 线条图标加一行字（规范 6.11），不再用表情字符。
    const scope = await screen.findByText("深夜食堂 的 6 人可见 · 404 宿舍看不到");
    expect(scope.querySelector("svg.icon")).toBeTruthy();

    fireEvent.click(button("收下"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("没收下，网络连不上");
    // 提示紧挨在出错的“收下”上方。
    expect(alert.nextElementSibling).toBe(button("收下"));
    fireEvent.click(button("收下"));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    expect(server.calls.filter((call) => call.key === "POST /api/me/profile/inbox/e1/accept")).toHaveLength(2);
  });

  it("不收：失败提示紧挨“不收”，重试后从待收去掉，回到待收；待收为 0 时只有空状态", async () => {
    fakeServer({
      "GET /api/me/profile/inbox": [{ body: { entries: [QUOTE] } }, { body: { entries: [] } }],
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups": MY_GROUPS,
      "POST /api/me/profile/inbox/e1/decline": ["network", { body: {} }],
    });
    openAt("/me/inbox/e1");
    await screen.findByText(`“${AZHE_SAYS}”`);
    fireEvent.click(button("不收"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("没处理，网络连不上");
    expect(alert.nextElementSibling).toBe(button("不收"));
    expect(alert.previousElementSibling).toBeNull();
    fireEvent.click(button("不收"));
    await waitFor(() => expect(window.location.pathname).toBe("/me/inbox"));
    expect(await screen.findByText("没有待收的内容")).toBeTruthy();
    expect(heading().textContent).toBe("待收");
    expect(document.querySelector(".navbar__title p")).toBeNull();
  });

  it("收下其实已经成功、只是回包丢了：再点不报错，主页上只有一条", async () => {
    const server = fakeServer({
      "GET /api/me/profile/inbox": [{ body: { entries: [QUOTE] } }, { body: { entries: [] } }],
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups": MY_GROUPS,
      "POST /api/me/profile/inbox/e1/accept": [
        "network",
        { status: 400, body: { error: "invalid_input", message: "这条现在不能这样操作" } },
      ],
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [own(QUOTE)] } },
    });
    openAt("/me/inbox/e1");
    await screen.findByText(`“${AZHE_SAYS}”`);
    fireEvent.click(button("收下"));
    expect((await screen.findByRole("alert")).textContent).toBe("没收下，网络连不上");
    fireEvent.click(button("收下"));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await screen.findAllByText(`“${AZHE_SAYS}”`)).toHaveLength(1);
    expect(server.calls.filter((call) => call.key === "POST /api/me/profile/inbox/e1/accept")).toHaveLength(2);
  });

  it("已收下的条目：隐藏后可以恢复，移除后回到主页；不能改写原话", async () => {
    const server = fakeServer({
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [own(QUOTE)] } },
      "POST /api/me/profile/entries/e1/hide": [
        { status: 500, body: { error: "internal", message: "服务器出错了" } },
        { body: own(QUOTE, true) },
      ],
      "POST /api/me/profile/entries/e1/unhide": { body: own(QUOTE) },
      "DELETE /api/me/profile/entries/e1": { body: {} },
    });
    openAt("/me/entries/e1");
    await waitFor(() => expect(heading().textContent).toBe("条目"));
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(button("从主页隐藏"));
    expect((await screen.findByRole("alert")).textContent).toBe("没隐藏，服务器出错了");
    fireEvent.click(button("从主页隐藏"));
    await waitFor(() => expect(heading().textContent).toBe("已隐藏的条目"));
    fireEvent.click(button("恢复到主页"));
    await waitFor(() => expect(heading().textContent).toBe("条目"));
    fireEvent.click(button("移除"));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    expect(server.calls.map((call) => call.key)).toContain("DELETE /api/me/profile/entries/e1");
  });

  it("待收里没有、或者不归自己的条目只显示空状态", async () => {
    fakeServer({
      "GET /api/me/profile/inbox": { body: { entries: [] } },
      "GET /api/me/profile": { body: { user: XIAOMAN, pendingCount: 0, entries: [] } },
    });
    openAt("/me/inbox/zzz");
    await waitFor(() => expect(page().textContent).toBe("没有这条内容"));
    cleanup();
    openAt("/me/entries/zzz");
    await waitFor(() => expect(page().textContent).toBe("没有这个条目"));
  });
});

describe("H1–H3 关于我：本人私人视图、预览、同群访客视图", () => {
  const MINE: Reply = {
    body: { user: XIAOMAN, pendingCount: 1, entries: [own(QUOTE), own(LENS), own(STORY), own(HIDDEN, true)] },
  };

  it("私人视图：四个区、待收和已隐藏条数、按群分组；隐藏的不在主页上；没有自填简介、标签的入口", async () => {
    fakeServer({ "GET /api/me/profile": MINE });
    openAt("/me");
    await screen.findByText("小满", { selector: ".profile-head__name" });
    expect(screen.getByRole("link", { name: "待收 1" }).getAttribute("href")).toBe("/me/inbox");
    expect(screen.getByRole("link", { name: "已隐藏 1" }).getAttribute("href")).toBe("/me/hidden");
    const titles = [...document.querySelectorAll(".section__head h2")].map((h) => h.textContent);
    expect(titles).toEqual(["朋友给我的标签", "朋友镜头里的我", "他们怎么说", "一起经历的事"]);
    expect(screen.queryByText("藏起来的一句", { exact: false })).toBeNull();
    // 条目点进去是管理（隐藏、移除），没有编辑、写简介、加标签。
    expect(screen.getByRole("link", { name: "🍜 人形美食地图" }).getAttribute("href")).toBe("/me/entries/e1");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/编辑|简介|添加标签|新标签/)).toBeNull();

    // 按群：只看 404 宿舍。
    fireEvent.click(button("404 宿舍"));
    expect(screen.queryByText(`“${AZHE_SAYS}”`)).toBeNull();
    expect(screen.getByText("“大雨那天她带了三把伞。”")).toBeTruthy();
    fireEvent.click(button("全部"));
    // 条目整张是链接：原话不单独选中，点进去管理（FEY-C-85）。
    expect(screen.getByText(`“${AZHE_SAYS}”`).classList.contains("selectable")).toBe(false);
  });

  it("关于我入口的待收角标：数字和待收条数一致，全部处理完后消失", async () => {
    let pending: ProfileEntry[] = [QUOTE, LENS];
    fakeServer({
      "GET /api/photos": { body: { photos: [], hasMore: false } },
      "GET /api/me/profile/inbox": () => ({ body: { entries: pending } }),
      "GET /api/me/profile": () => ({ body: { user: XIAOMAN, pendingCount: pending.length, entries: [] } }),
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups": MY_GROUPS,
      "POST /api/me/profile/inbox/e1/accept": () => {
        pending = [LENS];
        return { body: own(QUOTE) };
      },
    });
    const meTab = () => document.querySelector('.tabbar [data-tab="me"]') as HTMLElement;
    openAt("/chats");
    await waitFor(() => expect(meTab().querySelector(".badge")?.textContent).toBe("2"));
    expect(meTab().getAttribute("aria-label")).toBe("关于我，2 条待收");

    fireEvent.click(meTab());
    await screen.findByText("小满", { selector: ".profile-head__name" });
    expect(screen.getByRole("link", { name: "待收 2" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "待收 2" }));
    await waitFor(() => expect(heading().textContent).toBe("待收"));
    expect(await screen.findAllByRole("article")).toHaveLength(2);

    // 收下一条：回到关于我，角标跟着变成 1。
    fireEvent.click(within((await screen.findAllByRole("article"))[0] as HTMLElement).getByRole("link"));
    fireEvent.click(await screen.findByRole("button", { name: "收下" }));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    await waitFor(() => expect(meTab().querySelector(".badge")?.textContent).toBe("1"));
    expect(await screen.findByRole("link", { name: "待收 1" })).toBeTruthy();

    // 另一条在别处处理掉了：再回到入口首页时以服务器为准，角标消失。
    pending = [];
    fireEvent.click(within(screen.getByRole("navigation", { name: "主入口" })).getByRole("link", { name: "群聊" }));
    await waitFor(() => expect(meTab().querySelector(".badge")).toBeNull());
    expect(meTab().getAttribute("aria-label")).toBeNull();
    expect(meTab().textContent).toBe("关于我");
  });

  it.each([
    [12, "12"],
    [99, "99"],
    [120, "99+"],
  ])("待收 %i 条时角标写 %s", async (count, text) => {
    const many = Array.from({ length: count }, (_, index) => entry(`m${index}`));
    fakeServer({
      "GET /api/groups": MY_GROUPS,
      "GET /api/me/profile/inbox": { body: { entries: many } },
    });
    openAt("/chats");
    const meTab = () => document.querySelector('.tabbar [data-tab="me"]') as HTMLElement;
    await waitFor(() => expect(meTab().querySelector(".badge")?.textContent).toBe(text));
    expect(meTab().getAttribute("aria-label")).toBe(`关于我，${count} 条待收`);
  });

  it("预览：以某个群的成员看，只有那个群的条目，提示别的群隐去几条；可以换群", async () => {
    fakeServer({
      "GET /api/me/profile": MINE,
      "GET /api/groups": MY_GROUPS,
      "GET /api/groups/g1/members/u1/profile": { body: { user: XIAOMAN, group: FOOD, entries: [QUOTE, LENS] } },
      "GET /api/groups/g2/members/u1/profile": { body: { user: XIAOMAN, group: DORM, entries: [STORY] } },
    });
    openAt("/me/preview");
    await waitFor(() => expect(heading().textContent).toBe("以 深夜食堂 成员看"));
    // 整页换成预览底色（导航栏和内容区都标了 preview），和本人视图区分开。
    expect(document.querySelector(".navbar")?.getAttribute("data-tone")).toBe("preview");
    expect(page().getAttribute("data-tone")).toBe("preview");
    expect(await screen.findByText(`“${AZHE_SAYS}”`)).toBeTruthy();
    expect(screen.getByText("朋友给我的标签")).toBeTruthy();
    expect(screen.queryByText("“大雨那天她带了三把伞。”")).toBeNull();
    expect(screen.getByText("404 宿舍 的 1 条不显示")).toBeTruthy();
    // 换群用标题上的下拉“以哪个群的成员看”，不再是一排胶囊。
    expect(screen.queryByRole("button", { name: "404 宿舍" })).toBeNull();
    const picker = screen.getByRole("combobox", { name: "以哪个群的成员看" }) as HTMLSelectElement;
    expect([...picker.options].map((option) => option.textContent)).toEqual(["深夜食堂", "404 宿舍"]);
    fireEvent.change(picker, { target: { value: "g2" } });
    await waitFor(() => expect(heading().textContent).toBe("以 404 宿舍 成员看"));
    expect(await screen.findByText("“大雨那天她带了三把伞。”")).toBeTruthy();
    expect(screen.getByText("深夜食堂 的 2 条不显示")).toBeTruthy();
  });

  it("同一个人的主页：本人看到全部，同群访客只看到这个群的条目，没有待收、已隐藏、设置；访客能写一句给 TA", async () => {
    fakeServer({
      "GET /api/me": { body: XIAOLU },
      "GET /api/groups/g1": GROUP_FOOD,
      "GET /api/groups/g1/members/u1/profile": { body: { user: XIAOMAN, group: FOOD, entries: [QUOTE, LENS] } },
    });
    openAt("/groups/g1/members/u1");
    await waitFor(() => expect(heading().textContent).toBe("小满"));
    expect(document.querySelector(".navbar")?.textContent).toContain("深夜食堂");
    // 访客视图的条目不是链接：朋友的原话能选中复制（FEY-C-85）。
    expect((await screen.findByText(`“${AZHE_SAYS}”`)).classList.contains("selectable")).toBe(true);
    expect(screen.queryByText("“大雨那天她带了三把伞。”")).toBeNull();
    expect(screen.getByText("朋友给TA的标签")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /待收|已隐藏|设置/ })).toBeNull();
    // 访客视图里的条目不可点进管理。
    expect(screen.queryByRole("link", { name: "🍜 人形美食地图" })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "写一句给 小满" }));
    expect(window.location.pathname).toBe("/groups/g1/contribute/u1");
    await waitFor(() => expect(heading().textContent).toBe("写给 小满"));
    expect(field("写一句")).toBeTruthy();
  });

  it("不是同群的人看不到；地址里的成员不在群里时显示空状态", async () => {
    fakeServer({ "GET /api/groups/zzz": FORBIDDEN, "GET /api/me": { body: XIAOLU }, "GET /api/groups/g1": GROUP_FOOD });
    openAt("/groups/zzz/members/u1");
    await waitFor(() => expect(page().textContent).toBe("没有这个群"));
    cleanup();
    openAt("/groups/g1/members/zzz");
    await waitFor(() => expect(page().textContent).toBe("没有这个成员"));
  });

  it("已隐藏：只列隐藏的，点进去可以恢复", async () => {
    fakeServer({ "GET /api/me/profile": MINE });
    openAt("/me/hidden");
    const card = await screen.findByRole("article");
    expect(card.textContent).toContain("藏起来的一句");
    expect(within(card).getByRole("link").getAttribute("href")).toBe("/me/entries/e4");
  });
});

describe("设置 › 我送出的", () => {
  it("列出送给谁和状态，撤回后从列表去掉", async () => {
    const server = fakeServer({
      "GET /api/me/sent-entries": {
        body: { entries: [{ ...QUOTE, recipient: XIAOMAN, status: "shown" }] },
      },
      "DELETE /api/me/sent-entries/e1": ["network", { body: {} }],
    });
    openAt("/me/settings/sent");
    expect(await screen.findByText("给 小满 · 🍜 人形美食地图")).toBeTruthy();
    expect(screen.getByText("已送给 小满 · 在主页上 · 深夜食堂")).toBeTruthy();
    fireEvent.click(button("撤回"));
    expect((await screen.findByRole("alert")).textContent).toBe("没撤回，网络连不上");
    fireEvent.click(button("撤回"));
    expect(await screen.findByText("没有送出的内容")).toBeTruthy();
    expect(server.calls.filter((call) => call.key === "DELETE /api/me/sent-entries/e1")).toHaveLength(2);
  });
});

describe("api()", () => {
  it("204 没有返回体也算成功", async () => {
    const result = await api("/api/me/profile/entries/e1", { method: "DELETE" }, async () => {
      return new Response(null, { status: 204 });
    });
    expect(result.ok).toBe(true);
  });
});
