import { and, eq } from "drizzle-orm";
import { memberships } from "../db/schema.js";
import type { Q } from "./accounts.js";
import { forbidden } from "./errors.js";

/**
 * 群内内容（消息、照片、照片的评论）谁能看到（FEY-C-2 方案 3.2、构想 04）：
 * 现在是这个群的成员，并且内容发布时间不早于他入群时间——新成员默认看不到入群前的内容。
 * 照片的评论跟着照片走：看得到照片就看得到它下面的全部讨论。
 */
export function canSeeGroupContent(joinedAt: Date | null, contentCreatedAt: Date): boolean {
  return joinedAt !== null && contentCreatedAt.getTime() >= joinedAt.getTime();
}

/** 当前用户在这个群的入群时间；不是成员（含群不存在）返回 null。 */
export function joinedAtOf(q: Q, groupId: string, userId: string): Date | null {
  const row = q
    .select({ joinedAt: memberships.joinedAt })
    .from(memberships)
    .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, userId)))
    .get();
  return row?.joinedAt ?? null;
}

/** 读写群内容前先过这一关：不是成员一律 403，返回入群时间供后续按时间过滤。 */
export function requireJoinedAt(q: Q, groupId: string, userId: string): Date {
  const joinedAt = joinedAtOf(q, groupId, userId);
  if (joinedAt === null) throw forbidden();
  return joinedAt;
}
