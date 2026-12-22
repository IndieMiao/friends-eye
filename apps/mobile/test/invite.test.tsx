import type { InviteSummary } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { expiresIn, groupCode, inviteStatusText } from "../src/pages/inviteText.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const SIGNED_OUT: Reply = { status: 401, body: { error: "unauthorized", message: "请先登录" } };
const ME: Reply = { body: { id: "u1", nickname: "阿哲" } };
const PREVIEW: Reply = { body: { inviterNickname: "阿哲", groupName: "深夜食堂" } };
const GROUP: Reply = {
  body: {
    id: "g9",
    name: "深夜食堂",
    createdAt: "2026-12-20T00:00:00.000Z",
    members: Array.from({ length: 6 }, (_, index) => ({ id: `u${index}`, nickname: `人${index}`, joinedAt: "" })),
  },
};

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const heading = () => screen.getByRole("heading", { level: 1 });
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(input(label), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
/** 没登录时 A4 一次填完内测码和新账号的昵称、邮箱、密码。 */
const fillNewAccount = () => {
  type("内测码", "ABC234");
  type("昵称", "小满");
  type("邮箱", "xiaoman@example.com");
  type("密码", "chili-oil-88");
};
/** 关页面或刷新前浏览器会不会先确认。 */
const leaveIsGuarded = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("打开邀请链接（A4–A6）", () => {
  it("只看到邀请人和群名；新账号填昵称、邮箱和密码；码错、邮箱已被用原位提示可重试；不用先存恢复码，看印象后进群", async () => {
    const accepted = {
      user: { id: "u2", nickname: "小满" },
      group: { id: "g9", name: "深夜食堂" },
      inviterNickname: "阿哲",
      impression: "每次聚餐都是她找的店，从来没踩过雷。",
      impressionEntryId: "e-imp",
    };
    const server = fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": SIGNED_OUT,
      "POST /api/invites/accept": [
        { status: 400, body: { error: "wrong_code", message: "内测码不对", attemptsLeft: 4 } },
        { status: 409, body: { error: "email_taken", message: "这个邮箱已经被用了" } },
        { body: accepted },
      ],
      "GET /api/groups/g9": GROUP,
      "GET /api/groups": { body: { groups: [{ id: "g9", name: "深夜食堂" }] } },
      "POST /api/me/profile/inbox/e-imp/accept": ["network", { body: { id: "e-imp", hidden: false } }],
    });
    openAt("/i/tok123");

    await screen.findByText("阿哲");
    expect(heading().textContent).toBe("加入 深夜食堂");
    expect(screen.getByText("深夜食堂", { selector: "p" })).toBeTruthy();
    expect(screen.queryByText(accepted.impression)).toBeNull();
    expect(server.calls[0]).toMatchObject({ url: "/api/invites/preview", body: { token: "tok123" } });

    await screen.findByLabelText("昵称");
    expect(button("加入").disabled).toBe(true);
    // 已有账号的人去登录页。
    expect(screen.getByRole("link", { name: "已有账号，去登录" }).getAttribute("href")).toBe("/login");
    type("内测码", "abc234");
    type("昵称", "小满");
    expect(button("加入").disabled).toBe(true);
    type("邮箱", " Xiaoman@Example.com ");
    expect(button("加入").disabled).toBe(true);
    type("密码", "chili-oil-88");
    expect(input("密码").type).toBe("password");
    expect(input("邮箱").type).toBe("email");
    expect(button("加入").disabled).toBe(false);

    fireEvent.click(button("加入"));
    expect((await screen.findByRole("alert")).textContent).toBe("内测码不对，还能再试 4 次");
    expect(input("内测码").value).toBe("abc234");

    type("内测码", "ABC235");
    fireEvent.click(button("加入"));
    expect((await screen.findByRole("alert")).textContent).toBe("这个邮箱已经被用了");
    expect(heading().textContent).toBe("加入 深夜食堂");
    expect(button("加入").disabled).toBe(false);

    fireEvent.click(button("加入"));
    // 邮箱账号不再先保存恢复码，直接看印象。
    await waitFor(() => expect(heading().textContent).toBe("阿哲写给你"));
    const accepts = server.calls.filter((call) => call.key === "POST /api/invites/accept");
    expect(accepts[2]?.body).toEqual({
      token: "tok123",
      code: "ABC235",
      nickname: "小满",
      email: "Xiaoman@Example.com",
      password: "chili-oil-88",
    });
    expect(screen.queryByText("保存恢复码")).toBeNull();
    expect(leaveIsGuarded()).toBe(false);
    expect(screen.getByText(`“${accepted.impression}”`)).toBeTruthy();
    expect(screen.getByText("阿哲 · 深夜食堂")).toBeTruthy();
    // 举报的是这张邀请上的首条印象，不把群编号当成举报对象（FEY-C-9 代码审核 V-15 遗留，FEY-C-24#2）。
    expect(screen.getByRole("link", { name: "举报" }).getAttribute("href")).toBe("/groups/g9/report?kind=impression");
    // 可见范围写明是这个群的人。
    expect((await screen.findByText("收下后 深夜食堂 的 6 人可见")).querySelector("svg.icon")).toBeTruthy();

    // 收下点了就提交；失败原位提示，留在这一步可重试。
    fireEvent.click(button("收下"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("没收下，网络连不上");
    // 提示紧挨在出错的“收下”上方，不在“先跳过”下面。
    expect(alert.nextElementSibling).toBe(button("收下"));
    expect(heading().textContent).toBe("阿哲写给你");
    fireEvent.click(button("收下"));

    await waitFor(() => expect(heading().textContent).toBe("已加入 深夜食堂"));
    expect(screen.getByText("已收下，放在你的主页")).toBeTruthy();
    expect(server.calls.filter((call) => call.key.endsWith("/accept")).map((call) => call.key)).toEqual([
      "POST /api/invites/accept",
      "POST /api/invites/accept",
      "POST /api/invites/accept",
      "POST /api/me/profile/inbox/e-imp/accept",
      "POST /api/me/profile/inbox/e-imp/accept",
    ]);
    fireEvent.click(button("进群看看"));
    expect(window.location.pathname).toBe("/groups/g9");
  });

  it("没写印象时跳过 A5；已登录不再问昵称，也没有恢复码", async () => {
    const server = fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": ME,
      "POST /api/invites/accept": {
        body: {
          user: { id: "u1", nickname: "阿哲" },
          group: { id: "g9", name: "深夜食堂" },
          inviterNickname: "老周",
          impression: null,
        },
      },
    });
    openAt("/i/tok123");
    await screen.findByLabelText("内测码");
    await waitFor(() => expect(server.calls.some((call) => call.key === "GET /api/me")).toBe(true));
    await waitFor(() => expect(button("加入").disabled).toBe(true));
    expect(screen.queryByLabelText("昵称")).toBeNull();
    type("内测码", "ABC-234");
    fireEvent.click(button("加入"));
    await waitFor(() => expect(heading().textContent).toBe("已加入 深夜食堂"));
    expect(server.calls.at(-1)?.body).toEqual({ token: "tok123", code: "ABC-234" });
  });

  it("后端仍给了恢复码（只靠恢复码的老式账号）时先存恢复码，确认前不能离开，没写印象就直接进群", async () => {
    fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": SIGNED_OUT,
      "POST /api/invites/accept": {
        body: {
          user: { id: "u2", nickname: "小满" },
          group: { id: "g9", name: "深夜食堂" },
          inviterNickname: "阿哲",
          impression: null,
          recoveryCode: "ABCDEFGH23456789",
        },
      },
    });
    openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    fillNewAccount();
    fireEvent.click(button("加入"));
    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    expect(screen.getByText("ABCD-EFGH-2345-6789")).toBeTruthy();
    expect(screen.getByText(/恢复码只显示这一次/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
    // 离页确认挂在 effect 里，标题出来时 effect 可能还没执行，等它挂上。
    await waitFor(() => expect(leaveIsGuarded()).toBe(true));
    expect(button("继续").disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("我已保存恢复码"));
    fireEvent.click(button("继续"));
    expect(heading().textContent).toBe("已加入 深夜食堂");
    expect(leaveIsGuarded()).toBe(false);
  });

  it("有印象的老账号加入后直接看印象，先跳过也进群", async () => {
    const server = fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": ME,
      "POST /api/invites/accept": {
        body: {
          user: { id: "u1", nickname: "阿哲" },
          group: { id: "g9", name: "深夜食堂" },
          inviterNickname: "老周",
          impression: "最会挑店",
          impressionEntryId: "e-imp",
        },
      },
      "GET /api/groups/g9": GROUP,
      "GET /api/groups": { body: { groups: [{ id: "g9", name: "深夜食堂" }] } },
    });
    openAt("/i/tok123");
    await waitFor(() => expect(screen.queryByLabelText("昵称")).toBeNull());
    type("内测码", "ABC234");
    await waitFor(() => expect(button("加入").disabled).toBe(false));
    fireEvent.click(button("加入"));
    await waitFor(() => expect(heading().textContent).toBe("老周写给你"));
    // 跳过不调接口：印象留在待收，以后在 关于我 › 待收 处理；A6 不说已放进主页。
    fireEvent.click(button("先跳过"));
    expect(heading().textContent).toBe("已加入 深夜食堂");
    expect(screen.queryByText(/主页/)).toBeNull();
    expect(server.calls.some((call) => call.key.includes("/api/me/profile"))).toBe(false);
  });

  it("印象没送成（邀请人已退群、不收他的投稿）时只能继续，不提供收下", async () => {
    fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": ME,
      "POST /api/invites/accept": {
        body: {
          user: { id: "u1", nickname: "阿哲" },
          group: { id: "g9", name: "深夜食堂" },
          inviterNickname: "老周",
          impression: "最会挑店",
          impressionEntryId: null,
        },
      },
    });
    openAt("/i/tok123");
    await waitFor(() => expect(screen.queryByLabelText("昵称")).toBeNull());
    type("内测码", "ABC234");
    await waitFor(() => expect(button("加入").disabled).toBe(false));
    fireEvent.click(button("加入"));
    await waitFor(() => expect(heading().textContent).toBe("老周写给你"));
    expect(screen.queryByRole("button", { name: "收下" })).toBeNull();
    expect(screen.queryByText(/可见/)).toBeNull();
    fireEvent.click(button("继续"));
    expect(heading().textContent).toBe("已加入 深夜食堂");
    expect(screen.queryByText(/主页/)).toBeNull();
  });

  it("打开后邀请被撤销：提交时原位提示已失效；网络失败可重试", async () => {
    fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": SIGNED_OUT,
      "POST /api/invites/accept": [
        "network",
        { status: 410, body: { error: "invite_revoked", message: "这个邀请已被邀请人撤销" } },
      ],
    });
    openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    fillNewAccount();
    fireEvent.click(button("加入"));
    expect((await screen.findByRole("alert")).textContent).toBe("网络连不上，请重试");
    expect(button("加入").disabled).toBe(false);
    fireEvent.click(button("加入"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("这个邀请已被邀请人撤销"));
    expect(heading().textContent).toBe("加入 深夜食堂");
    expect(button("加入").disabled).toBe(true);
  });

  it("锁定的提示原样显示，加入按钮置灰", async () => {
    fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": SIGNED_OUT,
      "POST /api/invites/accept": {
        status: 423,
        body: { error: "invite_locked", message: "内测码输错次数太多，这个邀请已锁定，请邀请人重新邀请" },
      },
    });
    openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    fillNewAccount();
    fireEvent.click(button("加入"));
    expect((await screen.findByRole("alert")).textContent).toContain("已锁定");
    expect(button("加入").disabled).toBe(true);
  });

  it("链接已失效时只显示原因", async () => {
    fakeServer({
      "POST /api/invites/preview": { status: 410, body: { error: "invite_expired", message: "这个邀请已过期" } },
    });
    const { container } = openAt("/i/tok123");
    expect(await screen.findByText("这个邀请已过期")).toBeTruthy();
    expect(screen.queryByLabelText("内测码")).toBeNull();
    // 整页出错同空状态（规范第 6.12 节）：圆底图标加一句事实，不带按钮。
    expect(container.querySelector(".empty .empty__icon svg")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
  });

  it("网络连不上时整页写“网络连不上”，重试按钮放在空状态里，点了重读", async () => {
    const server = fakeServer({ "POST /api/invites/preview": ["network", PREVIEW], "GET /api/me": SIGNED_OUT });
    const { container } = openAt("/i/tok123");
    expect(await screen.findByText("网络连不上")).toBeTruthy();
    const retry = button("重试");
    expect(container.querySelector(".empty")?.contains(retry)).toBe(true);
    fireEvent.click(retry);
    expect(await screen.findByLabelText("内测码")).toBeTruthy();
    expect(server.calls.filter((call) => call.key === "POST /api/invites/preview")).toHaveLength(2);
  });

  it("中途离开再打开同一链接，从头开始、不保留已输入的码和密码", async () => {
    fakeServer({ "POST /api/invites/preview": PREVIEW, "GET /api/me": SIGNED_OUT });
    const first = openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    fillNewAccount();
    first.unmount();
    openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    expect(input("内测码").value).toBe("");
    expect(input("密码").value).toBe("");
  });
});

