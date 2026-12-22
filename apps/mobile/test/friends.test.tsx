import type { InviteSummary } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { postTime } from "../src/pages/chatText.js";
import { smsHref, smsPlatform } from "../src/pages/inviteText.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/** FEY-C-32：通讯录邀请、好友列表与拉人进群（FEY-C-30 交互稿 v1 的 P、Q、F、L、S 组）。 */

const ME: Reply = { body: { id: "u1", nickname: "阿哲" } };
const T0 = "2026-12-20T13:00:00.000Z";
const person = (id: string, nickname: string) => ({ id, nickname });
const XM = person("u2", "小满");
const AQ = person("u3", "阿琪");
const XL = person("u4", "小鹿");
const LZ = person("u5", "老周");
const DX = person("u8", "大熊");
const LL = person("u9", "琳琳");
const AK = person("u10", "阿凯");
const BB = person("u11", "球球");
const G1 = { id: "g1", name: "深夜食堂" };
const G2 = { id: "g2", name: "404 宿舍" };
const G3 = { id: "g3", name: "周三羽毛球" };

const GROUP_G1: Reply = {
  body: {
    ...G1,
    createdAt: T0,
    members: [ME.body, XM, AQ].map((member) => ({ ...(member as { id: string }), joinedAt: T0 })),
  },
};
const EMPTY_TIMELINE: Reply = { body: { items: [], hasMore: false } };

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const heading = () => screen.getByRole("heading", { level: 1 });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** 模拟安卓 Chrome 的联系人选择器，记下每次请求的字段和选项。 */
function stubPicker(picks: { name?: string[]; tel?: string[] }[][]) {
  const select = vi.fn(async (_properties: string[], _options?: { multiple?: boolean }) => picks.shift() ?? []);
  vi.stubGlobal("ContactsManager", class {});
  Object.defineProperty(navigator, "contacts", { value: { select }, configurable: true });
  return select;
}

function created(count: number) {
  const codes = ["4F7M2K", "Q9C2LK", "H3TX8P"];
  return {
    status: 201,
    body: {
      invites: Array.from({ length: count }, (_, index) => ({
        invite: invite({ id: `n${index}`, createdAt: T0, expiresAt: "2026-12-23T13:00:00.000Z" }),
        token: `tok${index}`,
        linkPath: `/i/tok${index}`,
        code: codes[index] ?? "ABC234",
      })),
    },
  };
}

function invite(overrides: Partial<InviteSummary>): InviteSummary {
  return {
    id: "v1",
    groupId: "g1",
    status: "active",
    maxUses: 1,
    usedCount: 0,
    expiresAt: new Date(Date.now() + (2 * 24 + 23) * 3600 * 1000 + 60_000).toISOString(),
    createdAt: T0,
    revokedAt: null,
    impression: null,
    source: "contacts",
    ...overrides,
  };
}

const local = () => JSON.parse(localStorage.getItem("fey.contactInvites") ?? "{}") as Record<string, unknown>;

beforeEach(() => {
  window.scrollTo = vi.fn();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "contacts");
});

