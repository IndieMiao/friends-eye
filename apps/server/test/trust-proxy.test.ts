import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { TrustProxy } from "../src/config.js";
import { DEFAULT_ACCOUNT_SETTINGS, readConfig } from "../src/config.js";
import { openDatabase } from "../src/db/index.js";
import { runMigrations } from "../src/db/migrate.js";

/** 同一 IP 限一次试码；看两个不同的真实客户端（经同一个本机代理转来）会不会互相挤占额度。 */
async function secondClientStatus(trustProxy: TrustProxy): Promise<number> {
  const database = openDatabase(":memory:");
  runMigrations(database.db);
  const app = buildApp(
    { db: database.db, settings: { ...DEFAULT_ACCOUNT_SETTINGS, codeAttemptsPerWindow: 1 } },
    { trustProxy },
  );
  const attempt = (client: string) =>
    app.inject({
      method: "POST",
      url: "/api/groups",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": client },
      payload: { groupCode: "AAAA-AAAA-AAAA", name: "群", nickname: "我" },
    });
  try {
    expect((await attempt("203.0.113.1")).statusCode).not.toBe(429);
    return (await attempt("203.0.113.2")).statusCode;
  } finally {
    await app.close();
    database.close();
  }
}

describe("放在反向代理后面（FEY_TRUST_PROXY）", () => {
  it("信任本机代理时按真实客户端地址限次数", async () => {
    expect(await secondClientStatus(["127.0.0.1"])).not.toBe(429);
    expect(await secondClientStatus(["127.0.0.0/8", "::1"])).not.toBe(429);
  });

  it("不信任、或代理不在名单里时，所有人都算成代理的地址，共用一份额度", async () => {
    expect(await secondClientStatus(false)).toBe(429);
    expect(await secondClientStatus(["10.0.0.1"])).toBe(429);
  });

  it("读取：默认不信任；地址和网段；拒绝 true、跳数和写错的", () => {
    expect(readConfig({}).trustProxy).toBe(false);
    expect(readConfig({ FEY_TRUST_PROXY: "false" }).trustProxy).toBe(false);
    expect(readConfig({ FEY_TRUST_PROXY: "127.0.0.1, ::1,10.0.0.0/8,fd00::/8" }).trustProxy).toEqual([
      "127.0.0.1",
      "::1",
      "10.0.0.0/8",
      "fd00::/8",
    ]);
    for (const bad of ["true", "1", "localhost", "10.0.0.0/33", "10.0.0.1/", "127.0.0.1,,"]) {
      expect(() => readConfig({ FEY_TRUST_PROXY: bad }), bad).toThrow(/FEY_TRUST_PROXY/);
    }
  });

  it("读取 FEY_STATIC_DIR", () => {
    expect(readConfig({}).staticDir).toBeUndefined();
    expect(readConfig({ FEY_STATIC_DIR: "/opt/fey/public" }).staticDir).toBe("/opt/fey/public");
  });
});
