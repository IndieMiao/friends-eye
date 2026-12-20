import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRIVACY_API_PATHS } from "@friends-eye/shared";
import { afterEach, describe, expect, it } from "vitest";
import { runAdmin } from "../src/cli/admin.js";
import { buildTestApp, join as joinGroup, seedGroup, sendText, T0, type TestApp } from "./helpers.js";

const dirs: string[] = [];
let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(args: string[], env: NodeJS.ProcessEnv) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runAdmin(args, env, { out: (l) => out.push(l), err: (l) => err.push(l) }, T0);
  return { code, out, err };
}

describe("运营者命令：生成建群码", () => {
  it("一条命令生成建群码，种子用户凭码建群成功，用过即失效", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fey-cli-"));
    dirs.push(dir);
    const path = join(dir, "data", "fey.db");

    const result = run(["group-code", "create"], { DATABASE_PATH: path });
    expect(result.code).toBe(0);
    const code = result.out[0]?.match(/建群码：(\S+)/)?.[1];
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    expect(result.out[1]).toContain("可用 1 次");

    t = buildTestApp({}, path);
    const first = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: code, name: "深夜食堂", nickname: "阿哲" },
    });
    expect(first.statusCode).toBe(201);
    const second = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: code, name: "又一个群", nickname: "阿哲" },
    });
    expect(second.statusCode).toBe(410);
    expect(second.json().error).toBe("group_code_used_up");
  });

  it("可设次数和天数", () => {
    const dir = mkdtempSync(join(tmpdir(), "fey-cli-"));
    dirs.push(dir);
    const result = run(["group-code", "create", "--uses", "3", "--days", "2"], { DATABASE_PATH: join(dir, "fey.db") });
    expect(result.code).toBe(0);
    expect(result.out[1]).toContain("可用 3 次，2026-12-22T00:00:00.000Z 前有效");
  });

  it("参数不对时报用法、不生成码", () => {
    expect(run([], { DATABASE_PATH: ":memory:" }).code).toBe(2);
    expect(run(["group-code", "delete"], { DATABASE_PATH: ":memory:" }).code).toBe(2);
    expect(run(["group-code", "create", "--uses", "0"], { DATABASE_PATH: ":memory:" }).code).toBe(1);
    expect(run(["group-code", "create", "--bogus"], { DATABASE_PATH: ":memory:" }).code).toBe(2);
  });
});

describe("运营者命令：导出举报", () => {
  it("一条命令把举报记录导出成 JSON Lines，可按时间筛；参数不对时报用法", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fey-cli-"));
    dirs.push(dir);
    const path = join(dir, "fey.db");
    t = buildTestApp({}, path);
    const { groupId, owner } = await seedGroup(t, "深夜食堂", "阿哲");
    const xiaolu = await joinGroup(t, groupId, owner.cookie, "小鹿");
    const message = await sendText(t, groupId, owner.cookie, "随便吃");
    const reported = await t.app.inject({
      method: "POST",
      url: PRIVACY_API_PATHS.groupReports(groupId),
      headers: { cookie: xiaolu.cookie },
      payload: { target: { kind: "message", id: message.json().id }, reason: "offensive", note: "起哄" },
    });
    expect(reported.statusCode).toBe(201);
    await t.close();
    t = undefined;

    const result = run(["reports", "export"], { DATABASE_PATH: path });
    expect(result.code).toBe(0);
    expect(result.out).toHaveLength(1);
    expect(JSON.parse(result.out[0] as string)).toMatchObject({
      targetKind: "message",
      targetId: message.json().id,
      reason: "offensive",
      note: "起哄",
      group: { id: groupId, name: "深夜食堂" },
      reporter: { id: xiaolu.userId, nickname: "小鹿" },
      reportedUser: { id: owner.userId, nickname: "阿哲" },
      snapshot: "随便吃",
    });
    expect(result.err).toEqual(["共导出 1 条举报。"]);

    expect(run(["reports", "export", "--since", "2027-01-01T00:00:00Z"], { DATABASE_PATH: path }).out).toEqual([]);
    expect(run(["reports", "export", "--since", "昨天"], { DATABASE_PATH: path }).code).toBe(2);
    expect(run(["reports", "list"], { DATABASE_PATH: path }).code).toBe(2);
  });
});
