import {
  type CreateGroupResponse,
  GROUP_NAME_MAX_LENGTH,
  type GroupDetail,
  type GroupSummary,
  type GroupWelcomeResponse,
} from "@friends-eye/shared";
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import {
  earlierEntryShares,
  entryClosures,
  groupCodes,
  groupPulls,
  groups,
  invites,
  memberships,
  messages,
  profileEntries,
  users,
} from "../db/schema.js";
import { cleanNickname, createSession, createUser, type NewCredentials, type Q, type UserRow } from "./accounts.js";
import { ApiFailure, forbidden } from "./errors.js";
import { deleteGestures } from "./gestures.js";
import { hashCode, newGroupCode, normalizeCode, randomId } from "./secrets.js";
import { deleteSuperSeen } from "./super-reactions.js";
import { cleanLine } from "./text.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 运营者命令行用：生成建群码，明文只返回这一次。 */
export function createGroupCode(
  db: Db,
  options: { maxUses: number; ttlDays: number },
  now: Date,
): { code: string; expiresAt: Date } {
  const code = newGroupCode();
  const expiresAt = new Date(now.getTime() + options.ttlDays * DAY_MS);
  db.insert(groupCodes)
    .values({
      id: randomId(),
      codeHash: hashCode(code),
      maxUses: options.maxUses,
      expiresAt,
      createdAt: now,
    })
    .run();
  return { code, expiresAt };
}

export interface CreateGroupInput {
  /** null 表示后端关掉了建群码（FEY_GROUP_CODE_REQUIRED=false），不查也不扣。 */
  groupCode: string | null;
  name: string;
  nickname?: string | undefined;
  currentUser: UserRow | null;
  /** 新建邮箱账号时的邮箱和密码哈希；已登录或建老式账号时不传。 */
  credentials?: NewCredentials | null;
}

export interface CreateGroupResult {
  response: CreateGroupResponse;
  /** 新建账号时要种下的会话令牌。 */
  sessionToken: string | null;
}

/** 在事务里核对并扣减一次建群码，返回码的编号；用满即失效。 */
function consumeGroupCode(tx: Q, groupCode: string, now: Date): string {
  const code = tx
    .select()
    .from(groupCodes)
    .where(eq(groupCodes.codeHash, hashCode(groupCode)))
    .get();
  if (!code) throw new ApiFailure(400, "group_code_invalid", "建群码不对");
  if (code.usedCount >= code.maxUses) throw new ApiFailure(410, "group_code_used_up", "建群码已经用过了");
  if (code.expiresAt.getTime() <= now.getTime()) throw new ApiFailure(410, "group_code_expired", "建群码已过期");
  const consumed = tx
    .update(groupCodes)
    .set({ usedCount: sql`${groupCodes.usedCount} + 1` })
    .where(and(eq(groupCodes.id, code.id), lt(groupCodes.usedCount, groupCodes.maxUses), gt(groupCodes.expiresAt, now)))
    .run().changes;
  if (consumed !== 1) throw new ApiFailure(410, "group_code_used_up", "建群码已经用过了");
  return code.id;
}

/** 建群。要建群码时，码的用量在同一个事务里条件扣减；关掉建群码时直接建。 */
export function createGroup(db: Db, input: CreateGroupInput, now: Date, sessionTtlDays: number): CreateGroupResult {
  const name = cleanLine(input.name, "群名", GROUP_NAME_MAX_LENGTH);
  const nickname = input.currentUser ? null : cleanNickname(input.nickname);
  const groupCode = input.groupCode;
  if (groupCode !== null && normalizeCode(groupCode).length === 0) {
    throw new ApiFailure(400, "group_code_invalid", "建群码不对");
  }
  return db.transaction(
    (tx) => {
      const groupCodeId = groupCode === null ? null : consumeGroupCode(tx, groupCode, now);

      let user = input.currentUser;
      let recoveryCode: string | null = null;
      let sessionToken: string | null = null;
      if (!user) {
        const created = createUser(tx, nickname as string, now, input.credentials ?? null);
        user = created.user;
        recoveryCode = created.recoveryCode;
        sessionToken = createSession(tx, user.id, now, sessionTtlDays).token;
      }
      const group = { id: randomId(), name };
      tx.insert(groups)
        .values({ ...group, createdBy: user.id, groupCodeId, createdAt: now })
        .run();
      tx.insert(memberships).values({ groupId: group.id, userId: user.id, joinedAt: now }).run();
      const response: CreateGroupResponse = { user, group };
      if (recoveryCode !== null) response.recoveryCode = recoveryCode;
      return { response, sessionToken };
    },
    { behavior: "immediate" },
  );
}

export function isMember(q: Q, groupId: string, userId: string): boolean {
  return (
    q
      .select({ one: sql<number>`1` })
      .from(memberships)
      .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, userId)))
      .get() !== undefined
  );
}

/** 所有读写群数据的接口先过这一关：不是成员（含群不存在）一律 403。 */
export function requireMember(q: Q, groupId: string, userId: string): void {
  if (!isMember(q, groupId, userId)) throw forbidden();
}

export function listMyGroups(db: Db, userId: string): GroupSummary[] {
  return db
    .select({ id: groups.id, name: groups.name })
    .from(memberships)
    .innerJoin(groups, eq(groups.id, memberships.groupId))
    .where(eq(memberships.userId, userId))
    .orderBy(memberships.joinedAt, sql`${memberships}.rowid`)
    .all();
}

