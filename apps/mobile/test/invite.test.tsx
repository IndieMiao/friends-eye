import type { InviteSummary } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { expiresIn, groupCode, inviteStatusText } from "../src/pages/inviteText.js";

type Reply = { status?: number; body: unknown } | "network";
type Handler = (body: Record<string, unknown> | undefined) => Reply;

/** 按“方法 路径”登记的假后端，记下每次请求。 */
function fakeServer(routes: Record<string, Handler | Reply | Reply[]>) {
  const calls: { key: string; url: string; body: Record<string, unknown> | undefined }[] = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ key, url, body });
    const route = routes[key];
    if (route === undefined) throw new Error(`没有登记 ${key}`);
    const reply = typeof route === "function" ? route(body) : Array.isArray(route) ? (route.shift() as Reply) : route;
    if (reply === "network") throw new TypeError("network down");
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  return { calls, fetcher };
}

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
  it("只看到邀请人和群名；码错原位提示可重试；加入后先存恢复码，再看印象后进群", async () => {
    const accepted = {
      user: { id: "u2", nickname: "小满" },
      group: { id: "g9", name: "深夜食堂" },
      inviterNickname: "阿哲",
      impression: "每次聚餐都是她找的店，从来没踩过雷。",
      recoveryCode: "ABCDEFGH23456789",
    };
    const server = fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": SIGNED_OUT,
      "POST /api/invites/accept": [
        { status: 400, body: { error: "wrong_code", message: "内测码不对", attemptsLeft: 4 } },
        { body: accepted },
      ],
    });
    openAt("/i/tok123");

    await screen.findByText("阿哲");
    expect(heading().textContent).toBe("加入 深夜食堂");
    expect(screen.getByText("深夜食堂", { selector: "p" })).toBeTruthy();
    expect(screen.queryByText(accepted.impression)).toBeNull();
    expect(server.calls[0]).toMatchObject({ url: "/api/invites/preview", body: { token: "tok123" } });

    await screen.findByLabelText("昵称");
    expect(button("加入").disabled).toBe(true);
    type("内测码", "abc234");
    type("昵称", "小满");
    expect(button("加入").disabled).toBe(false);

    fireEvent.click(button("加入"));
    expect((await screen.findByRole("alert")).textContent).toBe("内测码不对，还能再试 4 次");
    expect(input("内测码").value).toBe("abc234");

    type("内测码", "ABC235");
    fireEvent.click(button("加入"));
    // 账号一建好就先给恢复码：不显示返回，关页面或刷新前浏览器会先确认。
    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    const accepts = server.calls.filter((call) => call.key === "POST /api/invites/accept");
    expect(accepts[1]?.body).toEqual({ token: "tok123", code: "ABC235", nickname: "小满" });
    expect(screen.queryByText(`“${accepted.impression}”`)).toBeNull();
    expect(screen.getByText("ABCD-EFGH-2345-6789")).toBeTruthy();
    expect(screen.getByText(/恢复码只显示这一次/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
    expect(leaveIsGuarded()).toBe(true);
    expect(button("继续").disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("我已保存恢复码"));
    expect(button("继续").disabled).toBe(false);
    fireEvent.click(button("继续"));

    expect(heading().textContent).toBe("阿哲写给你");
    expect(leaveIsGuarded()).toBe(false);
    expect(screen.getByText(`“${accepted.impression}”`)).toBeTruthy();
    expect(screen.getByText("阿哲 · 深夜食堂")).toBeTruthy();
    // 收下还没写入后端，不能声称谁能看到。
    expect(screen.queryByText(/可见/)).toBeNull();
    fireEvent.click(button("收下"));

    expect(heading().textContent).toBe("已加入 深夜食堂");
    expect(screen.queryByText(/主页/)).toBeNull();
    expect(server.calls.map((call) => call.key)).toEqual([
      "POST /api/invites/preview",
      "GET /api/me",
      "POST /api/invites/accept",
      "POST /api/invites/accept",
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

  it("没写印象的新账号存好恢复码后直接进群", async () => {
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
    type("内测码", "ABC234");
    type("昵称", "小满");
    fireEvent.click(button("加入"));
    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    fireEvent.click(screen.getByLabelText("我已保存恢复码"));
    fireEvent.click(button("继续"));
    expect(heading().textContent).toBe("已加入 深夜食堂");
  });

  it("有印象的老账号加入后直接看印象，先跳过也进群", async () => {
    fakeServer({
      "POST /api/invites/preview": PREVIEW,
      "GET /api/me": ME,
      "POST /api/invites/accept": {
        body: {
          user: { id: "u1", nickname: "阿哲" },
          group: { id: "g9", name: "深夜食堂" },
          inviterNickname: "老周",
          impression: "最会挑店",
        },
      },
    });
    openAt("/i/tok123");
    await waitFor(() => expect(screen.queryByLabelText("昵称")).toBeNull());
    type("内测码", "ABC234");
    await waitFor(() => expect(button("加入").disabled).toBe(false));
    fireEvent.click(button("加入"));
    await waitFor(() => expect(heading().textContent).toBe("老周写给你"));
    fireEvent.click(button("先跳过"));
    expect(heading().textContent).toBe("已加入 深夜食堂");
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
    type("内测码", "ABC234");
    type("昵称", "小满");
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
    type("内测码", "ABC234");
    type("昵称", "小满");
    fireEvent.click(button("加入"));
    expect((await screen.findByRole("alert")).textContent).toContain("已锁定");
    expect(button("加入").disabled).toBe(true);
  });

  it("链接已失效时只显示原因", async () => {
    fakeServer({
      "POST /api/invites/preview": { status: 410, body: { error: "invite_expired", message: "这个邀请已过期" } },
    });
    openAt("/i/tok123");
    expect(await screen.findByText("这个邀请已过期")).toBeTruthy();
    expect(screen.queryByLabelText("内测码")).toBeNull();
  });

  it("中途离开再打开同一链接，从头开始、不保留已输入的码", async () => {
    fakeServer({ "POST /api/invites/preview": PREVIEW, "GET /api/me": SIGNED_OUT });
    const first = openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    type("内测码", "ABC234");
    first.unmount();
    openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    expect(input("内测码").value).toBe("");
  });
});

describe("建群（A1）", () => {
  it("凭建群码建群，新账号先存恢复码，再去邀请", async () => {
    const server = fakeServer({
      "GET /api/me": SIGNED_OUT,
      "POST /api/groups": [
        { status: 400, body: { error: "group_code_invalid", message: "建群码不对" } },
        {
          status: 201,
          body: {
            user: { id: "u1", nickname: "阿哲" },
            group: { id: "g9", name: "深夜食堂" },
            recoveryCode: "ABCDEFGH23456789",
          },
        },
      ],
      "GET /api/groups/g9": GROUP,
    });
    openAt("/groups/new");
    await screen.findByLabelText("昵称");
    type("建群码", "WRONG");
    type("群名", " 深夜食堂 ");
    type("昵称", "阿哲");
    fireEvent.click(button("建好了，去邀请"));
    expect((await screen.findByRole("alert")).textContent).toBe("建群码不对");
    type("建群码", "FEY7Q2KABCDE");
    fireEvent.click(button("建好了，去邀请"));
    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    expect(server.calls.filter((call) => call.key === "POST /api/groups").at(-1)?.body).toEqual({
      groupCode: "FEY7Q2KABCDE",
      name: "深夜食堂",
      nickname: "阿哲",
    });
    fireEvent.click(screen.getByLabelText("我已保存恢复码"));
    fireEvent.click(button("继续"));
    expect(window.location.pathname).toBe("/groups/g9/invite");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
  });
});

describe("邀请朋友（A2）", () => {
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
    openAt("/groups/g9/invite");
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
  });

  it("“不写了，直接邀请”不带印象", async () => {
    const server = fakeServer({
      "GET /api/groups/g9": GROUP,
      "POST /api/groups/g9/invites": {
        status: 201,
        body: { invite: { id: "v1" }, token: "t", linkPath: "/i/t", code: "ABC234" },
      },
    });
    openAt("/groups/g9/invite");
    await waitFor(() => expect(heading().textContent).toBe("邀请到 深夜食堂"));
    type("给 TA 写第一句印象（可选）", "写了一半");
    fireEvent.click(button("不写了，直接邀请"));
    await screen.findByText("ABC234");
    expect(server.calls.at(-1)?.body).toEqual({});
  });

  it.each([
    ["/groups/zzz/invite", "邀请朋友"],
    ["/groups/zzz/invites", "邀请"],
  ])("群不存在或不是成员时 %s 只显示没有这个群，可以返回", async (path, title) => {
    const forbidden: Reply = { status: 403, body: { error: "forbidden", message: "无权访问" } };
    fakeServer({ "GET /api/groups/zzz": forbidden, "GET /api/me": ME, "GET /api/groups/zzz/invites": forbidden });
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
    ...overrides,
  };
}

describe("已发出的邀请（A3）", () => {
  it("显示外部看到的样子（邀请卡）和状态；撤销以服务器返回为准，失败原位重试", async () => {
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
    openAt("/groups/g9/invites");
    await screen.findByText("“每次聚餐都是她找的店”");
    expect(screen.getByText("剩 1 次 · 2 天 23 小时后过期")).toBeTruthy();
    expect(screen.getByText("已过期")).toBeTruthy();
    await screen.findByText("阿哲");
    expect(screen.queryByText("外部看到的样子")).toBeNull();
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
    openAt("/groups/g9/invites");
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
