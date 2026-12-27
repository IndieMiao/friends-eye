import { type AccountInfoResponse, NICKNAME_MAX_LENGTH } from "@friends-eye/shared";
import { and, eq, gt, isNotNull, isNull, ne } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { sessions, transferCodes, users } from "../db/schema.js";
import { ApiFailure } from "./errors.js";
import {
  hashCode,
  hashToken,
  newRecoveryCode,
  newSessionToken,
  newTransferCode,
  normalizeCode,
  randomId,
} from "./secrets.js";
import { cleanLine } from "./text.js";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** 既能传数据库，也能传事务。 */
export type Q = Db | Tx;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
/** 会话的“最近使用”时间最多隔这么久才写一次，避免每个请求都写库。 */
const LAST_SEEN_RESOLUTION_MS = 5 * MINUTE_MS;

export interface UserRow {
  id: string;
  nickname: string;
}

export interface CurrentSession {
  sessionId: string;
  user: UserRow;
}

export function cleanNickname(nickname: string | undefined): string {
  if (nickname === undefined) throw new ApiFailure(400, "invalid_input", "请设一个昵称");
  return cleanLine(nickname, "昵称", NICKNAME_MAX_LENGTH);
}

/** 新账号的邮箱和密码：邮箱已规整（cleanEmail），密码已哈希（hashPassword）。 */
export interface NewCredentials {
  email: string;
  passwordHash: string;
}

const emailTaken = () => new ApiFailure(409, "email_taken", "这个邮箱已经被用了");

/** 邮箱已被别的账号用了就报 409；调用方要在同一个事务里接着写，避免两人同时抢同一个邮箱。 */
function assertEmailFree(q: Q, email: string): void {
  const taken = q.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
  if (taken) throw emailTaken();
}

/**
 * 建账号。带邮箱和密码时建邮箱账号，不给恢复码（返回 null，要的话在设置里自己生成）；
 * 不带时沿用老做法，返回只给用户看这一次的恢复码。库里只存哈希。
 */
export function createUser(
  q: Q,
  nickname: string,
  now: Date,
  credentials: NewCredentials | null = null,
): { user: UserRow; recoveryCode: string | null } {
  const user = { id: randomId(), nickname };
  const code = newRecoveryCode();
  if (credentials) assertEmailFree(q, credentials.email);
  q.insert(users)
    .values({
      ...user,
      // 邮箱账号的这个码谁都没见过，等于还没有恢复码；列不许为空，所以照样存一个随机码的哈希。
      recoveryCodeHash: hashCode(code),
      recoveryCodeSetAt: credentials ? null : now,
      email: credentials?.email ?? null,
      passwordHash: credentials?.passwordHash ?? null,
      createdAt: now,
    })
    .run();
  return { user, recoveryCode: credentials ? null : code };
}

export function getAccountInfo(q: Q, userId: string): AccountInfoResponse {
  const row = q
    .select({ email: users.email, recoveryCodeSetAt: users.recoveryCodeSetAt })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!row) throw new Error("账号不存在");
  return { email: row.email, hasRecoveryCode: row.recoveryCodeSetAt !== null };
}

/** 按规整后的邮箱找能用密码登录的账号。 */
export function findPasswordAccount(db: Db, email: string): { user: UserRow; passwordHash: string } | null {
  const row = db
    .select({ id: users.id, nickname: users.nickname, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email))
    .get();
  if (!row?.passwordHash) return null;
  return { user: { id: row.id, nickname: row.nickname }, passwordHash: row.passwordHash };
}

/** 按规整后的邮箱找账号（不管有没有密码），运营命令用。 */
export function findUserByEmail(db: Db, email: string): UserRow | null {
  return db.select({ id: users.id, nickname: users.nickname }).from(users).where(eq(users.email, email)).get() ?? null;
}

export function getPasswordHash(db: Db, userId: string): string | null {
  return (
    db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).get()?.passwordHash ?? null
  );
}

/** 老账号绑定邮箱和密码；已经绑定过的不能再绑（改邮箱不在 FEY-C-59 范围）。 */
export function bindEmail(db: Db, userId: string, credentials: NewCredentials): AccountInfoResponse {
  return db.transaction(
    (tx) => {
      if (getAccountInfo(tx, userId).email !== null) {
        throw new ApiFailure(409, "email_already_set", "已经绑定过邮箱了");
      }
      assertEmailFree(tx, credentials.email);
      tx.update(users)
        .set({ email: credentials.email, passwordHash: credentials.passwordHash })
        .where(eq(users.id, userId))
        .run();
      return getAccountInfo(tx, userId);
    },
    { behavior: "immediate" },
  );
}

/** 换上新密码，除 keepSessionId 外的设备全部退出（密码可能泄露了）。 */
export function setPassword(db: Db, userId: string, passwordHash: string, keepSessionId: string, now: Date): void {
  db.transaction(
    (tx) => {
      tx.update(users).set({ passwordHash }).where(eq(users.id, userId)).run();
      revokeOtherSessions(tx, userId, now, keepSessionId);
    },
    { behavior: "immediate" },
  );
}

export function createSession(q: Q, userId: string, now: Date, ttlDays: number): { token: string; sessionId: string } {
  const token = newSessionToken();
  const sessionId = randomId();
  q.insert(sessions)
    .values({
      id: sessionId,
      userId,
      tokenHash: hashToken(token),
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + ttlDays * DAY_MS),
    })
    .run();
  return { token, sessionId };
}

