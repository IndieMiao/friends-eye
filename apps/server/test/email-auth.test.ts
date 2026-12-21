import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ACCOUNT_SETTINGS, readAccountSettings } from "../src/config.js";
import { hashPassword, verifyPassword } from "../src/domain/passwords.js";
import {
  accept,
  buildTestApp,
  createInvite,
  join,
  seedGroup,
  sessionCookie,
  type TestApp,
  wrongCode,
} from "./helpers.js";

const PASSWORD = "correct horse 1";

let t: TestApp;
beforeEach(() => {
  // 测试里把哈希成本调低，省时间；默认成本另有一条用例。
  t = buildTestApp({ passwordScryptLogN: 10 });
});
afterEach(async () => {
  await t.close();
});

function sqlite(): Database.Database {
  return (t.database.db as unknown as { $client: Database.Database }).$client;
}

function post(url: string, payload: Record<string, unknown>, cookie?: string) {
  return t.app.inject({ method: "POST", url, payload, ...(cookie ? { headers: { cookie } } : {}) });
}

function get(url: string, cookie: string) {
  return t.app.inject({ method: "GET", url, headers: { cookie } });
}

function login(email: string, password: string) {
  return post("/api/auth/login", { email, password });
}

function createGroupWithEmail(payload: Record<string, unknown>) {
  return post("/api/groups", { groupCode: t.groupCode(), name: "深夜食堂", nickname: "阿哲", ...payload });
}

describe("邮箱加密码注册", () => {
  it("建群时带邮箱和密码注册，不返回恢复码；换一个浏览器用同样的邮箱密码登回同一账号", async () => {
    const created = await createGroupWithEmail({ email: "  AZhe@Example.COM ", password: PASSWORD });
    expect(created.statusCode).toBe(201);
    const body = created.json();
    expect(body.recoveryCode).toBeUndefined();
    const firstCookie = sessionCookie(created);
    expect((await get("/api/auth/account", firstCookie)).json()).toEqual({
      email: "azhe@example.com",
      hasRecoveryCode: false,
    });

    const response = await login("azhe@EXAMPLE.com", PASSWORD);
    expect(response.statusCode).toBe(200);
    expect(response.json().user).toEqual({ id: body.user.id, nickname: "阿哲" });
    const secondCookie = sessionCookie(response);
    expect(secondCookie).not.toBe(firstCookie);
    expect((await get("/api/groups", secondCookie)).json().groups).toEqual([body.group]);
    // 第一个浏览器保持登录。
    expect((await get("/api/me", firstCookie)).statusCode).toBe(200);
  });

  it("接受邀请时带邮箱和密码注册，换一个浏览器登回后看到这个群", async () => {
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    const response = await accept(t, {
      token: invite.token,
      code: invite.code,
      nickname: "小满",
      email: "xiaoman@example.com",
      password: PASSWORD,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().recoveryCode).toBeUndefined();

    const again = await login("XiaoMan@example.com", PASSWORD);
    expect(again.statusCode).toBe(200);
    expect(again.json().user.id).toBe(response.json().user.id);
    expect((await get(`/api/groups/${groupId}`, sessionCookie(again))).statusCode).toBe(200);
  });

  it("不带邮箱和密码时沿用老做法，返回恢复码，账号没有邮箱", async () => {
    const { owner } = await seedGroup(t);
    expect(owner.recoveryCode).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
    expect((await get("/api/auth/account", owner.cookie)).json()).toEqual({ email: null, hasRecoveryCode: true });
  });

  it("同一邮箱不能注册两次，不分大小写；被拒后邀请没被用掉，换个邮箱还能进", async () => {
    const first = await createGroupWithEmail({ email: "azhe@example.com", password: PASSWORD });
    const groupId = first.json().group.id;
    const invite = await createInvite(t, groupId, sessionCookie(first));
    const payload = { token: invite.token, code: invite.code, nickname: "小满", password: PASSWORD };

    const taken = await accept(t, { ...payload, email: "AZHE@example.com" });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toBe("email_taken");
    const takenGroup = await createGroupWithEmail({ email: "Azhe@Example.com", password: PASSWORD });
    expect(takenGroup.json().error).toBe("email_taken");

    const ok = await accept(t, { ...payload, email: "xiaoman@example.com" });
    expect(ok.statusCode).toBe(200);
  });

  it("密码不足 8 位、邮箱格式不对、只带一项都被拒，不建账号", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ email: "azhe@example.com", password: "1234567" }, "password_too_short"],
      [{ email: "azhe@example.com", password: "密码七个字而已" }, "password_too_short"],
      [{ email: "azhe", password: PASSWORD }, "email_invalid"],
      [{ email: "azhe@example", password: PASSWORD }, "email_invalid"],
      [{ email: "a zhe@example.com", password: PASSWORD }, "email_invalid"],
      [{ email: "azhe@example.com" }, "password_too_short"],
      [{ password: PASSWORD }, "email_invalid"],
    ];
    for (const [payload, error] of cases) {
      const response = await createGroupWithEmail(payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json().error).toBe(error);
    }
    expect(sqlite().prepare("select count(*) as n from users").get()).toEqual({ n: 0 });
    // 8 个字（按字符计）可以。
    expect((await createGroupWithEmail({ email: "azhe@example.com", password: "密码正好八个字的" })).statusCode).toBe(
      201,
    );
  });

  it("库里不存明文密码：存的是加盐 scrypt 哈希，同样的密码两人哈希不同", async () => {
    await createGroupWithEmail({ email: "a@example.com", password: PASSWORD });
    await createGroupWithEmail({ email: "b@example.com", password: PASSWORD });
    const rows = sqlite().prepare("select password_hash as hash from users order by email").all() as Array<{
      hash: string;
    }>;
    expect(rows).toHaveLength(2);
    const [a, b] = rows.map((row) => row.hash) as [string, string];
    expect(a).toMatch(/^scrypt\$10\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(a).not.toBe(b);
    const dump = JSON.stringify(sqlite().prepare("select * from users").all());
    expect(dump).not.toContain(PASSWORD);
  });

  it("进群仍然要邀请链接和内测码", async () => {
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    const credentials = { nickname: "小满", email: "xiaoman@example.com", password: PASSWORD };
    const wrong = await accept(t, { token: invite.token, code: wrongCode(invite.code), ...credentials });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe("wrong_code");
    const noLink = await accept(t, { token: "not-a-token", code: invite.code, ...credentials });
    expect(noLink.statusCode).toBe(404);
    expect((await login("xiaoman@example.com", PASSWORD)).statusCode).toBe(401);
  });
});

