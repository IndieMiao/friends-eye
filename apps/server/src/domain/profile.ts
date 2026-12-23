import {
  type AuthorRef,
  type GroupSummary,
  type MemberProfileResponse,
  type MyProfileResponse,
  type OwnProfileEntry,
  PROFILE_STORY_MAX_LENGTH,
  PROFILE_TAG_MAX_LENGTH,
  type ProfileEntry,
  type ProfileEntrySource,
  type ProfileInboxResponse,
  type SentEntriesResponse,
  type SentEntryStatus,
  type SentProfileEntry,
} from "@friends-eye/shared";
import { and, desc, eq, gte, inArray, isNull, not, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../db/index.js";
import { groups, memberships, messages, photoComments, photos, profileEntries, users } from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { forbidden, invalidInput } from "./errors.js";
import {
  blockedBetweenSql,
  earlierEntriesSharedSql,
  entriesClosed,
  isBlockedBetween,
  isEarlierEntriesShared,
  isEntriesClosed,
} from "./privacy.js";
import { randomId } from "./secrets.js";
import { cleanLine, cleanText } from "./text.js";
import type { Created } from "./timeline.js";
import { canSeeGroupContent, joinedAtOf, requireJoinedAt } from "./visibility.js";

type EntryStatus = (typeof profileEntries.$inferSelect)["status"];

/*
 * 朋友投稿的读取都走 entrySelect + liveEntry 这一处：
 * 原内容撤回或被删、作者或本人已不在来源群、两人之间有屏蔽时，条目在待收、私人视图、访客视图、作者的“我送出的”里一起读不到。
 */

const author = alias(users, "entry_author");
const recipient = alias(users, "entry_recipient");
const authorMembership = alias(memberships, "entry_author_membership");
const recipientMembership = alias(memberships, "entry_recipient_membership");
const sourceMessage = alias(messages, "source_message");
const sourceComment = alias(photoComments, "source_comment");
/** 照片条目的照片，或者评论所在的照片。 */
const sourcePhoto = alias(photos, "source_photo");
/** 发这张照片的那条时间线条目：照片撤回记在它上面。 */
const sourcePhotoMessage = alias(messages, "source_photo_message");

/**
 * 原内容的发布时间，决定谁能看到这条：直接写的按送出时间；消息按消息时间；
 * 照片和照片下的评论都按照片时间（评论跟着照片走，FEY-C-17 visibility.ts）。
 */
const contentCreatedAt = sql<number>`coalesce(${sourcePhoto.createdAt}, ${sourceMessage.createdAt}, ${profileEntries.createdAt})`;

const entryColumns = {
  id: profileEntries.id,
  visibleFrom: contentCreatedAt,
  kind: profileEntries.kind,
  status: profileEntries.status,
  groupId: groups.id,
  groupName: groups.name,
  authorId: author.id,
  authorNickname: author.nickname,
  recipientId: recipient.id,
  recipientNickname: recipient.nickname,
  storyText: profileEntries.text,
  tag: profileEntries.tag,
  createdAt: profileEntries.createdAt,
  sourceMessageId: profileEntries.sourceMessageId,
  sourceMessageText: sourceMessage.text,
  sourceCommentId: profileEntries.sourceCommentId,
  sourceCommentText: sourceComment.text,
  sourcePhotoId: profileEntries.sourcePhotoId,
  photoCaption: sourcePhoto.caption,
  photoWidth: sourcePhoto.width,
  photoHeight: sourcePhoto.height,
  photoThumbWidth: sourcePhoto.thumbWidth,
  photoThumbHeight: sourcePhoto.thumbHeight,
};

function entrySelect(q: Q) {
  return q
    .select(entryColumns)
    .from(profileEntries)
    .innerJoin(groups, eq(groups.id, profileEntries.groupId))
    .innerJoin(author, eq(author.id, profileEntries.authorId))
    .innerJoin(recipient, eq(recipient.id, profileEntries.recipientId))
    .innerJoin(
      authorMembership,
      and(eq(authorMembership.groupId, profileEntries.groupId), eq(authorMembership.userId, profileEntries.authorId)),
    )
    .innerJoin(
      recipientMembership,
      and(
        eq(recipientMembership.groupId, profileEntries.groupId),
        eq(recipientMembership.userId, profileEntries.recipientId),
      ),
    )
    .leftJoin(sourceMessage, eq(sourceMessage.id, profileEntries.sourceMessageId))
    .leftJoin(sourceComment, eq(sourceComment.id, profileEntries.sourceCommentId))
    .leftJoin(sourcePhoto, sql`${sourcePhoto.id} = coalesce(${profileEntries.sourcePhotoId}, ${sourceComment.photoId})`)
    .leftJoin(sourcePhotoMessage, eq(sourcePhotoMessage.photoId, sourcePhoto.id));
}

type EntryRow = Awaited<ReturnType<ReturnType<typeof entrySelect>["all"]>>[number];

/**
 * 条目还在：原内容（消息、评论、照片以及评论所在的照片）都没撤回，没有原内容的列在左连接里是 null，同样成立；
 * 作者和本人之间没有屏蔽（FEY-C-23，取消屏蔽后恢复）。
 */
const liveEntry = and(
  isNull(sourceMessage.withdrawnAt),
  isNull(sourceComment.withdrawnAt),
  isNull(sourcePhotoMessage.withdrawnAt),
  not(blockedBetweenSql(profileEntries.authorId, profileEntries.recipientId)),
) as SQL;

/**
 * 访客按入群时间能看到的条目：原内容发在他入群之后；或者本人在这个群打开了“新成员能看到入群前的条目”（FEY-C-40）。
 * 只管主页条目，群聊内容仍按 visibility.ts 的入群时间。
 */
function seenSinceJoining(viewerJoinedAt: Date): SQL {
  return or(
    gte(contentCreatedAt, viewerJoinedAt.getTime()),
    earlierEntriesSharedSql(profileEntries.recipientId, profileEntries.groupId),
  ) as SQL;
}

function sourceOf(row: EntryRow): ProfileEntrySource | null {
  if (row.sourceMessageId !== null) return { kind: "message", id: row.sourceMessageId };
  if (row.sourceCommentId !== null) return { kind: "comment", id: row.sourceCommentId };
  if (row.sourcePhotoId !== null) return { kind: "photo", id: row.sourcePhotoId };
  return null;
}

/** 只带出作者本人的那条内容：直接写的文字、原消息或评论的文字、照片的配文和照片本身。 */
function toEntry(row: EntryRow): ProfileEntry {
  const group: GroupSummary = { id: row.groupId, name: row.groupName };
  const entryAuthor: AuthorRef = { id: row.authorId, nickname: row.authorNickname };
  let text: string | null;
  let photo: ProfileEntry["photo"] = null;
  if (row.kind === "story") text = row.storyText;
  else if (row.kind === "quote") text = row.sourceMessageText ?? row.sourceCommentText;
  else {
    text = row.photoCaption;
    if (row.sourcePhotoId === null) throw new Error(`照片条目 ${row.id} 缺少照片`);
    photo = {
      id: row.sourcePhotoId,
      full: { width: row.photoWidth ?? 0, height: row.photoHeight ?? 0 },
      thumb: { width: row.photoThumbWidth ?? 0, height: row.photoThumbHeight ?? 0 },
    };
  }
  return {
    id: row.id,
    kind: row.kind,
    group,
    author: entryAuthor,
    text,
    photo,
    source: sourceOf(row),
    tag: row.tag,
    createdAt: row.createdAt.toISOString(),
  };
}

function toOwnEntry(row: EntryRow): OwnProfileEntry {
  return { ...toEntry(row), hidden: row.status === "hidden" };
}

/** 作者看到的状态：不收的也显示“等对方收下”，隐藏和移除不区分。 */
const SENT_STATUS: Record<EntryStatus, SentEntryStatus> = {
  pending: "waiting",
  declined: "waiting",
  accepted: "shown",
  hidden: "not_shown",
  removed: "not_shown",
};

function toSentEntry(row: EntryRow): SentProfileEntry {
  return {
    ...toEntry(row),
    recipient: { id: row.recipientId, nickname: row.recipientNickname },
    status: SENT_STATUS[row.status],
  };
}

const newestFirst = [desc(profileEntries.createdAt), desc(sql`${profileEntries}.rowid`)];

/** 原内容的群、作者、发布时间；不存在或已撤回时为 null。 */
interface SourceFacts {
  groupId: string;
  authorId: string;
  /** 决定可见范围的时间，规则同 contentCreatedAt。 */
  visibleFrom: Date;
}

function messageSource(q: Q, id: string): SourceFacts | null {
  const row = q
    .select({
      groupId: messages.groupId,
      authorId: messages.authorId,
      kind: messages.kind,
      notice: messages.notice,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(and(eq(messages.id, id), isNull(messages.withdrawnAt)))
    .get();
  // 照片消息要按照片送（source.kind = photo），这样不会只带出一张没有说明的图；系统提示（改群名）不能送。
  if (row?.kind !== "text" || row.notice !== null) return null;
  return { groupId: row.groupId, authorId: row.authorId, visibleFrom: row.createdAt };
}

function commentSource(q: Q, id: string): SourceFacts | null {
  const row = q
    .select({ groupId: photos.groupId, authorId: photoComments.authorId, photoCreatedAt: photos.createdAt })
    .from(photoComments)
    .innerJoin(photos, eq(photos.id, photoComments.photoId))
    .innerJoin(messages, eq(messages.photoId, photos.id))
    .where(and(eq(photoComments.id, id), isNull(photoComments.withdrawnAt), isNull(messages.withdrawnAt)))
    .get();
  return row ? { groupId: row.groupId, authorId: row.authorId, visibleFrom: row.photoCreatedAt } : null;
}

function photoSource(q: Q, id: string): SourceFacts | null {
  const row = q
    .select({ groupId: photos.groupId, authorId: photos.authorId, createdAt: photos.createdAt })
    .from(photos)
    .innerJoin(messages, eq(messages.photoId, photos.id))
    .where(and(eq(photos.id, id), isNull(messages.withdrawnAt)))
    .get();
  return row ? { groupId: row.groupId, authorId: row.authorId, visibleFrom: row.createdAt } : null;
}

const SOURCE_LOOKUP = { message: messageSource, comment: commentSource, photo: photoSource } as const;

function cleanTag(tag: string | undefined): string | null {
  if (tag === undefined || tag.trim() === "") return null;
  return cleanLine(tag, "标签", PROFILE_TAG_MAX_LENGTH);
}

function getEntry(q: Q, entryId: string): EntryRow {
  const row = entrySelect(q).where(eq(profileEntries.id, entryId)).get();
  if (!row) throw new Error(`找不到主页条目 ${entryId}`);
  return row;
}

export interface SendEntryInput {
  text?: string | undefined;
  source?: ProfileEntrySource | undefined;
  tag?: string | undefined;
  clientId?: string | undefined;
}

/**
 * 写进同群朋友的主页。先私下送到对方的待收，对方收下后才出现在主页上。
 * - 只能写给同一个群里的别人，不能写给自己。
 * - 从原内容送时，原内容必须是自己在这个群里发的、还没撤回，并且对方在群里看得到它；
 *   只记原内容编号，读取时只带出这条内容本身，别人的回复和所在的照片都不带上。
 */
export function sendProfileEntry(
  db: Db,
  groupId: string,
  recipientId: string,
  user: UserRow,
  input: SendEntryInput,
  now: Date,
): Created<SentProfileEntry> {
  if ((input.text === undefined) === (input.source === undefined))
    throw invalidInput("直接写一条，或者选一条自己的内容");
  const storyText = input.text === undefined ? null : cleanText(input.text, "内容", PROFILE_STORY_MAX_LENGTH);
  const tag = cleanTag(input.tag);
  return db.transaction(
    (tx) => {
      requireJoinedAt(tx, groupId, user.id);
      const recipientJoinedAt = joinedAtOf(tx, groupId, recipientId);
      if (recipientJoinedAt === null) throw forbidden();
      if (recipientId === user.id) throw invalidInput("不能写给自己");
      // 对方关了这个群的投稿、拒收了我、两人之间有屏蔽：同一个查询、同一个结果，看不出是哪一种。
      // 放在按 clientId 认重发之前：关了就是关了，重发也一样。
      if (isEntriesClosed(tx, groupId, user.id, recipientId)) throw entriesClosed();

      if (input.clientId !== undefined) {
        const existing = tx
          .select({ id: profileEntries.id, groupId: profileEntries.groupId, recipientId: profileEntries.recipientId })
          .from(profileEntries)
          .where(and(eq(profileEntries.authorId, user.id), eq(profileEntries.clientId, input.clientId)))
          .get();
        if (existing) {
          if (existing.groupId !== groupId || existing.recipientId !== recipientId) {
            throw invalidInput("clientId 已经用过了");
          }
          return { value: toSentEntry(getEntry(tx, existing.id)), created: false };
        }
      }

      const source = input.source;
      let sourceColumns: Pick<
        typeof profileEntries.$inferInsert,
        "sourceMessageId" | "sourceCommentId" | "sourcePhotoId"
      > = {};
      if (source !== undefined) {
        const facts = SOURCE_LOOKUP[source.kind](tx, source.id);
        // 不存在、已撤回、不在这个群、不是自己发的，一律 403，不暴露别人的内容是否存在。
        if (!facts || facts.groupId !== groupId || facts.authorId !== user.id) throw forbidden();
        if (!canSeeGroupContent(recipientJoinedAt, facts.visibleFrom)) throw invalidInput("对方在群里看不到这条内容");
        sourceColumns =
          source.kind === "message"
            ? { sourceMessageId: source.id }
            : source.kind === "comment"
              ? { sourceCommentId: source.id }
              : { sourcePhotoId: source.id };
        // 同一条内容已经送给过这个人：返回之前那条，不重复送。
        const column =
          source.kind === "message"
            ? profileEntries.sourceMessageId
            : source.kind === "comment"
              ? profileEntries.sourceCommentId
              : profileEntries.sourcePhotoId;
        const duplicate = tx
          .select({ id: profileEntries.id })
          .from(profileEntries)
          .where(
            and(
              eq(profileEntries.authorId, user.id),
              eq(profileEntries.recipientId, recipientId),
              eq(column, source.id),
            ),
          )
          .get();
        if (duplicate) return { value: toSentEntry(getEntry(tx, duplicate.id)), created: false };
      }

      const id = randomId();
      tx.insert(profileEntries)
        .values({
          id,
          groupId,
          authorId: user.id,
          recipientId,
          kind: source === undefined ? "story" : source.kind === "photo" ? "photo" : "quote",
          text: storyText,
          ...sourceColumns,
          tag,
          status: "pending",
          clientId: input.clientId ?? null,
          createdAt: now,
        })
        .run();
      return { value: toSentEntry(getEntry(tx, id)), created: true };
    },
    { behavior: "immediate" },
  );
}

/** 作者自己送出的条目（原内容已撤回的不再列出）。 */
export function listSentEntries(db: Db, userId: string): SentEntriesResponse {
  const rows = entrySelect(db)
    .where(and(eq(profileEntries.authorId, userId), liveEntry))
    .orderBy(...newestFirst)
    .all();
  return { entries: rows.map(toSentEntry) };
}

/** 作者撤回自己送出的一条：直接删掉，已收下的也从主页下架。不是自己送的一律 403。 */
export function withdrawSentEntry(db: Db, userId: string, entryId: string): void {
  const result = db
    .delete(profileEntries)
    .where(and(eq(profileEntries.id, entryId), eq(profileEntries.authorId, userId)))
    .run();
  if (result.changes === 0) throw forbidden();
}

/** 本人的待收：只有本人读得到。 */
export function listInbox(db: Db, userId: string): ProfileInboxResponse {
  const rows = entrySelect(db)
    .where(and(eq(profileEntries.recipientId, userId), eq(profileEntries.status, "pending"), liveEntry))
    .orderBy(...newestFirst)
    .all();
  return { entries: rows.map(toEntry) };
}

/** 本人私人视图：各群已收下的条目（含已隐藏）和待收条数。 */
export function getMyProfile(db: Db, user: UserRow): MyProfileResponse {
  const rows = entrySelect(db)
    .where(
      and(eq(profileEntries.recipientId, user.id), inArray(profileEntries.status, ["accepted", "hidden"]), liveEntry),
    )
    .orderBy(...newestFirst)
    .all();
  const pending = entrySelect(db)
    .where(and(eq(profileEntries.recipientId, user.id), eq(profileEntries.status, "pending"), liveEntry))
    .all().length;
  return { user: { id: user.id, nickname: user.nickname }, pendingCount: pending, entries: rows.map(toOwnEntry) };
}

/** 本人对一条的决定：只能改自己收到的、原内容还在的、处在 from 状态的条目。 */
function decide(db: Db, userId: string, entryId: string, from: EntryStatus[], to: EntryStatus, now: Date): EntryRow {
  return db.transaction(
    (tx) => {
      const row = entrySelect(tx)
        .where(and(eq(profileEntries.id, entryId), eq(profileEntries.recipientId, userId), liveEntry))
        .get();
      // 不是写给自己的、不存在的、原内容已撤回的，都和没有这条一样。
      if (!row) throw forbidden();
      if (!from.includes(row.status)) throw invalidInput("这条现在不能这样操作");
      tx.update(profileEntries).set({ status: to, decidedAt: now }).where(eq(profileEntries.id, entryId)).run();
      return getEntry(tx, entryId);
    },
    { behavior: "immediate" },
  );
}

export function acceptEntry(db: Db, userId: string, entryId: string, now: Date): OwnProfileEntry {
  return toOwnEntry(decide(db, userId, entryId, ["pending"], "accepted", now));
}

/** 不收：从待收去掉。不通知作者，作者那边仍显示“等对方收下”。 */
export function declineEntry(db: Db, userId: string, entryId: string, now: Date): void {
  decide(db, userId, entryId, ["pending"], "declined", now);
}

export function hideEntry(db: Db, userId: string, entryId: string, now: Date): OwnProfileEntry {
  return toOwnEntry(decide(db, userId, entryId, ["accepted"], "hidden", now));
}

export function unhideEntry(db: Db, userId: string, entryId: string, now: Date): OwnProfileEntry {
  return toOwnEntry(decide(db, userId, entryId, ["hidden"], "accepted", now));
}

/** 移除：从主页删掉这条，不通知作者。 */
export function removeEntry(db: Db, userId: string, entryId: string, now: Date): void {
  decide(db, userId, entryId, ["accepted", "hidden"], "removed", now);
}

/**
 * 同群访客视图：请求者和本人都得是这个群的成员；只列这个群里、本人已收下且没隐藏的条目，
 * 并且原内容发在请求者入群之后（新人默认不补看入群前的内容，本人在这个群打开了“新成员能看到入群前的条目”时不限）。
 * 本人自己看就是“以这个群的成员看”的预览。
 */
export function getMemberProfile(db: Db, groupId: string, ownerId: string, viewerId: string): MemberProfileResponse {
  const viewerJoinedAt = requireJoinedAt(db, groupId, viewerId);
  const owner = db
    .select({ id: users.id, nickname: users.nickname, groupName: groups.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(groups, eq(groups.id, memberships.groupId))
    .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, ownerId)))
    .get();
  if (!owner) throw forbidden();
  // 两人之间有屏蔽：互相看不到主页（FEY-C-23）。
  if (isBlockedBetween(db, ownerId, viewerId)) throw forbidden();
  const rows = entrySelect(db)
    .where(
      and(
        eq(profileEntries.recipientId, ownerId),
        eq(profileEntries.groupId, groupId),
        eq(profileEntries.status, "accepted"),
        liveEntry,
        seenSinceJoining(viewerJoinedAt),
      ),
    )
    .orderBy(...newestFirst)
    .all();
  return {
    user: { id: owner.id, nickname: owner.nickname },
    group: { id: groupId, name: owner.groupName },
    entries: rows.map(toEntry),
  };
}

/** 举报主页上的一条时用：这条现在对 viewerId 可见时返回作者、文字和标签，否则 null。 */
export interface ReportableEntry {
  authorId: string;
  text: string | null;
  tag: string | null;
}

/**
 * 主页上的一条对 viewerId 可见：本人看得到自己的待收、已收下、已隐藏的；
 * 别的同群成员只看得到访客视图里的那些（已收下没隐藏、发在他入群之后或本人放开了入群前的、和本人之间没有屏蔽）。
 */
export function findVisibleEntry(q: Q, groupId: string, entryId: string, viewerId: string): ReportableEntry | null {
  const row = entrySelect(q)
    .where(and(eq(profileEntries.id, entryId), eq(profileEntries.groupId, groupId), liveEntry))
    .get();
  if (!row) return null;
  const found = { authorId: row.authorId, text: toEntry(row).text, tag: row.tag };
  if (row.recipientId === viewerId) return ["pending", "accepted", "hidden"].includes(row.status) ? found : null;
  if (row.status !== "accepted") return null;
  const joinedAt = joinedAtOf(q, groupId, viewerId);
  if (joinedAt === null) return null;
  if (
    !canSeeGroupContent(joinedAt, new Date(Number(row.visibleFrom))) &&
    !isEarlierEntriesShared(q, row.recipientId, groupId)
  )
    return null;
  if (isBlockedBetween(q, viewerId, row.recipientId)) return null;
  return found;
}

/**
 * 这张照片是 viewerId 在访客视图里看得到的某条照片条目的照片。本人放开了入群前的条目时，
 * 新成员靠这个读到条目里的照片文件；讨论页、评论、回应仍按入群时间（FEY-C-40）。
 */
export function isPhotoOnVisibleEntry(q: Q, groupId: string, photoId: string, viewerId: string): boolean {
  const joinedAt = joinedAtOf(q, groupId, viewerId);
  if (joinedAt === null) return false;
  const row = entrySelect(q)
    .where(
      and(
        eq(profileEntries.sourcePhotoId, photoId),
        eq(profileEntries.groupId, groupId),
        eq(profileEntries.kind, "photo"),
        eq(profileEntries.status, "accepted"),
        liveEntry,
        seenSinceJoining(joinedAt),
        not(blockedBetweenSql(profileEntries.recipientId, viewerId)),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}
