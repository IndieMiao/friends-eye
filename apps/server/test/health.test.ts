import { HEALTH_PATH } from "@friends-eye/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import {
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_DATABASE_PATH,
  DEFAULT_HOST,
  DEFAULT_PORT,
  readConfig,
} from "../src/config.js";
import { openDatabase } from "../src/db/index.js";

describe("GET /api/health", () => {
  it("数据库可用时只返回 status: ok", async () => {
    const database = openDatabase(":memory:");
    const app = buildApp({ db: database.db });
    try {
      const response = await app.inject({ method: "GET", url: HEALTH_PATH });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: "ok" });
    } finally {
      await app.close();
      database.close();
    }
  });

  it("数据库不可用时返回 503", async () => {
    const database = openDatabase(":memory:");
    database.close();
    const app = buildApp({ db: database.db });
    try {
      const response = await app.inject({ method: "GET", url: HEALTH_PATH });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ status: "error" });
    } finally {
      await app.close();
    }
  });
});

describe("readConfig", () => {
  it("默认只监听本机回环地址", () => {
    expect(readConfig({})).toEqual({
      host: DEFAULT_HOST,
      port: DEFAULT_PORT,
      databasePath: DEFAULT_DATABASE_PATH,
      account: DEFAULT_ACCOUNT_SETTINGS,
    });
  });

  it("读取 HOST、PORT 和 DATABASE_PATH", () => {
    expect(readConfig({ HOST: "0.0.0.0", PORT: "4000", DATABASE_PATH: ":memory:" })).toEqual({
      host: "0.0.0.0",
      port: 4000,
      databasePath: ":memory:",
      account: DEFAULT_ACCOUNT_SETTINGS,
    });
  });

  it("拒绝非法端口", () => {
    expect(() => readConfig({ PORT: "abc" })).toThrow(/PORT/);
  });

  it("账号与邀请的默认值可用环境变量覆盖", () => {
    const { account } = readConfig({
      FEY_INVITE_MAX_USES: "2",
      FEY_INVITE_TTL_DAYS: "5",
      FEY_INVITE_CODE_MAX_ATTEMPTS: "3",
      FEY_COOKIE_SECURE: "false",
    });
    expect(account).toMatchObject({
      inviteMaxUses: 2,
      inviteTtlDays: 5,
      inviteCodeMaxAttempts: 3,
      cookieSecure: false,
    });
  });

  it("拒绝非法的账号配置", () => {
    expect(() => readConfig({ FEY_INVITE_MAX_USES: "0" })).toThrow(/FEY_INVITE_MAX_USES/);
    expect(() => readConfig({ FEY_INVITE_TTL_DAYS: "31" })).toThrow(/FEY_INVITE_TTL_DAYS/);
    expect(() => readConfig({ FEY_COOKIE_SECURE: "yes" })).toThrow(/FEY_COOKIE_SECURE/);
  });
});
