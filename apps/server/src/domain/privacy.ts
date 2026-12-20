import type {
  AuthorRef,
  EntryRecipientsResponse,
  GroupEntrySetting,
  PrivacySettingsResponse,
  SetGroupEntriesRequest,
} from "@friends-eye/shared";
import { and, desc, eq, ne, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../db/index.js";
import {
  earlierEntryShares,
  entryClosures,
  entryRefusals,
  groups,
  memberships,
  profileEntries,
  userBlocks,
  users,
} from "../db/schema.js";
import type { Q } from "./accounts.js";
import { ApiFailure, forbidden, invalidInput } from "./errors.js";
import { requireJoinedAt } from "./visibility.js";

/*
 * 隐私设置（FEY-C-23，构想 04 节）：
 * - 投稿权限：每个人每个群一个开关，默认开；拒收名单跨群。
 * - 新成员能不能看到入群前的条目：每个人每个群一个开关，默认关（FEY-C-40）。
 * - 屏蔽：切断两个人之间的私人往来，不分谁屏蔽谁（见 schema.ts 的 userBlocks）。
 * 拒收、关闭本群投稿、两人之间有屏蔽，对投稿人来说是同一个查询、同一个结果（entriesClosedSql），
 * 看不出是哪一种（FEY-C-3#21）。
 */

/** 投稿人看到的结果：不管是被拒收、对方关了这个群的投稿，还是两人之间有屏蔽，都是这一个。 */
export const entriesClosed = () => new ApiFailure(403, "entries_closed", "对方没有开放投稿");

/** 两个人之间有屏蔽（谁屏蔽谁都算）。a、b 可以是列，也可以是值。 */
export function blockedBetweenSql(a: SQLWrapper | string, b: SQLWrapper | string): SQL {
  return sql`exists (select 1 from ${userBlocks} where (${userBlocks.blockerId} = ${a} and ${userBlocks.blockedId} = ${b}) or (${userBlocks.blockerId} = ${b} and ${userBlocks.blockedId} = ${a}))`;
}

/**
 * author 现在不能在 groupId 这个群给 recipient 投稿：recipient 关了这个群的投稿、拒收了 author、或者两人之间有屏蔽。
 * 三个条件在同一条 SQL 里一起算，结果和耗时都不随是哪一种而变。
 */
export function entriesClosedSql(
  groupId: SQLWrapper | string,
  authorId: SQLWrapper | string,
  recipientId: SQLWrapper | string,
): SQL {
  return sql`(exists (select 1 from ${entryClosures} where ${entryClosures.userId} = ${recipientId} and ${entryClosures.groupId} = ${groupId})
    or exists (select 1 from ${entryRefusals} where ${entryRefusals.recipientId} = ${recipientId} and ${entryRefusals.authorId} = ${authorId})
    or ${blockedBetweenSql(authorId, recipientId)})`;
}

function truthy(q: Q, condition: SQL): boolean {
  const row = q.get<{ yes: number }>(sql`select (${condition}) as yes`);
  return Number(row?.yes ?? 0) === 1;
}

/** userId 允许 groupId 这个群的新成员看到自己主页上入群前的条目。两个参数可以是列，也可以是值。 */
export function earlierEntriesSharedSql(userId: SQLWrapper | string, groupId: SQLWrapper | string): SQL {
  return sql`exists (select 1 from ${earlierEntryShares} where ${earlierEntryShares.userId} = ${userId} and ${earlierEntryShares.groupId} = ${groupId})`;
}

export function isEarlierEntriesShared(q: Q, userId: string, groupId: string): boolean {
  return truthy(q, earlierEntriesSharedSql(userId, groupId));
}

export function isEntriesClosed(q: Q, groupId: string, authorId: string, recipientId: string): boolean {
  return truthy(q, entriesClosedSql(groupId, authorId, recipientId));
}

export function isBlockedBetween(q: Q, a: string, b: string): boolean {
  return a !== b && truthy(q, blockedBetweenSql(a, b));
}

/** 这些人里和 userId 之间有屏蔽的。 */
export function blockedAmong(q: Q, userId: string, others: string[]): Set<string> {
  if (others.length === 0) return new Set();
  const rows = q
    .select({ blockerId: userBlocks.blockerId, blockedId: userBlocks.blockedId })
    .from(userBlocks)
    .where(sql`${userBlocks.blockerId} = ${userId} or ${userBlocks.blockedId} = ${userId}`)
    .all();
  const blocked = new Set(rows.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId)));
  return new Set(others.filter((id) => blocked.has(id)));
}

