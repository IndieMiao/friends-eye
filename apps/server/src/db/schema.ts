// Drizzle 表定义；改动后运行 `pnpm --filter @friends-eye/server db:generate` 生成迁移。
// 时间都存毫秒时间戳。令牌和各种码只存 SHA-256 哈希（十六进制），不存明文。
import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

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

/**
 * 照片：文件存在本机磁盘（见 src/storage/），这里只记元数据。
 * 上传时已转正、去掉全部 EXIF/XMP（含定位），存原图和缩略图两份 JPEG。
 */
export const photos = sqliteTable(
  "photos",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    caption: text("caption"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    thumbWidth: integer("thumb_width").notNull(),
    thumbHeight: integer("thumb_height").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [index("photos_group_created_idx").on(t.groupId, t.createdAt)],
);

/** 群时间线：一个群一条，文字消息和照片按发出时间混排。照片的配文记在 photos 上。 */
export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind", { enum: ["text", "photo"] }).notNull(),
    text: text("text"),
    photoId: text("photo_id")
      .unique()
      .references(() => photos.id),
    /** 手机端生成的发送编号，重试时用来去重。 */
    clientId: text("client_id"),
    createdAt: timestamp("created_at").notNull(),
    /**
     * 作者撤回或删除的时间（撤回入口在 FEY-C-23）。照片消息撤回就是照片撤回。
     * 由它送到主页的条目在所有读取路径上一起下架（FEY-C-21）。
     */
    withdrawnAt: timestamp("withdrawn_at"),
  },
  (t) => [
    index("messages_group_created_idx").on(t.groupId, t.createdAt),
    uniqueIndex("messages_author_client_idx").on(t.authorId, t.clientId),
    check(
      "messages_kind_shape",
      sql`(${t.kind} = 'text' and ${t.text} is not null and ${t.photoId} is null) or (${t.kind} = 'photo' and ${t.text} is null and ${t.photoId} is not null)`,
    ),
  ],
);

/** 照片评论：以照片为根。直接评论 parent_id 为空；回复的 parent_id 指向被回复的评论，root_id 指向所在的那条直接评论。 */
export const photoComments = sqliteTable(
  "photo_comments",
  {
    id: text("id").primaryKey(),
    photoId: text("photo_id")
      .notNull()
      .references(() => photos.id),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    parentId: text("parent_id").references((): AnySQLiteColumn => photoComments.id),
    rootId: text("root_id").references((): AnySQLiteColumn => photoComments.id),
    text: text("text").notNull(),
    clientId: text("client_id"),
    createdAt: timestamp("created_at").notNull(),
    /** 作者撤回或删除的时间（撤回入口在 FEY-C-23）；由它送到主页的条目一起下架。 */
    withdrawnAt: timestamp("withdrawn_at"),
  },
  (t) => [
    index("photo_comments_photo_created_idx").on(t.photoId, t.createdAt),
    uniqueIndex("photo_comments_author_client_idx").on(t.authorId, t.clientId),
    check("photo_comments_reply_shape", sql`(${t.parentId} is null) = (${t.rootId} is null)`),
  ],
);

/**
 * 朋友投稿：写进某人主页的一条（FEY-C-21，构想 04 节）。
 * - 直接写的（story）自己存文字；从消息、评论、照片送来的（quote、photo）只记原内容编号，
 *   读取时取原内容本身，所以只会带出作者本人的原话，也改写不了。
 * - group_id 是投稿来源群，也是可见范围：只有这个群的成员能看到。
 * - 状态：pending 待收（只有作者和本人能读）→ accepted 收下 / declined 不收；
 *   accepted ⇄ hidden 隐藏和恢复；accepted、hidden → removed 移除。作者撤回直接删掉这一行。
 * - 原内容撤回（withdrawn_at）或被删掉、作者或本人不在这个群里时，这条在所有读取路径上都读不到。
 */
export const profileEntries = sqliteTable(
  "profile_entries",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind", { enum: ["story", "quote", "photo"] }).notNull(),
    /** 只有直接写的一条才存文字。 */
    text: text("text"),
    sourceMessageId: text("source_message_id").references(() => messages.id, { onDelete: "cascade" }),
    sourceCommentId: text("source_comment_id").references(() => photoComments.id, { onDelete: "cascade" }),
    sourcePhotoId: text("source_photo_id").references(() => photos.id, { onDelete: "cascade" }),
    tag: text("tag"),
    status: text("status", { enum: ["pending", "accepted", "hidden", "declined", "removed"] }).notNull(),
    clientId: text("client_id"),
    createdAt: timestamp("created_at").notNull(),
    /** 本人最近一次收下、不收、隐藏、恢复或移除的时间。 */
    decidedAt: timestamp("decided_at"),
  },
  (t) => [
    index("profile_entries_recipient_status_idx").on(t.recipientId, t.status),
    index("profile_entries_author_created_idx").on(t.authorId, t.createdAt),
    uniqueIndex("profile_entries_author_client_idx").on(t.authorId, t.clientId),
    check("profile_entries_not_self", sql`${t.authorId} <> ${t.recipientId}`),
    check("profile_entries_status", sql`${t.status} in ('pending', 'accepted', 'hidden', 'declined', 'removed')`),
    check(
      "profile_entries_kind_shape",
      sql`(${t.kind} = 'story' and ${t.text} is not null and ${t.sourceMessageId} is null and ${t.sourceCommentId} is null and ${t.sourcePhotoId} is null)
        or (${t.kind} = 'quote' and ${t.text} is null and ${t.sourcePhotoId} is null and ((${t.sourceMessageId} is null) <> (${t.sourceCommentId} is null)))
        or (${t.kind} = 'photo' and ${t.text} is null and ${t.sourceMessageId} is null and ${t.sourceCommentId} is null and ${t.sourcePhotoId} is not null)`,
    ),
  ],
);