describe("建群（A1）", () => {
  it("凭建群码建群，新账号填邮箱和密码，建好直接去邀请，不用先存恢复码", async () => {
    const server = fakeServer({
      "GET /api/me": SIGNED_OUT,
      "GET /api/group-creation": { body: { groupCodeRequired: true } },
      "POST /api/groups": [
        { status: 400, body: { error: "group_code_invalid", message: "建群码不对" } },
        {
          status: 201,
          body: { user: { id: "u1", nickname: "阿哲" }, group: { id: "g9", name: "深夜食堂" } },
        },
      ],
      "GET /api/groups/g9": GROUP,
      "GET /api/groups/g9/invites": { body: { invites: [] } },
    });
    openAt("/groups/new");
    await screen.findByLabelText("昵称");
    await screen.findByLabelText("建群码");
    type("群名", "深夜食堂");
    type("昵称", "阿哲");
    type("邮箱", "azhe@example.com");
    type("密码", "noodles-at-two");
    // 要建群码时，不填码按不了。
    expect(button("建好了，去邀请").disabled).toBe(true);
    expect(screen.getByRole("link", { name: "已有账号，去登录" })).toBeTruthy();
    type("建群码", "WRONG");
    type("群名", " 深夜食堂 ");
    type("昵称", "阿哲");
    fireEvent.click(button("建好了，去邀请"));
    expect((await screen.findByRole("alert")).textContent).toBe("建群码不对");
    type("建群码", "FEY7Q2KABCDE");
    fireEvent.click(button("建好了，去邀请"));
    // 建好了直接去 P6 邀请朋友：从通讯录挑人（或填名字）、生成一份邀请链接、我发出的。
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g9/invite"));
    expect(server.calls.filter((call) => call.key === "POST /api/groups").at(-1)?.body).toEqual({
      groupCode: "FEY7Q2KABCDE",
      name: "深夜食堂",
      nickname: "阿哲",
      email: "azhe@example.com",
      password: "noodles-at-two",
    });
    expect(await screen.findByText("没有发出的邀请")).toBeTruthy();
    expect(heading().textContent).toBe("邀请朋友");
    expect(screen.getByRole("link", { name: "生成一份邀请链接" })).toBeTruthy();
  });

  it("后端关掉建群码时不显示建群码一栏，填群名、昵称、邮箱和密码就能建；密码太短原位提示", async () => {
    const server = fakeServer({
      "GET /api/me": SIGNED_OUT,
      "GET /api/group-creation": { body: { groupCodeRequired: false } },
      "POST /api/groups": [
        { status: 400, body: { error: "password_too_short", message: "密码至少 8 位" } },
        { status: 429, body: { error: "rate_limited", message: "尝试太频繁，请稍后再试" } },
        { status: 201, body: { user: { id: "u1", nickname: "阿哲" }, group: { id: "g9", name: "深夜食堂" } } },
      ],
      "GET /api/groups/g9": GROUP,
      "GET /api/groups/g9/invites": { body: { invites: [] } },
    });
    openAt("/groups/new");
    await screen.findByLabelText("昵称");
    await waitFor(() => expect(server.calls.some((call) => call.key === "GET /api/group-creation")).toBe(true));
    type("群名", "深夜食堂");
    type("昵称", "阿哲");
    type("邮箱", "azhe@example.com");
    type("密码", "short");
    await waitFor(() => expect(button("建好了，去邀请").disabled).toBe(false));
    expect(screen.queryByLabelText("建群码")).toBeNull();
    fireEvent.click(button("建好了，去邀请"));
    expect((await screen.findByRole("alert")).textContent).toBe("密码至少 8 位");
    type("密码", "noodles-at-two");
    fireEvent.click(button("建好了，去邀请"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("试得太频繁，请稍后再试"));
    fireEvent.click(button("建好了，去邀请"));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g9/invite"));
    expect(server.calls.filter((call) => call.key === "POST /api/groups").at(-1)?.body).toEqual({
      name: "深夜食堂",
      nickname: "阿哲",
      email: "azhe@example.com",
      password: "noodles-at-two",
    });
  });

  it("已登录且关掉建群码时只填群名", async () => {
    const server = fakeServer({
      "GET /api/me": ME,
      "GET /api/group-creation": { body: { groupCodeRequired: false } },
      "POST /api/groups": {
        status: 201,
        body: { user: { id: "u1", nickname: "阿哲" }, group: { id: "g9", name: "二群" } },
      },
      "GET /api/groups/g9": GROUP,
      "GET /api/groups/g9/invites": { body: { invites: [] } },
    });
    openAt("/groups/new");
    type("群名", "二群");
    await waitFor(() => expect(button("建好了，去邀请").disabled).toBe(false));
    expect(screen.queryByLabelText("建群码")).toBeNull();
    expect(screen.queryByLabelText("昵称")).toBeNull();
    fireEvent.click(button("建好了，去邀请"));
    await waitFor(() => expect(window.location.pathname).toBe("/groups/g9/invite"));
    expect(server.calls.find((call) => call.key === "POST /api/groups")?.body).toEqual({ name: "二群" });
  });

  it("读不到建群设置时照旧要建群码", async () => {
    fakeServer({ "GET /api/me": ME, "GET /api/group-creation": "network" });
    openAt("/groups/new");
    await screen.findByLabelText("建群码");
    type("群名", "二群");
    expect(button("建好了，去邀请").disabled).toBe(true);
    type("建群码", "FEY7Q2KABCDE");
    expect(button("建好了，去邀请").disabled).toBe(false);
  });
});

describe("生成一份邀请链接（A2）", () => {
  it("写一句印象后生成链接和内测码，可以复制", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText }, share: undefined });
    const server = fakeServer({
      "GET /api/groups/g9": GROUP,
      "POST /api/groups/g9/invites": {
        status: 201,
        body: {
          invite: { id: "v1" },
          token: "tok123",
          linkPath: "/i/tok123",
          code: "ABC234",
        },
      },
    });
    openAt("/groups/g9/invite/link");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    expect(screen.getByText("1 次")).toBeTruthy();
    expect(screen.getByText("3 天")).toBeTruthy();
    const field = input("给 TA 写第一句印象（可选）");
    expect(field.placeholder).toBe("如果给 TA 在群里安排一个职位，你会选什么？");
    fireEvent.click(button("哪张照片最像 TA？"));
    expect(field.placeholder).toBe("你手机里哪张照片，最能说明 TA 是什么样的人？");
    type("给 TA 写第一句印象（可选）", "每次聚餐都是她找的店");
    fireEvent.click(button("生成邀请链接"));
    const link = `${window.location.origin}/i/tok123`;
    await screen.findByText(link);
    expect(server.calls.at(-1)?.body).toEqual({ impression: "每次聚餐都是她找的店" });
    expect(screen.getByText("ABC234")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "复制" })[0] as HTMLElement);
    });
    expect(writeText).toHaveBeenCalledWith(link);
    expect(screen.getByRole("button", { name: "已复制" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(button("复制链接和内测码"));
    });
    expect(writeText).toHaveBeenLastCalledWith(`${link}\n内测码 ABC234`);
    expect(screen.getByRole("link", { name: "我发出的" }).getAttribute("href")).toBe("/groups/g9/invite");
  });

  it("“不写了，直接邀请”不带印象", async () => {
    const server = fakeServer({
      "GET /api/groups/g9": GROUP,
      "POST /api/groups/g9/invites": {
        status: 201,
        body: { invite: { id: "v1" }, token: "t", linkPath: "/i/t", code: "ABC234" },
      },
    });
    openAt("/groups/g9/invite/link");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    type("给 TA 写第一句印象（可选）", "写了一半");
    fireEvent.click(button("不写了，直接邀请"));
    await screen.findByText("ABC234");
    expect(server.calls.at(-1)?.body).toEqual({});
  });

  it.each([
    ["/groups/zzz/invite", "邀请朋友"],
    ["/groups/zzz/invite/link", "邀请朋友"],
    ["/groups/zzz/invite/contacts", "邀请朋友"],
    ["/groups/zzz/pull", "拉好友进群"],
  ])("群不存在或不是成员时 %s 只显示没有这个群，可以返回", async (path, title) => {
    const forbidden: Reply = { status: 403, body: { error: "forbidden", message: "无权访问" } };
    fakeServer({
      "GET /api/groups/zzz": forbidden,
      "GET /api/me": ME,
      "GET /api/groups/zzz/invites": forbidden,
      "GET /api/friends": { body: { total: 0, groups: [] } },
      "GET /api/groups/zzz/pull-candidates": forbidden,
    });
    const { container } = openAt(path);
    expect(await screen.findByText("没有这个群")).toBeTruthy();
    expect(heading().textContent).toBe(title);
    expect(container.querySelector(".page")?.textContent).toBe("没有这个群");
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
    expect(screen.queryByRole("button", { name: "返回" })).toBeTruthy();
  });
});