describe("通讯录邀请 · 有联系人选择器（P1–P5、S1）", () => {
  it("进群后提示一次；挑人、换号码、去掉；生成时只发份数；有号码的人发短信，另有“其它方式”", async () => {
    localStorage.setItem("fey.invitePrompt.g1", "true");
    const select = stubPicker([
      [
        { name: ["阿May"], tel: ["138 0013 5521", "021 6012 0012"] },
        { name: ["大刘"], tel: ["186 0000 7730"] },
        { name: ["表姐"], tel: ["135 0000 4408"] },
      ],
    ]);
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", Object.assign(navigator, { share }));
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "GET /api/groups/g1/welcome": { body: { via: "invite", inviterNickname: "小满", impression: null } },
      "POST /api/groups/g1/contact-invites": ["network", created(2)],
    });
    openAt("/groups/g1");

    // P1 是带拖动条的底部弹层（Sheet），不是时间线里的卡片。
    const prompt = await screen.findByRole("dialog", { name: "从通讯录邀请几位朋友" });
    expect(prompt.closest("[data-ui='sheet']")).toBeTruthy();
    expect(prompt.closest(".timeline")).toBeNull();
    expect(within(prompt).getByText("号码只在这台手机上用，不会上传。")).toBeTruthy();
    expect(await screen.findByText("你加入了群")).toBeTruthy();
    // 选择器只在点按后弹出，只要姓名和电话、可多选。
    expect(select).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(button("从通讯录挑人"));
    });
    expect(select).toHaveBeenCalledWith(["name", "tel"], { multiple: true });
    expect(window.location.pathname).toBe("/groups/g1/invite/contacts");
    expect(localStorage.getItem("fey.invitePrompt.g1")).toBeNull();
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    const list = screen.getByRole("list", { name: "要邀请的人" });
    expect(within(list).getByText("尾号 5521")).toBeTruthy();
    expect(within(list).getByText("尾号 7730")).toBeTruthy();

    // 多个号码：默认第一个，点“换号码”选另一个（V-37 第 4 条）；只有一个号码的人没有“换号码”。
    expect(screen.getAllByRole("button", { name: "换号码" })).toHaveLength(1);
    fireEvent.click(button("换号码"));
    fireEvent.click(screen.getByLabelText("021 6012 0012"));
    expect(within(list).getByText("尾号 0012")).toBeTruthy();
    expect(screen.queryByLabelText("138 0013 5521")).toBeNull();

    // ✕ 只是从这次名单里去掉；只有图形，点按区按 44×44 的图标按钮排（data-shape="icon"）。
    expect(button("去掉 大刘").dataset.shape).toBe("icon");
    expect(button("换号码").dataset.shape).toBeUndefined();
    fireEvent.click(button("去掉 大刘"));
    expect(within(list).queryByText("大刘")).toBeNull();

    fireEvent.click(button("生成 2 份邀请"));
    expect((await screen.findByRole("alert")).textContent).toBe("⚠ 没生成");
    expect(within(list).getByText("阿May")).toBeTruthy();
    fireEvent.click(button("重试"));
    expect(await screen.findByText("已生成 2 份")).toBeTruthy();

    // 服务器只收份数，名字和号码都不发出去。
    const posts = server.calls.filter((call) => call.key === "POST /api/groups/g1/contact-invites");
    expect(posts.map((call) => call.body)).toEqual([{ count: 2 }, { count: 2 }]);
    const sent = JSON.stringify(server.calls);
    for (const secret of ["阿May", "表姐", "5521", "0012", "4408"]) expect(sent).not.toContain(secret);

    expect(screen.getByText("内测码 4F7M2K")).toBeTruthy();
    const sms = screen.getAllByRole("link", { name: "发短信" });
    expect(sms).toHaveLength(2);
    const text = `阿哲邀请你加入「深夜食堂」：${window.location.origin}/i/tok0 内测码 4F7M2K，3 天内有效`;
    expect(sms[0]?.getAttribute("href")).toBe(`sms:02160120012?body=${encodeURIComponent(text)}`);
    // 有号码的人另有看得见的“其它方式”，不靠长按（V-37 第 3 条）。
    expect(screen.getAllByRole("button", { name: "其它方式" })).toHaveLength(2);
    (sms[0] as HTMLAnchorElement).addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(sms[0] as HTMLElement);
    expect(screen.getAllByRole("link", { name: "再发短信" })).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "其它方式" })[1] as HTMLElement);
    });
    expect(share).toHaveBeenCalledWith({ text: expect.stringContaining("内测码 Q9C2LK") });

    // 名字（和再发要用的号码、链接）只存在本机。
    expect(local()).toMatchObject({
      n0: { name: "阿May", phone: "021 6012 0012", linkPath: "/i/tok0", code: "4F7M2K" },
      n1: { name: "表姐", phone: "135 0000 4408" },
    });
    fireEvent.click(button("完成"));
    expect(window.location.pathname).toBe("/groups/g1");
  });

  it("选择器里什么都不选就留在原画面，提示还在", async () => {
    localStorage.setItem("fey.invitePrompt.g1", "true");
    stubPicker([[]]);
    fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "GET /api/groups/g1/welcome": { body: { via: "invite", inviterNickname: "小满", impression: null } },
    });
    openAt("/groups/g1");
    const start = await screen.findByRole("button", { name: "从通讯录挑人" });
    await act(async () => {
      fireEvent.click(start);
    });
    expect(window.location.pathname).toBe("/groups/g1");
    expect(screen.getByText("从通讯录邀请几位朋友")).toBeTruthy();
    expect(localStorage.getItem("fey.invitePrompt.g1")).toBe("true");
  });

  it("挑人途中离开，名单不保留", async () => {
    stubPicker([[{ name: ["阿May"], tel: ["138 0013 5521"] }]]);
    fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/invites": { body: { invites: [] } },
    });
    const first = openAt("/groups/g1/invite");
    const start = await screen.findByRole("button", { name: "从通讯录挑人" });
    await act(async () => {
      fireEvent.click(start);
    });
    expect(await screen.findByText("尾号 5521")).toBeTruthy();
    first.unmount();
    openAt("/groups/g1/invite/contacts");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    expect(screen.queryByText("阿May")).toBeNull();
    // 名单为空只写“生成邀请”，不写“生成 0 份邀请”。
    expect(button("生成邀请").disabled).toBe(true);
    expect(screen.queryByText(/0 份/)).toBeNull();
  });

  it("服务器返回的份数少于名单：按返回的份数展示，不当失败，不会再生成一批", async () => {
    stubPicker([
      [
        { name: ["阿May"], tel: ["138 0013 5521"] },
        { name: ["大刘"], tel: ["186 0000 7730"] },
      ],
    ]);
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/invites": { body: { invites: [] } },
      "POST /api/groups/g1/contact-invites": created(1),
    });
    openAt("/groups/g1/invite");
    const start = await screen.findByRole("button", { name: "从通讯录挑人" });
    await act(async () => {
      fireEvent.click(start);
    });
    fireEvent.click(await screen.findByRole("button", { name: "生成 2 份邀请" }));
    expect(await screen.findByText("已生成 1 份")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    expect(screen.getByText("阿May")).toBeTruthy();
    expect(screen.queryByText("大刘")).toBeNull();
    expect(server.calls.filter((call) => call.key === "POST /api/groups/g1/contact-invites")).toHaveLength(1);
    // 本机只记服务器真有的那一份。
    expect(Object.keys(local())).toEqual(["n0"]);
  });

  it("服务器返回的份数多于名单：多的那份写“邀请 · 时间”，照样能发", async () => {
    vi.stubGlobal("navigator", Object.assign(navigator, { share: vi.fn(async () => undefined) }));
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "POST /api/groups/g1/contact-invites": created(2),
    });
    openAt("/groups/g1/invite/contacts");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    type("名字", "阿May");
    fireEvent.click(button("添加"));
    fireEvent.click(button("生成 1 份邀请"));
    expect(await screen.findByText("已生成 2 份")).toBeTruthy();
    const extra = screen.getByText(`邀请 · ${postTime(T0)}`).closest("li") as HTMLElement;
    expect(within(extra).getByText("内测码 Q9C2LK")).toBeTruthy();
    expect(within(extra).getByRole("button", { name: "分享" })).toBeTruthy();
    expect(extra.querySelector(".avatar")).toBeNull();
    expect(server.calls.filter((call) => call.key === "POST /api/groups/g1/contact-invites")).toHaveLength(1);
    expect(Object.keys(local())).toEqual(["n0"]);
  });
});

