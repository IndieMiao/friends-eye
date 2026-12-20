// 运营者命令行。用法见 README“运营命令”一节：
//   pnpm --filter @friends-eye/server admin group-code create [--uses 1] [--days 7]
import { parseArgs } from "node:util";
import { ACCOUNT_DEFAULTS } from "@friends-eye/shared";
import { readConfig } from "../config.js";
import { openDatabaseFile } from "../db/index.js";
import { runMigrations } from "../db/migrate.js";
import { createGroupCode } from "../domain/groups.js";

const USAGE = "用法：admin group-code create [--uses <次数>] [--days <天数>]";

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
      options: { uses: { type: "string" }, days: { type: "string" } },
    });
  } catch (error) {
    io.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  const [resource, action] = parsed.positionals;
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
