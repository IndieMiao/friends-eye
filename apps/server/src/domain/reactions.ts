import type {
  ReactionRosterResponse,
  ReactionStateResponse,
  ReactionSummary,
  ReactionTarget,
} from "@friends-eye/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { ReactionSettings } from "../config.js";
import type { Db } from "../db/index.js";
import {
  codewords,
  messages,
  photoComments,
  photos,
  reactionClosures,
  reactionRemovals,
  reactions,
} from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { ApiFailure, forbidden, invalidInput } from "./errors.js";
import { dropReactionNotification, notifyReaction, pruneReactionNotification } from "./notifications.js";
import { checkVisiblePhoto } from "./photos.js";
import {
  activeReactionRows,
  closedTargets,
  emojiHistory,
  groupByEmoji,
  isActiveReaction,
  loadReactions,
} from "./reaction-summary.js";
import { randomId } from "./secrets.js";
import { cleanEmoji } from "./text.js";
import { canSeeGroupContent, joinedAtOf } from "./visibility.js";

/** 一条能挂表情的内容：在哪个群、谁写的。 */
export interface ResolvedTarget extends ReactionTarget {
  groupId: string;
  authorId: string;
}

/**
 * 找到地址里这个群里、当前用户看得到的一条内容。内容不存在或已撤回、不在这个群、不是成员、
 * 内容发在他入群之前，一律 403，和照片接口一样不暴露内容是否存在。评论跟着照片走：照片撤回了，评论也读不到。
 */
