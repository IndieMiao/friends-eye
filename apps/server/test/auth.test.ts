import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, join, seedGroup, sessionCookie, type TestApp } from "./helpers.js";

let t: TestApp;
beforeEach(() => {
  t = buildTestApp();
});
afterEach(async () => {
  await t.close();
});

function me(cookie: string) {
  return t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } });
}

function recover(recoveryCode: string) {
  return t.app.inject({ method: "POST", url: "/api/auth/recover", payload: { recoveryCode } });
}

describe("恢复码", () => {
  it("新设备用恢复码登录；旧设备会话退出；恢复码用过即作废并换新", async () => {
    const { groupId, owner } = await seedGroup(t);
    const friend = await join(t, groupId, owner.cookie, "小满");
    expect((await me(friend.cookie)).statusCode).toBe(200);

    const response = await recover(friend.recoveryCode.toLowerCase().replace(/-/g, ""));
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.user).toEqual({ id: friend.userId, nickname: "小满" });
    expect(body.recoveryCode).not.toBe(friend.recoveryCode);
    const newCookie = sessionCookie(response);

    expect((await me(newCookie)).statusCode).toBe(200);
    const group = await t.app.inject({ method: "GET", url: `/api/groups/${groupId}`, headers: { cookie: newCookie } });
    expect(group.statusCode).toBe(200);
    // 旧设备已退出。
    expect((await me(friend.cookie)).statusCode).toBe(401);
    // 旧恢复码作废，新恢复码可用。
    expect((await recover(friend.recoveryCode)).statusCode).toBe(401);
    expect((await recover(body.recoveryCode)).statusCode).toBe(200);
  });

  it("错误的恢复码返回 401", async () => {
    const response = await recover("AAAA-BBBB-CCCC-DDDD");
    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe("recovery_code_invalid");
  });

  it("已登录时可重新生成恢复码，旧的立即作废", async () => {
    const { owner } = await seedGroup(t);
    const response = await t.app.inject({
      method: "POST",
      url: "/api/auth/recovery-code",
      headers: { cookie: owner.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect((await recover(owner.recoveryCode)).statusCode).toBe(401);
    expect((await recover(response.json().recoveryCode)).statusCode).toBe(200);
  });

  it("没有接口能再读到恢复码", async () => {
    const { owner } = await seedGroup(t);
    const meBody = (await me(owner.cookie)).body;
    expect(meBody).not.toContain(owner.recoveryCode);
  });
});

describe("会话", () => {
  it("退出登录后令牌失效，Cookie 被清掉", async () => {
    const { owner } = await seedGroup(t);
    const response = await t.app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie: owner.cookie } });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers["set-cookie"])).toContain("Max-Age=0");
    expect((await me(owner.cookie)).statusCode).toBe(401);
  });

  it("可以列出登录设备，并让其它设备退出", async () => {
    const { owner } = await seedGroup(t);
    const transfer = await t.app.inject({
      method: "POST",
      url: "/api/auth/transfer-codes",
      headers: { cookie: owner.cookie },
    });
    const second = await t.app.inject({
      method: "POST",
      url: "/api/auth/transfer",
      payload: { code: transfer.json().code },
    });
    const secondCookie = sessionCookie(second);

    const list = await t.app.inject({ method: "GET", url: "/api/auth/sessions", headers: { cookie: secondCookie } });
    const sessions = list.json().sessions as Array<{ id: string; current: boolean }>;
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);

    const revoke = await t.app.inject({
      method: "POST",
      url: "/api/auth/sessions/revoke-others",
      headers: { cookie: secondCookie },
    });
    expect(revoke.json()).toEqual({ revoked: 1 });
    expect((await me(owner.cookie)).statusCode).toBe(401);
    expect((await me(secondCookie)).statusCode).toBe(200);
  });

  it("可以让指定的一台设备退出；不能退别人的会话", async () => {
    const a = await seedGroup(t, "一群", "甲");
    const b = await seedGroup(t, "二群", "乙");
    const bSessions = await t.app.inject({
      method: "GET",
      url: "/api/auth/sessions",
      headers: { cookie: b.owner.cookie },
    });
    const bSessionId = bSessions.json().sessions[0].id;
    const foreign = await t.app.inject({
      method: "POST",
      url: `/api/auth/sessions/${bSessionId}/revoke`,
      headers: { cookie: a.owner.cookie },
    });
    expect(foreign.statusCode).toBe(404);
    expect((await me(b.owner.cookie)).statusCode).toBe(200);

    const own = await t.app.inject({
      method: "POST",
      url: `/api/auth/sessions/${bSessionId}/revoke`,
      headers: { cookie: b.owner.cookie },
    });
    expect(own.statusCode).toBe(200);
    expect((await me(b.owner.cookie)).statusCode).toBe(401);
  });

  it("会话 180 天后过期", async () => {
    const { owner } = await seedGroup(t);
    t.clock.now = new Date(t.clock.now.getTime() + 180 * 24 * 60 * 60 * 1000 - 1);
    expect((await me(owner.cookie)).statusCode).toBe(200);
    t.clock.now = new Date(t.clock.now.getTime() + 1);
    expect((await me(owner.cookie)).statusCode).toBe(401);
  });

  it("伪造或格式不对的 Cookie 算没登录", async () => {
    for (const cookie of ["fey_session=abc", "fey_session=", "fey_session=a;b", "other=1"]) {
      expect((await me(cookie)).statusCode, cookie).toBe(401);
    }
  });
});

describe("设备转移码", () => {
  it("旧设备生成，新设备输入后登录；旧设备保持登录；码只能用一次", async () => {
    const { owner } = await seedGroup(t);
    const created = await t.app.inject({
      method: "POST",
      url: "/api/auth/transfer-codes",
      headers: { cookie: owner.cookie },
    });
    expect(created.statusCode).toBe(200);
    const { code, expiresAt } = created.json();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(new Date(expiresAt).getTime() - t.clock.now.getTime()).toBe(10 * 60 * 1000);

    const redeemed = await t.app.inject({ method: "POST", url: "/api/auth/transfer", payload: { code } });
    expect(redeemed.statusCode).toBe(200);
    expect(redeemed.json().user.id).toBe(owner.userId);
    expect((await me(sessionCookie(redeemed))).statusCode).toBe(200);
    expect((await me(owner.cookie)).statusCode).toBe(200);

    const again = await t.app.inject({ method: "POST", url: "/api/auth/transfer", payload: { code } });
    expect(again.statusCode).toBe(401);
    expect(again.json().error).toBe("transfer_code_invalid");
  });

  it("过期的转移码无效；重新生成后旧码作废", async () => {
    const { owner } = await seedGroup(t);
    const create = () =>
      t.app.inject({ method: "POST", url: "/api/auth/transfer-codes", headers: { cookie: owner.cookie } });
    const first = (await create()).json().code;
    const second = (await create()).json().code;
    expect(
      (await t.app.inject({ method: "POST", url: "/api/auth/transfer", payload: { code: first } })).statusCode,
    ).toBe(401);
    t.clock.now = new Date(t.clock.now.getTime() + 10 * 60 * 1000);
    expect(
      (await t.app.inject({ method: "POST", url: "/api/auth/transfer", payload: { code: second } })).statusCode,
    ).toBe(401);
  });

  it("没登录不能生成转移码", async () => {
    const response = await t.app.inject({ method: "POST", url: "/api/auth/transfer-codes" });
    expect(response.statusCode).toBe(401);
  });
});
