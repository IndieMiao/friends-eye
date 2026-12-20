// Drizzle 表定义；改动后运行 `pnpm --filter @friends-eye/server db:generate` 生成迁移。
// 时间都存毫秒时间戳。令牌和各种码只存 SHA-256 哈希（十六进制），不存明文。
import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

/** 账号：不存手机号和邮箱，只有昵称和恢复码哈希。 */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  nickname: text("nickname").notNull(),
  /** 当前有效恢复码的哈希；恢复码用过或重新生成后就换掉。 */
  recoveryCodeHash: text("recovery_code_hash").notNull().unique(),
  createdAt: timestamp("created_at").notNull(),
});

/** 运营者用命令生成的建群码。 */
export const groupCodes = sqliteTable(
  "group_codes",
  {
    id: text("id").primaryKey(),
    codeHash: text("code_hash").notNull().unique(),
    maxUses: integer("max_uses").notNull(),
    usedCount: integer("used_count").notNull().default(0),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [check("group_codes_used_le_max", sql`${t.usedCount} <= ${t.maxUses}`)],
);

export const groups = sqliteTable("groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  groupCodeId: text("group_code_id").references(() => groupCodes.id),
  createdAt: timestamp("created_at").notNull(),
});

export const invites = sqliteTable(
  "invites",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => users.id),
    /** 链接令牌的哈希；令牌本身只出现在邀请链接里。 */
    tokenHash: text("token_hash").notNull().unique(),
    /** 内测码的哈希，以令牌加盐：库泄露了也没法离线穷举内测码。 */
    codeHash: text("code_hash").notNull(),
    maxUses: integer("max_uses").notNull(),
    usedCount: integer("used_count").notNull().default(0),
    /** 连续输错内测码的次数，输对后清零。 */
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedAt: timestamp("locked_at"),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
    /** 邀请人写的一句印象；被邀请人接受之后才看得到。 */
    impression: text("impression"),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    index("invites_group_inviter_idx").on(t.groupId, t.inviterId),
    check("invites_used_le_max", sql`${t.usedCount} <= ${t.maxUses}`),
  ],
);

export const memberships = sqliteTable(
  "memberships",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    /** 凭哪张邀请进的群；建群人为空。 */
    inviteId: text("invite_id").references(() => invites.id),
    joinedAt: timestamp("joined_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index("memberships_user_idx").on(t.userId)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: timestamp("created_at").notNull(),
    lastSeenAt: timestamp("last_seen_at").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** 旧设备生成、新设备输入的一次性设备转移码。 */
export const transferCodes = sqliteTable(
  "transfer_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    codeHash: text("code_hash").notNull().unique(),
    expiresAt: timestamp("expires_at").notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [index("transfer_codes_user_idx").on(t.userId)],
);