describe("通讯录邀请 · 没有联系人选择器（Q1–Q4）", () => {
  it("提示不写号码；跳过后不再弹", async () => {
    localStorage.setItem("fey.invitePrompt.g1", "true");
    fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "GET /api/groups/g1/welcome": { body: { via: "invite", inviterNickname: "小满", impression: null } },
    });
    const first = openAt("/groups/g1");
    expect(await screen.findByRole("dialog", { name: "邀请几位朋友" })).toBeTruthy();
    expect(screen.queryByText(/号码|通讯录/)).toBeNull();
    expect(button("填名字邀请")).toBeTruthy();
    fireEvent.click(button("跳过"));
    expect(screen.queryByText("邀请几位朋友")).toBeNull();
    first.unmount();
    openAt("/groups/g1");
    await screen.findByText("你加入了群");
    expect(screen.queryByText("邀请几位朋友")).toBeNull();
  });

  it("弹层往下滑或点外面关掉，也不再弹；面板里只轻轻一拖不关", async () => {
    const routes = {
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/messages": EMPTY_TIMELINE,
      "GET /api/groups/g1/welcome": { body: { via: "invite", inviterNickname: "小满", impression: null } },
    } as const;
    localStorage.setItem("fey.invitePrompt.g1", "true");
    fakeServer(routes);
    const first = openAt("/groups/g1");
    const panel = await screen.findByRole("dialog", { name: "邀请几位朋友" });
    fireEvent.touchStart(panel, { touches: [{ clientY: 500 }] });
    fireEvent.touchEnd(panel, { changedTouches: [{ clientY: 530 }] });
    expect(screen.getByRole("dialog", { name: "邀请几位朋友" })).toBeTruthy();
    fireEvent.touchStart(panel, { touches: [{ clientY: 500 }] });
    fireEvent.touchEnd(panel, { changedTouches: [{ clientY: 600 }] });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("fey.invitePrompt.g1")).toBeNull();
    first.unmount();

    localStorage.setItem("fey.invitePrompt.g1", "true");
    const second = openAt("/groups/g1");
    await screen.findByRole("dialog", { name: "邀请几位朋友" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("fey.invitePrompt.g1")).toBeNull();
    second.unmount();
    openAt("/groups/g1");
    await screen.findByText("你加入了群");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("填名字、去掉，生成后用分享发出；分享面板里选了去处才标已分享", async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException("取消", "AbortError")).mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.assign(navigator, { share }));
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "POST /api/groups/g1/contact-invites": created(2),
    });
    openAt("/groups/g1/invite/contacts");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    expect(screen.queryByRole("button", { name: /再挑几位/ })).toBeNull();
    for (const name of ["阿May", "大刘", "表姐"]) {
      type("名字", name);
      fireEvent.click(button("添加"));
    }
    fireEvent.click(button("去掉 大刘"));
    fireEvent.click(button("生成 2 份邀请"));
    expect(await screen.findByText("已生成 2 份")).toBeTruthy();
    expect(server.calls.at(-1)?.body).toEqual({ count: 2 });
    expect(screen.queryByRole("link", { name: /短信/ })).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "分享" })[0] as HTMLElement);
    });
    expect(share).toHaveBeenLastCalledWith({
      text: `阿哲邀请你加入「深夜食堂」：${window.location.origin}/i/tok0 内测码 4F7M2K，3 天内有效`,
    });
    expect(screen.getAllByRole("button", { name: "分享" })).toHaveLength(2);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "分享" })[0] as HTMLElement);
    });
    expect(screen.getByRole("button", { name: "已分享" })).toBeTruthy();
    expect(local()).toMatchObject({ n0: { name: "阿May", phone: null }, n1: { name: "表姐" } });
  });

  it("浏览器连分享都没有时改成复制同一段文字", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", Object.assign(navigator, { share: undefined, clipboard: { writeText } }));
    fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "POST /api/groups/g1/contact-invites": created(1),
    });
    openAt("/groups/g1/invite/contacts");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    type("名字", "阿May");
    fireEvent.click(button("添加"));
    fireEvent.click(button("生成 1 份邀请"));
    await screen.findByText("已生成 1 份");
    await act(async () => {
      fireEvent.click(button("复制"));
    });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("内测码 4F7M2K，3 天内有效"));
    expect(button("已复制")).toBeTruthy();
  });

  it("新账号凭邀请链接进群时记下提示，老账号不记", async () => {
    const accepted = {
      user: { id: "u9", nickname: "小满" },
      group: { id: "g9", name: "深夜食堂" },
      inviterNickname: "阿哲",
      impression: null,
    };
    fakeServer({
      "POST /api/invites/preview": { body: { inviterNickname: "阿哲", groupName: "深夜食堂" } },
      "GET /api/me": { status: 401, body: { error: "unauthorized", message: "请先登录" } },
      "POST /api/invites/accept": { body: accepted },
    });
    openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    type("内测码", "ABC234");
    type("昵称", "小满");
    type("邮箱", "xiaoman@example.com");
    type("密码", "chili-oil-88");
    fireEvent.click(button("加入"));
    // 邮箱账号没有恢复码这一步，进群前就记下了。
    await waitFor(() => expect(heading().textContent).toBe("已加入 深夜食堂"));
    expect(localStorage.getItem("fey.invitePrompt.g9")).toBe("true");
  });
});

