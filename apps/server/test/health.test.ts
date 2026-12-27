import { HEALTH_PATH } from "@friends-eye/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import {
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_DATABASE_PATH,
  DEFAULT_HOST,
  DEFAULT_PHOTO_DIR,
  DEFAULT_PHOTO_SETTINGS,
  DEFAULT_PORT,
  DEFAULT_REACTION_SETTINGS,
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
      photoDir: DEFAULT_PHOTO_DIR,
      staticDir: undefined,
      trustProxy: false,
      account: DEFAULT_ACCOUNT_SETTINGS,
      photos: DEFAULT_PHOTO_SETTINGS,
      reactions: DEFAULT_REACTION_SETTINGS,
      gameJudge: { kind: "placeholder" },
      scenarioGeneration: { kind: "off" },
      scenarioReportThreshold: 1,
      modelMonthlyBudgetCny: 100,
      mail: { kind: "off" },
    });
  });

  it("读取 HOST、PORT 和 DATABASE_PATH", () => {
    expect(readConfig({ HOST: "0.0.0.0", PORT: "4000", DATABASE_PATH: ":memory:" })).toEqual({
      host: "0.0.0.0",
      port: 4000,
      databasePath: ":memory:",
      photoDir: DEFAULT_PHOTO_DIR,
      staticDir: undefined,
      trustProxy: false,
      account: DEFAULT_ACCOUNT_SETTINGS,
      photos: DEFAULT_PHOTO_SETTINGS,
      reactions: DEFAULT_REACTION_SETTINGS,
      gameJudge: { kind: "placeholder" },
      scenarioGeneration: { kind: "off" },
      scenarioReportThreshold: 1,
      modelMonthlyBudgetCny: 100,
      mail: { kind: "off" },
    });
  });

  it("读取照片目录和照片大小上限", () => {
    const config = readConfig({ FEY_PHOTO_DIR: "/srv/fey/photos", FEY_PHOTO_MAX_BYTES: "1048576" });
    expect(config.photoDir).toBe("/srv/fey/photos");
    expect(config.photos).toEqual({ ...DEFAULT_PHOTO_SETTINGS, maxBytes: 1048576 });
    expect(() => readConfig({ FEY_PHOTO_MAX_BYTES: "0" })).toThrow(/FEY_PHOTO_MAX_BYTES/);
  });

  it("表情回应和暗号的默认值可用环境变量覆盖", () => {
    expect(DEFAULT_REACTION_SETTINGS).toEqual({
      codewordLimit: 6,
      codewordEditors: "member",
      reactionsPerUserPerTarget: 20,
      superReactionsLimited: false,
      superReactionsPerDay: 5,
      superReactionTimeZone: "Asia/Shanghai",
      superSeenPerUser: 5000,
      superSeenDays: 365,
      longPressHintLimit: 2,
    });
    const { reactions } = readConfig({
      FEY_CODEWORD_LIMIT: "3",
      FEY_CODEWORD_EDITORS: "creator",
      FEY_REACTIONS_PER_USER_PER_TARGET: "5",
      FEY_SUPER_REACTIONS_LIMITED: "true",
      FEY_SUPER_REACTIONS_PER_DAY: "2",
      FEY_SUPER_REACTION_TIME_ZONE: "America/New_York",
      FEY_SUPER_SEEN_PER_USER: "200",
      FEY_SUPER_SEEN_DAYS: "30",
      FEY_LONG_PRESS_HINT_LIMIT: "3",
    });
    expect(reactions).toEqual({
      codewordLimit: 3,
      codewordEditors: "creator",
      reactionsPerUserPerTarget: 5,
      superReactionsLimited: true,
      superReactionsPerDay: 2,
      superReactionTimeZone: "America/New_York",
      superSeenPerUser: 200,
      superSeenDays: 30,
      longPressHintLimit: 3,
    });
    expect(() => readConfig({ FEY_CODEWORD_LIMIT: "0" })).toThrow(/FEY_CODEWORD_LIMIT/);
    expect(() => readConfig({ FEY_CODEWORD_EDITORS: "owner" })).toThrow(/FEY_CODEWORD_EDITORS/);
    expect(() => readConfig({ FEY_SUPER_REACTIONS_LIMITED: "yes" })).toThrow(/FEY_SUPER_REACTIONS_LIMITED/);
    expect(() => readConfig({ FEY_SUPER_REACTIONS_PER_DAY: "0" })).toThrow(/FEY_SUPER_REACTIONS_PER_DAY/);
    expect(() => readConfig({ FEY_SUPER_REACTION_TIME_ZONE: "Mars/Olympus" })).toThrow(/FEY_SUPER_REACTION_TIME_ZONE/);
    expect(() => readConfig({ FEY_SUPER_SEEN_PER_USER: "0" })).toThrow(/FEY_SUPER_SEEN_PER_USER/);
    expect(() => readConfig({ FEY_SUPER_SEEN_DAYS: "-1" })).toThrow(/FEY_SUPER_SEEN_DAYS/);
    expect(() => readConfig({ FEY_LONG_PRESS_HINT_LIMIT: "0" })).toThrow(/FEY_LONG_PRESS_HINT_LIMIT/);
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

  it("建群码默认要，FEY_GROUP_CODE_REQUIRED=false 时关掉", () => {
    expect(readConfig({}).account.groupCodeRequired).toBe(true);
    expect(readConfig({ FEY_GROUP_CODE_REQUIRED: "" }).account.groupCodeRequired).toBe(true);
    expect(readConfig({ FEY_GROUP_CODE_REQUIRED: "true" }).account.groupCodeRequired).toBe(true);
    expect(readConfig({ FEY_GROUP_CODE_REQUIRED: "false" }).account.groupCodeRequired).toBe(false);
    expect(() => readConfig({ FEY_GROUP_CODE_REQUIRED: "no" })).toThrow(/FEY_GROUP_CODE_REQUIRED/);
  });

  it("拒绝非法的账号配置", () => {
    expect(() => readConfig({ FEY_INVITE_MAX_USES: "0" })).toThrow(/FEY_INVITE_MAX_USES/);
    expect(() => readConfig({ FEY_INVITE_TTL_DAYS: "31" })).toThrow(/FEY_INVITE_TTL_DAYS/);
    expect(() => readConfig({ FEY_COOKIE_SECURE: "yes" })).toThrow(/FEY_COOKIE_SECURE/);
  });

  it("通讯录邀请和拉人进群的默认值照设计说明，可用环境变量覆盖", () => {
    expect(readConfig({}).account).toMatchObject({
      contactInviteBatchLimit: 10,
      contactInviteMaxUses: 1,
      contactInviteTtlDays: 3,
      pullInviteTtlDays: 7,
      pullDeclineCooldownDays: 30,
      pullInviters: "member",
    });
    const { account } = readConfig({
      FEY_CONTACT_INVITE_BATCH_LIMIT: "5",
      FEY_CONTACT_INVITE_MAX_USES: "2",
      FEY_CONTACT_INVITE_TTL_DAYS: "4",
      FEY_PULL_INVITE_TTL_DAYS: "3",
      FEY_PULL_DECLINE_COOLDOWN_DAYS: "60",
      FEY_PULL_INVITERS: "creator",
    });
    expect(account).toMatchObject({
      contactInviteBatchLimit: 5,
      contactInviteMaxUses: 2,
      contactInviteTtlDays: 4,
      pullInviteTtlDays: 3,
      pullDeclineCooldownDays: 60,
      pullInviters: "creator",
    });
    expect(() => readConfig({ FEY_CONTACT_INVITE_BATCH_LIMIT: "0" })).toThrow(/FEY_CONTACT_INVITE_BATCH_LIMIT/);
    expect(() => readConfig({ FEY_PULL_INVITE_TTL_DAYS: "1.5" })).toThrow(/FEY_PULL_INVITE_TTL_DAYS/);
    expect(() => readConfig({ FEY_PULL_INVITERS: "admin" })).toThrow(/FEY_PULL_INVITERS/);
  });
});