/** 按 Cookie 里的令牌找有效会话；过期、已退出的都算没登录。 */
export function findSession(db: Db, token: string, now: Date): CurrentSession | null {
  const row = db
    .select({
      sessionId: sessions.id,
      lastSeenAt: sessions.lastSeenAt,
      userId: users.id,
      nickname: users.nickname,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .get();
  if (!row) return null;
  if (now.getTime() - row.lastSeenAt.getTime() > LAST_SEEN_RESOLUTION_MS) {
    db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.sessionId)).run();
  }
  return { sessionId: row.sessionId, user: { id: row.userId, nickname: row.nickname } };
}

export function revokeSession(db: Db, userId: string, sessionId: string, now: Date): boolean {
  const result = db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .run();
  return result.changes === 1;
}

/** 退出这个账号除 keepSessionId 之外的所有会话（不传就全部退出）。 */
export function revokeOtherSessions(q: Q, userId: string, now: Date, keepSessionId?: string): number {
  const conditions = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
  if (keepSessionId !== undefined) conditions.push(ne(sessions.id, keepSessionId));
  return q
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(...conditions))
    .run().changes;
}

export function listSessions(db: Db, userId: string, currentSessionId: string, now: Date) {
  return db
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .orderBy(sessions.createdAt)
    .all()
    .map((s) => ({
      id: s.id,
      current: s.id === currentSessionId,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
    }));
}

const recoveryCodeInvalid = () => new ApiFailure(401, "recovery_code_invalid", "恢复码不对，或者已经用过");

/**
 * 换设备或忘记密码：凭恢复码登录。恢复码用过即作废并换成新的（只返回这一次），
 * 这个账号原来所有设备上的会话一并退出（旧手机可能丢了）。
 * 带 newPasswordHash 时顺便换上新密码；没绑定邮箱的账号不能设密码，整个操作作废、恢复码不消耗。
 */
export function recoverWithCode(
  db: Db,
  recoveryCode: string,
  now: Date,
  sessionTtlDays: number,
  newPasswordHash: string | null = null,
): { user: UserRow; recoveryCode: string; token: string } {
  if (normalizeCode(recoveryCode).length === 0) throw recoveryCodeInvalid();
  return db.transaction(
    (tx) => {
      const row = tx
        .select({ id: users.id, nickname: users.nickname, email: users.email })
        .from(users)
        .where(and(eq(users.recoveryCodeHash, hashCode(recoveryCode)), isNotNull(users.recoveryCodeSetAt)))
        .get();
      if (!row) throw recoveryCodeInvalid();
      if (newPasswordHash !== null && row.email === null) {
        throw new ApiFailure(409, "email_not_set", "这个账号还没绑定邮箱，不能设密码");
      }
      const user = { id: row.id, nickname: row.nickname };
      const nextCode = newRecoveryCode();
      // 条件更新：两个请求同时拿同一个恢复码来，只有一个能换成功。
      const changed = tx
        .update(users)
        .set({
          recoveryCodeHash: hashCode(nextCode),
          recoveryCodeSetAt: now,
          ...(newPasswordHash !== null ? { passwordHash: newPasswordHash } : {}),
        })
        .where(and(eq(users.id, user.id), eq(users.recoveryCodeHash, hashCode(recoveryCode))))
        .run().changes;
      if (changed !== 1) throw recoveryCodeInvalid();
      revokeOtherSessions(tx, user.id, now);
      const { token } = createSession(tx, user.id, now, sessionTtlDays);
      return { user, recoveryCode: nextCode, token };
    },
    { behavior: "immediate" },
  );
}

/** 已登录时生成或重新生成恢复码，旧的立即作废。 */
export function regenerateRecoveryCode(db: Db, userId: string, now: Date): string {
  const code = newRecoveryCode();
  db.update(users)
    .set({ recoveryCodeHash: hashCode(code), recoveryCodeSetAt: now })
    .where(eq(users.id, userId))
    .run();
  return code;
}

/** 已登录的设备生成一次性设备转移码；同一账号之前没用的转移码一并作废。 */
export function createTransferCode(db: Db, userId: string, now: Date, ttlMinutes: number) {
  return db.transaction(
    (tx) => {
      tx.update(transferCodes)
        .set({ usedAt: now })
        .where(and(eq(transferCodes.userId, userId), isNull(transferCodes.usedAt)))
        .run();
      const code = newTransferCode();
      const expiresAt = new Date(now.getTime() + ttlMinutes * MINUTE_MS);
      tx.insert(transferCodes)
        .values({ id: randomId(), userId, codeHash: hashCode(code), expiresAt, createdAt: now })
        .run();
      return { code, expiresAt: expiresAt.toISOString() };
    },
    { behavior: "immediate" },
  );
}

/** 新设备输入转移码登录；码用一次就失效，旧设备保持登录。 */
export function redeemTransferCode(
  db: Db,
  code: string,
  now: Date,
  sessionTtlDays: number,
): { user: UserRow; token: string } {
  const invalid = () => new ApiFailure(401, "transfer_code_invalid", "转移码不对、已过期或已用过");
  if (normalizeCode(code).length === 0) throw invalid();
  return db.transaction(
    (tx) => {
      const row = tx
        .select({ id: transferCodes.id, userId: users.id, nickname: users.nickname })
        .from(transferCodes)
        .innerJoin(users, eq(users.id, transferCodes.userId))
        .where(
          and(
            eq(transferCodes.codeHash, hashCode(code)),
            isNull(transferCodes.usedAt),
            gt(transferCodes.expiresAt, now),
          ),
        )
        .get();
      if (!row) throw invalid();
      const changed = tx
        .update(transferCodes)
        .set({ usedAt: now })
        .where(and(eq(transferCodes.id, row.id), isNull(transferCodes.usedAt)))
        .run().changes;
      if (changed !== 1) throw invalid();
      const { token } = createSession(tx, row.userId, now, sessionTtlDays);
      return { user: { id: row.userId, nickname: row.nickname }, token };
    },
    { behavior: "immediate" },
  );
}