const otherMembership = alias(memberships, "other_membership");

/** 两个人现在至少同在一个群里。拒收和屏蔽只对群友开放，免得拿用户编号试探谁存在。 */
function sharesGroup(q: Q, a: string, b: string): boolean {
  return (
    q
      .select({ one: sql<number>`1` })
      .from(memberships)
      .innerJoin(otherMembership, and(eq(otherMembership.groupId, memberships.groupId), eq(otherMembership.userId, b)))
      .where(eq(memberships.userId, a))
      .get() !== undefined
  );
}

function requireOtherGroupmate(q: Q, userId: string, otherId: string): void {
  if (otherId === userId) throw invalidInput("不能对自己这样做");
  if (!sharesGroup(q, userId, otherId)) throw forbidden();
}

const membershipRowid = sql`${memberships}.rowid`;

/** 我在各群的设置，groupId 给了就只要这一个群。只列我在的群。 */
function groupSettings(q: Q, userId: string, groupId?: string): GroupEntrySetting[] {
  const rows = q
    .select({
      id: groups.id,
      name: groups.name,
      closedAt: entryClosures.closedAt,
      sharedAt: earlierEntryShares.sharedAt,
    })
    .from(memberships)
    .innerJoin(groups, eq(groups.id, memberships.groupId))
    .leftJoin(entryClosures, and(eq(entryClosures.userId, userId), eq(entryClosures.groupId, memberships.groupId)))
    .leftJoin(
      earlierEntryShares,
      and(eq(earlierEntryShares.userId, userId), eq(earlierEntryShares.groupId, memberships.groupId)),
    )
    .where(and(eq(memberships.userId, userId), groupId === undefined ? undefined : eq(memberships.groupId, groupId)))
    .orderBy(memberships.joinedAt, membershipRowid)
    .all();
  return rows.map((row) => ({
    group: { id: row.id, name: row.name },
    entriesOpen: row.closedAt === null,
    newMembersSeeEarlier: row.sharedAt !== null,
  }));
}

/** 我的隐私设置：各群投稿开关和新成员能不能看到入群前的条目、拒收的人、屏蔽的人。只有本人读得到。 */
export function getPrivacySettings(db: Db, userId: string): PrivacySettingsResponse {
  const refused: AuthorRef[] = db
    .select({ id: users.id, nickname: users.nickname })
    .from(entryRefusals)
    .innerJoin(users, eq(users.id, entryRefusals.authorId))
    .where(eq(entryRefusals.recipientId, userId))
    .orderBy(desc(entryRefusals.createdAt), desc(sql`${entryRefusals}.rowid`))
    .all();
  const blocked: AuthorRef[] = db
    .select({ id: users.id, nickname: users.nickname })
    .from(userBlocks)
    .innerJoin(users, eq(users.id, userBlocks.blockedId))
    .where(eq(userBlocks.blockerId, userId))
    .orderBy(desc(userBlocks.createdAt), desc(sql`${userBlocks}.rowid`))
    .all();
  return {
    groups: groupSettings(db, userId),
    refused,
    blocked,
  };
}

/** 我在某个群的设置。只能读自己在的群。 */
export function getGroupEntrySetting(db: Db, groupId: string, userId: string): GroupEntrySetting {
  const [setting] = groupSettings(db, userId, groupId);
  if (!setting) throw forbidden();
  return setting;
}

/**
 * 改某个群的设置，没带的项不变。只能改自己在的群。
 * - 投稿：关掉之后已送来的待收照旧留在待收里。
 * - 新成员能看到入群前的条目：打开后这个群里比我主页条目原内容晚入群的人也能看到它们，关掉立即收回。
 */