function invite(overrides: Partial<InviteSummary>): InviteSummary {
  return {
    id: "v1",
    groupId: "g9",
    status: "active",
    maxUses: 1,
    usedCount: 0,
    expiresAt: new Date(Date.now() + (2 * 24 + 23) * 3600 * 1000 + 60_000).toISOString(),
    createdAt: "2026-12-20T00:00:00.000Z",
    revokedAt: null,
    impression: null,
    source: "link",
    ...overrides,
  };
}

describe("我发出的（A3 合并进 P6）", () => {
  it("显示每份邀请的状态；撤销以服务器返回为准，失败原位重试", async () => {
    fakeServer({
      "GET /api/groups/g9": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g9/invites": {
        body: {
          invites: [invite({ id: "v1", impression: "每次聚餐都是她找的店" }), invite({ id: "v2", status: "expired" })],
        },
      },
      "POST /api/groups/g9/invites/v1/revoke": [
        "network",
        { body: invite({ id: "v1", status: "revoked", impression: "每次聚餐都是她找的店" }) },
      ],
    });
    openAt("/groups/g9/invite");
    await screen.findByText("“每次聚餐都是她找的店”");
    expect(screen.getByText("剩 1 次 · 2 天 23 小时后过期")).toBeTruthy();
    expect(screen.getByText("已过期")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(1);

    fireEvent.click(button("撤销"));
    expect((await screen.findByRole("alert")).textContent).toBe("没撤销，网络连不上");
    fireEvent.click(button("重试"));
    await screen.findByText("已撤销");
    expect(screen.queryByRole("button", { name: /撤销|重试/ })).toBeNull();
  });

  it("没有发出过邀请", async () => {
    fakeServer({
      "GET /api/groups/g9": GROUP,
      "GET /api/me": ME,
      "GET /api/groups/g9/invites": { body: { invites: [] } },
    });
    openAt("/groups/g9/invite");
    expect(await screen.findByText("没有发出的邀请")).toBeTruthy();
  });
});