describe("群设置 › 邀请朋友（P6 / Q4、S4）", () => {
  it("我发出的：本机记得名字的写名字，换手机后写“邀请 · 时间”；有效的能再发、撤销；不再有效的删掉本机的链接和号码", async () => {
    localStorage.setItem(
      "fey.contactInvites",
      JSON.stringify({
        v1: { inviteId: "v1", groupId: "g1", name: "阿May", phone: "13800135521", linkPath: "/i/t1", code: "4F7M2K" },
        v2: { inviteId: "v2", groupId: "g1", name: "大刘", phone: null, linkPath: "/i/t2", code: "Q9C2LK" },
        v3: { inviteId: "v3", groupId: "g1", name: "表姐", phone: "13500004408", linkPath: "/i/t3", code: "H3TX8P" },
      }),
    );
    vi.stubGlobal("navigator", Object.assign(navigator, { share: vi.fn(async () => undefined) }));
    fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/invites": {
        body: {
          invites: [
            invite({ id: "v1" }),
            invite({ id: "v2" }),
            invite({ id: "v3", status: "used_up", usedCount: 1 }),
            invite({ id: "v4" }),
            invite({ id: "v5", source: "link", impression: "最会挑店" }),
          ],
        },
      },
      "POST /api/groups/g1/invites/v2/revoke": ["network", { body: invite({ id: "v2", status: "revoked" }) }],
    });
    openAt("/groups/g1/invite");
    await screen.findByText("阿May");
    expect(heading().textContent).toBe("邀请朋友");
    // 没有联系人选择器：第一个按钮是“填名字邀请”。
    expect(button("填名字邀请")).toBeTruthy();
    expect(screen.getByRole("link", { name: "生成一份邀请链接" }).getAttribute("href")).toBe("/groups/g1/invite/link");
    expect(screen.getByText("已加入")).toBeTruthy();
    expect(screen.getByText(`邀请 · ${postTime(T0)}`)).toBeTruthy();
    expect(screen.getByText("“最会挑店”")).toBeTruthy();
    // P6 这一列不放头像：没有名字的行也就不会出现“?”。
    const sent = screen.getByText("阿May").closest("ul") as HTMLElement;
    expect(sent.querySelector(".avatar")).toBeNull();
    expect(within(sent).queryByText("?")).toBeNull();
    expect(screen.getByRole("link", { name: "再发" }).getAttribute("href")).toMatch(/^sms:13800135521\?body=/);
    expect(screen.getAllByRole("button", { name: "再分享" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(4);
    await waitFor(() => expect(local().v3).toEqual({ inviteId: "v3", groupId: "g1", name: "表姐" }));

    const row = screen.getByText("大刘").closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "撤销" }));
    expect((await within(row).findByRole("alert")).textContent).toBe("没撤销，网络连不上");
    fireEvent.click(within(row).getByRole("button", { name: "重试" }));
    expect(await within(row).findByText("已撤销")).toBeTruthy();
    expect(within(row).queryByRole("button")).toBeNull();
    await waitFor(() => expect(local().v2).toEqual({ inviteId: "v2", groupId: "g1", name: "大刘" }));
  });
});

