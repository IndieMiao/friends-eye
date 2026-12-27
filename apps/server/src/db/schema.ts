// Drizzle 表定义；改动后运行 `pnpm --filter @friends-eye/server db:generate` 生成迁移。
// 时间都存毫秒时间戳。令牌和各种码只存 SHA-256 哈希（十六进制），不存明文。
import type { GameRules, GameScript, GameStage } from "@friends-eye/shared";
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

/** 战报里一个人的排名快照。 */
export interface GameStandingRow {
  userId: string;
  seatNo: number;
  score: number;
  quit: boolean;
}

/**
 * 一轮演绎的安排（FEY-C-108），揭晓时排好：出场顺序（答案编号）和各段时长；开始时间就是这一轮的揭晓时间。
 * 演绎结束后总览 overviewSeconds 秒。
 */
export interface GameRevealPlanRow {
  order: string[];
  openingSeconds: number;
  turnSeconds: number;
  maxBeats: number;
  closingSeconds: number;
  overviewSeconds: number;
}

/** 账号：不存手机号；邮箱和密码是 FEY-C-59 加的，老账号可以没有。 */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  nickname: text("nickname").notNull(),
  /**
   * 当前有效恢复码的哈希；恢复码用过或重新生成后就换掉。
   * 邮箱账号注册时没有给用户恢复码，这里存的是一个谁都没见过的随机码的哈希，等于还没有恢复码。
   */
  recoveryCodeHash: text("recovery_code_hash").notNull().unique(),
  /** 最近一次把恢复码交给用户的时间；邮箱账号没生成过恢复码时为空。 */
  recoveryCodeSetAt: timestamp("recovery_code_set_at"),
  /** 小写规整后的邮箱，全局唯一；老账号没绑定时为空。 */
  email: text("email").unique(),
  /** 密码的 scrypt 哈希（带盐和参数，格式见 domain/passwords.ts）；和邮箱一起设。 */
  passwordHash: text("password_hash"),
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
    /** link 单独生成的；contacts 从通讯录挑人时一次生成的（FEY-C-31）。邀请上显示的名字只存在邀请人手机上，这里不存。 */
    source: text("source", { enum: ["link", "contacts"] })
      .notNull()
      .default("link"),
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
    /** 被哪次拉人进群拉进来的（FEY-C-31）；其它方式入群为空。 */
    pullId: text("pull_id").references((): AnySQLiteColumn => groupPulls.id),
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

/**
 * 拉人进群（FEY-C-31）：群成员从好友里挑人，对方同意才入群。
 * - 状态：pending 等回复 → accepted 同意 / declined 拒绝；拉人的人退群时没回复的记 revoked。
 * - delivered=false：发起时这个人 30 天内拒绝过这个群的邀请，或两人之间有屏蔽，这次不送到他那里。
 *   拉人的人那边和送到了一样，有效期内显示“已邀请”，看不出被拒绝。
 * - 被拉的人只看得到送到了、还在有效期、两人之间没有屏蔽、拉人的人还在群里的那些。
 */
export const groupPulls = sqliteTable(
  "group_pulls",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => users.id),
    inviteeId: text("invitee_id")
      .notNull()
      .references(() => users.id),
    status: text("status", { enum: ["pending", "accepted", "declined", "revoked"] }).notNull(),
    delivered: integer("delivered", { mode: "boolean" }).notNull(),
    createdAt: timestamp("created_at").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    /** 被拉的人同意或拒绝、拉人的人退群撤销的时间。 */
    respondedAt: timestamp("responded_at"),
  },
  (t) => [
    index("group_pulls_group_invitee_idx").on(t.groupId, t.inviteeId),
    index("group_pulls_invitee_status_idx").on(t.inviteeId, t.status),
    check("group_pulls_not_self", sql`${t.inviterId} <> ${t.inviteeId}`),
    check("group_pulls_status", sql`${t.status} in ('pending', 'accepted', 'declined', 'revoked')`),
  ],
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
 * 重置密码的邮箱验证码（FEY-C-121）。每个账号同时只有一个有效的：发新码时旧的删掉，用过或输错太多次就作废。
 * 码只有 6 位数字，code_hash 以本行编号加盐，不存明文。
 */
export const passwordResetCodes = sqliteTable(
  "password_reset_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    codeHash: text("code_hash").notNull(),
    /** 输错了几次；到上限就作废。 */
    failedAttempts: integer("failed_attempts").notNull().default(0),
    expiresAt: timestamp("expires_at").notNull(),
    /** 用过或作废的时间；为空时还能用。 */
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    index("password_reset_codes_user_idx").on(t.userId),
    index("password_reset_codes_expires_idx").on(t.expiresAt),
  ],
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

