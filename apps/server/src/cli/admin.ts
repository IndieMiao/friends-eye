// 运营者命令行。用法见 README“运营命令”一节：
//   pnpm --filter @friends-eye/server admin group-code create [--uses 1] [--days 7]
//   pnpm --filter @friends-eye/server admin reports export [--since 2026-12-01T00:00:00Z] > reports.jsonl
//   pnpm --filter @friends-eye/server admin db backup --to /backup/friends-eye.db
//   pnpm --filter @friends-eye/server admin games usage [--since 2026-12-01T00:00:00Z] > usage.jsonl
// 打包部署后同样的命令是 node dist/src/cli/admin-main.js …（见 docs/deploy.md）。
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ACCOUNT_DEFAULTS } from "@friends-eye/shared";
import { sql } from "drizzle-orm";
import { readConfig } from "../config.js";
import { openDatabaseFile } from "../db/index.js";
import { runMigrations } from "../db/migrate.js";
import { listGameJudgeUsage } from "../domain/game-usage.js";
import { createGroupCode } from "../domain/groups.js";
import { ModelBudget } from "../domain/model-budget.js";
import { exportReports } from "../domain/reports.js";

const USAGE =
  "用法：admin group-code create [--uses <次数>] [--days <天数>]\n      admin reports export [--since <ISO 时间>]\n      admin db backup --to <备份文件>\n      admin games usage [--since <ISO 时间>]";

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

function positiveInt(raw: string | undefined, fallback: number, label: string): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${label}必须是正整数，当前是 ${raw}`);
  return value;
}

/** 返回进程退出码。建群码明文只在这里打印一次，库里只存哈希。 */
export function runAdmin(argv: string[], env: NodeJS.ProcessEnv, io: CliIo, now: Date = new Date()): number {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        uses: { type: "string" },
        days: { type: "string" },
        since: { type: "string" },
        to: { type: "string" },
      },
    });
  } catch (error) {
    io.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  const [resource, action] = parsed.positionals;
  if (resource === "reports" && action === "export") return exportReportsCommand(parsed.values.since, env, io);
  if (resource === "db" && action === "backup") return backupCommand(parsed.values.to, env, io);
  if (resource === "games" && action === "usage") return gameUsageCommand(parsed.values.since, env, io, now);
  if (resource !== "group-code" || action !== "create") {
    io.err(USAGE);
    return 2;
  }
  try {
    const uses = positiveInt(parsed.values.uses as string | undefined, ACCOUNT_DEFAULTS.groupCodeMaxUses, "--uses ");
    const days = positiveInt(parsed.values.days as string | undefined, ACCOUNT_DEFAULTS.groupCodeTtlDays, "--days ");
    const config = readConfig(env);
    const database = openDatabaseFile(config.databasePath);
    try {
      runMigrations(database.db);
      const { code, expiresAt } = createGroupCode(database.db, { maxUses: uses, ttlDays: days }, now);
      io.out(`建群码：${code}`);
      io.out(`可用 ${uses} 次，${expiresAt.toISOString()} 前有效。只显示这一次，请直接发给种子用户。`);
    } finally {
      database.close();
    }
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}

/**
 * 导出举报给运营者处理：每条一行 JSON（JSON Lines），按时间从早到晚。只在主机上用，没有对外的接口。
 * --since 只导出这个时间（含）之后的。
 */
function exportReportsCommand(sinceRaw: unknown, env: NodeJS.ProcessEnv, io: CliIo): number {
  const since = parseSince(sinceRaw, io);
  if (since === null) return 2;
  try {
    const database = openDatabaseFile(readConfig(env).databasePath);
    try {
      runMigrations(database.db);
      const rows = exportReports(database.db, { since });
      for (const row of rows) io.out(JSON.stringify(row));
      io.err(`共导出 ${rows.length} 条举报。`);
    } finally {
      database.close();
    }
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}

/** 解析 --since；没给返回 undefined，写错了报错并返回 null。 */
function parseSince(sinceRaw: unknown, io: CliIo): Date | undefined | null {
  if (sinceRaw === undefined) return undefined;
  const since = new Date(String(sinceRaw));
  if (Number.isNaN(since.getTime())) {
    io.err(`--since 要写成 ISO 时间，比如 2026-12-01T00:00:00Z，当前是 ${String(sinceRaw)}`);
    return null;
  }
  return since;
}

/**
 * 导出 AI 裁判的用量（FEY-C-104）：每局一行 JSON（调用次数、token、估算费用），最后在标准错误里写合计和本月（北京时间）已花多少、上限多少。
 * 只在主机上用，没有对外的接口。--since 只算这个时间（含）之后的调用。
 */
function gameUsageCommand(sinceRaw: unknown, env: NodeJS.ProcessEnv, io: CliIo, now: Date): number {
  const since = parseSince(sinceRaw, io);
  if (since === null) return 2;
  try {
    const config = readConfig(env);
    const database = openDatabaseFile(config.databasePath);
    try {
      runMigrations(database.db);
      const rows = listGameJudgeUsage(database.db, { since });
      for (const row of rows) io.out(JSON.stringify(row));
      const calls = rows.reduce((sum, r) => sum + r.calls, 0);
      const cost = rows.reduce((sum, r) => sum + r.costCny, 0);
      io.err(`共 ${rows.length} 局、${calls} 次模型调用，估算费用 ¥${cost.toFixed(4)}。`);
      const month = new ModelBudget(database.db, config.modelMonthlyBudgetCny, () => now).spentThisMonth() / 1_000_000;
      io.err(`本月（北京时间）模型费用 ¥${month.toFixed(4)}，上限 ¥${config.modelMonthlyBudgetCny}。`);
    } finally {
      database.close();
    }
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}

/**
 * 备份数据库：VACUUM INTO 在一个读事务里写出完整的一份，后端运行中也能用，WAL 里还没并回主文件的也在里面。
 * 目标文件已存在就拒绝，不覆盖旧备份。照片目录另外复制（见 docs/deploy.md）。
 */
function backupCommand(toRaw: unknown, env: NodeJS.ProcessEnv, io: CliIo): number {
  if (typeof toRaw !== "string" || toRaw === "") {
    io.err(`要用 --to 指定备份文件\n${USAGE}`);
    return 2;
  }
  try {
    const config = readConfig(env);
    if (config.databasePath === ":memory:") throw new Error("DATABASE_PATH 是内存库，没有可备份的文件");
    if (!existsSync(config.databasePath)) throw new Error(`数据库文件 ${resolve(config.databasePath)} 不存在`);
    const target = resolve(toRaw);
    if (target === resolve(config.databasePath)) throw new Error("备份文件不能是数据库本身");
    if (existsSync(target)) throw new Error(`备份文件 ${target} 已存在，换一个文件名`);
    mkdirSync(dirname(target), { recursive: true });
    const database = openDatabaseFile(config.databasePath);
    try {
      database.db.run(sql`VACUUM INTO ${target}`);
    } finally {
      database.close();
    }
    io.out(`已备份到 ${target}`);
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}