const FRIENDS = {
  total: 8,
  groups: [
    { group: G1, friends: [XM, AQ, XL, LZ, person("u6", "阿May")] },
    { group: G2, friends: [XL, DX, LL] },
    { group: G3, friends: [AK, BB, LZ, DX] },
  ],
};

describe("关于我 › 好友（F1–F4）", () => {
  it("关于我上有好友入口，数字是去重后的人数", async () => {
    fakeServer({
      "GET /api/friends": { body: FRIENDS },
      "GET /api/me/profile": { body: { user: ME.body, pendingCount: 0, entries: [] } },
    });
    openAt("/me");
    const link = await screen.findByRole("link", { name: "好友 8" });
    expect(link.getAttribute("href")).toBe("/me/friends");
  });

  it("按群分组，标题人数和列出的人一致；大组先显示 3 人可以展开；没有搜人和加好友", async () => {
    fakeServer({ "GET /api/friends": { body: FRIENDS } });
    openAt("/me/friends");
    await screen.findByText("深夜食堂 · 5");
    expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
      "深夜食堂 · 5",
      "404 宿舍 · 3",
      "周三羽毛球 · 4",
    ]);
    const first = screen.getByRole("list", { name: "深夜食堂" });
    expect(
      within(first)
        .getAllByRole("link")
        .map((node) => node.querySelector(".row__title")?.textContent),
    ).toEqual(["小满", "阿琪", "小鹿"]);
    expect(within(screen.getByRole("list", { name: "404 宿舍" })).getAllByRole("link")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /展开其余 0/ })).toBeNull();
    fireEvent.click(within(first).getByRole("button", { name: "展开其余 2 人" }));
    expect(within(first).getAllByRole("link")).toHaveLength(5);
    expect(
      within(screen.getByRole("list", { name: "周三羽毛球" })).getByRole("button", { name: "展开其余 1 人" }),
    ).toBeTruthy();
    // 点人进对方主页的同群访客视图。
    expect(within(first).getAllByRole("link")[0]?.getAttribute("href")).toBe("/groups/g1/members/u2");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/加好友|搜索/)).toBeNull();
  });

  it("回到前台时从服务器重读：退群的人从那一组消失", async () => {
    const after = {
      total: 7,
      groups: [FRIENDS.groups[0], { group: G2, friends: [XL, DX] }, FRIENDS.groups[2]],
    };
    fakeServer({ "GET /api/friends": [{ body: FRIENDS }, { body: after }] });
    openAt("/me/friends");
    await screen.findByText("404 宿舍 · 3");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("404 宿舍 · 2")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "404 宿舍" })).queryByText("琳琳")).toBeNull();
  });

  it("没有好友时只写事实", async () => {
    fakeServer({ "GET /api/friends": { body: { total: 0, groups: [] } } });
    const { container } = openAt("/me/friends");
    expect(await screen.findByText("没有好友")).toBeTruthy();
    expect(container.querySelector(".page")?.textContent).toBe("没有好友");
    expect(container.querySelector(".empty .empty__icon svg")).toBeTruthy();
  });
});