/**
 * 一批照片（FEY-C-87）里第二张起的那几张，以及先传上去、还没随一批发出的照片。文件和 photos 一样存在
 * PhotoStore 里，按这里的编号存取。
 * - 还没发出：photo_id、position 都为空；发出这一批时第一张成为 photos 的一行（编号不变，这里的记录删掉），
 *   其余几张记上 photo_id 和从 1 起的 position。过期没发的连文件一起清掉。
 * - 升级前的单张照片在这里没有记录，读出来就是一批一张。
 */
export const photoImages = sqliteTable(
  "photo_images",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    uploaderId: text("uploader_id")
      .notNull()
      .references(() => users.id),
    photoId: text("photo_id").references(() => photos.id),
    position: integer("position"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    thumbWidth: integer("thumb_width").notNull(),
    thumbHeight: integer("thumb_height").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("photo_images_photo_position_idx").on(t.photoId, t.position),
    index("photo_images_uploader_idx").on(t.uploaderId, t.photoId),
    index("photo_images_created_idx").on(t.createdAt),
    check("photo_images_batch_shape", sql`(${t.photoId} is null) = (${t.position} is null)`),
    check("photo_images_position", sql`${t.position} is null or ${t.position} >= 1`),
  ],
);

/**
 * 系统提示的种类（messages.notice）。game_invite、game_report 是群活动的邀请卡和战报（FEY-C-100），text 是对局编号；
 * 界面接上之前（FEY-C-101）不在时间线上列出。
 */
export const MESSAGE_NOTICES = ["group_renamed", "game_invite", "game_report"] as const;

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
     * 撤回的时间（FEY-C-23）。照片消息撤回就是照片撤回：照片文件删掉，照片下的评论、回应一起读不到。
     * 由它送到主页的条目在所有读取路径上一起下架（FEY-C-21）。时间线上留一条“撤回了”的占位。
     */
    withdrawnAt: timestamp("withdrawn_at"),
    /** 谁撤回的：作者本人，或者请求移除原图的被拍的人。 */
    withdrawnBy: text("withdrawn_by").references(() => users.id),
    /** author 作者撤回；subject 被拍的人请求移除原图。 */
    withdrawReason: text("withdraw_reason", { enum: ["author", "subject"] }),
    /**
     * 系统提示（FEY-C-88）：group_renamed 是“某某把群名改成了……”，作者是改名的人，text 是新群名；
     * game_invite、game_report 见 MESSAGE_NOTICES。
     * 为了不重建 messages 表（SQLite 改不了 CHECK，重建会连带删掉主页条目），提示的 kind 记成 text；
     * 读写文字消息的地方（回应、撤回、举报、写进主页）都要先排除 notice 不为空的。
     */
    notice: text("notice", { enum: MESSAGE_NOTICES }),
    /**
     * 引用到群聊的游戏答案（FEY-C-105）：只存答案编号，不存副本；读的时候按答案当时的状态给内容，
     * 原答案被隐藏后只剩占位。
     */
    gameAnswerId: text("game_answer_id").references((): AnySQLiteColumn => gameAnswers.id),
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
    /** 撤回的时间（FEY-C-23）；由它送到主页的条目、它上面的回应一起下架。 */
    withdrawnAt: timestamp("withdrawn_at"),
    withdrawnBy: text("withdrawn_by").references(() => users.id),
    /** author 作者撤回（讨论里留占位）；parent 它回复的那条被撤回，跟着下架（不留占位）。 */
    withdrawReason: text("withdraw_reason", { enum: ["author", "parent"] }),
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
 * - 原内容撤回（withdrawn_at）或被删掉、作者或本人不在这个群里、两人之间有屏蔽时，这条在所有读取路径上都读不到。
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

/**
 * 本群暗号：一个系统 Emoji 加群内短释义。这里记当前的样子；每次新建、修改都另记一版到 codeword_versions，
 * 回应记的是点的时候那一版，暗号改了历史回应仍显示原意。删除只打标记。
 */
