import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { sql } from "drizzle-orm";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";

export type Db = BetterSQLite3Database;

export interface DbHandle {
  db: Db;
  close(): void;
}

/** 打开 SQLite 数据库；`:memory:` 用于测试。文件库开启 WAL。 */
export function openDatabase(path: string): DbHandle {
  const sqlite = new Database(path);
  if (path !== ":memory:") sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  // 多个连接同时写时等一会儿再报忙，而不是立刻失败。
  sqlite.pragma("busy_timeout = 5000");
  return { db: drizzle(sqlite), close: () => sqlite.close() };
}

/** 打开数据库文件，目录不存在就先建。 */
export function openDatabaseFile(path: string): DbHandle {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  return openDatabase(path);
}

/** 数据库能否正常执行查询。 */
export function isDatabaseReady(db: Db): boolean {
  try {
    return db.get<{ ok: number }>(sql`select 1 as ok`)?.ok === 1;
  } catch {
    return false;
  }
}