describe("拉好友进群（L1–L3、S2）", () => {
  const candidates = {
    candidates: [DX, LL, AK, BB].map((user) => ({ user, invited: user.id === BB.id })),
  };

  it("群设置里“拉好友进群”挨着“邀请朋友”", async () => {
    fakeServer({ "GET /api/groups/g1": GROUP_G1 });
    openAt("/groups/g1/settings");
    const pull = await screen.findByRole("link", { name: "拉好友进群" });
    expect(pull.getAttribute("href")).toBe("/groups/g1/pull");
    const rows = screen.getAllByRole("link").map((node) => node.textContent);
    expect(rows.indexOf("邀请朋友") - rows.indexOf("拉好友进群")).toBe(1);
  });

  it("按好友分组挑人，已邀请的不能勾，两组里的同一个人同步；失败原位重试，勾选保留；发出后回到群设置", async () => {
    const server = fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/friends": { body: FRIENDS },
      "GET /api/groups/g1/pull-candidates": { body: candidates },
      "POST /api/groups/g1/pulls": ["network", { body: candidates }],
    });
    openAt("/groups/g1/pull");
    await waitFor(() => expect(heading().textContent).toBe("拉进 深夜食堂"));
    expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
      "404 宿舍",
      "周三羽毛球",
    ]);
    expect(screen.queryByText("小满")).toBeNull();
    const ball = screen.getByRole("checkbox", { name: /球球/ }) as HTMLInputElement;
    expect(ball.disabled).toBe(true);
    expect(screen.getByText("已邀请")).toBeTruthy();
    expect(button("邀请进群").disabled).toBe(true);

    const bears = screen.getAllByRole("checkbox", { name: /大熊/ }) as HTMLInputElement[];
    expect(bears).toHaveLength(2);
    fireEvent.click(bears[0] as HTMLInputElement);
    expect(bears.every((box) => box.checked)).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /阿凯/ }));
    fireEvent.click(button("邀请 2 人进群"));
    expect((await screen.findByRole("alert")).textContent).toBe("⚠ 没发出");
    expect(bears.every((box) => box.checked)).toBe(true);
    fireEvent.click(button("重试"));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g1/settings"));
    const posts = server.calls.filter((call) => call.key === "POST /api/groups/g1/pulls");
    expect(posts.map((call) => call.body)).toEqual([{ userIds: ["u8", "u10"] }, { userIds: ["u8", "u10"] }]);
  });

  it("没有可拉的好友", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/friends": { body: { total: 0, groups: [] } },
      "GET /api/groups/g1/pull-candidates": { body: { candidates: [] } },
    });
    openAt("/groups/g1/pull");
    expect(await screen.findByText("没有可拉的好友")).toBeTruthy();
  });
});