export const codewords = sqliteTable(
  "codewords",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    emoji: text("emoji").notNull(),
    meaning: text("meaning").notNull(),
    description: text("description"),
    /** 当前那一版。两张表互相指向，这一列不加外键（否则新建时谁先写都违反约束），由同一个事务写。 */
    currentVersionId: text("current_version_id").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at").notNull(),
    updatedBy: text("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at").notNull(),
    deletedBy: text("deleted_by").references(() => users.id),
    deletedAt: timestamp("deleted_at"),
  },
  (t) => [
    index("codewords_group_idx").on(t.groupId),
    // 同一个群里，一个表情同时只能是一个暗号。
    uniqueIndex("codewords_group_emoji_active_idx").on(t.groupId, t.emoji).where(sql`${t.deletedAt} is null`),
  ],
);

/** 暗号的每一版：表情、含义、说明、谁改的。只增不改。 */
export const codewordVersions = sqliteTable(
  "codeword_versions",
  {
    id: text("id").primaryKey(),
    codewordId: text("codeword_id")
      .notNull()
      .references((): AnySQLiteColumn => codewords.id),
    emoji: text("emoji").notNull(),
    meaning: text("meaning").notNull(),
    description: text("description"),
    editedBy: text("edited_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [index("codeword_versions_codeword_idx").on(t.codewordId)],
);

const REACTION_TARGET_TYPES = ["photo", "message", "comment"] as const;

/**
 * 表情回应：挂在照片、文字消息或评论（含回复）上，各自单独计数。
 * 撤回和被作者移除都只打标记（试用数据要看撤回和移除）；同一个人同一种表情同时只有一条有效的。
 */
export const reactions = sqliteTable(
  "reactions",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    targetType: text("target_type", { enum: REACTION_TARGET_TYPES }).notNull(),
    targetId: text("target_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    emoji: text("emoji").notNull(),
    /** 点的时候这个表情是本群暗号：当时那一版。 */
    codewordVersionId: text("codeword_version_id").references(() => codewordVersions.id),
    createdAt: timestamp("created_at").notNull(),
    withdrawnAt: timestamp("withdrawn_at"),
    removedBy: text("removed_by").references(() => users.id),
    removedAt: timestamp("removed_at"),
  },
  (t) => [
    index("reactions_target_idx").on(t.targetType, t.targetId),
    index("reactions_codeword_version_idx").on(t.codewordVersionId),
    uniqueIndex("reactions_active_idx")
      .on(t.targetType, t.targetId, t.userId, t.emoji)
      .where(sql`${t.withdrawnAt} is null and ${t.removedAt} is null`),
    check("reactions_target_type", sql`${t.targetType} in ('photo', 'message', 'comment')`),
  ],
);

/**
 * 超级回应：每发一次记一行，挂在它算作的那条回应上（之前点过这个表情的，就挂在原来那条上）。
 * 回应撤回或被作者移除后标记跟着不显示，这一行仍留着，算当天用掉的次数（次数不退）。
 */
export const superReactions = sqliteTable(
  "super_reactions",
  {
    id: text("id").primaryKey(),
    reactionId: text("reaction_id")
      .notNull()
      .references(() => reactions.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    /** 发出时按次数时区算的那一天（YYYY-MM-DD）；每天的次数按它数。 */
    day: text("day").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    // 一条回应最多一个超级回应标记：重复提交不重复扣次数。
    uniqueIndex("super_reactions_reaction_idx").on(t.reactionId),
    index("super_reactions_user_day_idx").on(t.userId, t.day),
  ],
);

/**
 * 我看过的超级回应（FEY-C-37）：跟着账号存，换手机、清缓存后不再自动播。每人每条一行，重复记不重复写。
 * 每人只留最近的若干条、若干天内的（配置），记新的时顺带清掉更早的；退群时删掉我在这个群的。
 */
export const superReactionViews = sqliteTable(
  "super_reaction_views",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    superReactionId: text("super_reaction_id")
      .notNull()
      .references(() => superReactions.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    seenAt: timestamp("seen_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.superReactionId] }),
    index("super_reaction_views_user_seen_idx").on(t.userId, t.seenAt),
    index("super_reaction_views_group_user_idx").on(t.groupId, t.userId),
  ],
);

/** 作者关闭了回应的内容；重新打开时删掉这一行。 */
export const reactionClosures = sqliteTable(
  "reaction_closures",
  {
    targetType: text("target_type", { enum: REACTION_TARGET_TYPES }).notNull(),
    targetId: text("target_id").notNull(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    closedBy: text("closed_by")
      .notNull()
      .references(() => users.id),
    closedAt: timestamp("closed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.targetType, t.targetId] })],
);

/** 作者在自己内容上移除的表情：已有的都去掉，之后也不能再点。 */
export const reactionRemovals = sqliteTable(
  "reaction_removals",
  {
    targetType: text("target_type", { enum: REACTION_TARGET_TYPES }).notNull(),
    targetId: text("target_id").notNull(),
    emoji: text("emoji").notNull(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    removedBy: text("removed_by")
      .notNull()
      .references(() => users.id),
    removedAt: timestamp("removed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.targetType, t.targetId, t.emoji] })],
);

/**
 * 我在某个群的消息手势设置（FEY-C-35）：双击用的表情、新人长按提示。每人每群一行，没有这一行就是全默认。
 * 选的双击表情是本群暗号时记下暗号编号：暗号被删了就回到默认，暗号换了表情就跟着换。退群时删掉这一行。
 */
export const gestureSettings = sqliteTable(
  "gesture_settings",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    /** 选的双击表情；没选过或回到默认为空。 */
    quickEmoji: text("quick_emoji"),
    /** 选的时候这个表情是本群暗号：那个暗号。 */
    quickCodewordId: text("quick_codeword_id").references(() => codewords.id),
    /** 新人长按提示已经显示过几次，不超过配置的上限。 */
    hintShown: integer("hint_shown").notNull().default(0),
    /** 用长按回应过；之后不再提示。 */
    hintUsed: integer("hint_used", { mode: "boolean" }).notNull().default(false),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    check("gesture_settings_codeword_has_emoji", sql`${t.quickCodewordId} is null or ${t.quickEmoji} is not null`),
  ],
);

/**
 * 应用内通知。同一条内容收到的回应在未读期间合并成一条（reactions），
 * 有人评论或回复我（reply）、提到我（mention）各自一条。
 * reactions 通知的回应者和表情在读取时按 [created_at, read_at] 这段时间现算，撤回的不算。
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => users.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    kind: text("kind", { enum: ["reactions", "reply", "mention"] }).notNull(),
    targetType: text("target_type", { enum: REACTION_TARGET_TYPES }).notNull(),
    targetId: text("target_id").notNull(),
    /** 最近一个触发的人。 */
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    readAt: timestamp("read_at"),
  },
  (t) => [
    index("notifications_recipient_updated_idx").on(t.recipientId, t.updatedAt),
    // 同一条内容的回应通知，未读的只有一条，新回应合并进去。
    uniqueIndex("notifications_unread_reactions_idx")
      .on(t.recipientId, t.targetType, t.targetId)
      .where(sql`${t.kind} = 'reactions' and ${t.readAt} is null`),
    check("notifications_kind", sql`${t.kind} in ('reactions', 'reply', 'mention')`),
    check("notifications_target_type", sql`${t.targetType} in ('photo', 'message', 'comment')`),
  ],
);

/** 本人关闭了某个群的投稿：这个群的朋友不能再给他投稿（FEY-C-23）。默认开放，没有这一行就是开着。 */
export const entryClosures = sqliteTable(
  "entry_closures",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    closedAt: timestamp("closed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.groupId] })],
);

/**
 * 本人允许这个群的新成员看到自己主页上原内容发在他入群前的条目（FEY-C-40）。默认不允许，没有这一行就是关着。
 * 只放开主页条目，群聊里的消息、照片、评论、回应仍按入群时间；退群时删掉。
 */
export const earlierEntryShares = sqliteTable(
  "earlier_entry_shares",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    sharedAt: timestamp("shared_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.groupId] })],
);

/**
 * 本人拒收某人的投稿，跨群有效。对方看到的和本人关闭投稿时一样，看不出被拒收（FEY-C-3#21）。
 */
export const entryRefusals = sqliteTable(
  "entry_refusals",
  {
    recipientId: text("recipient_id")
      .notNull()
      .references(() => users.id),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.recipientId, t.authorId] }),
    check("entry_refusals_not_self", sql`${t.recipientId} <> ${t.authorId}`),
  ],
);

/**
 * 屏蔽：切断两个人之间的私人往来，不分谁屏蔽谁——互相看不到主页、两人之间的主页条目下架、
 * 不能互相投稿、互相不再收到对方触发的通知。群聊内容不受影响。取消屏蔽删掉这一行。
 */
export const userBlocks = sqliteTable(
  "user_blocks",
  {
    blockerId: text("blocker_id")
      .notNull()
      .references(() => users.id),
    blockedId: text("blocked_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    index("user_blocks_blocked_idx").on(t.blockedId),
    check("user_blocks_not_self", sql`${t.blockerId} <> ${t.blockedId}`),
  ],
);

export const REPORT_TARGET_KINDS = [
  "photo",
  "caption",
  "message",
  "comment",
  "reaction",
  "entry",
  "tag",
  "impression",
  "member",
  "group",
] as const;
export const REPORT_REASONS = ["offensive", "harassment", "unconsented_photo", "other"] as const;

/**
 * 举报：先记下来，运营者用命令导出处理（admin reports export），没有对外的读取接口；
 * 举报人只能看到自己的。target_id 是被举报的那个对象本身：照片和配文是照片编号，回应是那一次回应，
 * 标签和主页条目是条目编号，首条印象是那张邀请，成员是用户编号，群是群编号。
 * snapshot 记下举报时看到的文字，原内容之后撤回了运营者也有据可查。
 */
export const reports = sqliteTable(
  "reports",
  {
    id: text("id").primaryKey(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => users.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    targetKind: text("target_kind", { enum: REPORT_TARGET_KINDS }).notNull(),
    targetId: text("target_id").notNull(),
    /** 被举报的人：内容作者、点这个回应的人、写这条投稿的人、写印象的邀请人、被举报的成员；举报整个群时为空。 */
    reportedUserId: text("reported_user_id").references(() => users.id),
    reason: text("reason", { enum: REPORT_REASONS }).notNull(),
    note: text("note"),
    snapshot: text("snapshot"),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("reports_reporter_target_idx").on(t.reporterId, t.targetKind, t.targetId),
    index("reports_created_idx").on(t.createdAt),
    check(
      "reports_target_kind",
      sql`${t.targetKind} in ('photo', 'caption', 'message', 'comment', 'reaction', 'entry', 'tag', 'impression', 'member', 'group')`,
    ),
    check("reports_reason", sql`${t.reason} in ('offensive', 'harassment', 'unconsented_photo', 'other')`),
  ],
);

/**
 * 群活动「这关怎么过？」（FEY-C-100）的对局。同一个群同时最多一局进行中（报名中也算），由部分唯一索引兜底。
 * deadline_at 是当前阶段的截止时间，服务端按它推进（重启后照样从库里接着走）；终态为空。
 * rules 是开局时的规则快照；invite_message_id、report_message_id 是群里的邀请卡和战报两条系统消息。
 */
export const GAME_PHASES = [
  "recruiting",
  "answering",
  "judging",
  "revealing",
  "settled",
  "cancelled",
  "expired",
  "aborted",
] as const;

export const games = sqliteTable(
  "games",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    /** 发起人；报名期发起人退出时移交给下一位报名的人。 */
    hostId: text("host_id")
      .notNull()
      .references(() => users.id),
    phase: text("phase", { enum: GAME_PHASES }).notNull(),
    roundNo: integer("round_no").notNull().default(0),
    deadlineAt: timestamp("deadline_at"),
    revision: integer("revision").notNull().default(1),
    rules: text("rules", { mode: "json" }).notNull().$type<GameRules>(),
    inviteMessageId: text("invite_message_id").references(() => messages.id),
    reportMessageId: text("report_message_id").references(() => messages.id),
    createdAt: timestamp("created_at").notNull(),
    startedAt: timestamp("started_at"),
    endedAt: timestamp("ended_at"),
    /** 结束后回看到什么时候；进行中为空。 */
    expiresAt: timestamp("expires_at"),
  },
  (t) => [
    uniqueIndex("games_group_active_idx")
      .on(t.groupId)
      .where(sql`${t.phase} in ('recruiting', 'answering', 'judging', 'revealing')`),
    index("games_group_created_idx").on(t.groupId, t.createdAt),
    index("games_phase_deadline_idx").on(t.phase, t.deadlineAt),
    check(
      "games_phase",
      sql`${t.phase} in ('recruiting', 'answering', 'judging', 'revealing', 'settled', 'cancelled', 'expired', 'aborted')`,
    ),
  ],
);

/** 报名和参赛：报名期退出报名直接删掉这一行；开局后名单锁定，退出、离群只改状态。 */
export const gameSeats = sqliteTable(
  "game_seats",
  {
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    seatNo: integer("seat_no").notNull(),
    status: text("status", { enum: ["joined", "quit", "left_group"] }).notNull(),
    joinedAt: timestamp("joined_at").notNull(),
    leftAt: timestamp("left_at"),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.userId] }),
    uniqueIndex("game_seats_game_seat_idx").on(t.gameId, t.seatNo),
    check("game_seats_status", sql`${t.status} in ('joined', 'quit', 'left_group')`),
  ],
);

/**
 * 回合：开局时按轮数一次建好（pending），题目在开局时选定，轮到了才下发。
 * 题目的题名和题面按开局时存一份，题库以后改版不影响这局。
 */
export const gameRounds = sqliteTable(
  "game_rounds",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    roundNo: integer("round_no").notNull(),
    scenarioId: text("scenario_id").notNull(),
    scenarioVersion: integer("scenario_version").notNull(),
    scenarioTitle: text("scenario_title").notNull(),
    scenarioPrompt: text("scenario_prompt").notNull(),
    /** 演绎的舞台和道具，按开局时存一份（FEY-C-108）；升级前开的局为空。 */
    scenarioStage: text("scenario_stage", { mode: "json" }).$type<GameStage>(),
    status: text("status", { enum: ["pending", "answering", "judging", "revealed", "void"] }).notNull(),
    voidReason: text("void_reason", { enum: ["no_answers", "judge_offline"] }),
    startedAt: timestamp("started_at"),
    judgingStartedAt: timestamp("judging_started_at"),
    revealedAt: timestamp("revealed_at"),
    /** 演绎的安排，判定写入时排好；作废的轮次和升级前揭晓的轮次为空。 */
    revealPlan: text("reveal_plan", { mode: "json" }).$type<GameRevealPlanRow>(),
  },
  (t) => [
    uniqueIndex("game_rounds_game_round_idx").on(t.gameId, t.roundNo),
    check("game_rounds_status", sql`${t.status} in ('pending', 'answering', 'judging', 'revealed', 'void')`),
  ],
);

/**
 * 每轮每人最多一份：交卷（submitted，带原文）或跳过（skipped）。重发同一个 request_id 返回这一份，不覆盖。
 * 揭晓前只有本人读得到自己的；判定、结局和演绎剧本在揭晓时一起写入。离群时没揭晓的答案撤回（withdrawn，原文清空）。
 */
export const gameAnswers = sqliteTable(
  "game_answers",
  {
    id: text("id").primaryKey(),
    roundId: text("round_id")
      .notNull()
      .references(() => gameRounds.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    requestId: text("request_id").notNull(),
    status: text("status", { enum: ["submitted", "skipped", "withdrawn"] }).notNull(),
    text: text("text"),
    verdict: text("verdict", { enum: ["escaped", "stuck"] }),
    reasonCode: text("reason_code"),
    ending: text("ending"),
    /** 演绎剧本（FEY-C-108），和判定、结局一起在揭晓时写入；AI 给的不合格时是兜底剧本。 */
    script: text("script", { mode: "json" }).$type<GameScript>(),
    score: integer("score").notNull().default(0),
    createdAt: timestamp("created_at").notNull(),
    /** 群创建者隐藏的时间（FEY-C-105）：面板、引用、战报都只显示占位，判定和得分不动。 */
    hiddenAt: timestamp("hidden_at"),
    hiddenBy: text("hidden_by").references(() => users.id),
  },
  (t) => [
    uniqueIndex("game_answers_round_user_idx").on(t.roundId, t.userId),
    check("game_answers_status", sql`${t.status} in ('submitted', 'skipped', 'withdrawn')`),
  ],
);

/** 战报：每局最多一份（主键就是对局编号），结算任务重复触发也只有这一份。 */
export const gameReports = sqliteTable("game_reports", {
  gameId: text("game_id")
    .primaryKey()
    .references(() => games.id),
  outcome: text("outcome", { enum: ["champions", "all_stuck", "no_result", "unfinished"] }).notNull(),
  /** 结算时的排名快照：[{ userId, seatNo, score, quit }]，按分数从高到低。 */
  standings: text("standings", { mode: "json" }).notNull().$type<GameStandingRow[]>(),
  championIds: text("champion_ids", { mode: "json" }).notNull().$type<string[]>(),
  createdAt: timestamp("created_at").notNull(),
  /** 本局笑点（FEY-C-105）：结算时不同群友回应最多的答案和回应人数；没有回应时为空。之后不重排。 */
  highlightAnswerId: text("highlight_answer_id").references(() => gameAnswers.id),
  highlightReactors: integer("highlight_reactors"),
});

/**
 * 答案上的表情回应（FEY-C-105）：每人每份答案每个表情一行，撤回就删掉这一行。不影响计分，不发通知。
 * 表情只有 GAME_ANSWER_REACTIONS 那四个。
 */
export const gameAnswerReactions = sqliteTable(
  "game_answer_reactions",
  {
    answerId: text("answer_id")
      .notNull()
      .references(() => gameAnswers.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.answerId, t.userId, t.emoji] })],
);

/**
 * 对已揭晓答案的举报（FEY-C-105）：part 是答案本身还是 AI 结局，同一人对同一处只记一次。
 * snapshot 是举报时的原文，运营者用 admin reports export 一起导出。
 */
export const gameAnswerReports = sqliteTable(
  "game_answer_reports",
  {
    id: text("id").primaryKey(),
    answerId: text("answer_id")
      .notNull()
      .references(() => gameAnswers.id),
    part: text("part", { enum: ["answer", "ending"] }).notNull(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => users.id),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id),
    /** 被举报的人：答案的作者；AI 结局没有作者，为空。 */
    reportedUserId: text("reported_user_id").references(() => users.id),
    snapshot: text("snapshot"),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("game_answer_reports_reporter_idx").on(t.answerId, t.part, t.reporterId),
    index("game_answer_reports_created_idx").on(t.createdAt),
    check("game_answer_reports_part", sql`${t.part} in ('answer', 'ending')`),
  ],
);

/**
 * 对局的关键事件，供以后统计（方案 7.1 的最少埋点）。不记答案原文和昵称：
 * actor 是按对局加盐的去标识编号（同一局里同一个人相同，跨局对不上），role 是当时的身份。
 */
export const gameEvents = sqliteTable(
  "game_events",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    roundNo: integer("round_no"),
    kind: text("kind").notNull(),
    actor: text("actor"),
    role: text("role", { enum: ["host", "player", "spectator", "creator", "system"] }).notNull(),
    /** 结果码，例如过期、作废原因、判定结果。 */
    code: text("code"),
    /** 耗时（毫秒），例如判定用了多久。 */
    elapsedMs: integer("elapsed_ms"),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [index("game_events_game_idx").on(t.gameId, t.createdAt)],
);

/** 一次模型调用的结果：ok 拿到合格结果；format 格式不对；unsafe 内容不安全；refused 模型或平台拒答；timeout 超时；error 其他出错。 */
export const MODEL_CALL_OUTCOMES = ["ok", "format", "unsafe", "refused", "timeout", "error"] as const;

/**
 * 调用外部大模型的每一次请求（FEY-C-104），用来按局统计次数、用量和费用，也是每月费用上限的依据。
 * purpose 是用途：game_judge 群活动的 AI 裁判（带对局和轮次）；scenario_generate、scenario_check 是 AI 动态出题（FEY-C-106）
 * 的生成和用裁判检查自带解法（带批次），计入同一个上限。
 * 不记答案原文、结局和成员。cost_micro_cny 是调用时按官方价目估算的费用（百万分之一元）：
 * 有用量按用量算，超时、出错没拿到用量的按单次上限估（宁可多算）。
 */
export const aiModelCalls = sqliteTable(
  "ai_model_calls",
  {
    id: text("id").primaryKey(),
    purpose: text("purpose").notNull(),
    gameId: text("game_id").references(() => games.id),
    roundNo: integer("round_no"),
    /** AI 动态出题（FEY-C-106）这一批的编号；AI 裁判为空。 */
    batchId: text("batch_id").references(() => scenarioBatches.id),
    /** 同一件事的第几次尝试，1 是第一次，2 是重试。 */
    attempt: integer("attempt").notNull(),
    model: text("model").notNull(),
    outcome: text("outcome", { enum: MODEL_CALL_OUTCOMES }).notNull(),
    /** 模型接口返回的 HTTP 状态码；没连上、超时时为空。 */
    httpStatus: integer("http_status"),
    promptTokens: integer("prompt_tokens"),
    /** 输入里命中缓存的部分（按缓存价计费），其余按未命中价。 */
    cacheHitTokens: integer("cache_hit_tokens"),
    completionTokens: integer("completion_tokens"),
    costMicroCny: integer("cost_micro_cny").notNull(),
    elapsedMs: integer("elapsed_ms").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [
    index("ai_model_calls_game_idx").on(t.gameId, t.roundNo),
    index("ai_model_calls_created_idx").on(t.createdAt),
    index("ai_model_calls_batch_idx").on(t.batchId),
    check("ai_model_calls_outcome", sql`${t.outcome} in ('ok', 'format', 'unsafe', 'refused', 'timeout', 'error')`),
  ],
);

/** 题目来源：curated 是人写的题库（FEY-C-103），generated 是 AI 动态出题生成、检查通过的“新题”（FEY-C-106）。 */
export const SCENARIO_SOURCES = ["curated", "generated"] as const;

/**
 * 「这关怎么过？」的题库（FEY-C-106）。每局开局时从 status=active 的题里抽；下架（removed）的不再抽到，
 * 已经开局的那几轮按 game_rounds 里存的题名和题面照常进行。
 * title_key 是规整后的题名（去空白和标点、全角转半角、转小写），唯一，用来防止题名重复。
 */
export const gameScenarios = sqliteTable(
  "game_scenarios",
  {
    id: text("id").primaryKey(),
    version: integer("version").notNull(),
    source: text("source", { enum: SCENARIO_SOURCES }).notNull(),
    status: text("status", { enum: ["active", "removed"] }).notNull(),
    title: text("title").notNull(),
    titleKey: text("title_key").notNull(),
    /** 给玩家看的题面。 */
    scene: text("scene").notNull(),
    goal: text("goal").notNull(),
    /** 一条硬规则。 */
    rule: text("rule").notNull(),
    conditions: text("conditions", { mode: "json" }).notNull().$type<string[]>(),
    /** 至少两种可行解，只给裁判和运营者看：[{ answer, why }]。 */
    solutions: text("solutions", { mode: "json" }).notNull().$type<{ answer: string; why: string }[]>(),
    judgingPoints: text("judging_points", { mode: "json" }).notNull().$type<string[]>(),
    difficulty: text("difficulty").notNull(),
    flavor: text("flavor").notNull(),
    /** 生成它的那一批（新题才有）。 */
    batchId: text("batch_id").references(() => scenarioBatches.id),
    createdAt: timestamp("created_at").notNull(),
    removedAt: timestamp("removed_at"),
    /** report 被举报自动下架；operator 运营者下架。 */
    removedReason: text("removed_reason", { enum: ["report", "operator"] }),
  },
  (t) => [
    uniqueIndex("game_scenarios_title_key_idx").on(t.titleKey),
    index("game_scenarios_status_idx").on(t.status),
    check("game_scenarios_source", sql`${t.source} in ('curated', 'generated')`),
    check("game_scenarios_status", sql`${t.status} in ('active', 'removed')`),
  ],
);

/**
 * AI 动态出题的每一批（FEY-C-106）：running 进行中；done 做完（可能一道都没通过）；failed 生成请求失败或后端中途重启；
 * over_budget 本月模型费用到了上限，没有发请求。用量和费用按 batch_id 在 ai_model_calls 里汇总。
 */
export const scenarioBatches = sqliteTable(
  "scenario_batches",
  {
    id: text("id").primaryKey(),
    status: text("status", { enum: ["running", "done", "failed", "over_budget"] }).notNull(),
    /** 这一批要生成几道。 */
    requested: integer("requested").notNull(),
    /** 模型实际给了几道候选。 */
    received: integer("received").notNull().default(0),
    accepted: integer("accepted").notNull().default(0),
    rejected: integer("rejected").notNull().default(0),
    /** failed 时的原因（不含钥匙和模型原文）。 */
    error: text("error"),
    startedAt: timestamp("started_at").notNull(),
    finishedAt: timestamp("finished_at"),
  },
  (t) => [
    index("scenario_batches_started_idx").on(t.startedAt),
    check("scenario_batches_status", sql`${t.status} in ('running', 'done', 'failed', 'over_budget')`),
  ],
);

/** 检查没通过的候选题：不进题库，记下原因和模型给的原样内容，供运营者查看（admin scenarios rejections）。 */
export const scenarioRejections = sqliteTable(
  "scenario_rejections",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id")
      .notNull()
      .references(() => scenarioBatches.id),
    /** 候选题的题名（没有就为空）。 */
    title: text("title"),
    /** 原因码，见 scenario-generator.ts 的 RejectionReason。 */
    reason: text("reason").notNull(),
    /** 说明哪一项不行，例如哪个字段、哪种解法。 */
    detail: text("detail").notNull(),
    candidate: text("candidate", { mode: "json" }).$type<unknown>(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [index("scenario_rejections_batch_idx").on(t.batchId)],
);

/** 玩家对题目的举报（FEY-C-106）：同一人对同一道题只记一次；新题被举报到门槛就下架。 */
export const scenarioReports = sqliteTable(
  "scenario_reports",
  {
    id: text("id").primaryKey(),
    scenarioId: text("scenario_id").notNull(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    roundNo: integer("round_no").notNull(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [uniqueIndex("scenario_reports_scenario_reporter_idx").on(t.scenarioId, t.reporterId)],
);
