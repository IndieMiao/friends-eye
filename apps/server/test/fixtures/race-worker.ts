// 并发测试用的工作线程：各自打开同一个数据库文件，等所有线程到齐后同时发起请求。
import { parentPort, workerData } from "node:worker_threads";
import { DEFAULT_ACCOUNT_SETTINGS } from "../../src/config.js";
import { openDatabase } from "../../src/db/index.js";
import { ApiFailure } from "../../src/domain/errors.js";
import { GameService } from "../../src/domain/game-service.js";
import { createGroup } from "../../src/domain/groups.js";
import { acceptInvite } from "../../src/domain/invites.js";

interface RaceInput {
  path: string;
  op: "accept" | "createGroup" | "createGame" | "joinGame";
  token: string;
  code: string;
  /** createGame、joinGame：群编号、对局编号和每个线程各自的用户编号。 */
  groupId?: string;
  gameId?: string;
  userIds?: string[];
  index?: number;
  nickname: string;
  workers: number;
  barrier: SharedArrayBuffer;
  now: number;
}

const input = workerData as RaceInput;
const handle = openDatabase(input.path);
const arrived = new Int32Array(input.barrier);
Atomics.add(arrived, 0, 1);
Atomics.notify(arrived, 0);
while (Atomics.load(arrived, 0) < input.workers) Atomics.wait(arrived, 0, Atomics.load(arrived, 0), 50);

const now = new Date(input.now);
let reply: Record<string, unknown> = {};
try {
  if (input.op === "accept") {
    acceptInvite(
      handle.db,
      { token: input.token, code: input.code, nickname: input.nickname, currentUser: null },
      DEFAULT_ACCOUNT_SETTINGS,
      now,
    );
  } else if (input.op === "createGame" || input.op === "joinGame") {
    const games = new GameService({ db: handle.db, now: () => now });
    const userId = input.userIds?.[input.index ?? 0] ?? "";
    const result =
      input.op === "createGame"
        ? games.create(input.groupId ?? "", userId)
        : games.join(input.groupId ?? "", input.gameId ?? "", userId);
    reply = { gameId: result.gameId, created: result.created };
  } else {
    createGroup(
      handle.db,
      { groupCode: input.code, name: input.nickname, nickname: input.nickname, currentUser: null },
      now,
      DEFAULT_ACCOUNT_SETTINGS.sessionTtlDays,
    );
  }
  parentPort?.postMessage({ ok: true, ...reply });
} catch (error) {
  parentPort?.postMessage({ ok: false, error: error instanceof ApiFailure ? error.code : String(error) });
} finally {
  handle.close();
}