describe("被拉的人（L4–L6、S3）", () => {
  const PULL = {
    id: "pl1",
    group: { id: "g4", name: "周末桌游" },
    memberCount: 5,
    inviter: XM,
    createdAt: T0,
    expiresAt: "2026-12-27T13:00:00.000Z",
  };
  const GROUPS: Reply = { body: { groups: [G1] } };

  it("群聊列表顶部收到卡片，只露拉人的人、群名和人数；同意失败原位重试，成功进群", async () => {
    const server = fakeServer({
      "GET /api/groups": GROUPS,
      "GET /api/pulls": { body: { pulls: [PULL] } },
      "POST /api/pulls/pl1/accept": ["network", { body: { group: PULL.group, inviter: XM } }],
      "GET /api/groups/g4": { body: { ...PULL.group, createdAt: T0, members: [] } },
      "GET /api/groups/g4/messages": EMPTY_TIMELINE,
      "GET /api/groups/g4/welcome": { body: { via: "pull", inviterNickname: "小满", impression: null } },
      "GET /api/me": ME,
    });
    openAt("/chats");
    expect(await screen.findByText("小满 拉你进「周末桌游」群")).toBeTruthy();
    expect(screen.getByText("5 人")).toBeTruthy();
    fireEvent.click(button("同意"));
    expect((await screen.findByRole("alert")).textContent).toBe("⚠ 没加入");
    expect(screen.getByText("小满 拉你进「周末桌游」群")).toBeTruthy();
    fireEvent.click(button("重试"));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g4"));
    expect(server.calls.filter((call) => call.key === "POST /api/pulls/pl1/accept")).toHaveLength(2);
  });

  it("拒绝：卡片消失，不弹确认；失败写“没拒绝”", async () => {
    const server = fakeServer({
      "GET /api/groups": GROUPS,
      "GET /api/pulls": { body: { pulls: [PULL] } },
      "POST /api/pulls/pl1/decline": ["network", { status: 204, body: null }],
    });
    openAt("/chats");
    await screen.findByText("小满 拉你进「周末桌游」群");
    fireEvent.click(button("拒绝"));
    expect((await screen.findByRole("alert")).textContent).toBe("⚠ 没拒绝");
    fireEvent.click(button("重试"));
    await waitFor(() => expect(screen.queryByText("小满 拉你进「周末桌游」群")).toBeNull());
    expect(screen.getByText("深夜食堂")).toBeTruthy();
    expect(server.calls.filter((call) => call.key === "POST /api/pulls/pl1/decline")).toHaveLength(2);
  });

  it("点同意时邀请已失效：卡片原位写“这个邀请已失效”，点“知道了”收起", async () => {
    fakeServer({
      "GET /api/groups": GROUPS,
      "GET /api/pulls": { body: { pulls: [PULL] } },
      "POST /api/pulls/pl1/accept": { status: 410, body: { error: "pull_invalid", message: "这个邀请已失效" } },
    });
    openAt("/chats");
    await screen.findByText("小满 拉你进「周末桌游」群");
    fireEvent.click(button("同意"));
    expect(await screen.findByText("这个邀请已失效")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "同意" })).toBeNull();
    fireEvent.click(button("知道了"));
    expect(screen.queryByText("小满 拉你进「周末桌游」群")).toBeNull();
  });

  it("同意后进群，时间线从“某人 拉你进了群”开始，不弹邀请提示", async () => {
    localStorage.setItem("fey.invitePrompt.g4", "false");
    const joinedAt = "2026-12-20T14:23:00.000Z";
    fakeServer({
      "GET /api/groups/g4": {
        body: { ...PULL.group, createdAt: T0, members: [{ id: "u1", nickname: "阿哲", joinedAt }] },
      },
      "GET /api/groups/g4/messages": {
        body: {
          items: [
            {
              kind: "text",
              id: "m1",
              groupId: "g4",
              author: XM,
              text: "大熊来了！",
              createdAt: "2026-12-20T14:24:00.000Z",
              reactions: { closed: false, counts: [] },
            },
          ],
          hasMore: false,
        },
      },
      "GET /api/groups/g4/welcome": { body: { via: "pull", inviterNickname: "小满", impression: null } },
      "GET /api/me": ME,
    });
    const { container } = openAt("/groups/g4");
    const note = await screen.findByText(`小满 拉你进了群 · ${postTime(joinedAt)}`);
    const timeline = container.querySelector(".timeline") as HTMLElement;
    expect(timeline.firstElementChild).toBe(note);
    expect(screen.queryByText(/邀请几位朋友/)).toBeNull();
  });
});