describe("邮箱登录", () => {
  it("邮箱没注册、格式不对、密码不对时报同一句话，不暴露邮箱是否存在", async () => {
    await createGroupWithEmail({ email: "azhe@example.com", password: PASSWORD });
    const wrongPassword = await login("azhe@example.com", "wrong password");
    const unknownEmail = await login("nobody@example.com", PASSWORD);
    const badFormat = await login("nobody", PASSWORD);
    for (const response of [wrongPassword, unknownEmail, badFormat]) {
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: "login_invalid", message: "邮箱或密码不对" });
      expect(response.headers["set-cookie"]).toBeUndefined();
    }
  });

  it("连续输错触发按 IP 限频，之后密码对了也要等窗口过去", async () => {
    const limited = buildTestApp({ passwordScryptLogN: 10, codeAttemptsPerWindow: 3, codeAttemptWindowMinutes: 10 });
    try {
      const created = await limited.app.inject({
        method: "POST",
        url: "/api/groups",
        payload: {
          groupCode: limited.groupCode(),
          name: "深夜食堂",
          nickname: "阿哲",
          email: "a@example.com",
          password: PASSWORD,
        },
      });
      expect(created.statusCode).toBe(201);
      const attempt = (password: string) =>
        limited.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "a@example.com", password } });
      // 建群用掉 1 次，再错 2 次就满了。
      expect((await attempt("wrong password")).statusCode).toBe(401);
      expect((await attempt("wrong password")).statusCode).toBe(401);
      const blocked = await attempt(PASSWORD);
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error).toBe("rate_limited");
      expect((await attempt("x@example.com")).json().error).toBe("rate_limited");

      limited.clock.now = new Date(limited.clock.now.getTime() + 10 * 60 * 1000);
      expect((await attempt(PASSWORD)).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});

