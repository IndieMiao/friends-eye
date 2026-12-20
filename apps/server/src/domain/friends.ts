import type {
  AcceptPullResponse,
  AuthorRef,
  FriendGroup,
  FriendsResponse,
  IncomingPullsResponse,
  PullCandidatesResponse,
} from "@friends-eye/shared";
import { and, desc, eq, gt, gte, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { AccountSettings } from "../config.js";
import type { Db } from "../db/index.js";
import { groupPulls, groups, memberships, userBlocks, users } from "../db/schema.js";
import type { Q } from "./accounts.js";
import { ApiFailure, forbidden, invalidInput } from "./errors.js";
import { isMember, requireMember } from "./groups.js";
import { blockedBetweenSql, isBlockedBetween } from "./privacy.js";
import { randomId } from "./secrets.js";

/*
 * 好友列表与拉人进群（FEY-C-31，FEY-C-30 设计说明“好友列表”“拉人进群”）：
 * - 好友 = 现在和我至少同在一个群的人，每次按成员关系现算，不存好友关系，也没有搜人、加好友。
 *   我屏蔽了的人不列；对方屏蔽了我的照样列着，免得看出被屏蔽。
 * - 拉人进群要对方同意。拉人的人那边只有“已邀请”（有效期内）和“可选”（过期后）两种样子：
 *   对方没理、拒绝了、这次因为 30 天内拒绝过或两人之间有屏蔽而没送到，看起来都一样。
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const mine = alias(memberships, "mine");
const other = alias(memberships, "other");

/** 我屏蔽了 column 这个人。 */
const iBlocked = (userId: string, column: typeof other.userId) =>
  sql`exists (select 1 from ${userBlocks} where ${userBlocks.blockerId} = ${userId} and ${userBlocks.blockedId} = ${column})`;

/** 好友列表：按我所在的群分组，分组顺序同 GET /api/groups，组内按入群先后。 */
export function listFriends(q: Q, userId: string): FriendsResponse {
  const rows = q
    .select({
      groupId: groups.id,
      groupName: groups.name,
      id: users.id,
      nickname: users.nickname,
    })
    .from(mine)
    .innerJoin(groups, eq(groups.id, mine.groupId))
    .innerJoin(other, and(eq(other.groupId, mine.groupId), ne(other.userId, userId)))
    .innerJoin(users, eq(users.id, other.userId))
    .where(and(eq(mine.userId, userId), sql`not ${iBlocked(userId, other.userId)}`))
    .orderBy(mine.joinedAt, sql`${mine}.rowid`, other.joinedAt, sql`${other}.rowid`)
    .all();
  const byGroup = new Map<string, FriendGroup>();
  for (const row of rows) {
    let entry = byGroup.get(row.groupId);
    if (!entry) {
      entry = { group: { id: row.groupId, name: row.groupName }, friends: [] };
      byGroup.set(row.groupId, entry);
    }
    entry.friends.push({ id: row.id, nickname: row.nickname });
  }
  return { total: new Set(rows.map((row) => row.id)).size, groups: [...byGroup.values()] };
}

/** 去重后的好友，顺序同好友列表。 */
function friendsInOrder(q: Q, userId: string): AuthorRef[] {
  const seen = new Map<string, AuthorRef>();
  for (const entry of listFriends(q, userId).groups) {
    for (const friend of entry.friends) if (!seen.has(friend.id)) seen.set(friend.id, friend);
  }
  return [...seen.values()];
}

function requirePuller(q: Q, groupId: string, userId: string, settings: AccountSettings): void {
  requireMember(q, groupId, userId);
  if (settings.pullInviters === "creator") {
    const group = q.select({ createdBy: groups.createdBy }).from(groups).where(eq(groups.id, groupId)).get();
    if (group?.createdBy !== userId) throw forbidden();
  }
}

/** 这个群里现在“已邀请”的人：谁拉的都算，没回复、拒绝了、没送到的都算，有效期过了才不算。 */
function invitedIn(q: Q, groupId: string, now: Date): Set<string> {
  const rows = q
    .select({ inviteeId: groupPulls.inviteeId })
    .from(groupPulls)
    .where(
      and(
        eq(groupPulls.groupId, groupId),
        inArray(groupPulls.status, ["pending", "declined"]),
        gt(groupPulls.expiresAt, now),
      ),
    )
    .all();
  return new Set(rows.map((row) => row.inviteeId));
}

function membersOf(q: Q, groupId: string): Set<string> {
  const rows = q.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.groupId, groupId)).all();
  return new Set(rows.map((row) => row.userId));
}

