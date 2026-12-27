// 运营者命令行。用法见 README“运营命令”一节：
//   pnpm --filter @friends-eye/server admin group-code create [--uses 1] [--days 7]
//   pnpm --filter @friends-eye/server admin reports export [--since 2026-12-01T00:00:00Z] > reports.jsonl
//   pnpm --filter @friends-eye/server admin db backup --to /backup/friends-eye.db
//   pnpm --filter @friends-eye/server admin games usage [--since 2026-12-01T00:00:00Z] > usage.jsonl
//   pnpm --filter @friends-eye/server admin scenarios batches [--since …] > batches.jsonl
//   pnpm --filter @friends-eye/server admin scenarios rejections [--since …] > rejections.jsonl
//   pnpm --filter @friends-eye/server admin scenarios remove <题目编号>
//   pnpm --filter @friends-eye/server admin scenarios restore <题目编号>
//   pnpm --filter @friends-eye/server admin account recovery-code --email <邮箱>
// 打包部署后同样的命令是 node dist/src/cli/admin-main.js …（见 docs/deploy.md）。
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ACCOUNT_DEFAULTS } from "@friends-eye/shared";
import { sql } from "drizzle-orm";
import { readConfig } from "../config.js";
import { openDatabaseFile } from "../db/index.js";
import { runMigrations } from "../db/migrate.js";
import { findUserByEmail, regenerateRecoveryCode } from "../domain/accounts.js";
import { listGameJudgeUsage } from "../domain/game-usage.js";
import { createGroupCode } from "../domain/groups.js";
import { ModelBudget } from "../domain/model-budget.js";
import { cleanEmail } from "../domain/passwords.js";
import { exportReports } from "../domain/reports.js";
import {
  bankSummary,
  removeScenario,
  restoreScenario,
  seedCuratedScenarios,
  skippedCuratedWarning,
} from "../domain/scenario-bank.js";
import { listBatchUsage, listRejections } from "../domain/scenario-generator.js";

const USAGE =
  "用法：admin group-code create [--uses <次数>] [--days <天数>]\n      admin reports export [--since <ISO 时间>]\n      admin db backup --to <备份文件>\n      admin games usage [--since <ISO 时间>]\n      admin scenarios batches|rejections [--since <ISO 时间>]\n      admin scenarios remove|restore <题目编号>\n      admin account recovery-code --email <邮箱>";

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
        email: { type: "string" },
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
  if (resource === "account" && action === "recovery-code")
    return recoveryCodeCommand(parsed.values.email, env, io, now);
  if (resource === "scenarios")
    return scenariosCommand(action, parsed.positionals[2], parsed.values.since, env, io, now);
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
 * 题库和 AI 动态出题（FEY-C-106），只在主机上用，没有对外的接口：
 * - batches：每批一行 JSON（状态、要几道、收到几道、通过几道、拒收几道、模型调用次数、token、估算费用），
 *   最后在标准错误里写合计、题库概况和本月（北京时间）模型费用；
 * - rejections：没通过检查的候选题，每条一行 JSON（批次、题名、原因码、说明、模型给的原样内容）；
 * - remove / restore：下架或重新上架一道题（人写的题和新题都可以），之后开的局按新状态抽题。
 * 出题本身不在这里跑：每月费用上限的预留只在后端进程内存里，另起进程会各算各的。
 */
function scenariosCommand(
  action: string | undefined,
  id: string | undefined,
  sinceRaw: unknown,
  env: NodeJS.ProcessEnv,
  io: CliIo,
  now: Date,
): number {
  if (action !== "batches" && action !== "rejections" && action !== "remove" && action !== "restore") {
    io.err(USAGE);
    return 2;
  }
  if ((action === "remove" || action === "restore") && (id === undefined || id === "")) {
    io.err(`要写题目编号\n${USAGE}`);
    return 2;
  }
  const since = parseSince(sinceRaw, io);
  if (since === null) return 2;
  try {
    const config = readConfig(env);
    const database = openDatabaseFile(config.databasePath);
    try {
      runMigrations(database.db);
      const seeded = seedCuratedScenarios(database.db, now);
      if (seeded.skipped.length > 0) io.err(`告警：${skippedCuratedWarning(seeded.skipped)}`);
      const db = database.db;
      if (action === "remove" || action === "restore") {
        const changed =
          action === "remove" ? removeScenario(db, id as string, "operator", now) : restoreScenario(db, id as string);
        if (!changed) {
          io.err(`没有找到${action === "remove" ? "在架上" : "已下架"}的题目 ${id}`);
          return 1;
        }
        io.out(`已${action === "remove" ? "下架" : "重新上架"} ${id}，之后开的局按这个抽题。`);
        return 0;
      }
      if (action === "rejections") {
        const rows = listRejections(db, { since });
        for (const row of rows) io.out(JSON.stringify(row));
        io.err(`共 ${rows.length} 道候选题没通过检查。`);
        return 0;
      }
      const rows = listBatchUsage(db, { since });
      for (const row of rows) io.out(JSON.stringify(row));
      const accepted = rows.reduce((sum, r) => sum + r.accepted, 0);
      const cost = rows.reduce((sum, r) => sum + r.costCny, 0);
      io.err(`共 ${rows.length} 批，通过 ${accepted} 道，估算费用 ¥${cost.toFixed(4)}。`);
      const summary = bankSummary(db)
        .map((r) => `${r.source === "curated" ? "人写" : "新题"}${r.status === "active" ? "在架" : "下架"} ${r.n} 道`)
        .join("，");
      io.err(`题库：${summary}。`);
      const month = new ModelBudget(db, config.modelMonthlyBudgetCny, () => now).spentThisMonth() / 1_000_000;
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
 * 给指定邮箱的账号重新生成恢复码（FEY-C-119）：帮忘了密码、也没有恢复码的用户登回。只在主机上用，没有对外的接口。
 * 旧恢复码立即作废，库里只存新码的哈希；新码只打印到标准输出这一次，不写日志或文件。
 * 用户拿新码在登录页“忘记密码？用恢复码找回”设新密码，其它设备照找回流程一并退出。
 * 邮箱格式不对或找不到账号时报错退出，不改数据。
 */
function recoveryCodeCommand(emailRaw: unknown, env: NodeJS.ProcessEnv, io: CliIo, now: Date): number {
  if (typeof emailRaw !== "string" || emailRaw.trim() === "") {
    io.err(`要用 --email 指定账号的邮箱\n${USAGE}`);
    return 2;
  }
  let email: string;
  try {
    email = cleanEmail(emailRaw);
  } catch {
    io.err(`邮箱格式不对：${emailRaw}`);
    return 2;
  }
  try {
    const database = openDatabaseFile(readConfig(env).databasePath);
    try {
      runMigrations(database.db);
      const user = findUserByEmail(database.db, email);
      if (!user) {
        io.err(`没有找到邮箱是 ${email} 的账号，没有改动`);
        return 1;
      }
      const code = regenerateRecoveryCode(database.db, user.id, now);
      io.out(`账号：${user.nickname}（${email}）`);
      io.out(`新恢复码：${code}`);
      io.out(
        "旧恢复码已作废。新码只显示这一次，只交给账号本人：请对方在登录页点“忘记密码？用恢复码找回”，填这个码并设新密码。",
      );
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
