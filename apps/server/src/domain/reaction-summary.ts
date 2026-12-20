import type {
  CodewordMeaning,
  ReactionCount,
  ReactionSummary,
  ReactionTarget,
  ReactionTargetType,
} from "@friends-eye/shared";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  codewordVersions,
  messages,
  photoComments,
  reactionClosures,
  reactions,
  superReactions,
  superReactionViews,
  users,
} from "../db/schema.js";
import type { Q } from "./accounts.js";

/** 同一毫秒点的表情按写入顺序排。 */
export const reactionRowid = sql<number>`${reactions}.rowid`;

/** 还挂着的回应：没撤回、没被作者移除。 */
export const isActiveReaction = and(isNull(reactions.withdrawnAt), isNull(reactions.removedAt));

/**
 * 回应挂着的内容还在：消息、照片（发它的那条消息）、评论和评论所在的照片都没撤回（FEY-C-23）。
 * 内容撤回后回应行不动，只是跟着内容一起读不到、不再计数。
 */
export const reactionTargetLive = sql`(case ${reactions.targetType}
  when 'message' then exists (select 1 from ${messages} where ${messages.id} = ${reactions.targetId} and ${messages.withdrawnAt} is null)
  when 'photo' then exists (select 1 from ${messages} where ${messages.photoId} = ${reactions.targetId} and ${messages.withdrawnAt} is null)
  else exists (select 1 from ${photoComments} join ${messages} on ${messages.photoId} = ${photoComments.photoId}
    where ${photoComments.id} = ${reactions.targetId} and ${photoComments.withdrawnAt} is null and ${messages.withdrawnAt} is null)
  end)`;

export interface ReactionRow {
  targetId: string;
  emoji: string;
  userId: string;
  nickname: string;
  createdAt: Date;
  codeword: CodewordMeaning | null;
  /** 这条回应上的超级回应；没有为 null。viewed：viewerId 记过看过它。 */
  superReaction: { id: string; sentAt: Date; viewed: boolean } | null;
}

/**
 * 一批同类内容上还挂着的回应，按点的先后排；暗号回应带上当时那一版的含义，
 * 超级回应带上谁发的、什么时候、viewerId 看过没有。
 */
export function activeReactionRows(
  q: Q,
  type: ReactionTargetType,
  targetIds: string[],
  viewerId: string,
): ReactionRow[] {
  if (targetIds.length === 0) return [];
  return q
    .select({
      targetId: reactions.targetId,
      emoji: reactions.emoji,
      userId: reactions.userId,
      nickname: users.nickname,
      createdAt: reactions.createdAt,
      codewordId: codewordVersions.codewordId,
      versionId: codewordVersions.id,
      meaning: codewordVersions.meaning,
      description: codewordVersions.description,
      superId: superReactions.id,
      superAt: superReactions.createdAt,
      viewedAt: superReactionViews.seenAt,
    })
    .from(reactions)
    .innerJoin(users, eq(users.id, reactions.userId))
    .leftJoin(codewordVersions, eq(codewordVersions.id, reactions.codewordVersionId))
    .leftJoin(superReactions, eq(superReactions.reactionId, reactions.id))
    .leftJoin(
      superReactionViews,
      and(eq(superReactionViews.superReactionId, superReactions.id), eq(superReactionViews.userId, viewerId)),
    )
    .where(and(eq(reactions.targetType, type), inArray(reactions.targetId, targetIds), isActiveReaction))
    .orderBy(asc(reactions.createdAt), asc(reactionRowid))
    .all()
    .map((row) => ({
      targetId: row.targetId,
      emoji: row.emoji,
      userId: row.userId,
      nickname: row.nickname,
      createdAt: row.createdAt,
      codeword: toMeaning(row),
      superReaction:
        row.superId === null || row.superAt === null
          ? null
          : { id: row.superId, sentAt: row.superAt, viewed: row.viewedAt !== null },
    }));
}

/** 一个表情在一条内容上的来历：第一次出现的先后，第一次按暗号点下时那一版的含义。 */
export interface EmojiHistory {
  first: number;
  codeword: CodewordMeaning | null;
}

function toMeaning(row: {
  codewordId: string | null;
  versionId: string | null;
  meaning: string | null;
  description: string | null;
}): CodewordMeaning | null {
  return row.versionId === null || row.codewordId === null || row.meaning === null
    ? null
    : { codewordId: row.codewordId, versionId: row.versionId, meaning: row.meaning, description: row.description };
}

/**
 * 每个表情在每条内容上的来历（撤回过的也算，被作者移除的不算）。回应条按第一次出现的先后排，
 * 暗号含义取第一次按暗号点下的那一版：有人撤回后，别人还挂着的同一个表情不挪位置、含义也不变。
 */