export function setGroupEntrySetting(
  db: Db,
  groupId: string,
  userId: string,
  change: SetGroupEntriesRequest,
  now: Date,
): GroupEntrySetting {
  return db.transaction(
    (tx) => {
      requireJoinedAt(tx, groupId, userId);
      if (change.entriesOpen !== undefined) {
        const mine = and(eq(entryClosures.userId, userId), eq(entryClosures.groupId, groupId));
        if (change.entriesOpen) tx.delete(entryClosures).where(mine).run();
        else tx.insert(entryClosures).values({ userId, groupId, closedAt: now }).onConflictDoNothing().run();
      }
      if (change.newMembersSeeEarlier !== undefined) {
        const mine = and(eq(earlierEntryShares.userId, userId), eq(earlierEntryShares.groupId, groupId));
        if (change.newMembersSeeEarlier)
          tx.insert(earlierEntryShares).values({ userId, groupId, sharedAt: now }).onConflictDoNothing().run();
        else tx.delete(earlierEntryShares).where(mine).run();
      }
      return getGroupEntrySetting(tx, groupId, userId);
    },
    { behavior: "immediate" },
  );
}

/**
 * 以后都不收 authorId 的投稿（跨群）。他已经送来、我还没决定的那些一起记成“不收”，
 * 他那边照旧显示“等对方收下”；之后再投稿得到的结果和我关闭投稿时一样。
 */
export function refuseAuthor(db: Db, userId: string, authorId: string, now: Date): void {
  db.transaction(
    (tx) => {
      requireOtherGroupmate(tx, userId, authorId);
      tx.insert(entryRefusals).values({ recipientId: userId, authorId, createdAt: now }).onConflictDoNothing().run();
      tx.update(profileEntries)
        .set({ status: "declined", decidedAt: now })
        .where(
          and(
            eq(profileEntries.recipientId, userId),
            eq(profileEntries.authorId, authorId),
            eq(profileEntries.status, "pending"),
          ),
        )
        .run();
    },
    { behavior: "immediate" },
  );
}

/** 恢复接收这个人的投稿。之前记成“不收”的不会回到待收。没拒收过也算成功。 */
export function unrefuseAuthor(db: Db, userId: string, authorId: string): void {
  db.delete(entryRefusals)
    .where(and(eq(entryRefusals.recipientId, userId), eq(entryRefusals.authorId, authorId)))
    .run();
}

/** 屏蔽一个群友。立即生效：双方互相看不到主页，两人之间的主页条目下架，不能互相投稿。 */
export function blockUser(db: Db, userId: string, targetId: string, now: Date): void {
  db.transaction(
    (tx) => {
      requireOtherGroupmate(tx, userId, targetId);
      tx.insert(userBlocks)
        .values({ blockerId: userId, blockedId: targetId, createdAt: now })
        .onConflictDoNothing()
        .run();
    },
    { behavior: "immediate" },
  );
}

/** 取消屏蔽：只删自己那一条；对方也屏蔽了自己的话仍然隔开。没屏蔽过也算成功。 */
export function unblockUser(db: Db, userId: string, targetId: string): void {
  db.delete(userBlocks)
    .where(and(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, targetId)))
    .run();
}

/**
 * 写进朋友主页时选人（F2）：这个群里除自己外的成员，带上现在能不能给他投稿。
 * open 和 sendProfileEntry 用的是同一个条件，拒收、关闭投稿、屏蔽看起来一样。
 */
export function listEntryRecipients(db: Db, groupId: string, userId: string): EntryRecipientsResponse {
  requireJoinedAt(db, groupId, userId);
  const rows = db
    .select({
      id: users.id,
      nickname: users.nickname,
      closed: sql<number>`${entriesClosedSql(groupId, userId, memberships.userId)}`,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.groupId, groupId), ne(memberships.userId, userId)))
    .orderBy(memberships.joinedAt, membershipRowid)
    .all();
  return {
    members: rows.map((row) => ({ user: { id: row.id, nickname: row.nickname }, open: Number(row.closed) !== 1 })),
  };
}
