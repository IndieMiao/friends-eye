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
  return { db: drizzle(sqlite), close: () => sqlite.close() };
}

/** 数据库能否正常执行查询。 */
export function isDatabaseReady(db: Db): boolean {
  try {
    return db.get<{ ok: number }>(sql`select 1 as ok`)?.ok === 1;
  } catch {
    return false;
  }
}
