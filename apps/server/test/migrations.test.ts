import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/index.js";
import { defaultMigrationsFolder, runMigrations } from "../src/db/migrate.js";
import { fallbackScript } from "../src/domain/game-script.js";
import { getGameSnapshot } from "../src/domain/games.js";
import { listTimeline } from "../src/domain/timeline.js";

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
  "ai_model_calls",
  "codeword_versions",
  "codewords",
  "earlier_entry_shares",
  "entry_closures",
  "entry_refusals",
  "game_answer_reactions",
  "game_answer_reports",
  "game_answers",
  "game_events",
  "game_reports",
  "game_rounds",
  "game_scenarios",
  "game_seats",
  "games",
  "gesture_settings",
  "group_codes",
  "group_pulls",
  "groups",
  "invites",
  "memberships",
  "messages",
  "notifications",
  "password_reset_codes",
  "photo_comments",
  "photo_images",
  "photos",
  "profile_entries",
  "reaction_closures",
  "reaction_removals",
  "reactions",
  "reports",
  "scenario_batches",
  "scenario_rejections",
  "scenario_reports",
  "sessions",
  "super_reaction_views",
  "super_reactions",
  "transfer_codes",
  "user_blocks",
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

/** 只含到 lastTag 为止的迁移目录，用来造出后面功能上线前的旧库。 */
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

describe("朋友投稿的迁移", () => {
  it("在已有 C-17 群聊、照片、评论数据的库上升级，原有数据不动，原内容默认没撤回，投稿表可用", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0001_chat_photos"));
    old.close();
    expect(tableNames(path)).not.toContain("profile_entries");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1), ('u2','测试乙','h2',1);
      insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1);
      insert into memberships (group_id, user_id, joined_at) values ('g1','u1',1), ('g1','u2',1);
      insert into photos (id, group_id, author_id, width, height, thumb_width, thumb_height, created_at)
        values ('p1','g1','u2',4,3,4,3,2);
      insert into messages (id, group_id, author_id, kind, text, created_at) values ('m1','g1','u1','text','你好',2);
      insert into messages (id, group_id, author_id, kind, photo_id, created_at) values ('m2','g1','u2','photo','p1',2);
      insert into photo_comments (id, photo_id, author_id, text, created_at) values ('c1','p1','u1','好看',3);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(check.prepare("select id, text, withdrawn_at from messages order by id").all()).toEqual([
      { id: "m1", text: "你好", withdrawn_at: null },
      { id: "m2", text: null, withdrawn_at: null },
    ]);
    expect(check.prepare("select id, text, withdrawn_at from photo_comments").all()).toEqual([
      { id: "c1", text: "好看", withdrawn_at: null },
    ]);
    check
      .prepare(
        "insert into profile_entries (id, group_id, author_id, recipient_id, kind, source_comment_id, status, created_at) values ('e1','g1','u1','u2','quote','c1','pending',4)",
      )
      .run();
    expect(check.prepare("select count(*) as n from profile_entries").get()).toEqual({ n: 1 });
    check.close();
  });
});