export function emojiHistory(q: Q, type: ReactionTargetType, targetIds: string[]): Map<string, EmojiHistory> {
  const history = new Map<string, EmojiHistory>();
  if (targetIds.length === 0) return history;
  const rows = q
    .select({
      targetId: reactions.targetId,
      emoji: reactions.emoji,
      rowid: reactionRowid,
      codewordId: codewordVersions.codewordId,
      versionId: codewordVersions.id,
      meaning: codewordVersions.meaning,
      description: codewordVersions.description,
    })
    .from(reactions)
    .leftJoin(codewordVersions, eq(codewordVersions.id, reactions.codewordVersionId))
    .where(and(eq(reactions.targetType, type), inArray(reactions.targetId, targetIds), isNull(reactions.removedAt)))
    .orderBy(asc(reactionRowid))
    .all();
  for (const row of rows) {
    const key = orderKey(row.targetId, row.emoji);
    const seen = history.get(key);
    if (!seen) history.set(key, { first: Number(row.rowid), codeword: toMeaning(row) });
    else if (seen.codeword === null) seen.codeword = toMeaning(row);
  }
  return history;
}

export const orderKey = (targetId: string, emoji: string) => `${targetId}\u0000${emoji}`;

/** 一批同类内容里作者关闭了回应的那些。 */
export function closedTargets(q: Q, type: ReactionTargetType, targetIds: string[]): Set<string> {
  if (targetIds.length === 0) return new Set();
  const rows = q
    .select({ targetId: reactionClosures.targetId })
    .from(reactionClosures)
    .where(and(eq(reactionClosures.targetType, type), inArray(reactionClosures.targetId, targetIds)))
    .all();
  return new Set(rows.map((row) => row.targetId));
}

/**
 * 把一条内容上的回应按表情归组，按每个表情第一次出现的先后排（见 emojiHistory）。
 * 暗号的含义取这个表情在这条内容上第一次按暗号点下时的那一版：暗号后来改了，这条内容上显示的仍是原意。
 */
export function groupByEmoji<T extends ReactionRow>(
  rows: T[],
  userId: string,
  history: Map<string, EmojiHistory>,
): Array<ReactionCount & { rows: T[] }> {
  const groups = new Map<string, ReactionCount & { rows: T[] }>();
  for (const row of rows) {
    let group = groups.get(row.emoji);
    if (!group) {
      group = { emoji: row.emoji, count: 0, mine: false, codeword: null, supers: [], rows: [] };
      groups.set(row.emoji, group);
    }
    group.count += 1;
    group.rows.push(row);
    if (row.superReaction) {
      group.supers.push({
        id: row.superReaction.id,
        user: { id: row.userId, nickname: row.nickname },
        sentAt: row.superReaction.sentAt.toISOString(),
        seen: row.userId === userId || row.superReaction.viewed,
      });
    }
    if (row.userId === userId) group.mine = true;
    if (group.codeword === null) {
      group.codeword = history.get(orderKey(row.targetId, row.emoji))?.codeword ?? row.codeword;
    }
  }
  // 先点了普通回应、后来才发超级回应的，超级回应按发出的时间排。
  for (const group of groups.values()) group.supers.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  // 写入顺序（rowid）就是点的先后；同一毫秒点的也分得开。
  const rank = (emoji: string, targetId: string) =>
    history.get(orderKey(targetId, emoji))?.first ?? Number.MAX_SAFE_INTEGER;
  return [...groups.values()].sort(
    (a, b) => rank(a.emoji, a.rows[0]?.targetId ?? "") - rank(b.emoji, b.rows[0]?.targetId ?? ""),
  );
}

export const emptyReactions = (): ReactionSummary => ({ closed: false, counts: [] });

/** 按内容取回应条；没回应过的给空的。 */
export type ReactionLookup = (type: ReactionTargetType, id: string) => ReactionSummary;

/** 一次查出一批内容（可以混着照片、消息、评论）的回应条，供时间线、照片流、讨论页拼装。 */
export function loadReactions(q: Q, userId: string, targets: ReactionTarget[]): ReactionLookup {
  const byType = new Map<ReactionTargetType, string[]>();
  for (const target of targets) {
    const ids = byType.get(target.type) ?? [];
    ids.push(target.id);
    byType.set(target.type, ids);
  }
  const summaries = new Map<string, ReactionSummary>();
  const key = (type: ReactionTargetType, id: string) => `${type}:${id}`;
  for (const [type, ids] of byType) {
    const unique = [...new Set(ids)];
    const closed = closedTargets(q, type, unique);
    const history = emojiHistory(q, type, unique);
    for (const id of closed) summaries.set(key(type, id), { closed: true, counts: [] });
    const rowsByTarget = new Map<string, ReactionRow[]>();
    for (const row of activeReactionRows(q, type, unique, userId)) {
      if (closed.has(row.targetId)) continue;
      const list = rowsByTarget.get(row.targetId) ?? [];
      list.push(row);
      rowsByTarget.set(row.targetId, list);
    }
    for (const [targetId, rows] of rowsByTarget) {
      const counts = groupByEmoji(rows, userId, history).map(({ rows: _rows, ...count }) => count);
      summaries.set(key(type, targetId), { closed: false, counts });
    }
  }
  return (type, id) => summaries.get(key(type, id)) ?? emptyReactions();
}