describe("绑定邮箱和改密码", () => {
  it("老账号登录后绑定邮箱和密码，之后可以用邮箱登录；不能再绑第二次", async () => {
    const { owner } = await seedGroup(t);
    const bound = await post("/api/auth/email", { email: "AZhe@example.com", password: PASSWORD }, owner.cookie);
    expect(bound.statusCode).toBe(200);
    expect(bound.json()).toEqual({ email: "azhe@example.com", hasRecoveryCode: true });

    const response = await login("azhe@example.com", PASSWORD);
    expect(response.statusCode).toBe(200);
    expect(response.json().user.id).toBe(owner.userId);
    const again = await post(
      "/api/auth/email",
      { email: "other@example.com", password: PASSWORD },
      sessionCookie(response),
    );
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("email_already_set");
    // 恢复码仍然能用。
    expect((await post("/api/auth/recover", { recoveryCode: owner.recoveryCode })).statusCode).toBe(200);
  });

  it("绑定别人用了的邮箱被拒；没登录不能绑定；密码太短被拒", async () => {
    await createGroupWithEmail({ email: "azhe@example.com", password: PASSWORD });
    const { groupId, owner } = await seedGroup(t, "第二个群", "小满");
    const friend = await join(t, groupId, owner.cookie, "阿青");
    const taken = await post("/api/auth/email", { email: "AZHE@example.com", password: PASSWORD }, owner.cookie);
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toBe("email_taken");
    expect((await post("/api/auth/email", { email: "q@example.com", password: PASSWORD })).statusCode).toBe(401);
    const short = await post("/api/auth/email", { email: "q@example.com", password: "short" }, friend.cookie);
    expect(short.json().error).toBe("password_too_short");
    expect((await get("/api/auth/account", friend.cookie)).json().email).toBeNull();
  });

  it("改密码要当前密码；改完旧密码失效、新密码能登录，其它设备退出、当前设备保持登录", async () => {
    const created = await createGroupWithEmail({ email: "azhe@example.com", password: PASSWORD });
    const current = sessionCookie(created);
    const other = sessionCookie(await login("azhe@example.com", PASSWORD));

    const wrong = await post(
      "/api/auth/password",
      { currentPassword: "nope nope", newPassword: "new password" },
      current,
    );
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error).toBe("password_wrong");
    const short = await post("/api/auth/password", { currentPassword: PASSWORD, newPassword: "short" }, current);
    expect(short.json().error).toBe("password_too_short");

    const changed = await post(
      "/api/auth/password",
      { currentPassword: PASSWORD, newPassword: "new password" },
      current,
    );
    expect(changed.statusCode).toBe(200);
    expect((await get("/api/me", current)).statusCode).toBe(200);
    expect((await get("/api/me", other)).statusCode).toBe(401);
    expect((await login("azhe@example.com", PASSWORD)).statusCode).toBe(401);
    expect((await login("azhe@example.com", "new password")).statusCode).toBe(200);
  });

  it("没绑定邮箱的老账号不能改密码", async () => {
    const { owner } = await seedGroup(t);
    const response = await post(
      "/api/auth/password",
      { currentPassword: PASSWORD, newPassword: "new password" },
      owner.cookie,
    );
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe("email_not_set");
  });
});

describe("忘记密码时用恢复码", () => {
  it("邮箱账号在设置里生成恢复码后，可以凭恢复码登录并设新密码", async () => {
    const created = await createGroupWithEmail({ email: "azhe@example.com", password: PASSWORD });
    const cookie = sessionCookie(created);
    const generated = await post("/api/auth/recovery-code", {}, cookie);
    expect(generated.statusCode).toBe(200);
    expect((await get("/api/auth/account", cookie)).json().hasRecoveryCode).toBe(true);

    const short = await post("/api/auth/recover", {
      recoveryCode: generated.json().recoveryCode,
      newPassword: "short",
    });
    expect(short.json().error).toBe("password_too_short");
    const recovered = await post("/api/auth/recover", {
      recoveryCode: generated.json().recoveryCode,
      newPassword: "brand new password",
    });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json().user.id).toBe(created.json().user.id);
    expect((await login("azhe@example.com", PASSWORD)).statusCode).toBe(401);
    expect((await login("azhe@example.com", "brand new password")).statusCode).toBe(200);
  });

  it("不带新密码时和以前一样只登录，密码不变", async () => {
    const created = await createGroupWithEmail({ email: "azhe@example.com", password: PASSWORD });
    const code = (await post("/api/auth/recovery-code", {}, sessionCookie(created))).json().recoveryCode;
    expect((await post("/api/auth/recover", { recoveryCode: code })).statusCode).toBe(200);
    expect((await login("azhe@example.com", PASSWORD)).statusCode).toBe(200);
  });

  it("没绑定邮箱的老账号恢复时不能设密码，恢复码不消耗", async () => {
    const { owner } = await seedGroup(t);
    const response = await post("/api/auth/recover", { recoveryCode: owner.recoveryCode, newPassword: PASSWORD });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe("email_not_set");
    expect((await get("/api/me", owner.cookie)).statusCode).toBe(200);
    expect((await post("/api/auth/recover", { recoveryCode: owner.recoveryCode })).statusCode).toBe(200);
  });
});

describe("密码哈希", () => {
  it("默认成本（N=2^15）能算能核对，错的密码核对不过", async () => {
    const hash = await hashPassword(PASSWORD, DEFAULT_ACCOUNT_SETTINGS.passwordScryptLogN);
    expect(hash.startsWith("scrypt$15$8$1$")).toBe(true);
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
    expect(await verifyPassword(`${PASSWORD} `, hash)).toBe(false);
    expect(await verifyPassword(PASSWORD, "not-a-hash")).toBe(false);
  });

  it("密码长度和哈希成本可用环境变量改，成本超出范围时报错", () => {
    expect(readAccountSettings({})).toMatchObject({ passwordMinLength: 8, passwordScryptLogN: 15 });
    expect(readAccountSettings({ FEY_PASSWORD_MIN_LENGTH: "10", FEY_PASSWORD_SCRYPT_LOG_N: "16" })).toMatchObject({
      passwordMinLength: 10,
      passwordScryptLogN: 16,
    });
    expect(() => readAccountSettings({ FEY_PASSWORD_SCRYPT_LOG_N: "9" })).toThrow(/FEY_PASSWORD_SCRYPT_LOG_N/);
    expect(() => readAccountSettings({ FEY_PASSWORD_SCRYPT_LOG_N: "21" })).toThrow(/FEY_PASSWORD_SCRYPT_LOG_N/);
  });
});