/** 拉好友进群时选人（L2）：不在这个群里的好友，带上是不是已邀请。 */
export function listPullCandidates(
  db: Db,
  groupId: string,
  userId: string,
  settings: AccountSettings,
  now: Date,
): PullCandidatesResponse {
  requirePuller(db, groupId, userId, settings);
  const members = membersOf(db, groupId);
  const invited = invitedIn(db, groupId, now);
  return {
    candidates: friendsInOrder(db, userId)
      .filter((friend) => !members.has(friend.id))
      .map((user) => ({ user, invited: invited.has(user.id) })),
  };
}

/** 这个人在这个群的冷却期内拒绝过邀请（谁拉的都算）。 */
function declinedRecently(q: Q, groupId: string, inviteeId: string, settings: AccountSettings, now: Date): boolean {
  const since = new Date(now.getTime() - settings.pullDeclineCooldownDays * DAY_MS);
  return (
    q
      .select({ one: sql<number>`1` })
      .from(groupPulls)
      .where(
        and(
          eq(groupPulls.groupId, groupId),
          eq(groupPulls.inviteeId, inviteeId),
          eq(groupPulls.status, "declined"),
          gte(groupPulls.respondedAt, since),
        ),
      )
      .get() !== undefined
  );
}

/**
 * 拉好友进群（L2）。只能拉自己的好友，有一个不是就整个请求 403，一个也不发。
 * 已经在群里的、已邀请的跳过（重复提交不重复发）；其余每人记一次，有效期内显示“已邀请”。
 * 冷却期内拒绝过这个群的、两人之间有屏蔽的，这次不送到他那里，拉人的人那边看起来一样。
 */
export function createPulls(
  db: Db,
  groupId: string,
  userId: string,
  userIds: string[],
  settings: AccountSettings,
  now: Date,
): PullCandidatesResponse {
  const targets = [...new Set(userIds)];
  if (targets.length === 0) throw invalidInput("请选择要拉进群的好友");
  if (targets.includes(userId)) throw invalidInput("不能拉自己");
  db.transaction(
    (tx) => {
      requirePuller(tx, groupId, userId, settings);
      const friends = new Set(friendsInOrder(tx, userId).map((friend) => friend.id));
      if (targets.some((id) => !friends.has(id))) throw forbidden();
      const members = membersOf(tx, groupId);
      const invited = invitedIn(tx, groupId, now);
      const expiresAt = new Date(now.getTime() + settings.pullInviteTtlDays * DAY_MS);
      for (const inviteeId of targets) {
        if (members.has(inviteeId) || invited.has(inviteeId)) continue;
        const delivered =
          !declinedRecently(tx, groupId, inviteeId, settings, now) && !isBlockedBetween(tx, userId, inviteeId);
        tx.insert(groupPulls)
          .values({
            id: randomId(),
            groupId,
            inviterId: userId,
            inviteeId,
            status: "pending",
            delivered,
            createdAt: now,
            expiresAt,
            respondedAt: null,
          })
          .run();
      }
    },
    { behavior: "immediate" },
  );
  return listPullCandidates(db, groupId, userId, settings, now);
}

const inviter = alias(users, "inviter");

/**
 * 被拉的人现在能看到、能同意的那些：送到了、还在等回复、没过期、拉人的人还在群里、
 * 两人之间没有屏蔽、自己还不在这个群里。列表和同意都用这一个条件。
 */
function liveIncoming(userId: string, now: Date) {
  return and(
    eq(groupPulls.inviteeId, userId),
    eq(groupPulls.status, "pending"),
    eq(groupPulls.delivered, true),
    gt(groupPulls.expiresAt, now),
    sql`exists (select 1 from ${memberships} where ${memberships.groupId} = ${groupPulls.groupId} and ${memberships.userId} = ${groupPulls.inviterId})`,
    sql`not exists (select 1 from ${memberships} where ${memberships.groupId} = ${groupPulls.groupId} and ${memberships.userId} = ${userId})`,
    sql`not ${blockedBetweenSql(groupPulls.inviterId, userId)}`,
  );
}

