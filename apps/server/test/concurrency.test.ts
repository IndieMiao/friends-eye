import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { buildTestApp, createInvite, join as joinGroup, seedGroup, T0, type TestApp } from "./helpers.js";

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
interface RaceBase {
  path: string;
  op: "accept" | "createGroup" | "createGame" | "joinGame";
  token: string;
  code: string;
  groupId?: string;
  gameId?: string;
  /** createGame、joinGame：第 i 个线程用第 i 个用户。 */
  userIds?: string[];
}

function race(n: number, base: RaceBase) {
  const barrier = new SharedArrayBuffer(4);
  return Promise.all(
    Array.from(
      { length: n },
      (_, i) =>
        new Promise<{ ok: boolean; error?: string; gameId?: string; created?: boolean }>((resolve, reject) => {
          const worker = new Worker(WORKER, {
            execArgv: ["--conditions=source", "--import", TSX_LOADER],
            workerData: { ...base, nickname: `新人${i}`, index: i, workers: n, barrier, now: T0.getTime() },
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

describe("群活动「这关怎么过？」并发（FEY-C-100）", () => {
  it("用例 01：两人同时在同一群发起，只有一个对局和一张邀请卡，两人进的是同一局", async () => {
    const { t, path } = fileApp();
    const { groupId, owner } = await seedGroup(t);
    const asen = await joinGroup(t, groupId, owner.cookie, "阿森");
    const results = await race(2, {
      path,
      op: "createGame",
      token: "",
      code: "",
      groupId,
      userIds: [owner.userId, asen.userId],
    });
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.gameId)).size).toBe(1);
    const count = (query: ReturnType<typeof sql>) => t.database.db.get<{ n: number }>(query)?.n;
    expect(count(sql`select count(*) as n from games where group_id = ${groupId}`)).toBe(1);
    expect(count(sql`select count(*) as n from messages where group_id = ${groupId} and notice = 'game_invite'`)).toBe(
      1,
    );
  }, 30_000);

  it("用例 02：第 8、9 人同时抢最后一个位置，只有一人加入，另一人人满可围观", async () => {
    const { t, path } = fileApp();
    const { groupId, owner } = await seedGroup(t);
    const others = [];
    for (let i = 1; i <= 8; i++) others.push(await joinGroup(t, groupId, owner.cookie, `群友${i}`));
    const { gameId } = t.games.create(groupId, owner.userId);
    for (const member of others.slice(0, 6)) t.games.join(groupId, gameId, member.userId);
    const racers = others.slice(6).map((m) => m.userId);
    const results = await race(2, { path, op: "joinGame", token: "", code: "", groupId, gameId, userIds: racers });
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).map((r) => r.error)).toEqual(["game_full"]);
    const seats = t.database.db.get<{ n: number }>(sql`select count(*) as n from game_seats where game_id = ${gameId}`);
    expect(seats?.n).toBe(8);
  }, 30_000);
});
