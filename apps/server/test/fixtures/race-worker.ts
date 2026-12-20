// 并发测试用的工作线程：各自打开同一个数据库文件，等所有线程到齐后同时发起请求。
import { parentPort, workerData } from "node:worker_threads";
import { DEFAULT_ACCOUNT_SETTINGS } from "../../src/config.js";
import { openDatabase } from "../../src/db/index.js";
import { ApiFailure } from "../../src/domain/errors.js";
import { createGroupWithCode } from "../../src/domain/groups.js";
import { acceptInvite } from "../../src/domain/invites.js";

interface RaceInput {
  path: string;
  op: "accept" | "createGroup";
  token: string;
  code: string;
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
try {
  if (input.op === "accept") {
    acceptInvite(
      handle.db,
      { token: input.token, code: input.code, nickname: input.nickname, currentUser: null },
      DEFAULT_ACCOUNT_SETTINGS,
      now,
    );
  } else {
    createGroupWithCode(
      handle.db,
      { groupCode: input.code, name: input.nickname, nickname: input.nickname, currentUser: null },
      now,
      DEFAULT_ACCOUNT_SETTINGS.sessionTtlDays,
    );
  }
  parentPort?.postMessage({ ok: true });
} catch (error) {
  parentPort?.postMessage({ ok: false, error: error instanceof ApiFailure ? error.code : String(error) });
} finally {
  handle.close();
}
