import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/** 邮箱加密码登录、恢复码找回、设置 › 账号（FEY-C-60）。 */

const SIGNED_OUT: Reply = { status: 401, body: { error: "unauthorized", message: "请先登录" } };
const ME: Reply = { body: { id: "u1", nickname: "小满" } };
const MY_GROUPS: Reply = { body: { groups: [{ id: "g1", name: "深夜食堂" }] } };
const PROFILE: Reply = { body: { user: { id: "u1", nickname: "小满" }, pendingCount: 0, entries: [] } };
const PRIVACY: Reply = { body: { refused: [], blocked: [], groups: [] } };
const OLD_ACCOUNT: Reply = { body: { email: null, hasRecoveryCode: true } };
const EMAIL_ACCOUNT: Reply = { body: { email: "xiaoman@example.com", hasRecoveryCode: false } };

function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

const heading = () => screen.getByRole("heading", { level: 1 });
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(input(label), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const link = (name: string) => screen.getByRole("link", { name }) as HTMLAnchorElement;
const leaveIsGuarded = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
/** 应用内返回走 history.go，等 popstate。 */
const popped = () =>
  new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));

beforeEach(() => {
  window.scrollTo = vi.fn();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("没登录时原位登录", () => {
  it("群聊页：输错、试太多次、网络失败都在按钮旁原位提示可重试；登录后重新读群列表", async () => {
    const server = fakeServer({
      "GET /api/groups": [SIGNED_OUT, MY_GROUPS],
      "GET /api/pulls": SIGNED_OUT,
      "POST /api/auth/login": [
        { status: 401, body: { error: "login_invalid", message: "邮箱或密码不对" } },
        { status: 429, body: { error: "rate_limited", message: "尝试太频繁，请稍后再试" } },
        "network",
        { body: { user: { id: "u1", nickname: "小满" } } },
      ],
    });
    openAt("/chats");
    const form = await screen.findByRole("form", { name: "登录" });
    expect(heading().textContent).toBe("群聊");
    expect(screen.queryByText("没有登录")).toBeNull();
    expect(link("忘记密码？用恢复码找回").getAttribute("href")).toBe("/login/recover");
    expect(button("登录").disabled).toBe(true);
    type("邮箱", " xiaoman@example.com ");
    type("密码", "wrong-pass");
    expect(input("密码").type).toBe("password");
    expect(input("密码").autocomplete).toBe("current-password");
    expect(input("邮箱").placeholder).toBe("");
    expect(button("登录").disabled).toBe(false);

    fireEvent.click(button("登录"));
    expect((await within(form).findByRole("alert")).textContent).toBe("邮箱或密码不对");
    fireEvent.click(button("登录"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("试得太频繁，请稍后再试"));
    fireEvent.click(button("登录"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("网络连不上，请重试"));
    type("密码", "chili-oil-88");
    fireEvent.click(button("登录"));

    // 登录成功：页面重新挂载，群列表重读，以服务器为准。
    const list = await screen.findByRole("list", { name: "群聊" });
    expect(within(list).getByText("深夜食堂")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "登录" })).toBeNull();
    expect(server.calls.filter((call) => call.key === "POST /api/auth/login").at(-1)?.body).toEqual({
      email: "xiaoman@example.com",
      password: "chili-oil-88",
    });
    expect(server.calls.filter((call) => call.key === "GET /api/groups")).toHaveLength(2);
  });

  it("关于我、群设置等读后端的页面也原位登录，登录后读到内容", async () => {
    fakeServer({
      "GET /api/me/profile": [SIGNED_OUT, PROFILE],
      "GET /api/friends": { body: { total: 0, groups: [] } },
      "POST /api/auth/login": { body: { user: { id: "u1", nickname: "小满" } } },
    });
    openAt("/me");
    await screen.findByRole("form", { name: "登录" });
    expect(heading().textContent).toBe("关于我");
    type("邮箱", "xiaoman@example.com");
    type("密码", "chili-oil-88");
    fireEvent.click(button("登录"));
    expect(await screen.findByText("主页上没有内容")).toBeTruthy();
    cleanup();

    fakeServer({ "GET /api/groups/g1": SIGNED_OUT });
    openAt("/groups/g1/settings");
    expect(await screen.findByRole("form", { name: "登录" })).toBeTruthy();
  });

  it("注册页上“已有账号，去登录”：登录后回到邀请页，只输内测码", async () => {
    const server = fakeServer({
      "POST /api/invites/preview": { body: { inviterNickname: "阿哲", groupName: "深夜食堂" } },
      "GET /api/me": [SIGNED_OUT, ME],
      "POST /api/auth/login": { body: { user: { id: "u1", nickname: "小满" } } },
    });
    openAt("/i/tok123");
    await screen.findByLabelText("昵称");
    fireEvent.click(link("已有账号，去登录"));
    expect(window.location.pathname).toBe("/login");
    expect(heading().textContent).toBe("登录");
    type("邮箱", "xiaoman@example.com");
    type("密码", "chili-oil-88");
    await act(async () => {
      const back = popped();
      fireEvent.click(button("登录"));
      await back;
    });
    expect(window.location.pathname).toBe("/i/tok123");
    await screen.findByLabelText("内测码");
    await waitFor(() => expect(server.calls.filter((call) => call.key === "GET /api/me")).toHaveLength(2));
    await waitFor(() => expect(screen.queryByLabelText("昵称")).toBeNull());
    expect(screen.queryByLabelText("密码")).toBeNull();
    expect(screen.queryByRole("link", { name: "已有账号，去登录" })).toBeNull();
  });
});

describe("忘记密码：用恢复码找回", () => {
  it("恢复码不对原位提示；找回后设好新密码，先保存新恢复码再进应用", async () => {
    const server = fakeServer({
      "POST /api/auth/recover": [
        { status: 401, body: { error: "recovery_code_invalid", message: "恢复码不对，或者已经用过" } },
        { body: { user: { id: "u1", nickname: "小满" }, recoveryCode: "CSPABYUZ5PEGFVRQ" } },
      ],
    });
    openAt("/login/recover");
    expect(heading().textContent).toBe("用恢复码找回");
    expect(button("找回").disabled).toBe(true);
    type("恢复码", " ABCD-EFGH-2345-6789 ");
    type("新密码", "new-noodles-1");
    expect(input("新密码").autocomplete).toBe("new-password");
    fireEvent.click(button("找回"));
    expect((await screen.findByRole("alert")).textContent).toBe("恢复码不对，或者已经用过");
    fireEvent.click(button("找回"));

    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    expect(server.calls.at(-1)?.body).toEqual({ recoveryCode: "ABCD-EFGH-2345-6789", newPassword: "new-noodles-1" });
    expect(screen.getByText("CSPA-BYUZ-5PEG-FVRQ")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
    await waitFor(() => expect(leaveIsGuarded()).toBe(true));
    fireEvent.click(screen.getByLabelText("我已保存恢复码"));
    fireEvent.click(button("继续"));
    expect(window.location.pathname).toBe("/photos");
    expect(leaveIsGuarded()).toBe(false);
  });

  it("没绑定邮箱的老账号：照样凭恢复码登录，存好新码后去绑定邮箱", async () => {
    const server = fakeServer({
      "POST /api/auth/recover": [
        { status: 409, body: { error: "email_not_set", message: "还没绑定邮箱和密码" } },
        { body: { user: { id: "u1", nickname: "小满" }, recoveryCode: "CSPABYUZ5PEGFVRQ" } },
      ],
    });
    openAt("/login/recover");
    type("恢复码", "ABCDEFGH23456789");
    type("新密码", "new-noodles-1");
    fireEvent.click(button("找回"));
    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    expect(server.calls.map((call) => call.body)).toEqual([
      { recoveryCode: "ABCDEFGH23456789", newPassword: "new-noodles-1" },
      { recoveryCode: "ABCDEFGH23456789" },
    ]);
    fireEvent.click(screen.getByLabelText("我已保存恢复码"));
    fireEvent.click(button("继续"));
    expect(window.location.pathname).toBe("/me/settings/email");
    expect(heading().textContent).toBe("绑定邮箱");
  });
});

describe("设置 › 账号", () => {
  it("老账号第一次打开设置提示一次去绑定邮箱；绑定时邮箱已被用原位提示，绑好回到设置显示邮箱", async () => {
    const server = fakeServer({
      "GET /api/auth/account": [
        OLD_ACCOUNT,
        OLD_ACCOUNT,
        { body: { email: "xiaoman@example.com", hasRecoveryCode: true } },
      ],
      "GET /api/privacy": PRIVACY,
      "POST /api/auth/email": [
        { status: 409, body: { error: "email_taken", message: "这个邮箱已经被用了" } },
        { body: { email: "xiaoman@example.com", hasRecoveryCode: true } },
      ],
    });
    const first = openAt("/me/settings");
    const prompt = await screen.findByRole("dialog");
    expect(within(prompt).getByText("给账号绑定邮箱")).toBeTruthy();
    // 只有标题和两个按钮，不加解释为什么要绑的说明。
    expect(prompt.querySelector(".sheet__detail")).toBeNull();
    expect(
      within(prompt)
        .getAllByRole("button")
        .map((item) => item.textContent),
    ).toEqual(["去绑定", "以后再说"]);
    fireEvent.click(within(prompt).getByRole("button", { name: "以后再说" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("fey.bindEmailPrompted")).toBe("true");
    expect(link("绑定邮箱").getAttribute("href")).toBe("/me/settings/email");
    expect(button("重新生成恢复码")).toBeTruthy();
    first.unmount();

    // 再打开不再提示，从“绑定邮箱”进去绑。
    openAt("/me/settings");
    fireEvent.click(await screen.findByRole("link", { name: "绑定邮箱" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(heading().textContent).toBe("绑定邮箱");
    type("邮箱", "xiaoman@example.com");
    type("密码", "chili-oil-88");
    fireEvent.click(button("绑定"));
    expect((await screen.findByRole("alert")).textContent).toBe("这个邮箱已经被用了");
    await act(async () => {
      const back = popped();
      fireEvent.click(button("绑定"));
      await back;
    });
    expect(window.location.pathname).toBe("/me/settings");
    expect(await screen.findByText("xiaoman@example.com")).toBeTruthy();
    expect(link("修改密码")).toBeTruthy();
    expect(server.calls.filter((call) => call.key === "POST /api/auth/email").at(-1)?.body).toEqual({
      email: "xiaoman@example.com",
      password: "chili-oil-88",
    });
  });

  it("修改密码：当前密码不对原位提示，改好回到设置", async () => {
    const server = fakeServer({
      "GET /api/auth/account": EMAIL_ACCOUNT,
      "GET /api/privacy": PRIVACY,
      "POST /api/auth/password": [
        { status: 401, body: { error: "password_wrong", message: "当前密码不对" } },
        { body: { ok: true } },
      ],
    });
    openAt("/me/settings");
    expect(await screen.findByText("xiaoman@example.com")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(link("修改密码"));
    expect(heading().textContent).toBe("修改密码");
    type("当前密码", "old-pass-1");
    type("新密码", "new-noodles-1");
    fireEvent.click(button("保存"));
    expect((await screen.findByRole("alert")).textContent).toBe("当前密码不对");
    await act(async () => {
      const back = popped();
      fireEvent.click(button("保存"));
      await back;
    });
    expect(window.location.pathname).toBe("/me/settings");
    expect(server.calls.filter((call) => call.key === "POST /api/auth/password").at(-1)?.body).toEqual({
      currentPassword: "old-pass-1",
      newPassword: "new-noodles-1",
    });
  });

  it("自愿生成恢复码：确认保存前不能离开；已有恢复码时重新生成先确认，失败在面板里原位提示", async () => {
    fakeServer({
      "GET /api/auth/account": [EMAIL_ACCOUNT, { body: { email: "xiaoman@example.com", hasRecoveryCode: true } }],
      "GET /api/privacy": PRIVACY,
      "POST /api/auth/recovery-code": [
        { body: { recoveryCode: "CSPABYUZ5PEGFVRQ" } },
        "network",
        { body: { recoveryCode: "ZZZZYYYYXXXXWWWW" } },
      ],
    });
    openAt("/me/settings");
    fireEvent.click(await screen.findByRole("button", { name: "生成恢复码" }));
    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    expect(screen.getByText("CSPA-BYUZ-5PEG-FVRQ")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
    await waitFor(() => expect(leaveIsGuarded()).toBe(true));
    fireEvent.click(screen.getByLabelText("我已保存恢复码"));
    fireEvent.click(button("继续"));
    expect(heading().textContent).toBe("设置");
    expect(leaveIsGuarded()).toBe(false);

    fireEvent.click(await screen.findByRole("button", { name: "重新生成恢复码" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText("旧的恢复码会作废。")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "重新生成" }));
    expect((await within(sheet).findByRole("alert")).textContent).toBe("网络连不上，请重试");
    fireEvent.click(within(sheet).getByRole("button", { name: "重新生成" }));
    await waitFor(() => expect(heading().textContent).toBe("保存恢复码"));
    expect(screen.getByText("ZZZZ-YYYY-XXXX-WWWW")).toBeTruthy();
  });

  it("退出登录：先确认，失败原位提示；退出后回到关于我，显示登录", async () => {
    const server = fakeServer({
      "GET /api/auth/account": EMAIL_ACCOUNT,
      "GET /api/privacy": PRIVACY,
      "POST /api/auth/logout": ["network", { body: { ok: true } }],
      "GET /api/me/profile": SIGNED_OUT,
    });
    openAt("/me/settings");
    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText("退出登录？")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "退出登录" }));
    expect((await within(sheet).findByRole("alert")).textContent).toBe("网络连不上，请重试");
    fireEvent.click(within(sheet).getByRole("button", { name: "退出登录" }));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    expect(await screen.findByRole("form", { name: "登录" })).toBeTruthy();
    expect(heading().textContent).toBe("关于我");
    expect(server.calls.filter((call) => call.key === "POST /api/auth/logout")).toHaveLength(2);
  });

  it("老账号退出前提醒只能用恢复码登回；没登录时账号一段只有“登录”", async () => {
    fakeServer({ "GET /api/auth/account": OLD_ACCOUNT, "GET /api/privacy": PRIVACY });
    localStorage.setItem("fey.bindEmailPrompted", "true");
    const first = openAt("/me/settings");
    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));
    expect(within(screen.getByRole("dialog")).getByText("还没绑定邮箱，退出后只能用恢复码登回。")).toBeTruthy();
    first.unmount();
    cleanup();

    fakeServer({ "GET /api/auth/account": SIGNED_OUT, "GET /api/privacy": SIGNED_OUT });
    openAt("/me/settings");
    expect((await screen.findByRole("link", { name: "登录" })).getAttribute("href")).toBe("/login");
    expect(screen.queryByRole("button", { name: "退出登录" })).toBeNull();
  });
});
