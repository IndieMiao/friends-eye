import {
  type AuthorRef,
  NOTIFICATION_EXCERPT_LENGTH,
  type NotificationItem,
  type NotificationListResponse,
  type ReactionTarget,
} from "@friends-eye/shared";
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, ne, not, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import {
  groups,
  memberships,
  messages,
  notifications,
  photoComments,
  photos,
  reactionClosures,
  reactions,
  users,
} from "../db/schema.js";
import type { Q } from "./accounts.js";
import { invalidInput } from "./errors.js";
import { blockedAmong, blockedBetweenSql, isBlockedBetween } from "./privacy.js";
import { isActiveReaction, reactionRowid } from "./reaction-summary.js";
import { randomId } from "./secrets.js";
import { canSeeGroupContent } from "./visibility.js";

const notificationRowid = sql<number>`${notifications}.rowid`;

/** 触发通知的那条内容：在哪个群、谁做的、哪条内容。 */
export interface NotifySource {
  groupId: string;
  actorId: string;
  target: ReactionTarget;
}

function insertNotification(
  tx: Q,
  source: NotifySource,
  recipientId: string,
  kind: "reactions" | "reply" | "mention",
  now: Date,
): void {
  tx.insert(notifications)
    .values({
      id: randomId(),
      recipientId,
      groupId: source.groupId,
      kind,
      targetType: source.target.type,
      targetId: source.target.id,
      actorId: source.actorId,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

/**
 * 有人评论了我的照片、回复了我的评论：单独一条，不合并。自己回自己、两人之间有屏蔽都不通知。返回收到通知的人。
 */
export function notifyReply(tx: Q, source: NotifySource, recipientId: string, now: Date): Set<string> {
  if (recipientId === source.actorId || isBlockedBetween(tx, recipientId, source.actorId)) return new Set();
  insertNotification(tx, source, recipientId, "reply", now);
  return new Set([recipientId]);
}

/**
 * 消息或评论里提到的人各收到一条提及通知，不合并。只通知现在还在这个群、看得到这条内容的人
 * （visibleFrom 是内容的可见时间：消息是发出时间，评论跟着照片走，是照片的发出时间）；
 * 提到自己、重复提到、已经因为回复收到通知的人（skip）、和提到他的人之间有屏蔽的不再发。
 */
export function notifyMentions(
  tx: Q,
  source: NotifySource,
  mentions: string[] | undefined,
  now: Date,
  options: { visibleFrom: Date; skip?: Set<string> },
): void {
  const skip = options.skip ?? new Set<string>();
  const candidates = [...new Set(mentions ?? [])].filter((id) => id !== source.actorId && !skip.has(id));
  // 和提到他的人之间有屏蔽的不通知（FEY-C-23）。
  const blocked = blockedAmong(tx, source.actorId, candidates);
  const wanted = candidates.filter((id) => !blocked.has(id));
  if (wanted.length === 0) return;
  const members = tx
    .select({ userId: memberships.userId, joinedAt: memberships.joinedAt })
    .from(memberships)
    .where(and(eq(memberships.groupId, source.groupId), inArray(memberships.userId, wanted)))
    .all();
  const canSee = new Set(
    members.filter((m) => canSeeGroupContent(m.joinedAt, options.visibleFrom)).map((m) => m.userId),
  );
  for (const id of wanted) if (canSee.has(id)) insertNotification(tx, source, id, "mention", now);
}

function unreadReactionNotification(tx: Q, recipientId: string, target: ReactionTarget) {
  return tx
    .select({ id: notifications.id, createdAt: notifications.createdAt })
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientId, recipientId),
        eq(notifications.kind, "reactions"),
        eq(notifications.targetType, target.type),
        eq(notifications.targetId, target.id),
        isNull(notifications.readAt),
      ),
    )
    .get();
}

/**
 * 有人回应了我的内容：同一条内容在我读之前只有一条通知，新回应合并进去（更新时间和最近的人）。
 * 读过之后再有回应另起一条。给自己的内容点表情、两人之间有屏蔽都不通知。
 */
export function notifyReaction(tx: Q, source: NotifySource, recipientId: string, now: Date): void {
  if (recipientId === source.actorId || isBlockedBetween(tx, recipientId, source.actorId)) return;
  const existing = unreadReactionNotification(tx, recipientId, source.target);
  if (existing) {
    tx.update(notifications)
      .set({ updatedAt: now, actorId: source.actorId })
      .where(eq(notifications.id, existing.id))
      .run();
    return;
  }
  insertNotification(tx, source, recipientId, "reactions", now);
}

/** 回应被撤回、被移除后，未读的回应通知里如果一个回应都不剩了，就删掉这条通知。 */
export function pruneReactionNotification(tx: Q, recipientId: string, target: ReactionTarget): void {
  const existing = unreadReactionNotification(tx, recipientId, target);
  if (!existing) return;
  const left = tx
    .select({ n: count() })
    .from(reactions)
    .where(
      and(
        eq(reactions.targetType, target.type),
        eq(reactions.targetId, target.id),
        isActiveReaction,
        ne(reactions.userId, recipientId),
        gte(reactions.createdAt, existing.createdAt),
      ),
    )
    .get();
  if ((left?.n ?? 0) === 0) tx.delete(notifications).where(eq(notifications.id, existing.id)).run();
}