describe("短信链接按平台写（V-50 建议）", () => {
  const IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile Safari/604.1";
  const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.2 Safari/605.1.15";
  const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";

  it("iPhone、iPad 用 &body=，安卓和其它用 ?body=", () => {
    expect(smsPlatform({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe("ios");
    expect(smsPlatform({ userAgent: IPAD, maxTouchPoints: 5 })).toBe("ios");
    expect(smsPlatform({ userAgent: IPAD, maxTouchPoints: 0 })).toBe("android");
    expect(smsPlatform({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe("android");
    const text = "阿哲邀请你加入「深夜食堂」：https://x/i/t 内测码 4F7M，3 天内有效";
    expect(smsHref("138 0013 5521", text, "ios")).toBe(`sms:13800135521&body=${encodeURIComponent(text)}`);
    expect(smsHref("+86 138-0013-5521", text, "android")).toBe(`sms:+8613800135521?body=${encodeURIComponent(text)}`);
  });

  it("页面上的“发短信”在 iPhone 上带 &body=", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
    fakeServer({
      "GET /api/groups/g1": GROUP_G1,
      "GET /api/me": ME,
      "GET /api/groups/g1/invites": { body: { invites: [invite({ id: "v1" })] } },
    });
    localStorage.setItem(
      "fey.contactInvites",
      JSON.stringify({
        v1: { inviteId: "v1", groupId: "g1", name: "阿May", phone: "13800135521", linkPath: "/i/t", code: "4F7M" },
      }),
    );
    openAt("/groups/g1/invite");
    const sms = await screen.findByRole("link", { name: "再发" });
    expect(sms.getAttribute("href")).toMatch(/^sms:13800135521&body=.+/);
    vi.restoreAllMocks();
  });
});