describe("邀请文案", () => {
  const now = new Date("2026-12-20T00:00:00.000Z");
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString();

  it("剩余时间", () => {
    expect(expiresIn(at((2 * 24 + 23) * 3600_000 + 1), now)).toBe("2 天 23 小时后过期");
    expect(expiresIn(at(3 * 24 * 3600_000), now)).toBe("3 天后过期");
    expect(expiresIn(at(5 * 3600_000 + 5), now)).toBe("5 小时后过期");
    expect(expiresIn(at(30_000), now)).toBe("1 分钟后过期");
    expect(expiresIn(at(-1), now)).toBe("已过期");
  });

  it("各状态", () => {
    expect(inviteStatusText(invite({ status: "used_up" }), now)).toBe("已用完");
    expect(inviteStatusText(invite({ status: "revoked" }), now)).toBe("已撤销");
    expect(inviteStatusText(invite({ maxUses: 3, usedCount: 1, expiresAt: at(3600_000) }), now)).toBe(
      "剩 2 次 · 1 小时后过期",
    );
  });

  it("恢复码每 4 位分组", () => {
    expect(groupCode("ABCDEFGH23456789")).toBe("ABCD-EFGH-2345-6789");
    expect(groupCode("ABCD-EFGH-2345-6789")).toBe("ABCD-EFGH-2345-6789");
  });
});
