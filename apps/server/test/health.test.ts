import { HEALTH_PATH } from "@friends-eye/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { DEFAULT_DATABASE_PATH, DEFAULT_HOST, DEFAULT_PORT, readConfig } from "../src/config.js";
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
    expect(readConfig({})).toEqual({ host: DEFAULT_HOST, port: DEFAULT_PORT, databasePath: DEFAULT_DATABASE_PATH });
  });

  it("读取 HOST、PORT 和 DATABASE_PATH", () => {
    expect(readConfig({ HOST: "0.0.0.0", PORT: "4000", DATABASE_PATH: ":memory:" })).toEqual({
      host: "0.0.0.0",
      port: 4000,
      databasePath: ":memory:",
    });
  });

  it("拒绝非法端口", () => {
    expect(() => readConfig({ PORT: "abc" })).toThrow(/PORT/);
  });
});