/** 作者关闭了这条内容的回应：未读的回应通知也不要了。 */
export function dropReactionNotification(tx: Q, recipientId: string, target: ReactionTarget): void {
  const existing = unreadReactionNotification(tx, recipientId, target);
  if (existing) tx.delete(notifications).where(eq(notifications.id, existing.id)).run();
}

function excerptOf(text: string | null): string | null {
  if (text === null) return null;
  const chars = [...text];
  return chars.length <= NOTIFICATION_EXCERPT_LENGTH
    ? text
    : `${chars.slice(0, NOTIFICATION_EXCERPT_LENGTH).join("")}…`;
}

interface TargetContent {
  photoId: string | null;
  text: string | null;
  /** 从什么时候起入群的人看得到它（评论跟着照片走）。 */
  visibleFrom: Date;
}

/** 通知指向的内容现在的样子；内容没了或撤回了（照片撤回就是照片消息撤回）返回 null，这条通知就不显示。 */
function targetContent(q: Q, target: ReactionTarget): TargetContent | null {
  if (target.type === "photo") {
    const row = q
      .select({ caption: photos.caption, createdAt: photos.createdAt })
      .from(photos)
      .innerJoin(messages, eq(messages.photoId, photos.id))
      .where(and(eq(photos.id, target.id), isNull(messages.withdrawnAt)))
      .get();
    return row ? { photoId: target.id, text: row.caption, visibleFrom: row.createdAt } : null;
  }
  if (target.type === "message") {
    const row = q
      .select({ text: messages.text, createdAt: messages.createdAt })
      .from(messages)
      .where(and(eq(messages.id, target.id), isNull(messages.withdrawnAt)))
      .get();
    return row ? { photoId: null, text: row.text, visibleFrom: row.createdAt } : null;
  }
  const row = q
    .select({ photoId: photoComments.photoId, text: photoComments.text, photoCreatedAt: photos.createdAt })
    .from(photoComments)
    .innerJoin(photos, eq(photos.id, photoComments.photoId))
    .innerJoin(messages, eq(messages.photoId, photos.id))
    .where(and(eq(photoComments.id, target.id), isNull(photoComments.withdrawnAt), isNull(messages.withdrawnAt)))
    .get();
  return row ? { photoId: row.photoId, text: row.text, visibleFrom: row.photoCreatedAt } : null;
}

function isClosed(q: Q, target: ReactionTarget): boolean {
  return (
    q
      .select({ one: sql<number>`1` })
      .from(reactionClosures)
      .where(and(eq(reactionClosures.targetType, target.type), eq(reactionClosures.targetId, target.id)))
      .get() !== undefined
  );
}

/**
 * 一条回应通知覆盖的那段时间里（从建通知起，到读掉之前），别人点的、还挂着的回应：
 * 回应的人最近的在前，表情按出现先后。
 */
function reactionsInWindow(
  q: Q,
  recipientId: string,
  target: ReactionTarget,
  window: { from: Date; to: Date | null },
): { actors: AuthorRef[]; emojis: string[] } {
  const conditions: SQL[] = [
    eq(reactions.targetType, target.type),
    eq(reactions.targetId, target.id),
    ne(reactions.userId, recipientId),
    gte(reactions.createdAt, window.from),
    // 屏蔽之前已经点下的回应也不再算进通知。
    not(blockedBetweenSql(reactions.userId, recipientId)),
  ];
  if (isActiveReaction) conditions.push(isActiveReaction);
  // 读掉的那一刻点的算下一条通知的，两条不重复。
  if (window.to !== null) conditions.push(lt(reactions.createdAt, window.to));
  const rows = q
    .select({ userId: users.id, nickname: users.nickname, emoji: reactions.emoji })
    .from(reactions)
    .innerJoin(users, eq(users.id, reactions.userId))
    .where(and(...conditions))
    .orderBy(asc(reactions.createdAt), asc(reactionRowid))
    .all();
  const emojis = [...new Set(rows.map((row) => row.emoji))];
  const actors = new Map<string, AuthorRef>();
  for (const row of rows.reverse()) {
    if (!actors.has(row.userId)) actors.set(row.userId, { id: row.userId, nickname: row.nickname });
  }
  return { actors: [...actors.values()], emojis };
}

const notificationColumns = {
  id: notifications.id,
  kind: notifications.kind,
  groupId: notifications.groupId,
  groupName: groups.name,
  targetType: notifications.targetType,
  targetId: notifications.targetId,
  actorId: notifications.actorId,
  actorNickname: users.nickname,
  createdAt: notifications.createdAt,
  updatedAt: notifications.updatedAt,
  readAt: notifications.readAt,
  joinedAt: memberships.joinedAt,
  rowid: notificationRowid,
};

