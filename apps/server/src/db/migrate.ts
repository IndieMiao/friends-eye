import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { Db } from "./index.js";

/**
 * 迁移文件在后端包根目录的 drizzle/ 下。源码运行时本文件在 src/db/，
 * 编译后在 dist/src/db/，两处都往上找。
 */
export function defaultMigrationsFolder(): string {
  for (const relative of ["../../drizzle", "../../../drizzle"]) {
    const candidate = fileURLToPath(new URL(relative, import.meta.url));
    if (existsSync(`${candidate}/meta/_journal.json`)) return candidate;
  }
  throw new Error("找不到数据库迁移目录 drizzle/");
}

/** 执行还没执行过的迁移；已执行的会跳过，可以重复调用。 */
export function runMigrations(db: Db, migrationsFolder: string = defaultMigrationsFolder()): void {
  migrate(db, { migrationsFolder });
}