export function resolveTarget(q: Q, groupId: string, target: ReactionTarget, userId: string): ResolvedTarget {
  if (target.type === "photo") {
    const photo = checkVisiblePhoto(q, groupId, target.id, userId);
    return { ...target, groupId, authorId: photo.authorId };
  }
  if (target.type === "message") {
    const row = q
      .select({
        groupId: messages.groupId,
        authorId: messages.authorId,
        kind: messages.kind,
        notice: messages.notice,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(and(eq(messages.id, target.id), isNull(messages.withdrawnAt)))
      .get();
    if (!row || row.groupId !== groupId) throw forbidden();
    if (!canSeeGroupContent(joinedAtOf(q, groupId, userId), row.createdAt)) throw forbidden();
    if (row.kind !== "text") throw invalidInput("照片卡的回应挂在照片上");
    // 系统提示（改群名）不能回应、举报（FEY-C-88）。
    if (row.notice !== null) throw invalidInput("系统提示不能回应或举报");
    return { ...target, groupId, authorId: row.authorId };
  }
  const row = q
    .select({ authorId: photoComments.authorId, groupId: photos.groupId, photoCreatedAt: photos.createdAt })
    .from(photoComments)
    .innerJoin(photos, eq(photos.id, photoComments.photoId))
    .innerJoin(messages, eq(messages.photoId, photos.id))
    .where(and(eq(photoComments.id, target.id), isNull(photoComments.withdrawnAt), isNull(messages.withdrawnAt)))
    .get();
  if (!row || row.groupId !== groupId) throw forbidden();
  if (!canSeeGroupContent(joinedAtOf(q, groupId, userId), row.photoCreatedAt)) throw forbidden();
  return { ...target, groupId, authorId: row.authorId };
}

function summaryOf(q: Q, userId: string, target: ReactionTarget): ReactionSummary {
  return loadReactions(q, userId, [target])(target.type, target.id);
}

export function stateOf(q: Q, userId: string, target: ResolvedTarget): ReactionStateResponse {
  return { target: { type: target.type, id: target.id }, reactions: summaryOf(q, userId, target) };
}

function isRemoved(q: Q, target: ReactionTarget, emoji: string): boolean {
  return (
    q
      .select({ emoji: reactionRemovals.emoji })
      .from(reactionRemovals)
      .where(
        and(
          eq(reactionRemovals.targetType, target.type),
          eq(reactionRemovals.targetId, target.id),
          eq(reactionRemovals.emoji, emoji),
        ),
      )
      .get() !== undefined
  );
}

const forTarget = (target: ReactionTarget) =>
  and(eq(reactions.targetType, target.type), eq(reactions.targetId, target.id));

/**
 * 在事务里点一个表情：作者关了回应、移除了这个表情、点的种数到上限时拒绝。已经点过的不再写，
 * 返回原来那条（created=false）。这个表情是本群暗号时记下暗号当前那一版。内容作者收到合并的回应通知。
 */
export function placeReaction(
  tx: Q,
  target: ResolvedTarget,
  user: UserRow,
  emoji: string,
  settings: ReactionSettings,
  now: Date,
): { reactionId: string; created: boolean } {
  if (closedTargets(tx, target.type, [target.id]).size > 0) {
    throw new ApiFailure(409, "reactions_closed", "作者关闭了这条内容的回应");
  }
  if (isRemoved(tx, target, emoji)) throw new ApiFailure(409, "reaction_removed", "作者移除了这个表情");
  const mine = tx
    .select({ id: reactions.id, emoji: reactions.emoji })
    .from(reactions)
    .where(and(forTarget(target), eq(reactions.userId, user.id), isActiveReaction))
    .all();
  const existing = mine.find((row) => row.emoji === emoji);
  if (existing) return { reactionId: existing.id, created: false };
  if (mine.length >= settings.reactionsPerUserPerTarget) {
    throw new ApiFailure(409, "reaction_limit", `同一条内容最多点 ${settings.reactionsPerUserPerTarget} 种表情`);
  }
  const codeword = tx
    .select({ versionId: codewords.currentVersionId })
    .from(codewords)
    .where(and(eq(codewords.groupId, target.groupId), eq(codewords.emoji, emoji), isNull(codewords.deletedAt)))
    .get();
  const reactionId = randomId();
  tx.insert(reactions)
    .values({
      id: reactionId,
      groupId: target.groupId,
      targetType: target.type,
      targetId: target.id,
      userId: user.id,
      emoji,
      codewordVersionId: codeword?.versionId ?? null,
      createdAt: now,
    })
    .run();
  notifyReaction(tx, { groupId: target.groupId, actorId: user.id, target }, target.authorId, now);
  return { reactionId, created: true };
}

/**
 * 点一个表情。同一个人对同一条内容的同一种表情只计一次：已点过的原样返回（created=false）。
 * 可以同时点多种。
 */
export function addReaction(
  db: Db,
  groupId: string,
  target: ReactionTarget,
  user: UserRow,
  emojiInput: string,
  settings: ReactionSettings,
  now: Date,
): { value: ReactionStateResponse; created: boolean } {
  const emoji = cleanEmoji(emojiInput);
  return db.transaction(
    (tx) => {
      const resolved = resolveTarget(tx, groupId, target, user.id);
      const { created } = placeReaction(tx, resolved, user, emoji, settings, now);
      return { value: stateOf(tx, user.id, resolved), created };
    },
    { behavior: "immediate" },
  );
}

/** 撤回自己点的一个表情；没点过也算成功，重试不会出错。 */
export function withdrawReaction(
  db: Db,
  groupId: string,
  target: ReactionTarget,
  user: UserRow,
  emojiInput: string,
  now: Date,
): ReactionStateResponse {
  const emoji = cleanEmoji(emojiInput);
  return db.transaction(
    (tx) => {
      const resolved = resolveTarget(tx, groupId, target, user.id);
      tx.update(reactions)
        .set({ withdrawnAt: now })
        .where(and(forTarget(target), eq(reactions.userId, user.id), eq(reactions.emoji, emoji), isActiveReaction))
        .run();
      pruneReactionNotification(tx, resolved.authorId, target);
      return stateOf(tx, user.id, resolved);
    },
    { behavior: "immediate" },
  );
}

function requireAuthor(target: ResolvedTarget, user: UserRow): void {
  if (target.authorId !== user.id) throw forbidden();
}

/** 作者移除自己内容上的某个表情：所有人点的这个表情都去掉，之后谁也不能再点。 */
export function removeEmoji(
  db: Db,
  groupId: string,
  target: ReactionTarget,
  user: UserRow,
  emojiInput: string,
  now: Date,
): ReactionStateResponse {
  const emoji = cleanEmoji(emojiInput);
  return db.transaction(
    (tx) => {
      const resolved = resolveTarget(tx, groupId, target, user.id);
      requireAuthor(resolved, user);
      tx.update(reactions)
        .set({ removedAt: now, removedBy: user.id })
        .where(and(forTarget(target), eq(reactions.emoji, emoji), isActiveReaction))
        .run();
      tx.insert(reactionRemovals)
        .values({ targetType: target.type, targetId: target.id, emoji, groupId, removedBy: user.id, removedAt: now })
        .onConflictDoNothing()
        .run();
      pruneReactionNotification(tx, resolved.authorId, target);
      return stateOf(tx, user.id, resolved);
    },
    { behavior: "immediate" },
  );
}

/**
 * 作者关闭或重新打开自己内容的回应。关闭后已有回应不显示、不能再点（撤回自己的仍可以），
 * 未读的回应通知一并去掉；重新打开后原来的回应照旧显示。
 */
export function setReactionsClosed(
  db: Db,
  groupId: string,
  target: ReactionTarget,
  user: UserRow,
  closed: boolean,
  now: Date,
): ReactionStateResponse {
  return db.transaction(
    (tx) => {
      const resolved = resolveTarget(tx, groupId, target, user.id);
      requireAuthor(resolved, user);
      if (closed) {
        tx.insert(reactionClosures)
          .values({ targetType: target.type, targetId: target.id, groupId, closedBy: user.id, closedAt: now })
          .onConflictDoNothing()
          .run();
        dropReactionNotification(tx, resolved.authorId, target);
      } else {
        tx.delete(reactionClosures)
          .where(and(eq(reactionClosures.targetType, target.type), eq(reactionClosures.targetId, target.id)))
          .run();
      }
      return stateOf(tx, user.id, resolved);
    },
    { behavior: "immediate" },
  );
}

/**
 * 回应名单：按表情分组，每组按点的先后列出成员；暗号回应写明每个人点的时候的含义。
 * 关闭了回应的内容不列名单。
 */
export function getReactionRoster(
  db: Db,
  groupId: string,
  target: ReactionTarget,
  userId: string,
): ReactionRosterResponse {
  const resolved = resolveTarget(db, groupId, target, userId);
  const closed = closedTargets(db, target.type, [target.id]).size > 0;
  const rows = closed ? [] : activeReactionRows(db, target.type, [target.id], userId);
  const groups = groupByEmoji(rows, userId, emojiHistory(db, target.type, [target.id])).map(
    ({ rows: groupRows, ...count }) => ({
      ...count,
      users: groupRows.map((row) => ({
        user: { id: row.userId, nickname: row.nickname },
        reactedAt: row.createdAt.toISOString(),
        codeword: row.codeword,
        superSentAt: row.superReaction?.sentAt.toISOString() ?? null,
      })),
    }),
  );
  const removedEmojis = db
    .select({ emoji: reactionRemovals.emoji })
    .from(reactionRemovals)
    .where(and(eq(reactionRemovals.targetType, target.type), eq(reactionRemovals.targetId, target.id)))
    .orderBy(asc(reactionRemovals.removedAt))
    .all()
    .map((row) => row.emoji);
  return {
    target: { type: target.type, id: target.id },
    closed,
    groups,
    removedEmojis,
    canManage: resolved.authorId === userId,
  };
}
