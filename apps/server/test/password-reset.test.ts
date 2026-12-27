import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AccountSettings, DEFAULT_ACCOUNT_SETTINGS, readAccountSettings, readMailConfig } from "../src/config.js";
import { createSmtpMailer } from "../src/mail/mailer.js";
import {
  decodeHeaderWords,
  type FakeSmtp,
  mailBody,
  mailHeader,
  resetCodeFrom,
  startFakeSmtp,
} from "./fixtures/fake-smtp.js";
import { buildTestApp, seedGroup, sessionCookie, type TestApp } from "./helpers.js";

const PASSWORD = "correct horse 1";
const NEW_PASSWORD = "brand new password";
const SMTP_USER = "noreply@example.com";
const SMTP_PASSWORD = "smtp-secret-7f3a9c";
const MINUTE = 60 * 1000;

let smtp: FakeSmtp;
let t: TestApp;

function buildWithSmtp(overrides: Partial<AccountSettings> = {}): TestApp {
  const mailer = createSmtpMailer(
    readMailConfig({
      FEY_SMTP_HOST: "127.0.0.1",
      FEY_SMTP_PORT: String(smtp.port),
      FEY_SMTP_SECURITY: "none",
      FEY_SMTP_USER: SMTP_USER,
      FEY_SMTP_PASSWORD: SMTP_PASSWORD,
      FEY_SMTP_FROM: "noreply@example.com",
      FEY_SMTP_FROM_NAME: "朋友眼里的我（测试）",
    }),
  );
  // 测试里把哈希成本调低，省时间。
  return buildTestApp({ passwordScryptLogN: 10, ...overrides }, ":memory:", {}, {}, undefined, {}, { mailer });
}

beforeEach(async () => {
  smtp = await startFakeSmtp();
  t = buildWithSmtp();
});
afterEach(async () => {
  await t.close();
  await smtp.close();
});

function sqlite(app: TestApp = t): Database.Database {
  return (app.database.db as unknown as { $client: Database.Database }).$client;
}

function post(url: string, payload: Record<string, unknown>, cookie?: string, app: TestApp = t) {
  return app.app.inject({ method: "POST", url, payload, ...(cookie ? { headers: { cookie } } : {}) });
}

function get(url: string, cookie?: string, app: TestApp = t) {
  return app.app.inject({ method: "GET", url, ...(cookie ? { headers: { cookie } } : {}) });
}

const login = (email: string, password: string, app: TestApp = t) =>
  post("/api/auth/login", { email, password }, undefined, app);
const sendCode = (email: string, app: TestApp = t) => post("/api/auth/password-reset/code", { email }, undefined, app);
const reset = (email: string, code: string, newPassword = NEW_PASSWORD, app: TestApp = t) =>
  post("/api/auth/password-reset", { email, code, newPassword }, undefined, app);

async function registerEmailAccount(email = "azhe@example.com", app: TestApp = t) {
  const response = await post(
    "/api/groups",
    { groupCode: app.groupCode(), name: "深夜食堂", nickname: "阿哲", email, password: PASSWORD },
    undefined,
    app,
  );
  expect(response.statusCode).toBe(201);
  return { cookie: sessionCookie(response), userId: response.json().user.id as string };
}

/** 发码并从假 SMTP 收到的第 n 封信里取出验证码。 */
async function requestCode(email: string, nth: number): Promise<string> {
  const response = await sendCode(email);
  expect(response.statusCode).toBe(200);
  const mails = await smtp.waitFor(nth);
  return resetCodeFrom(mails[nth - 1] as (typeof mails)[number]);
}

