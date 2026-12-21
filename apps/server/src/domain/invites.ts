import {
  type CreateContactInvitesResponse,
  type CreateInviteRequest,
  type CreateInviteResponse,
  IMPRESSION_MAX_LENGTH,
  INVITE_LINK_PREFIX,
  type InviteAcceptResponse,
  type InvitePreviewResponse,
  type InviteStatus,
  type InviteSummary,
} from "@friends-eye/shared";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { AccountSettings } from "../config.js";
import type { Db } from "../db/index.js";
import { groups, invites, memberships, profileEntries, users } from "../db/schema.js";
import { cleanNickname, createSession, createUser, type NewCredentials, type Q, type UserRow } from "./accounts.js";
import { ApiFailure, forbidden, invalidInput } from "./errors.js";
import { isMember, requireMember } from "./groups.js";
import { isEntriesClosed } from "./privacy.js";
import { hashesEqual, hashInviteCode, hashToken, newInviteCode, newInviteToken, randomId } from "./secrets.js";
import { cleanText } from "./text.js";

const DAY_MS = 24 * 60 * 60 * 1000;

type InviteRow = typeof invites.$inferSelect;

/** 一张邀请现在的状态。多个原因同时成立时按撤销、锁定、用完、过期的顺序报。 */
export function inviteStatus(invite: InviteRow, now: Date): InviteStatus {
  if (invite.revokedAt) return "revoked";
  if (invite.lockedAt) return "locked";
  if (invite.usedCount >= invite.maxUses) return "used_up";
  if (invite.expiresAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

const STATUS_FAILURES: Record<Exclude<InviteStatus, "active">, () => ApiFailure> = {
  revoked: () => new ApiFailure(410, "invite_revoked", "这个邀请已被邀请人撤销"),
  locked: () => new ApiFailure(423, "invite_locked", "内测码输错次数太多，这个邀请已锁定，请邀请人重新邀请"),
  used_up: () => new ApiFailure(410, "invite_used_up", "这个邀请已经被用过了"),
  expired: () => new ApiFailure(410, "invite_expired", "这个邀请已过期"),
};

const inviteNotFound = () => new ApiFailure(404, "invite_not_found", "邀请链接无效");

function toSummary(invite: InviteRow, now: Date): InviteSummary {
  return {
    id: invite.id,
    groupId: invite.groupId,
    status: inviteStatus(invite, now),
    maxUses: invite.maxUses,
    usedCount: invite.usedCount,
    expiresAt: invite.expiresAt.toISOString(),
    createdAt: invite.createdAt.toISOString(),
    revokedAt: invite.revokedAt ? invite.revokedAt.toISOString() : null,
    impression: invite.impression,
    source: invite.source,
  };
}

function pickLimit(value: number | undefined, fallback: number, limit: number, label: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > limit) throw invalidInput(`${label}要在 1 到 ${limit} 之间`);
  return value;
}

interface NewInvite {
  maxUses: number;
  ttlDays: number;
  impression: string | null;
  source: InviteRow["source"];
}

/** 写入一张邀请：链接令牌和内测码只在这里返回一次，库里只存哈希。 */
function insertInvite(q: Q, groupId: string, inviterId: string, invite: NewInvite, now: Date): CreateInviteResponse {
  const token = newInviteToken();
  const code = newInviteCode();
  const row: InviteRow = {
    id: randomId(),
    groupId,
    inviterId,
    tokenHash: hashToken(token),
    codeHash: hashInviteCode(token, code),
    maxUses: invite.maxUses,
    usedCount: 0,
    failedAttempts: 0,
    lockedAt: null,
    expiresAt: new Date(now.getTime() + invite.ttlDays * DAY_MS),
    revokedAt: null,
    impression: invite.impression,
    source: invite.source,
    createdAt: now,
  };
  q.insert(invites).values(row).run();
  return { invite: toSummary(row, now), token, linkPath: `${INVITE_LINK_PREFIX}${token}`, code };
}

/** 群成员生成一份邀请。 */
export function createInvite(
  db: Db,
  groupId: string,
  inviterId: string,
  request: CreateInviteRequest,
  settings: AccountSettings,
  now: Date,
): CreateInviteResponse {
  requireMember(db, groupId, inviterId);
  const maxUses = pickLimit(request.maxUses, settings.inviteMaxUses, settings.inviteMaxUsesLimit, "可用次数");
  const ttlDays = pickLimit(request.ttlDays, settings.inviteTtlDays, settings.inviteTtlDaysLimit, "有效天数");
  const impression =
    request.impression === undefined || request.impression.trim() === ""
      ? null
      : cleanText(request.impression, "印象", IMPRESSION_MAX_LENGTH);
  return insertInvite(db, groupId, inviterId, { maxUses, ttlDays, impression, source: "link" }, now);
}

/**
 * 通讯录邀请（FEY-C-31）：从通讯录挑了几个人，就一次生成几份，每人一份。
 * 只收份数，不收名字和号码；不带首条印象。几份在同一个事务里写，一起成功或一起失败。
 */
export function createContactInvites(
  db: Db,
  groupId: string,
  inviterId: string,
  count: number,
  settings: AccountSettings,
  now: Date,
): CreateContactInvitesResponse {
  const limit = settings.contactInviteBatchLimit;
  if (!Number.isInteger(count) || count < 1 || count > limit) throw invalidInput(`一次最多邀请 ${limit} 人`);
  const invite: NewInvite = {
    maxUses: settings.contactInviteMaxUses,
    ttlDays: settings.contactInviteTtlDays,
    impression: null,
    source: "contacts",
  };
  return db.transaction(
    (tx) => {
      requireMember(tx, groupId, inviterId);
      return { invites: Array.from({ length: count }, () => insertInvite(tx, groupId, inviterId, invite, now)) };
    },
    { behavior: "immediate" },
  );
}

/** “我发出的”：只列当前用户在这个群发出的邀请。 */
export function listMyInvites(db: Db, groupId: string, inviterId: string, now: Date): InviteSummary[] {
  requireMember(db, groupId, inviterId);
  return db
    .select()
    .from(invites)
    .where(and(eq(invites.groupId, groupId), eq(invites.inviterId, inviterId)))
    .orderBy(desc(invites.createdAt))
    .all()
    .map((invite) => toSummary(invite, now));
}

/** 撤销：只有邀请人本人能撤自己发出的邀请。撤销后链接立即失效。 */
export function revokeInvite(db: Db, groupId: string, inviteId: string, userId: string, now: Date): InviteSummary {
  requireMember(db, groupId, userId);
  const invite = db
    .select()
    .from(invites)
    .where(and(eq(invites.id, inviteId), eq(invites.groupId, groupId)))
    .get();
  if (!invite || invite.inviterId !== userId) throw forbidden();
  if (!invite.revokedAt) {
    db.update(invites)
      .set({ revokedAt: now })
      .where(and(eq(invites.id, invite.id), isNull(invites.revokedAt)))
      .run();
  }
  const updated = db.select().from(invites).where(eq(invites.id, invite.id)).get() as InviteRow;
  return toSummary(updated, now);
}

function findByToken(q: Q, token: string): InviteRow | undefined {
  if (token.length === 0 || token.length > 100) return undefined;
  return q
    .select()
    .from(invites)
    .where(eq(invites.tokenHash, hashToken(token)))
    .get();
}

/** 打开邀请链接：只返回邀请人昵称和群名，不返回群里任何内容，也不返回印象。 */
export function previewInvite(db: Db, token: string, now: Date): InvitePreviewResponse {
  const invite = findByToken(db, token);
  if (!invite) throw inviteNotFound();
  const status = inviteStatus(invite, now);
  if (status !== "active") throw STATUS_FAILURES[status]();
  const row = db
    .select({ inviterNickname: users.nickname, groupName: groups.name })
    .from(invites)
    .innerJoin(users, eq(users.id, invites.inviterId))
    .innerJoin(groups, eq(groups.id, invites.groupId))
    .where(eq(invites.id, invite.id))
    .get();
  if (!row) throw inviteNotFound();
  return { inviterNickname: row.inviterNickname, groupName: row.groupName };
}

export interface AcceptInput {
  token: string;
  code: string;
  nickname?: string | undefined;
  currentUser: UserRow | null;
  /** 新建邮箱账号时的邮箱和密码哈希；已登录或建老式账号时不传。 */
  credentials?: NewCredentials | null;
}

export interface AcceptResult {
  response: InviteAcceptResponse;
  sessionToken: string | null;
}

type AcceptOutcome = { ok: true; result: AcceptResult } | { ok: false; failure: ApiFailure };

/**
 * 邀请上的首条印象（交互稿 v2 A5）：进群时作为邀请人写的一条，先送到新成员的待收，
 * 新成员点“收下”才出现在主页上，“先跳过”就一直留在待收（G1）。
 * 邀请人已经不在群里、或者新成员不收邀请人的投稿（拒收、关了这个群、有屏蔽）时不送，返回 null。
 */
function sendImpression(tx: Q, invite: InviteRow, userId: string, now: Date): string | null {
  if (invite.impression === null || invite.inviterId === userId) return null;
  if (!isMember(tx, invite.groupId, invite.inviterId)) return null;
  if (isEntriesClosed(tx, invite.groupId, invite.inviterId, userId)) return null;
  const id = randomId();
  tx.insert(profileEntries)
    .values({
      id,
      groupId: invite.groupId,
      authorId: invite.inviterId,
      recipientId: userId,
      kind: "story",
      text: invite.impression,
      tag: null,
      status: "pending",
      clientId: null,
      createdAt: now,
    })
    .run();
  return id;
}

/**
 * 接受邀请。整个过程在一个 IMMEDIATE 事务里：
 * - 输错内测码时累加错误次数，到上限就锁定；错误次数要落库，所以失败也提交事务，出了事务再报错。
 * - 输对时用条件更新扣减用量（没撤销、没锁定、没过期、还有余量才扣），
 *   两个人同时用同一张一次性邀请，只有一个能扣成功。
 */
export function acceptInvite(db: Db, input: AcceptInput, settings: AccountSettings, now: Date): AcceptResult {
  const nickname = input.currentUser ? null : cleanNickname(input.nickname);
  const outcome = db.transaction(
    (tx): AcceptOutcome => {
      const invite = findByToken(tx, input.token);
      if (!invite) return { ok: false, failure: inviteNotFound() };
      const status = inviteStatus(invite, now);
      if (status !== "active") return { ok: false, failure: STATUS_FAILURES[status]() };

      if (!hashesEqual(hashInviteCode(input.token, input.code), invite.codeHash)) {
        const failed = invite.failedAttempts + 1;
        const locked = failed >= settings.inviteCodeMaxAttempts;
        tx.update(invites)
          .set({ failedAttempts: sql`${invites.failedAttempts} + 1`, ...(locked ? { lockedAt: now } : {}) })
          .where(eq(invites.id, invite.id))
          .run();
        if (locked) return { ok: false, failure: STATUS_FAILURES.locked() };
        return {
          ok: false,
          failure: new ApiFailure(400, "wrong_code", "内测码不对", {
            attemptsLeft: settings.inviteCodeMaxAttempts - failed,
          }),
        };
      }

      if (input.currentUser && isMember(tx, invite.groupId, input.currentUser.id)) {
        return { ok: false, failure: new ApiFailure(409, "already_member", "你已经在这个群里了") };
      }

      const consumed = tx
        .update(invites)
        .set({ usedCount: sql`${invites.usedCount} + 1`, failedAttempts: 0 })
        .where(
          and(
            eq(invites.id, invite.id),
            lt(invites.usedCount, invites.maxUses),
            isNull(invites.revokedAt),
            isNull(invites.lockedAt),
            gt(invites.expiresAt, now),
          ),
        )
        .run().changes;
      if (consumed !== 1) return { ok: false, failure: STATUS_FAILURES.used_up() };

      let user = input.currentUser;
      let recoveryCode: string | null = null;
      let sessionToken: string | null = null;
      if (!user) {
        const created = createUser(tx, nickname as string, now, input.credentials ?? null);
        user = created.user;
        recoveryCode = created.recoveryCode;
        sessionToken = createSession(tx, user.id, now, settings.sessionTtlDays).token;
      }
      tx.insert(memberships)
        .values({ groupId: invite.groupId, userId: user.id, inviteId: invite.id, joinedAt: now })
        .run();

      const context = tx
        .select({ groupName: groups.name, inviterNickname: users.nickname })
        .from(groups)
        .innerJoin(users, eq(users.id, invite.inviterId))
        .where(eq(groups.id, invite.groupId))
        .get();
      if (!context) throw new Error("邀请对应的群或邀请人不存在");
      const impressionEntryId = sendImpression(tx, invite, user.id, now);
      const response: InviteAcceptResponse = {
        user,
        group: { id: invite.groupId, name: context.groupName },
        inviterNickname: context.inviterNickname,
        impression: invite.impression,
        impressionEntryId,
      };
      if (recoveryCode !== null) response.recoveryCode = recoveryCode;
      return { ok: true, result: { response, sessionToken } };
    },
    { behavior: "immediate" },
  );
  if (!outcome.ok) throw outcome.failure;
  return outcome.result;
}