/** 别人拉我进群的邀请（L4）：只露拉人的人、群名和人数。 */
export function listIncomingPulls(db: Db, userId: string, now: Date): IncomingPullsResponse {
  const rows = db
    .select({
      id: groupPulls.id,
      groupId: groups.id,
      groupName: groups.name,
      memberCount: sql<number>`(select count(*) from ${memberships} where ${memberships.groupId} = ${groupPulls.groupId})`,
      inviterId: inviter.id,
      inviterNickname: inviter.nickname,
      createdAt: groupPulls.createdAt,
      expiresAt: groupPulls.expiresAt,
    })
    .from(groupPulls)
    .innerJoin(groups, eq(groups.id, groupPulls.groupId))
    .innerJoin(inviter, eq(inviter.id, groupPulls.inviterId))
    .where(liveIncoming(userId, now))
    .orderBy(desc(groupPulls.createdAt), desc(sql`${groupPulls}.rowid`))
    .all();
  return {
    pulls: rows.map((row) => ({
      id: row.id,
      group: { id: row.groupId, name: row.groupName },
      memberCount: Number(row.memberCount),
      inviter: { id: row.inviterId, nickname: row.inviterNickname },
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    })),
  };
}

export const pullInvalid = () => new ApiFailure(410, "pull_invalid", "这个邀请已失效");
const pullNotFound = () => new ApiFailure(404, "not_found", "没有这个邀请");

type PullRow = typeof groupPulls.$inferSelect;

/** 只认送到我这里的；别人的、没送到的一律当作没有。 */
function findMyPull(q: Q, pullId: string, userId: string): PullRow {
  const pull = q.select().from(groupPulls).where(eq(groupPulls.id, pullId)).get();
  if (!pull || pull.inviteeId !== userId || !pull.delivered) throw pullNotFound();
  return pull;
}

function acceptResponse(q: Q, pull: PullRow): AcceptPullResponse {
  const row = q
    .select({ groupName: groups.name, inviterId: users.id, inviterNickname: users.nickname })
    .from(groups)
    .innerJoin(users, eq(users.id, pull.inviterId))
    .where(eq(groups.id, pull.groupId))
    .get();
  if (!row) throw pullInvalid();
  return {
    group: { id: pull.groupId, name: row.groupName },
    inviter: { id: row.inviterId, nickname: row.inviterNickname },
  };
}

/**
 * 同意（L5）：直接进群，入群时间就是现在，入群前的消息、照片、评论、回应都看不到（visibility.ts）。
 * 已经同意过、人也在群里的原样返回，手机端重试不报错。过期、拉人的人退了群、两人之间有屏蔽的 410。
 */
export function acceptPull(db: Db, pullId: string, userId: string, now: Date): AcceptPullResponse {
  return db.transaction(
    (tx) => {
      const pull = findMyPull(tx, pullId, userId);
      const member = isMember(tx, pull.groupId, userId);
      if (pull.status === "accepted" && member) return acceptResponse(tx, pull);
      if (member) throw new ApiFailure(409, "already_member", "你已经在这个群里了");
      const live = tx
        .select({ id: groupPulls.id })
        .from(groupPulls)
        .where(and(eq(groupPulls.id, pull.id), liveIncoming(userId, now)))
        .get();
      if (!live) throw pullInvalid();
      tx.update(groupPulls).set({ status: "accepted", respondedAt: now }).where(eq(groupPulls.id, pull.id)).run();
      tx.insert(memberships).values({ groupId: pull.groupId, userId, pullId: pull.id, joinedAt: now }).run();
      return acceptResponse(tx, pull);
    },
    { behavior: "immediate" },
  );
}

/** 拒绝（L6）：卡片消失，不通知拉人的人；之后冷却期内这个群再拉我都不会送到。已经拒绝过的原样成功。 */
export function declinePull(db: Db, pullId: string, userId: string, now: Date): void {
  db.transaction(
    (tx) => {
      const pull = findMyPull(tx, pullId, userId);
      if (pull.status === "declined") return;
      if (pull.status !== "pending") throw pullInvalid();
      tx.update(groupPulls).set({ status: "declined", respondedAt: now }).where(eq(groupPulls.id, pull.id)).run();
    },
    { behavior: "immediate" },
  );
}