/** 一个和 code 不同的 6 位数字。 */
function wrongCode(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

describe("用邮箱验证码重置密码", () => {
  it("配好 SMTP 时前端能看到入口", async () => {
    expect((await get("/api/auth/password-reset")).json()).toEqual({ emailCode: true });
  });

  it("给已绑定的邮箱发验证码，凭它设新密码：新密码能登录、旧密码不行，其它设备退出，当前设备登上", async () => {
    const { cookie: first, userId } = await registerEmailAccount();
    const second = sessionCookie(await login("azhe@example.com", PASSWORD));

    const sent = await sendCode("  AZhe@Example.com ");
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toEqual({ expiresInMinutes: 15 });
    const [mail] = await smtp.waitFor(1);
    if (!mail) throw new Error("没收到信");
    expect(mail.to).toEqual(["azhe@example.com"]);
    expect(mail.from).toBe("noreply@example.com");
    expect(mail.auth).toEqual({ user: SMTP_USER, password: SMTP_PASSWORD });
    expect(mailHeader(mail.raw, "To")).toBe("azhe@example.com");
    // 显示名是中文，按 RFC 2047 编码；解出来是配置里的名字。
    expect(decodeHeaderWords(mailHeader(mail.raw, "From") ?? "")).toBe("朋友眼里的我（测试） <noreply@example.com>");
    expect(mailBody(mail.raw)).toContain("15 分钟内有效，只能用一次");
    const code = resetCodeFrom(mail);
    expect(code).toMatch(/^\d{6}$/);

    const done = await reset("azhe@example.com", ` ${code} `);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toEqual({ user: { id: userId, nickname: "阿哲" } });
    const fresh = sessionCookie(done);

    expect((await get("/api/me", first)).statusCode).toBe(401);
    expect((await get("/api/me", second)).statusCode).toBe(401);
    expect((await get("/api/me", fresh)).statusCode).toBe(200);
    expect((await login("azhe@example.com", PASSWORD)).statusCode).toBe(401);
    const again = await login("azhe@example.com", NEW_PASSWORD);
    expect(again.statusCode).toBe(200);
    expect(again.json().user.id).toBe(userId);
  });

  it("验证码只能用一次", async () => {
    await registerEmailAccount();
    const code = await requestCode("azhe@example.com", 1);
    expect((await reset("azhe@example.com", code)).statusCode).toBe(200);
    const reused = await reset("azhe@example.com", code, "another password");
    expect(reused.statusCode).toBe(401);
    expect(reused.json()).toEqual({ error: "reset_code_invalid", message: "验证码不对或已过期，请重新获取" });
    expect((await login("azhe@example.com", NEW_PASSWORD)).statusCode).toBe(200);
  });

  it("验证码 15 分钟后失效", async () => {
    await registerEmailAccount();
    const code = await requestCode("azhe@example.com", 1);
    t.clock.now = new Date(t.clock.now.getTime() + 15 * MINUTE);
    const expired = await reset("azhe@example.com", code);
    expect(expired.statusCode).toBe(401);
    expect(expired.json().error).toBe("reset_code_invalid");
    expect((await login("azhe@example.com", PASSWORD)).statusCode).toBe(200);
  });

  it("14 分钟多还能用", async () => {
    await registerEmailAccount();
    const code = await requestCode("azhe@example.com", 1);
    t.clock.now = new Date(t.clock.now.getTime() + 15 * MINUTE - 1000);
    expect((await reset("azhe@example.com", code)).statusCode).toBe(200);
  });

  it("填错验证码时失败、密码不变、设备不退出；连续填错 5 次后这个码作废", async () => {
    const { cookie } = await registerEmailAccount();
    const code = await requestCode("azhe@example.com", 1);
    const wrong = await reset("azhe@example.com", wrongCode(code));
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error).toBe("reset_code_invalid");
    expect(wrong.headers["set-cookie"]).toBeUndefined();
    expect((await get("/api/me", cookie)).statusCode).toBe(200);
    expect((await login("azhe@example.com", PASSWORD)).statusCode).toBe(200);

    for (let i = 0; i < 4; i++) expect((await reset("azhe@example.com", wrongCode(code))).statusCode).toBe(401);
    const burned = await reset("azhe@example.com", code);
    expect(burned.statusCode).toBe(401);
    expect(burned.json().error).toBe("reset_code_invalid");
    // 重新发一个就能用。
    const next = await requestCode("azhe@example.com", 2);
    expect((await reset("azhe@example.com", next)).statusCode).toBe(200);
  });

  it("格式不对的验证码直接失败，不算输错次数", async () => {
    await registerEmailAccount();
    const code = await requestCode("azhe@example.com", 1);
    for (const bad of ["12345", "1234567", "abcdef"]) {
      expect((await reset("azhe@example.com", bad)).json().error).toBe("reset_code_invalid");
    }
    expect(sqlite().prepare("select failed_attempts as n from password_reset_codes").get()).toEqual({ n: 0 });
    expect((await reset("azhe@example.com", code)).statusCode).toBe(200);
  });

  it("重新发码后旧的码作废", async () => {
    await registerEmailAccount();
    const first = await requestCode("azhe@example.com", 1);
    const second = await requestCode("azhe@example.com", 2);
    if (first !== second) expect((await reset("azhe@example.com", first)).statusCode).toBe(401);
    expect((await reset("azhe@example.com", second)).statusCode).toBe(200);
    expect(sqlite().prepare("select count(*) as n from password_reset_codes").get()).toEqual({ n: 1 });
  });

  it("新密码太短时报错，验证码不消耗", async () => {
    await registerEmailAccount();
    const code = await requestCode("azhe@example.com", 1);
    const short = await reset("azhe@example.com", code, "short");
    expect(short.statusCode).toBe(400);
    expect(short.json().error).toBe("password_too_short");
    expect((await reset("azhe@example.com", code)).statusCode).toBe(200);
  });

  it("一个账号的验证码不能拿去重置另一个账号", async () => {
    await registerEmailAccount("azhe@example.com");
    await registerEmailAccount("xiaoman@example.com");
    const code = await requestCode("azhe@example.com", 1);
    expect((await reset("xiaoman@example.com", code)).json().error).toBe("reset_code_invalid");
    expect((await login("xiaoman@example.com", PASSWORD)).statusCode).toBe(200);
  });
});

