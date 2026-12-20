import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/index.js";
import { defaultMigrationsFolder, runMigrations } from "../src/db/migrate.js";

const dirs: string[] = [];
function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "fey-migrate-"));
  dirs.push(dir);
  return join(dir, "fey.db");
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const TABLES = [
  "codeword_versions",
  "codewords",
  "group_codes",
  "groups",
  "invites",
  "memberships",
  "messages",
  "notifications",
  "photo_comments",
  "photos",
  "reaction_closures",
  "reaction_removals",
  "reactions",
  "sessions",
  "transfer_codes",
  "users",
];

function tableNames(path: string): string[] {
  const sqlite = new Database(path, { readonly: true });
  try {
    return sqlite
      .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name")
      .all()
      .map((row) => (row as { name: string }).name);
  } finally {
    sqlite.close();
  }
}

describe("数据库迁移", () => {
  it("在空库上建出全部表", () => {
    const path = tempDbPath();
    const handle = openDatabase(path);
    runMigrations(handle.db);
    handle.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);
  });

  it("在已有数据的库上再次执行不报错、不动数据", () => {
    const path = tempDbPath();
    const first = openDatabase(path);
    runMigrations(first.db);
    first.close();

    const sqlite = new Database(path);
    sqlite
      .prepare("insert into users (id, nickname, recovery_code_hash, created_at) values (?, ?, ?, ?)")
      .run("u1", "测试昵称", "a".repeat(64), Date.UTC(2026, 11, 20));
    sqlite.close();

    const second = openDatabase(path);
    expect(() => runMigrations(second.db)).not.toThrow();
    second.close();

    const check = new Database(path, { readonly: true });
    expect(check.prepare("select id, nickname from users").all()).toEqual([{ id: "u1", nickname: "测试昵称" }]);
    check.close();
  });

  it("在骨架阶段建出的旧库（只有空库、开了 WAL）上正常执行", () => {
    const path = tempDbPath();
    const legacy = openDatabase(path);
    legacy.close();
    const handle = openDatabase(path);
    runMigrations(handle.db);
    handle.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);
  });

  it("约束生效：用量不能超过上限", () => {
    const handle = openDatabase(":memory:");
    runMigrations(handle.db);
    const sqlite = (handle.db as unknown as { $client: Database.Database }).$client;
    expect(() =>
      sqlite
        .prepare(
          "insert into group_codes (id, code_hash, max_uses, used_count, expires_at, created_at) values (?,?,?,?,?,?)",
        )
        .run("g1", "h", 1, 2, 0, 0),
    ).toThrow(/CHECK/);
    handle.close();
  });
});

/** 只含前几个迁移的迁移目录，用来造出某张卡上线前的旧库。 */
function migrationsUpTo(lastTag: string): string {
  const dir = mkdtempSync(join(tmpdir(), "fey-migrate-old-"));
  dirs.push(dir);
  cpSync(defaultMigrationsFolder(), dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: Array<{ tag: string }> };
  const last = journal.entries.findIndex((entry) => entry.tag === lastTag);
  if (last === -1) throw new Error(`没有迁移 ${lastTag}`);
  journal.entries = journal.entries.slice(0, last + 1);
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

/** 只含第一个迁移（FEY-C-8 账号与邀请）的迁移目录，用来造出群聊上线前的旧库。 */
const accountOnlyMigrations = () => migrationsUpTo("0000_account_invites");

describe("群聊和照片的迁移", () => {
  it("在已有 C-8 账号、群、邀请数据的库上升级，原有数据不动，新表可用", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, accountOnlyMigrations());
    old.close();
    expect(tableNames(path)).toEqual([
      "__drizzle_migrations",
      "group_codes",
      "groups",
      "invites",
      "memberships",
      "sessions",
      "transfer_codes",
      "users",
    ]);

    const seed = new Database(path);
    seed
      .prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1)")
      .run();
    seed.prepare("insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1)").run();
    seed.prepare("insert into memberships (group_id, user_id, joined_at) values ('g1','u1',1)").run();
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(check.prepare("select id, nickname from users").all()).toEqual([{ id: "u1", nickname: "测试甲" }]);
    expect(check.prepare("select group_id, user_id from memberships").all()).toEqual([
      { group_id: "g1", user_id: "u1" },
    ]);
    check
      .prepare(
        "insert into messages (id, group_id, author_id, kind, text, created_at) values ('m1','g1','u1','text','你好',2)",
      )
      .run();
    expect(check.prepare("select count(*) as n from messages").get()).toEqual({ n: 1 });
    check.close();
  });
});