export function getGroupDetail(db: Db, groupId: string, userId: string): GroupDetail {
  requireMember(db, groupId, userId);
  const group = db.select().from(groups).where(eq(groups.id, groupId)).get();
  if (!group) throw forbidden();
  const members = db
    .select({ id: users.id, nickname: users.nickname, joinedAt: memberships.joinedAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.groupId, groupId))
    .orderBy(memberships.joinedAt, sql`${memberships}.rowid`)
    .all()
    .map((m) => ({ id: m.id, nickname: m.nickname, joinedAt: m.joinedAt.toISOString() }));
  return { id: group.id, name: group.name, createdAt: group.createdAt.toISOString(), members };
}

/**
 * 改群名（FEY-C-88）：本群任何成员都能改，不是成员（含群不存在）一律 403。名字规则同建群。
 * 改了就在群时间线上记一条系统提示“某某把群名改成了……”（作者是改名的人，入群后的成员都看得到）；
 * 改成和现在一样的名字不算改，不记提示。返回改好的群。
 */
export function renameGroup(db: Db, groupId: string, user: UserRow, rawName: string, now: Date): GroupDetail {
  const name = cleanLine(rawName, "群名", GROUP_NAME_MAX_LENGTH);
  db.transaction(
    (tx) => {
      requireMember(tx, groupId, user.id);
      const group = tx.select({ name: groups.name }).from(groups).where(eq(groups.id, groupId)).get();
      if (!group) throw forbidden();
      if (group.name === name) return;
      tx.update(groups).set({ name }).where(eq(groups.id, groupId)).run();
      tx.insert(messages)
        .values({
          id: randomId(),
          groupId,
          authorId: user.id,
          kind: "text",
          text: name,
          notice: "group_renamed",
          createdAt: now,
        })
        .run();
    },
    { behavior: "immediate" },
  );
  return getGroupDetail(db, groupId, user.id);
}

/**
 * 当前用户怎么进的这个群：凭邀请链接的带邀请人昵称和那句印象；被拉进来的带拉人的人（FEY-C-31），没有印象。
 * 只有已入群的本人读得到。
 */
export function getWelcome(db: Db, groupId: string, userId: string): GroupWelcomeResponse {
  requireMember(db, groupId, userId);
  const membership = db
    .select({ inviteId: memberships.inviteId, pullId: memberships.pullId })
    .from(memberships)
    .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, userId)))
    .get();
  if (membership?.pullId) {
    const pull = db
      .select({ inviterNickname: users.nickname })
      .from(groupPulls)
      .innerJoin(users, eq(users.id, groupPulls.inviterId))
      .where(eq(groupPulls.id, membership.pullId))
      .get();
    return { via: "pull", inviterNickname: pull?.inviterNickname ?? null, impression: null };
  }
  if (membership?.inviteId) {
    const invite = db
      .select({ inviterNickname: users.nickname, impression: invites.impression })
      .from(invites)
      .innerJoin(users, eq(users.id, invites.inviterId))
      .where(eq(invites.id, membership.inviteId))
      .get();
    return { via: "invite", inviterNickname: invite?.inviterNickname ?? null, impression: invite?.impression ?? null };
  }
  return { via: "created", inviterNickname: null, impression: null };
}

/**
 * 退群（FEY-C-23）。成员关系一删，这个群的时间线、照片、照片文件、评论、回应、通知、主页访客视图都按“不是成员”
 * 立即 403 或不再列出——每个请求都现查成员关系，已登录的会话也一样。另外：
 * - 本人在这个群作为作者或本人的主页条目记成已移除，重新入群也不恢复；
 * - 本人在这个群发出、还没撤销的邀请一起撤销，拉人进群还没回复的也撤销（FEY-C-31）；
 *   本人这个群的投稿开关、“新成员能看到入群前的条目”（FEY-C-40）删掉，重新入群按默认算。
 * - 本人在这个群的手势设置（双击表情、新人长按提示，FEY-C-35）删掉，重新入群按新人算。
 * - 本人在这个群“看过的超级回应”（FEY-C-37）删掉，重新入群按没看过算。
 * - 本人在这个群进行中的「这关怎么过？」对局（FEY-C-100）：报名的去掉，开局后不再参赛、没揭晓的答案撤回（onLeave）。
 * 本人在群里发过的内容留在群里，要撤回请在退群前撤回。
 */
export function leaveGroup(
  db: Db,
  groupId: string,
  userId: string,
  now: Date,
  onLeave: (tx: Q) => void = () => {},
): void {
  db.transaction(
    (tx) => {
      requireMember(tx, groupId, userId);
      tx.delete(memberships)
        .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, userId)))
        .run();
      tx.update(profileEntries)
        .set({ status: "removed", decidedAt: now })
        .where(
          and(
            eq(profileEntries.groupId, groupId),
            or(eq(profileEntries.authorId, userId), eq(profileEntries.recipientId, userId)),
            inArray(profileEntries.status, ["pending", "accepted", "hidden"]),
          ),
        )
        .run();
      tx.update(invites)
        .set({ revokedAt: now })
        .where(and(eq(invites.groupId, groupId), eq(invites.inviterId, userId), isNull(invites.revokedAt)))
        .run();
      tx.update(groupPulls)
        .set({ status: "revoked", respondedAt: now })
        .where(and(eq(groupPulls.groupId, groupId), eq(groupPulls.inviterId, userId), eq(groupPulls.status, "pending")))
        .run();
      tx.delete(entryClosures)
        .where(and(eq(entryClosures.groupId, groupId), eq(entryClosures.userId, userId)))
        .run();
      tx.delete(earlierEntryShares)
        .where(and(eq(earlierEntryShares.groupId, groupId), eq(earlierEntryShares.userId, userId)))
        .run();
      deleteGestures(tx, groupId, userId);
      deleteSuperSeen(tx, groupId, userId);
      onLeave(tx);
    },
    { behavior: "immediate" },
  );
}