describe("朋友投稿表的约束", () => {
  it("不能写给自己；直接写的必须有文字、不带原内容；送来的只能指向一条原内容、不另存文字", () => {
    const handle = openDatabase(":memory:");
    runMigrations(handle.db);
    const sqlite = (handle.db as unknown as { $client: Database.Database }).$client;
    sqlite.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('a','阿哲','h1',0), ('b','小满','h2',0);
      insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','a',0);
      insert into messages (id, group_id, author_id, kind, text, created_at) values ('m','g','a','text','原话',0);
      insert into photos (id, group_id, author_id, width, height, thumb_width, thumb_height, created_at) values ('p','g','a',1,1,1,1,0);
      insert into photo_comments (id, photo_id, author_id, text, created_at) values ('c','p','a','评论',0);
    `);
    const insert = sqlite.prepare(
      "insert into profile_entries (id, group_id, author_id, recipient_id, kind, text, source_message_id, source_comment_id, source_photo_id, status, created_at) values (?,?,?,?,?,?,?,?,?,'pending',0)",
    );
    expect(() => insert.run("e1", "g", "a", "a", "story", "夸自己", null, null, null)).toThrow(/CHECK/);
    expect(() => insert.run("e2", "g", "a", "b", "story", null, null, null, null)).toThrow(/CHECK/);
    expect(() => insert.run("e3", "g", "a", "b", "story", "写的", "m", null, null)).toThrow(/CHECK/);
    expect(() => insert.run("e4", "g", "a", "b", "quote", "改写的原话", "m", null, null)).toThrow(/CHECK/);
    expect(() => insert.run("e5", "g", "a", "b", "quote", null, "m", "c", null)).toThrow(/CHECK/);
    expect(() => insert.run("e6", "g", "a", "b", "quote", null, null, null, "p")).toThrow(/CHECK/);
    expect(() => insert.run("e7", "g", "a", "b", "photo", null, null, "c", "p")).toThrow(/CHECK/);
    expect(() =>
      sqlite
        .prepare(
          "insert into profile_entries (id, group_id, author_id, recipient_id, kind, text, status, created_at) values ('e8','g','a','b','story','写的','published',0)",
        )
        .run(),
    ).toThrow(/CHECK/);
    insert.run("ok1", "g", "a", "b", "story", "写的", null, null, null);
    insert.run("ok2", "g", "a", "b", "quote", null, "m", null, null);
    insert.run("ok3", "g", "a", "b", "quote", null, null, "c", null);
    insert.run("ok4", "g", "a", "b", "photo", null, null, null, "p");
    handle.close();
  });
});

describe("表情回应、暗号和通知的迁移", () => {
  it("在已到朋友投稿（C-21）的库上升级，原有数据不动，新表可用", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0002_profile_entries"));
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

describe("隐私、屏蔽、举报与撤回的迁移", () => {
  it("在已到表情回应（C-19）、有群聊和投稿数据的库上升级，原有数据不动、默认没撤回，新表可用", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0003_reactions_codewords"));
    old.close();
    expect(tableNames(path)).not.toContain("reports");

    const seed = new Database(path);
    seed.prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h1',1)").run();
    seed.prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('v','小满','h2',1)").run();
    seed.prepare("insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',1)").run();
    seed.prepare("insert into memberships (group_id, user_id, joined_at) values ('g','u',1), ('g','v',1)").run();
    seed
      .prepare(
        "insert into messages (id, group_id, author_id, kind, text, created_at, withdrawn_at) values ('m','g','u','text','十点吃面',2,null), ('m2','g','u','text','旧的撤回',3,4)",
      )
      .run();
    seed
      .prepare(
        "insert into photos (id, group_id, author_id, width, height, thumb_width, thumb_height, created_at) values ('p','g','u',1,1,1,1,5)",
      )
      .run();
    seed
      .prepare("insert into photo_comments (id, photo_id, author_id, text, created_at) values ('c','p','v','好吃',6)")
      .run();
    seed
      .prepare(
        "insert into profile_entries (id, group_id, author_id, recipient_id, kind, source_message_id, status, created_at) values ('e','g','u','v','quote','m','accepted',7)",
      )
      .run();
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(
      check.prepare("select id, text, withdrawn_at, withdrawn_by, withdraw_reason from messages order by id").all(),
    ).toEqual([
      { id: "m", text: "十点吃面", withdrawn_at: null, withdrawn_by: null, withdraw_reason: null },
      { id: "m2", text: "旧的撤回", withdrawn_at: 4, withdrawn_by: null, withdraw_reason: null },
    ]);
    expect(check.prepare("select id, withdrawn_by, withdraw_reason from photo_comments").all()).toEqual([
      { id: "c", withdrawn_by: null, withdraw_reason: null },
    ]);
    expect(check.prepare("select id, status from profile_entries").all()).toEqual([{ id: "e", status: "accepted" }]);
    check.prepare("insert into entry_closures (user_id, group_id, closed_at) values ('v','g',8)").run();
    check.prepare("insert into entry_refusals (recipient_id, author_id, created_at) values ('v','u',8)").run();
    check.prepare("insert into user_blocks (blocker_id, blocked_id, created_at) values ('v','u',8)").run();
    check
      .prepare(
        "insert into reports (id, reporter_id, group_id, target_kind, target_id, reported_user_id, reason, created_at) values ('r','v','g','message','m','u','offensive',9)",
      )
      .run();
    expect(check.prepare("select count(*) as n from reports").get()).toEqual({ n: 1 });
    check.close();
  });

  it("不能拒收、屏蔽自己；举报对象种类和原因只能是规定的几种，同一个人同一对象只记一条", () => {
    const handle = openDatabase(":memory:");
    runMigrations(handle.db);
    const sqlite = (handle.db as unknown as { $client: Database.Database }).$client;
    sqlite.prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h',0)").run();
    sqlite.prepare("insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',0)").run();
    expect(() =>
      sqlite.prepare("insert into entry_refusals (recipient_id, author_id, created_at) values ('u','u',0)").run(),
    ).toThrow(/CHECK/);
    expect(() =>
      sqlite.prepare("insert into user_blocks (blocker_id, blocked_id, created_at) values ('u','u',0)").run(),
    ).toThrow(/CHECK/);
    const report = sqlite.prepare(
      "insert into reports (id, reporter_id, group_id, target_kind, target_id, reason, created_at) values (?,'u','g',?,'t',?,0)",
    );
    expect(() => report.run("r1", "video", "offensive")).toThrow(/CHECK/);
    expect(() => report.run("r2", "photo", "boring")).toThrow(/CHECK/);
    report.run("r3", "photo", "offensive");
    expect(() => report.run("r4", "photo", "other")).toThrow(/UNIQUE/);
    expect(() => report.run("r5", "caption", "other")).not.toThrow();
    handle.close();
  });
});

describe("超级回应的迁移", () => {
  it("在已到隐私与举报（C-23）的库上升级，原有回应不动、没有超级回应标记；一条回应只能挂一个超级回应", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0004_privacy_moderation"));
    old.close();
    expect(tableNames(path)).not.toContain("super_reactions");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h',1);
      insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',1);
      insert into memberships (group_id, user_id, joined_at) values ('g','u',1);
      insert into messages (id, group_id, author_id, kind, text, created_at) values ('m','g','u','text','十点吃面',2);
      insert into reactions (id, group_id, target_type, target_id, user_id, emoji, created_at) values ('r','g','message','m','u','🔥',3);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(check.prepare("select id, emoji from reactions").all()).toEqual([{ id: "r", emoji: "🔥" }]);
    expect(check.prepare("select count(*) as n from super_reactions").get()).toEqual({ n: 0 });
    const insert = check.prepare(
      "insert into super_reactions (id, reaction_id, group_id, user_id, day, created_at) values (?,'r','g','u','2026-12-20',4)",
    );
    insert.run("s1");
    expect(() => insert.run("s2")).toThrow(/UNIQUE/);
    check.close();
  });
});

describe("通讯录邀请与拉人进群的迁移", () => {
  it("在已到超级回应（C-25）的库上升级，原有邀请记成单份链接、成员没有拉人记录；拉人表的约束生效", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0005_super_reactions"));
    old.close();
    expect(tableNames(path)).not.toContain("group_pulls");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h1',1), ('v','小满','h2',1);
      insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',1);
      insert into invites (id, group_id, inviter_id, token_hash, code_hash, max_uses, expires_at, created_at)
        values ('i','g','u','t','c',1,9,1);
      insert into memberships (group_id, user_id, joined_at) values ('g','u',1);
      insert into memberships (group_id, user_id, invite_id, joined_at) values ('g','v','i',2);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(check.prepare("select id, source from invites").all()).toEqual([{ id: "i", source: "link" }]);
    expect(check.prepare("select user_id, invite_id, pull_id from memberships order by user_id").all()).toEqual([
      { user_id: "u", invite_id: null, pull_id: null },
      { user_id: "v", invite_id: "i", pull_id: null },
    ]);
    const pull = check.prepare(
      "insert into group_pulls (id, group_id, inviter_id, invitee_id, status, delivered, created_at, expires_at) values (?,'g','u',?,?,1,1,9)",
    );
    expect(() => pull.run("p1", "u", "pending")).toThrow(/CHECK/);
    expect(() => pull.run("p2", "v", "ignored")).toThrow(/CHECK/);
    expect(() => pull.run("p3", "v", "pending")).not.toThrow();
    check.close();
  });
});

describe("新成员能看到入群前条目的迁移", () => {
  it("在已到超级回应已看记录（C-37）的库上升级，原有投稿开关不动、谁都没打开；同一个人同一个群只有一行", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0008_super_reaction_views"));
    old.close();
    expect(tableNames(path)).not.toContain("earlier_entry_shares");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h',1);
      insert into groups (id, name, created_by, created_at) values ('g','深夜食堂','u',1);
      insert into memberships (group_id, user_id, joined_at) values ('g','u',1);
      insert into entry_closures (user_id, group_id, closed_at) values ('u','g',2);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(check.prepare("select user_id, group_id from entry_closures").all()).toEqual([
      { user_id: "u", group_id: "g" },
    ]);
    expect(check.prepare("select count(*) as n from earlier_entry_shares").get()).toEqual({ n: 0 });
    const insert = check.prepare("insert into earlier_entry_shares (user_id, group_id, shared_at) values ('u','g',3)");
    insert.run();
    expect(() => insert.run()).toThrow(/UNIQUE|PRIMARY/);
    check.close();
  });
});

describe("邮箱和密码的迁移", () => {
  it("在已到 C-40 的库上升级：老账号没有邮箱和密码，恢复码算已给过；邮箱全局唯一", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0009_earlier_entry_shares"));
    old.close();

    const seed = new Database(path);
    seed.prepare("insert into users (id, nickname, recovery_code_hash, created_at) values ('u','阿哲','h',7)").run();
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();

    const check = new Database(path);
    expect(check.prepare("select id, email, password_hash, recovery_code_set_at from users").all()).toEqual([
      { id: "u", email: null, password_hash: null, recovery_code_set_at: 7 },
    ]);
    const insert = check.prepare(
      "insert into users (id, nickname, recovery_code_hash, email, created_at) values (?, '小满', ?, 'a@example.com', 8)",
    );
    insert.run("v", "h2");
    expect(() => insert.run("w", "h3")).toThrow(/UNIQUE/);
    check.close();
  });
});

describe("一批照片的迁移（FEY-C-87）", () => {
  it("在 0.3.0 的库上升级：已有的单张照片和评论不动，读出来是一批一张；批里的位置从 1 起、和所属照片一起记", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0011_group_rename_notice"));
    old.close();
    expect(tableNames(path)).not.toContain("photo_images");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1);
      insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1);
      insert into memberships (group_id, user_id, joined_at) values ('g1','u1',1);
      insert into photos (id, group_id, author_id, caption, width, height, thumb_width, thumb_height, created_at)
        values ('p1','g1','u1','老照片',4,3,4,3,2);
      insert into messages (id, group_id, author_id, kind, photo_id, created_at) values ('m1','g1','u1','photo','p1',2);
      insert into photo_comments (id, photo_id, author_id, text, created_at) values ('c1','p1','u1','好看',3);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    const { items } = listTimeline(upgraded.db, "g1", "u1", { limit: 10 }, new Date());
    expect(items).toMatchObject([
      {
        kind: "photo",
        photo: {
          id: "p1",
          caption: "老照片",
          commentCount: 1,
          images: [{ id: "p1", full: { width: 4, height: 3 }, thumb: { width: 4, height: 3 } }],
        },
      },
    ]);
    upgraded.close();

    const check = new Database(path);
    const insert = check.prepare(
      "insert into photo_images (id, group_id, uploader_id, photo_id, position, width, height, thumb_width, thumb_height, created_at) values (?,'g1','u1',?,?,1,1,1,1,4)",
    );
    insert.run("i0", null, null);
    insert.run("i1", "p1", 1);
    expect(() => insert.run("i2", "p1", null)).toThrow(/CHECK/);
    expect(() => insert.run("i3", null, 2)).toThrow(/CHECK/);
    expect(() => insert.run("i4", "p1", 0)).toThrow(/CHECK/);
    expect(() => insert.run("i5", "p1", 1)).toThrow(/UNIQUE/);
    expect(check.prepare("select count(*) as n from photo_images").get()).toEqual({ n: 2 });
    check.close();
  });
});

describe("群活动对局的迁移（FEY-C-100）", () => {
  it("在 0.3.1 的库上升级：已有消息和改群名提示照常列出；同一个群只能有一局进行中，结束了的不占名额", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0012_photo_batches"));
    old.close();
    expect(tableNames(path)).not.toContain("games");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1);
      insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1);
      insert into memberships (group_id, user_id, joined_at) values ('g1','u1',1);
      insert into messages (id, group_id, author_id, kind, text, created_at) values ('m1','g1','u1','text','你好',2);
      insert into messages (id, group_id, author_id, kind, text, notice, created_at)
        values ('m2','g1','u1','text','新群名','group_renamed',3);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    const { items } = listTimeline(upgraded.db, "g1", "u1", { limit: 10 }, new Date());
    expect(items.map((item) => item.kind)).toEqual(["text", "notice"]);
    upgraded.close();

    const check = new Database(path);
    const insert = check.prepare(
      "insert into games (id, group_id, host_id, phase, rules, created_at) values (?, 'g1', 'u1', ?, '{}', 4)",
    );
    insert.run("game1", "settled");
    insert.run("game2", "recruiting");
    expect(() => insert.run("game3", "answering")).toThrow(/UNIQUE/);
    insert.run("game4", "cancelled");
    expect(() => insert.run("game5", "paused")).toThrow(/CHECK/);
    expect(check.prepare("select count(*) as n from games").get()).toEqual({ n: 3 });
    check.close();
  });
});

describe("大模型调用记账表的迁移（FEY-C-104）", () => {
  it("在已有对局的库上升级：原有对局不动，记账表可用，结果只能是规定的几种", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0013_group_games"));
    old.close();
    expect(tableNames(path)).not.toContain("ai_model_calls");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1);
      insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1);
      insert into games (id, group_id, host_id, phase, rules, created_at) values ('game1','g1','u1','settled','{}',2);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();

    const check = new Database(path);
    expect(check.prepare("select id, phase from games").all()).toEqual([{ id: "game1", phase: "settled" }]);
    const insert = check.prepare(
      `insert into ai_model_calls (id, purpose, game_id, round_no, attempt, model, outcome, cost_micro_cny, elapsed_ms, created_at)
       values (?, 'game_judge', 'game1', 1, 1, 'deepseek-flash', ?, 100, 10, 3)`,
    );
    insert.run("c1", "ok");
    insert.run("c2", "timeout");
    expect(() => insert.run("c3", "maybe")).toThrow(/CHECK/);
    // 动态出题这类不属于对局的调用也能记（没有对局和轮次）。
    check
      .prepare(
        `insert into ai_model_calls (id, purpose, attempt, model, outcome, cost_micro_cny, elapsed_ms, created_at)
         values ('c4', 'question_gen', 1, 'deepseek-flash', 'ok', 100, 10, 3)`,
      )
      .run();
    expect(check.prepare("select count(*) as n from ai_model_calls").get()).toEqual({ n: 3 });
    check.close();
  });
});

describe("题库和 AI 动态出题的迁移（FEY-C-106）", () => {
  it("在已有模型调用记账的库上升级：原有记账不动、批次为空；题库题名唯一，来源和状态只能是规定的几种", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0014_ai_model_calls"));
    old.close();
    expect(tableNames(path)).not.toContain("game_scenarios");

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1);
      insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1);
      insert into games (id, group_id, host_id, phase, rules, created_at) values ('game1','g1','u1','settled','{}',2);
      insert into ai_model_calls (id, purpose, game_id, round_no, attempt, model, outcome, cost_micro_cny, elapsed_ms, created_at)
        values ('c1','game_judge','game1',1,1,'deepseek-flash','ok',100,10,3);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();

    const check = new Database(path);
    expect(check.prepare("select id, purpose, batch_id from ai_model_calls").all()).toEqual([
      { id: "c1", purpose: "game_judge", batch_id: null },
    ]);
    check.exec(`insert into scenario_batches (id, status, requested, started_at) values ('b1','done',5,4)`);
    expect(() =>
      check.exec(`insert into scenario_batches (id, status, requested, started_at) values ('b2','paused',5,4)`),
    ).toThrow(/CHECK/);
    check.exec(`
      insert into ai_model_calls (id, purpose, batch_id, attempt, model, outcome, cost_micro_cny, elapsed_ms, created_at)
        values ('c2','scenario_generate','b1',1,'deepseek-flash','ok',100,10,5);
    `);
    const insert = check.prepare(
      `insert into game_scenarios (id, version, source, status, title, title_key, scene, goal, rule, conditions, solutions,
         judging_points, difficulty, flavor, batch_id, created_at)
       values (?, 1, ?, ?, '题', ?, '题面', '目标', '规则', '[]', '[]', '[]', '易', '生活', null, 6)`,
    );
    insert.run("s1", "curated", "active", "k1");
    insert.run("s2", "generated", "removed", "k2");
    expect(() => insert.run("s3", "curated", "active", "k1")).toThrow(/UNIQUE/);
    expect(() => insert.run("s4", "invented", "active", "k4")).toThrow(/CHECK/);
    expect(() => insert.run("s5", "curated", "hidden", "k5")).toThrow(/CHECK/);
    const report = check.prepare(
      `insert into scenario_reports (id, scenario_id, game_id, round_no, reporter_id, created_at) values (?, 's1', 'game1', 1, 'u1', 7)`,
    );
    report.run("r1");
    expect(() => report.run("r2")).toThrow(/UNIQUE/);
    check.close();
  });
});

describe("演绎剧本和揭晓安排的迁移（FEY-C-108）", () => {
  it("在已到 FEY-C-106 的库上升级：已揭晓的答案没有剧本，读出来按判定给兜底剧本，没有演绎时间表", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0015_scenario_bank"));
    old.close();

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1);
      insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1);
      insert into memberships (group_id, user_id, joined_at) values ('g1','u1',1);
      insert into games (id, group_id, host_id, phase, round_no, rules, created_at)
        values ('game1','g1','u1','revealing',1,'{"minPlayers":2,"revealSeconds":20}',2);
      insert into game_seats (game_id, user_id, seat_no, status, joined_at) values ('game1','u1',1,'joined',2);
      insert into game_rounds (id, game_id, round_no, scenario_id, scenario_version, scenario_title, scenario_prompt, status, revealed_at)
        values ('r1','game1',1,'s1',1,'题','题面','revealed',3);
      insert into game_answers (id, round_id, user_id, request_id, status, text, verdict, reason_code, ending, score, created_at)
        values ('a1','r1','u1','q1','submitted','办法','stuck','NO_CAUSAL_PATH','门没开。',0,3);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    const snap = getGameSnapshot(upgraded.db, "g1", "game1", "u1", new Date(4));
    const round = snap.game?.rounds[0];
    expect(round?.scenario.stage).toBeNull();
    expect(round?.reveal).toBeNull();
    expect(round?.answers?.[0]?.script).toEqual(fallbackScript("stuck"));
    expect(snap.game?.rules).toMatchObject({ revealSeconds: 20, revealOpeningSeconds: 2, revealOverviewSeconds: 10 });
    upgraded.close();
  });
});

describe("答案回应、引用、举报和隐藏的迁移（FEY-C-105）", () => {
  it("在已到 FEY-C-108 的库上升级：原有答案没被隐藏、没有回应，原有战报没有笑点，原有消息不带引用", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0016_game_reveal_script"));
    old.close();

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, created_at) values ('u1','测试甲','h1',1), ('u2','测试乙','h2',1);
      insert into groups (id, name, created_by, created_at) values ('g1','测试群','u1',1);
      insert into memberships (group_id, user_id, joined_at) values ('g1','u1',1), ('g1','u2',1);
      insert into messages (id, group_id, author_id, kind, text, created_at) values ('m1','g1','u2','text','你好',1);
      insert into games (id, group_id, host_id, phase, round_no, rules, created_at, ended_at)
        values ('game1','g1','u1','settled',1,'{"minPlayers":2,"revealSeconds":20}',2,5);
      insert into game_seats (game_id, user_id, seat_no, status, joined_at) values ('game1','u1',1,'joined',2);
      insert into game_rounds (id, game_id, round_no, scenario_id, scenario_version, scenario_title, scenario_prompt, status, revealed_at)
        values ('r1','game1',1,'s1',1,'题','题面','revealed',3);
      insert into game_answers (id, round_id, user_id, request_id, status, text, verdict, reason_code, ending, score, created_at)
        values ('a1','r1','u1','q1','submitted','办法','stuck','NO_CAUSAL_PATH','门没开。',0,3);
      insert into game_reports (game_id, outcome, standings, champion_ids, created_at)
        values ('game1','all_stuck','[{"userId":"u1","seatNo":1,"score":0,"quit":false}]','[]',5);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    const snap = getGameSnapshot(upgraded.db, "g1", "game1", "u2", new Date(6));
    const answer = snap.game?.rounds[0]?.answers?.[0];
    expect(answer).toMatchObject({ hidden: false, text: "办法", ending: "门没开。" });
    expect(answer?.reactions.map((r) => r.count)).toEqual([0, 0, 0, 0]);
    expect(snap.game?.report?.highlight).toBeNull();
    expect(snap.me?.moderator).toBe(false);
    upgraded.close();

    const check = new Database(path);
    expect(check.prepare("select game_answer_id from messages where id = 'm1'").get()).toEqual({
      game_answer_id: null,
    });
    expect(check.prepare("select hidden_at, hidden_by from game_answers").get()).toEqual({
      hidden_at: null,
      hidden_by: null,
    });
    const react = check.prepare(
      "insert into game_answer_reactions (answer_id, user_id, emoji, created_at) values ('a1','u2',?,7)",
    );
    react.run("😂");
    expect(() => react.run("😂")).toThrow(/UNIQUE|PRIMARY/);
    const report = check.prepare(
      "insert into game_answer_reports (id, answer_id, part, reporter_id, group_id, created_at) values (?, 'a1', ?, 'u2', 'g1', 8)",
    );
    report.run("p1", "answer");
    expect(() => report.run("p2", "answer")).toThrow(/UNIQUE/);
    expect(() => report.run("p3", "title")).toThrow(/CHECK/);
    check.close();
  });
});

describe("重置密码验证码的迁移（FEY-C-121）", () => {
  it("在已到 FEY-C-105 的库上升级：原有账号、密码和会话不动，验证码表是空的、能写入", () => {
    const path = tempDbPath();
    const old = openDatabase(path);
    runMigrations(old.db, migrationsUpTo("0017_game_answer_social"));
    old.close();

    const seed = new Database(path);
    seed.exec(`
      insert into users (id, nickname, recovery_code_hash, email, password_hash, created_at)
        values ('u1','测试甲','h1','a@example.com','scrypt$10$8$1$salt$hash',1);
      insert into sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at) values ('s1','u1','t1',1,1,99);
    `);
    seed.close();

    const upgraded = openDatabase(path);
    expect(() => runMigrations(upgraded.db)).not.toThrow();
    upgraded.close();
    expect(tableNames(path)).toEqual(["__drizzle_migrations", ...TABLES]);

    const check = new Database(path);
    expect(check.prepare("select email, password_hash from users").get()).toEqual({
      email: "a@example.com",
      password_hash: "scrypt$10$8$1$salt$hash",
    });
    expect(check.prepare("select revoked_at from sessions").get()).toEqual({ revoked_at: null });
    expect(check.prepare("select count(*) as n from password_reset_codes").get()).toEqual({ n: 0 });
    check
      .prepare(
        "insert into password_reset_codes (id, user_id, code_hash, expires_at, created_at) values ('c1','u1','x',2,1)",
      )
      .run();
    expect(check.prepare("select failed_attempts, used_at from password_reset_codes").get()).toEqual({
      failed_attempts: 0,
      used_at: null,
    });
    expect(() =>
      check
        .prepare(
          "insert into password_reset_codes (id, user_id, code_hash, expires_at, created_at) values ('c2','nobody','x',2,1)",
        )
        .run(),
    ).toThrow(/FOREIGN KEY/);
    check.close();
  });
});