describe("群聊和照片表的约束", () => {
  it("文字消息必须有正文、照片消息必须有照片；回复必须同时记 parent 和 root", () => {
    const handle = openDatabase(":memory:");
    runMigrations(handle.db);
    const sqlite = (handle.db as unknown as { $client: Database.Database }).$client;
    sqlite.prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h',0)").run();
    sqlite.prepare("insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',0)").run();
    const insertMessage = sqlite.prepare(
      "insert into messages (id, group_id, author_id, kind, text, photo_id, created_at) values (?,?,?,?,?,?,0)",
    );
    expect(() => insertMessage.run("m1", "g", "u", "text", null, null)).toThrow(/CHECK/);
    expect(() => insertMessage.run("m2", "g", "u", "photo", null, null)).toThrow(/CHECK/);
    expect(() => insertMessage.run("m3", "g", "u", "video", "x", null)).toThrow(/CHECK/);
    sqlite
      .prepare(
        "insert into photos (id, group_id, author_id, width, height, thumb_width, thumb_height, created_at) values ('p','g','u',1,1,1,1,0)",
      )
      .run();
    sqlite
      .prepare("insert into photo_comments (id, photo_id, author_id, text, created_at) values ('c1','p','u','评',0)")
      .run();
    expect(() =>
      sqlite
        .prepare(
          "insert into photo_comments (id, photo_id, author_id, parent_id, text, created_at) values ('c2','p','u','c1','回',0)",
        )
        .run(),
    ).toThrow(/CHECK/);
    handle.close();
  });
});

describe("表情回应、暗号和通知的迁移", () => {
  it("在已有 C-17 群聊和照片数据的库上升级，原有数据不动，新表可用", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0001_chat_photos"));
    old.close();
    expect(tableNames(path)).not.toContain("reactions");

    const seed = new Database(path);
    seed.prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h',1)").run();
    seed.prepare("insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',1)").run();
    seed.prepare("insert into memberships (group_id, user_id, joined_at) values ('g','u',1)").run();
    seed
      .prepare(
        "insert into messages (id, group_id, author_id, kind, text, created_at) values ('m','g','u','text','十点吃面',2)",
      )
      .run();
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(check.prepare("select id, text from messages").all()).toEqual([{ id: "m", text: "十点吃面" }]);
    check
      .prepare(
        "insert into reactions (id, group_id, target_type, target_id, user_id, emoji, created_at) values ('r','g','message','m','u','🔥',3)",
      )
      .run();
    expect(check.prepare("select count(*) as n from reactions").get()).toEqual({ n: 1 });
    check.close();
  });

  it("同一个人同一种表情只能有一条有效回应，撤回后可以再点；暗号表情在群里不重复", () => {
    const handle = openDatabase(":memory:");
    runMigrations(handle.db);
    const sqlite = (handle.db as unknown as { $client: Database.Database }).$client;
    sqlite.prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h',0)").run();
    sqlite.prepare("insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',0)").run();
    const react = sqlite.prepare(
      "insert into reactions (id, group_id, target_type, target_id, user_id, emoji, created_at, withdrawn_at) values (?,'g',?,'t','u','🔥',0,?)",
    );
    react.run("r1", "message", null);
    expect(() => react.run("r2", "message", null)).toThrow(/UNIQUE/);
    expect(() => react.run("r3", "video", null)).toThrow(/CHECK/);
    sqlite.prepare("update reactions set withdrawn_at = 1 where id = 'r1'").run();
    expect(() => react.run("r4", "message", null)).not.toThrow();

    const codeword = sqlite.prepare(
      "insert into codewords (id, group_id, emoji, meaning, current_version_id, created_by, created_at, updated_by, updated_at, deleted_at) values (?,'g','🥢','算我一个','v','u',0,'u',0,?)",
    );
    codeword.run("c1", null);
    expect(() => codeword.run("c2", null)).toThrow(/UNIQUE/);
    expect(() => codeword.run("c3", 1)).not.toThrow();
    handle.close();
  });
});