describe("不暴露谁注册过", () => {
  it("邮箱没注册时发码的返回和已注册的一模一样，也不发信", async () => {
    await registerEmailAccount();
    const unknown = await sendCode("nobody@example.com");
    const known = await sendCode("azhe@example.com");
    expect(unknown.statusCode).toBe(known.statusCode);
    expect(unknown.body).toBe(known.body);
    expect(unknown.headers["content-type"]).toBe(known.headers["content-type"]);
    expect(unknown.headers["set-cookie"]).toBeUndefined();
    await smtp.waitFor(1);
    // 再给后台一点时间，确认没注册的邮箱没有第二封信。
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(smtp.mails.map((mail) => mail.to)).toEqual([["azhe@example.com"]]);
  });

  it("没绑定邮箱的老账号不受影响；没注册的邮箱拿任何码重置都报和填错码一样的话", async () => {
    await seedGroup(t);
    const response = await reset("nobody@example.com", "123456");
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "reset_code_invalid", message: "验证码不对或已过期，请重新获取" });
    const badEmail = await reset("not-an-email", "123456");
    expect(badEmail.statusCode).toBe(401);
    expect(badEmail.json().error).toBe("reset_code_invalid");
  });
});

describe("限次数", () => {
  it("同一 IP 发码超过次数被拦下，窗口过去后恢复", async () => {
    const limited = buildWithSmtp({ passwordResetSendsPerIp: 2, passwordResetSendWindowMinutes: 60 });
    try {
      expect((await sendCode("a@example.com", limited)).statusCode).toBe(200);
      expect((await sendCode("b@example.com", limited)).statusCode).toBe(200);
      const blocked = await sendCode("c@example.com", limited);
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error).toBe("rate_limited");
      limited.clock.now = new Date(limited.clock.now.getTime() + 60 * MINUTE);
      expect((await sendCode("c@example.com", limited)).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });

  it("同一个邮箱发码超过次数被拦下，注册没注册都一样", async () => {
    const limited = buildWithSmtp({ passwordResetSendsPerEmail: 1 });
    try {
      await registerEmailAccount("azhe@example.com", limited);
      for (const email of ["azhe@example.com", "nobody@example.com"]) {
        expect((await sendCode(email, limited)).statusCode).toBe(200);
        const blocked = await sendCode(email.toUpperCase(), limited);
        expect(blocked.statusCode).toBe(429);
        expect(blocked.json().error).toBe("rate_limited");
      }
      await smtp.waitFor(1);
    } finally {
      await limited.close();
    }
  });

  it("试码沿用按 IP 的试码额度，超过后正确的码也要等窗口过去", async () => {
    const limited = buildWithSmtp({ codeAttemptsPerWindow: 3, codeAttemptWindowMinutes: 10 });
    try {
      // 建群用掉 1 次。
      await registerEmailAccount("azhe@example.com", limited);
      expect((await sendCode("azhe@example.com", limited)).statusCode).toBe(200);
      const [mail] = await smtp.waitFor(1);
      if (!mail) throw new Error("没收到信");
      const code = resetCodeFrom(mail);
      expect((await reset("azhe@example.com", wrongCode(code), NEW_PASSWORD, limited)).statusCode).toBe(401);
      expect((await reset("azhe@example.com", wrongCode(code), NEW_PASSWORD, limited)).statusCode).toBe(401);
      const blocked = await reset("azhe@example.com", code, NEW_PASSWORD, limited);
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error).toBe("rate_limited");
      limited.clock.now = new Date(limited.clock.now.getTime() + 10 * MINUTE);
      expect((await reset("azhe@example.com", code, NEW_PASSWORD, limited)).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});

describe("验证码和凭据不落地", () => {
  it("库里只存验证码的加盐哈希，日志里没有验证码、SMTP 账号和授权码", async () => {
    await registerEmailAccount();
    const code = await requestCode("azhe@example.com", 1);
    const rows = sqlite().prepare("select * from password_reset_codes").all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    const row = rows[0] as { code_hash: string };
    expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(code);
    await reset("azhe@example.com", code);
    const logs = t.logs.join("\n");
    expect(logs).not.toContain(code);
    expect(logs).not.toContain(SMTP_PASSWORD);
    expect(logs).not.toContain(SMTP_USER);
    expect(logs).not.toContain(NEW_PASSWORD);
  });

  it("发信失败时接口照常返回，日志只记错误类别，不带验证码、收件人和授权码", async () => {
    await registerEmailAccount();
    smtp.rejectNext = true;
    const response = await sendCode("azhe@example.com");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ expiresInMinutes: 15 });
    const deadline = Date.now() + 5000;
    while (!t.logs.some((line) => line.includes("重置密码的验证码邮件没发出去"))) {
      if (Date.now() > deadline) throw new Error("没等到发信失败的日志");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const line = t.logs.find((entry) => entry.includes("重置密码的验证码邮件没发出去")) ?? "";
    expect(JSON.parse(line).mailError).toEqual({ code: "EENVELOPE", responseCode: 550 });
    const logs = t.logs.join("\n");
    expect(logs).not.toContain("azhe@example.com");
    expect(logs).not.toContain(SMTP_PASSWORD);
    expect(smtp.mails).toHaveLength(0);
  });
});

describe("没配 SMTP 时", () => {
  let off: TestApp;
  beforeEach(() => {
    off = buildTestApp({ passwordScryptLogN: 10 });
  });
  afterEach(async () => {
    await off.close();
  });

  it("功能关着：前端读到不显示入口，发码和重置都报 404", async () => {
    expect((await get("/api/auth/password-reset", undefined, off)).json()).toEqual({ emailCode: false });
    for (const response of [
      await sendCode("azhe@example.com", off),
      await reset("azhe@example.com", "123456", NEW_PASSWORD, off),
    ]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "password_reset_disabled", message: "暂时不能用邮箱重置密码" });
    }
  });

  it("邮箱登录和恢复码找回照旧", async () => {
    const created = await registerEmailAccount("azhe@example.com", off);
    const recoveryCode = (await post("/api/auth/recovery-code", {}, created.cookie, off)).json().recoveryCode;
    expect((await login("azhe@example.com", PASSWORD, off)).statusCode).toBe(200);
    const recovered = await post("/api/auth/recover", { recoveryCode, newPassword: NEW_PASSWORD }, undefined, off);
    expect(recovered.statusCode).toBe(200);
    expect((await get("/api/me", created.cookie, off)).statusCode).toBe(401);
    expect((await login("azhe@example.com", NEW_PASSWORD, off)).statusCode).toBe(200);
  });
});

describe("发信和限次数的配置", () => {
  it("不设 FEY_SMTP_HOST 就关着", () => {
    expect(readMailConfig({})).toEqual({ kind: "off" });
    expect(readMailConfig({ FEY_SMTP_HOST: "  " })).toEqual({ kind: "off" });
  });

  it("默认走 TLS 465；starttls 默认 587；授权码可以从文件读", () => {
    expect(
      readMailConfig({
        FEY_SMTP_HOST: "smtp.example.com",
        FEY_SMTP_USER: SMTP_USER,
        FEY_SMTP_PASSWORD: SMTP_PASSWORD,
        FEY_SMTP_FROM: "noreply@mail.gensen.cn",
      }),
    ).toEqual({
      kind: "smtp",
      host: "smtp.example.com",
      port: 465,
      security: "tls",
      auth: { user: SMTP_USER, password: SMTP_PASSWORD },
      from: { address: "noreply@mail.gensen.cn", name: "朋友眼里的我" },
      timeoutMs: 10000,
    });
    const files: Record<string, string> = { "/etc/fey/smtp": `${SMTP_PASSWORD}\n` };
    expect(
      readMailConfig(
        {
          FEY_SMTP_HOST: "smtp.example.com",
          FEY_SMTP_SECURITY: "starttls",
          FEY_SMTP_USER: SMTP_USER,
          FEY_SMTP_PASSWORD_FILE: "/etc/fey/smtp",
          FEY_SMTP_FROM: "noreply@example.com",
          FEY_SMTP_FROM_NAME: " 朋友眼里的我·内测 ",
        },
        (path) => files[path] ?? "",
      ),
    ).toMatchObject({
      from: { address: "noreply@example.com", name: "朋友眼里的我·内测" },
      port: 587,
      security: "starttls",
      auth: { user: SMTP_USER, password: SMTP_PASSWORD },
    });
    // 不需要登录的中继。
    expect(readMailConfig({ FEY_SMTP_HOST: "relay.internal", FEY_SMTP_FROM: "noreply@example.com" })).toMatchObject({
      auth: null,
    });
  });

  it("配错时拒绝启动，报错里不带授权码", () => {
    const base = { FEY_SMTP_HOST: "smtp.example.com", FEY_SMTP_FROM: "noreply@example.com" };
    const cases: Array<[NodeJS.ProcessEnv, RegExp]> = [
      [{ ...base, FEY_SMTP_SECURITY: "ssl" }, /FEY_SMTP_SECURITY/],
      [{ ...base, FEY_SMTP_SECURITY: "none" }, /只许连本机/],
      [{ ...base, FEY_SMTP_PORT: "70000" }, /FEY_SMTP_PORT/],
      [{ ...base, FEY_SMTP_USER: SMTP_USER }, /FEY_SMTP_PASSWORD_FILE/],
      [{ ...base, FEY_SMTP_PASSWORD: SMTP_PASSWORD }, /FEY_SMTP_USER/],
      [
        { ...base, FEY_SMTP_USER: SMTP_USER, FEY_SMTP_PASSWORD: SMTP_PASSWORD, FEY_SMTP_PASSWORD_FILE: "/x" },
        /只能设一个/,
      ],
      [{ FEY_SMTP_HOST: "smtp.example.com" }, /FEY_SMTP_FROM/],
      [{ ...base, FEY_SMTP_FROM: "noreply" }, /FEY_SMTP_FROM/],
      [{ ...base, FEY_SMTP_FROM: "朋友 <noreply@example.com>" }, /FEY_SMTP_FROM_NAME/],
      [{ ...base, FEY_SMTP_FROM_NAME: "坏<名字>" }, /FEY_SMTP_FROM_NAME/],
      [{ ...base, FEY_SMTP_HOST: "smtp.example.com/path" }, /FEY_SMTP_HOST/],
    ];
    for (const [env, pattern] of cases) {
      let message = "";
      try {
        readMailConfig(env, () => {
          throw Object.assign(new Error("nope"), { code: "ENOENT" });
        });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, JSON.stringify(env)).toMatch(pattern);
      expect(message).not.toContain(SMTP_PASSWORD);
    }
    expect(() =>
      readMailConfig({ ...base, FEY_SMTP_USER: SMTP_USER, FEY_SMTP_PASSWORD_FILE: "/missing" }, () => {
        throw Object.assign(new Error("nope"), { code: "ENOENT" });
      }),
    ).toThrow(/读不了 FEY_SMTP_PASSWORD_FILE.*ENOENT/);
    expect(readMailConfig({ ...base, FEY_SMTP_HOST: "localhost", FEY_SMTP_SECURITY: "none" })).toMatchObject({
      port: 25,
      security: "none",
    });
  });

  it("验证码有效期和各项次数默认值可用环境变量改", () => {
    expect(DEFAULT_ACCOUNT_SETTINGS).toMatchObject({
      passwordResetCodeTtlMinutes: 15,
      passwordResetCodeMaxAttempts: 5,
      passwordResetSendsPerIp: 10,
      passwordResetSendsPerEmail: 3,
      passwordResetSendWindowMinutes: 60,
    });
    expect(
      readAccountSettings({
        FEY_PASSWORD_RESET_CODE_TTL_MINUTES: "10",
        FEY_PASSWORD_RESET_CODE_MAX_ATTEMPTS: "3",
        FEY_PASSWORD_RESET_SENDS_PER_IP: "20",
        FEY_PASSWORD_RESET_SENDS_PER_EMAIL: "5",
        FEY_PASSWORD_RESET_SEND_WINDOW_MINUTES: "30",
      }),
    ).toMatchObject({
      passwordResetCodeTtlMinutes: 10,
      passwordResetCodeMaxAttempts: 3,
      passwordResetSendsPerIp: 20,
      passwordResetSendsPerEmail: 5,
      passwordResetSendWindowMinutes: 30,
    });
    expect(() => readAccountSettings({ FEY_PASSWORD_RESET_CODE_TTL_MINUTES: "0" })).toThrow(
      /FEY_PASSWORD_RESET_CODE_TTL_MINUTES/,
    );
  });
});

describe("发信器", () => {
  it("starttls 时服务器不支持升级就不发，授权码不会明文送出", async () => {
    const mailer = createSmtpMailer(
      readMailConfig({
        FEY_SMTP_HOST: "127.0.0.1",
        FEY_SMTP_PORT: String(smtp.port),
        FEY_SMTP_SECURITY: "starttls",
        FEY_SMTP_USER: SMTP_USER,
        FEY_SMTP_PASSWORD: SMTP_PASSWORD,
        FEY_SMTP_FROM: "noreply@example.com",
        FEY_SMTP_TIMEOUT_MS: "2000",
      }),
    );
    if (!mailer) throw new Error("应该建出发信器");
    try {
      await expect(mailer.send({ to: "azhe@example.com", subject: "x", text: "x" })).rejects.toThrow();
    } finally {
      mailer.close();
    }
    expect(smtp.logins).toHaveLength(0);
    expect(smtp.mails).toHaveLength(0);
  });

  it("不加密连本机时照常登录发信", async () => {
    await registerEmailAccount();
    await requestCode("azhe@example.com", 1);
    expect(smtp.logins).toEqual([{ user: SMTP_USER, password: SMTP_PASSWORD }]);
  });

  it("没配 SMTP 时不建发信器", () => {
    expect(createSmtpMailer({ kind: "off" })).toBeNull();
  });
});
