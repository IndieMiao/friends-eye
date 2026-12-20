import {
  type AuthorRef,
  NOTIFICATION_EXCERPT_LENGTH,
  type NotificationItem,
  type NotificationListResponse,
  type ReactionTarget,
} from "@friends-eye/shared";
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, ne, or, type SQL, sql } from "drizzle-orm";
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
import { isActiveReaction, reactionRowid } from "./reaction-summary.js";
import { randomId } from "./secrets.js";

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

/** 有人评论了我的照片、回复了我的评论：单独一条，不合并。自己回自己不通知。返回收到通知的人。 */
export function notifyReply(tx: Q, source: NotifySource, recipientId: string, now: Date): Set<string> {
  if (recipientId === source.actorId) return new Set();
  insertNotification(tx, source, recipientId, "reply", now);
  return new Set([recipientId]);
}

/**
 * 消息或评论里提到的人各收到一条提及通知，不合并。只通知现在还在这个群的人；
 * 提到自己、重复提到、已经因为回复收到通知的人（skip）不再发。
 */
export function notifyMentions(
  tx: Q,
  source: NotifySource,
  mentions: string[] | undefined,
  now: Date,
  skip: Set<string> = new Set(),
): void {
  const wanted = [...new Set(mentions ?? [])].filter((id) => id !== source.actorId && !skip.has(id));
  if (wanted.length === 0) return;
  const members = tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.groupId, source.groupId), inArray(memberships.userId, wanted)))
    .all();
  const memberIds = new Set(members.map((m) => m.userId));
  for (const id of wanted) if (memberIds.has(id)) insertNotification(tx, source, id, "mention", now);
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
 * 读过之后再有回应另起一条。给自己的内容点表情不通知。
 */
export function notifyReaction(tx: Q, source: NotifySource, recipientId: string, now: Date): void {
  if (recipientId === source.actorId) return;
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

/** 通知指向的内容现在的样子；内容没了（以后撤回、删除）返回 null，这条通知就不显示。 */
function targetContent(q: Q, target: ReactionTarget): { photoId: string | null; text: string | null } | null {
  if (target.type === "photo") {
    const row = q.select({ caption: photos.caption }).from(photos).where(eq(photos.id, target.id)).get();
    return row ? { photoId: target.id, text: row.caption } : null;
  }
  if (target.type === "message") {
    const row = q.select({ text: messages.text }).from(messages).where(eq(messages.id, target.id)).get();
    return row ? { photoId: null, text: row.text } : null;
  }
  const row = q
    .select({ photoId: photoComments.photoId, text: photoComments.text })
    .from(photoComments)
    .where(eq(photoComments.id, target.id))
    .get();
  return row ? { photoId: row.photoId, text: row.text } : null;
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
 * 一条回应通知覆盖的那段时间里（从建通知到读掉），别人点的、还挂着的回应：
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
  ];
  if (isActiveReaction) conditions.push(isActiveReaction);
  if (window.to !== null) conditions.push(lte(reactions.createdAt, window.to));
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
  if (!content) return null;
  let actors: AuthorRef[] = [{ id: row.actorId, nickname: row.actorNickname }];
  let emojis: string[] = [];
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

export function unreadNotificationCount(q: Q, userId: string): number {
  const row = q
    .select({ n: count() })
    .from(notifications)
    .innerJoin(
      memberships,
      and(eq(memberships.groupId, notifications.groupId), eq(memberships.userId, notifications.recipientId)),
    )
    .where(and(eq(notifications.recipientId, userId), isNull(notifications.readAt)))
    .get();
  return row?.n ?? 0;
}

/** 我的通知，按最近一次更新从新到旧；before 带通知编号往前翻。 */
export function listNotifications(
  db: Db,
  userId: string,
  query: { before?: string | undefined; limit: number },
): NotificationListResponse {
  const conditions: SQL[] = [eq(notifications.recipientId, userId)];
  if (query.before !== undefined) {
    const cursor = db
      .select({ updatedAt: notifications.updatedAt, rowid: notificationRowid })
      .from(notifications)
      .where(and(eq(notifications.id, query.before), eq(notifications.recipientId, userId)))
      .get();
    if (!cursor) throw invalidInput("翻页位置不对");
    const condition = or(
      lt(notifications.updatedAt, cursor.updatedAt),
      and(eq(notifications.updatedAt, cursor.updatedAt), sql`${notificationRowid} < ${cursor.rowid}`),
    );
    if (condition) conditions.push(condition);
  }
  const rows = myNotifications(db)
    .where(and(...conditions))
    .orderBy(desc(notifications.updatedAt), desc(notificationRowid))
    .limit(query.limit + 1)
    .all();
  const page = rows.slice(0, query.limit);
  const items: NotificationItem[] = [];
  for (const row of page) {
    const item = toNotificationItem(db, userId, row);
    if (item) items.push(item);
  }
  return {
    notifications: items,
    unreadCount: unreadNotificationCount(db, userId),
    hasMore: rows.length > query.limit,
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
