import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HEALTH_PATH } from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/db/index.js";
import { runMigrations } from "../src/db/migrate.js";
import { registerStaticFiles } from "../src/http/static.js";

const INDEX = "<!doctype html><title>朋友眼里的我</title>";

let dir: string;
let app: FastifyInstance;
let close: () => Promise<void>;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fey-static-"));
  const web = join(dir, "public");
  mkdirSync(join(web, "assets"), { recursive: true });
  writeFileSync(join(web, "index.html"), INDEX);
  writeFileSync(join(web, "sw.js"), "self.x = 1;");
  writeFileSync(join(web, "manifest.webmanifest"), "{}");
  writeFileSync(join(web, "assets", "index-abc123.js"), "console.log(1);");
  writeFileSync(join(dir, "secret.txt"), "不该被读到");
  const database = openDatabase(":memory:");
  runMigrations(database.db);
  app = buildApp({ db: database.db, staticDir: web });
  close = async () => {
    await app.close();
    database.close();
    rmSync(dir, { recursive: true, force: true });
  };
});

afterEach(async () => close());

describe("后端提供手机端静态文件", () => {
  it("首页和前端任意路径都返回 index.html，刷新不 404；首页要求每次确认", async () => {
    for (const url of ["/", "/me/settings", "/groups/g_123/settings?from=x", "/me/settings/"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(response.headers["cache-control"]).toBe("no-cache");
      expect(response.body).toBe(INDEX);
    }
  });

  it("带哈希的 assets 长期缓存，其余文件每次确认，类型按扩展名", async () => {
    const asset = await app.inject({ method: "GET", url: "/assets/index-abc123.js" });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(asset.body).toBe("console.log(1);");

    const sw = await app.inject({ method: "GET", url: "/sw.js" });
    expect(sw.headers["cache-control"]).toBe("no-cache");
    const manifest = await app.inject({ method: "GET", url: "/manifest.webmanifest" });
    expect(manifest.headers["content-type"]).toBe("application/manifest+json; charset=utf-8");

    const head = await app.inject({ method: "HEAD", url: "/me" });
    expect(head.statusCode).toBe(200);
  });

  it("缺了的文件 404，不拿首页冒充；跑出目录的路径不给", async () => {
    expect((await app.inject({ method: "GET", url: "/assets/index-old.js" })).statusCode).toBe(404);
    for (const url of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt", "/%E0%A4%A", "/a%00b"]) {
      const response = await app.inject({ method: "GET", url });
      expect([400, 404], url).toContain(response.statusCode);
      expect(response.body).not.toContain("不该被读到");
    }
  });

  it("接口不受影响：已有接口照常，没有的接口 404 不回首页", async () => {
    const health = await app.inject({ method: "GET", url: HEALTH_PATH });
    expect(health.json()).toEqual({ status: "ok" });
    expect(health.headers["cache-control"]).toBe("no-store");
    for (const url of ["/api/nope", "/api"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, url).toBe(404);
      expect(response.body).not.toContain(INDEX);
    }
  });

  it("没有 index.html 的目录直接报错，不悄悄起一个打不开的前端", () => {
    const empty = mkdtempSync(join(tmpdir(), "fey-static-empty-"));
    try {
      const database = openDatabase(":memory:");
      expect(() => registerStaticFiles(buildApp({ db: database.db }), empty)).toThrow(/index\.html/);
      database.close();
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("不传 staticDir 时不提供静态文件（本机开发由 Vite 提供前端）", () => {
  it("首页 404", async () => {
    const database = openDatabase(":memory:");
    const bare = buildApp({ db: database.db });
    try {
      expect((await bare.inject({ method: "GET", url: "/" })).statusCode).toBe(404);
    } finally {
      await bare.close();
      database.close();
    }
  });
});