/** 只看我现在还在的群里的通知。 */
function myNotifications(q: Q) {
  return q
    .select(notificationColumns)
    .from(notifications)
    .innerJoin(
      memberships,
      and(eq(memberships.groupId, notifications.groupId), eq(memberships.userId, notifications.recipientId)),
    )
    .innerJoin(groups, eq(groups.id, notifications.groupId))
    .innerJoin(users, eq(users.id, notifications.actorId));
}

type NotificationRow = Awaited<ReturnType<ReturnType<typeof myNotifications>["all"]>>[number];

function toNotificationItem(q: Q, userId: string, row: NotificationRow): NotificationItem | null {
  const target: ReactionTarget = { type: row.targetType, id: row.targetId };
  const content = targetContent(q, target);
  if (!content || !canSeeGroupContent(row.joinedAt, content.visibleFrom)) return null;
  let actors: AuthorRef[] = [{ id: row.actorId, nickname: row.actorNickname }];
  let emojis: string[] = [];
  // 屏蔽之前收到的回复、提及，屏蔽之后不再显示。
  if (row.kind !== "reactions" && isBlockedBetween(q, userId, row.actorId)) return null;
  if (row.kind === "reactions") {
    if (isClosed(q, target)) return null;
    ({ actors, emojis } = reactionsInWindow(q, userId, target, { from: row.createdAt, to: row.readAt }));
    // 这段时间里的回应都撤回了。
    if (actors.length === 0) return null;
  }
  return {
    id: row.id,
    kind: row.kind,
    group: { id: row.groupId, name: row.groupName },
    target,
    photoId: content.photoId,
    excerpt: excerptOf(content.text),
    actors,
    actorCount: actors.length,
    emojis,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    read: row.readAt !== null,
  };
}

/**
 * 未读数：和列表一样只算显示得出来的（内容还在、看得到、回应没全撤回）。
 * 未读的通知读掉就没了，数量不会大。
 */
export function unreadNotificationCount(q: Q, userId: string): number {
  const rows = myNotifications(q)
    .where(and(eq(notifications.recipientId, userId), isNull(notifications.readAt)))
    .all();
  return rows.filter((row) => toNotificationItem(q, userId, row) !== null).length;
}

/** 翻页游标：最后看过的那条的更新时间和写入顺序，那条之后被合并、删掉都不影响往下翻。 */
const CURSOR_PATTERN = /^(\d{1,15})\.(\d{1,15})$/;

function cursorOf(row: NotificationRow): string {
  return `${row.updatedAt.getTime()}.${row.rowid}`;
}

function olderThan(cursor: string): SQL {
  const match = CURSOR_PATTERN.exec(cursor);
  if (!match) throw invalidInput("翻页位置不对");
  const updatedAt = new Date(Number(match[1]));
  const rowid = Number(match[2]);
  return or(
    lt(notifications.updatedAt, updatedAt),
    and(eq(notifications.updatedAt, updatedAt), sql`${notificationRowid} < ${rowid}`),
  ) as SQL;
}

/**
 * 我的通知，按最近一次更新从新到旧。before 带上一页返回的 nextCursor 往前翻。
 * 显示不出来的（回应全撤回了、关了回应、内容没了）跳过，接着往下取，直到凑满一页。
 */
export function listNotifications(
  db: Db,
  userId: string,
  query: { before?: string | undefined; limit: number },
): NotificationListResponse {
  const items: NotificationItem[] = [];
  let cursor = query.before;
  let last: NotificationRow | undefined;
  let hasMore = false;
  for (;;) {
    const conditions: SQL[] = [eq(notifications.recipientId, userId)];
    if (cursor !== undefined) conditions.push(olderThan(cursor));
    const rows = myNotifications(db)
      .where(and(...conditions))
      .orderBy(desc(notifications.updatedAt), desc(notificationRowid))
      .limit(query.limit)
      .all();
    for (const row of rows) {
      if (items.length === query.limit) {
        hasMore = true;
        break;
      }
      last = row;
      const item = toNotificationItem(db, userId, row);
      if (item) items.push(item);
    }
    if (hasMore || rows.length < query.limit || last === undefined) break;
    cursor = cursorOf(last);
  }
  return {
    notifications: items,
    unreadCount: unreadNotificationCount(db, userId),
    hasMore,
    nextCursor: hasMore && last ? cursorOf(last) : null,
  };
}

/** 标为已读：带 ids 只标这几条（不是我的忽略），不带就全部。返回剩下的未读数。 */
export function markNotificationsRead(db: Db, userId: string, ids: string[] | undefined, now: Date): number {
  const conditions: SQL[] = [eq(notifications.recipientId, userId), isNull(notifications.readAt)];
  if (ids !== undefined) conditions.push(inArray(notifications.id, ids));
  db.update(notifications)
    .set({ readAt: now })
    .where(and(...conditions))
    .run();
  return unreadNotificationCount(db, userId);
}
