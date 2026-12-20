import type {
  CodewordMeaning,
  ReactionCount,
  ReactionSummary,
  ReactionTarget,
  ReactionTargetType,
} from "@friends-eye/shared";
import { and, asc, eq, inArray, isNull, min, sql } from "drizzle-orm";
import { codewordVersions, reactionClosures, reactions, users } from "../db/schema.js";
import type { Q } from "./accounts.js";

/** 同一毫秒点的表情按写入顺序排。 */
export const reactionRowid = sql<number>`${reactions}.rowid`;

/** 还挂着的回应：没撤回、没被作者移除。 */
export const isActiveReaction = and(isNull(reactions.withdrawnAt), isNull(reactions.removedAt));

export interface ReactionRow {
  targetId: string;
  emoji: string;
  userId: string;
  nickname: string;
  createdAt: Date;
  codeword: CodewordMeaning | null;
}

/** 一批同类内容上还挂着的回应，按点的先后排；暗号回应带上当时那一版的含义。 */
export function activeReactionRows(q: Q, type: ReactionTargetType, targetIds: string[]): ReactionRow[] {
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
    })
    .from(reactions)
    .innerJoin(users, eq(users.id, reactions.userId))
    .leftJoin(codewordVersions, eq(codewordVersions.id, reactions.codewordVersionId))
    .where(and(eq(reactions.targetType, type), inArray(reactions.targetId, targetIds), isActiveReaction))
    .orderBy(asc(reactions.createdAt), asc(reactionRowid))
    .all()
    .map((row) => ({
      targetId: row.targetId,
      emoji: row.emoji,
      userId: row.userId,
      nickname: row.nickname,
      createdAt: row.createdAt,
      codeword:
        row.versionId === null || row.codewordId === null || row.meaning === null
          ? null
          : {
              codewordId: row.codewordId,
              versionId: row.versionId,
              meaning: row.meaning,
              description: row.description,
            },
    }));
}

/**
 * 每个表情在每条内容上第一次出现的先后（撤回过的也算，被作者移除的不算）。
 * 回应条按它排：有人撤回后，别人还挂着的同一个表情不会挪位置。
 */
export function firstSeenOrder(q: Q, type: ReactionTargetType, targetIds: string[]): Map<string, number> {
  if (targetIds.length === 0) return new Map();
  const rows = q
    .select({ targetId: reactions.targetId, emoji: reactions.emoji, first: min(reactionRowid) })
    .from(reactions)
    .where(and(eq(reactions.targetType, type), inArray(reactions.targetId, targetIds), isNull(reactions.removedAt)))
    .groupBy(reactions.targetId, reactions.emoji)
    .all();
  return new Map(rows.map((row) => [orderKey(row.targetId, row.emoji), Number(row.first)]));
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
 * 把一条内容上的回应按表情归组，按每个表情第一次出现的先后排（order 见 firstSeenOrder）。
 * 暗号的含义取这个表情在这条内容上第一次按暗号点下时的那一版：暗号后来改了，这条内容上显示的仍是原意。
 */
export function groupByEmoji<T extends ReactionRow>(
  rows: T[],
  userId: string,
  order: Map<string, number>,
): Array<ReactionCount & { rows: T[] }> {
  const groups = new Map<string, ReactionCount & { rows: T[] }>();
  for (const row of rows) {
    let group = groups.get(row.emoji);
    if (!group) {
      group = { emoji: row.emoji, count: 0, mine: false, codeword: null, rows: [] };
      groups.set(row.emoji, group);
    }
    group.count += 1;
    group.rows.push(row);
    if (row.userId === userId) group.mine = true;
    if (group.codeword === null && row.codeword !== null) group.codeword = row.codeword;
  }
  // 写入顺序（rowid）就是点的先后；同一毫秒点的也分得开。
  const rank = (emoji: string, targetId: string) => order.get(orderKey(targetId, emoji)) ?? Number.MAX_SAFE_INTEGER;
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
    const order = firstSeenOrder(q, type, unique);
    for (const id of closed) summaries.set(key(type, id), { closed: true, counts: [] });
    const rowsByTarget = new Map<string, ReactionRow[]>();
    for (const row of activeReactionRows(q, type, unique)) {
      if (closed.has(row.targetId)) continue;
      const list = rowsByTarget.get(row.targetId) ?? [];
      list.push(row);
      rowsByTarget.set(row.targetId, list);
    }
    for (const [targetId, rows] of rowsByTarget) {
      const counts = groupByEmoji(rows, userId, order).map(({ rows: _rows, ...count }) => count);
      summaries.set(key(type, targetId), { closed: false, counts });
    }
  }
  return (type, id) => summaries.get(key(type, id)) ?? emptyReactions();
}
