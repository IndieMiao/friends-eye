import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { buildTestApp, createInvite, seedGroup, T0, type TestApp } from "./helpers.js";

const WORKER = new URL("./fixtures/race-worker.ts", import.meta.url);
const RACERS = 8;
/** 工作线程直接跑 TS 源码：用后端包自己的 tsx，共用包按 source 条件解析到源码。 */
const TSX_LOADER = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

const dirs: string[] = [];
let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fileApp(): { t: TestApp; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "fey-race-"));
  dirs.push(dir);
  const path = join(dir, "fey.db");
  t = buildTestApp({}, path);
  return { t, path };
}

/** 起 n 个线程，每个线程一个独立的数据库连接，到齐后同时执行。 */
function race(n: number, base: { path: string; op: "accept" | "createGroup"; token: string; code: string }) {
  const barrier = new SharedArrayBuffer(4);
  return Promise.all(
    Array.from(
      { length: n },
      (_, i) =>
        new Promise<{ ok: boolean; error?: string }>((resolve, reject) => {
          const worker = new Worker(WORKER, {
            execArgv: ["--conditions=source", "--import", TSX_LOADER],
            workerData: { ...base, nickname: `新人${i}`, workers: n, barrier, now: T0.getTime() },
          });
          worker.once("message", resolve);
          worker.once("error", reject);
        }),
    ),
  );
}

describe("并发加入不会绕过次数限制", () => {
  it(`${RACERS} 个连接同时用同一张一次性邀请，只有 1 个成功`, async () => {
    const { t, path } = fileApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);

    const results = await race(RACERS, { path, op: "accept", token: invite.token, code: invite.code });
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).map((r) => r.error)).toEqual(Array(RACERS - 1).fill("invite_used_up"));

    const members = t.database.db.get<{ n: number }>(
      sql`select count(*) as n from memberships where group_id = ${groupId}`,
    );
    expect(members?.n).toBe(2);
    const row = t.database.db.get<{ used: number }>(
      sql`select used_count as used from invites where id = ${invite.id}`,
    );
    expect(row?.used).toBe(1);
  }, 30_000);

  it(`可用 3 次的邀请被 ${RACERS} 个连接同时用，正好 3 个成功`, async () => {
    const { t, path } = fileApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie, { maxUses: 3 });
    const results = await race(RACERS, { path, op: "accept", token: invite.token, code: invite.code });
    expect(results.filter((r) => r.ok)).toHaveLength(3);
  }, 30_000);

  it(`${RACERS} 个连接同时用同一个一次性建群码，只建出 1 个群`, async () => {
    const { t, path } = fileApp();
    const code = t.groupCode();
    const results = await race(RACERS, { path, op: "createGroup", token: "", code });
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const groups = t.database.db.get<{ n: number }>(sql`select count(*) as n from groups`);
    expect(groups?.n).toBe(1);
  }, 30_000);
});
