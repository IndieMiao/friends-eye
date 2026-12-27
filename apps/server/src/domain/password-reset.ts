import { randomInt } from "node:crypto";
import { PASSWORD_RESET_CODE_LENGTH } from "@friends-eye/shared";
import { and, desc, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { passwordResetCodes, users } from "../db/schema.js";
import { createSession, revokeOtherSessions, type UserRow } from "./accounts.js";
import { ApiFailure } from "./errors.js";
import { hashesEqual, randomId, sha256Hex } from "./secrets.js";

/**
 * 用邮箱验证码重置密码（FEY-C-121）。
 * 验证码 6 位数字，有效期按配置（默认 15 分钟），用一次就作废，输错到上限也作废；每个账号同时只有一个有效的码。
 * 库里只存以本行编号加盐的哈希。邮箱没注册、码不对、过期、用过都报同一句话。
 */

const MINUTE_MS = 60 * 1000;
const CODE_PATTERN = new RegExp(`^\\d{${PASSWORD_RESET_CODE_LENGTH}}$`);

export const resetCodeInvalid = () => new ApiFailure(401, "reset_code_invalid", "验证码不对或已过期，请重新获取");

export function newResetCode(): string {
  return randomInt(10 ** PASSWORD_RESET_CODE_LENGTH)
    .toString()
    .padStart(PASSWORD_RESET_CODE_LENGTH, "0");
}

/** 验证码的哈希以本行编号加盐，库里两行同样的码哈希也不同。 */
export function hashResetCode(rowId: string, code: string): string {
  return sha256Hex(`password-reset:${rowId}:${code}`);
}

/** 用户输入的验证码去掉空白；不是 6 位数字时返回 null。 */
export function normalizeResetCode(input: string): string | null {
  const code = input.replace(/\s/g, "");
  return CODE_PATTERN.test(code) ? code : null;
}

/**
 * 给这个邮箱（已规整）对应的账号生成新验证码，返回明文（只用来发信）；邮箱没注册或没设密码时返回 null。
 * 这个账号之前的码一并删掉，顺便清掉所有账号已过期的码。
 */
export function issueResetCode(db: Db, email: string, now: Date, ttlMinutes: number): string | null {
  return db.transaction(
    (tx) => {
      tx.delete(passwordResetCodes).where(lte(passwordResetCodes.expiresAt, now)).run();
      const user = tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), isNotNull(users.passwordHash)))
        .get();
      if (!user) return null;
      tx.delete(passwordResetCodes).where(eq(passwordResetCodes.userId, user.id)).run();
      const id = randomId();
      const code = newResetCode();
      tx.insert(passwordResetCodes)
        .values({
          id,
          userId: user.id,
          codeHash: hashResetCode(id, code),
          expiresAt: new Date(now.getTime() + ttlMinutes * MINUTE_MS),
          createdAt: now,
        })
        .run();
      return code;
    },
    { behavior: "immediate" },
  );
}

type ResetOutcome = { ok: true; user: UserRow; token: string } | { ok: false };

/**
 * 凭邮箱（已规整）和验证码换上新密码（已哈希）。成功后码作废，这个账号原来所有设备上的会话一并退出，
 * 再给当前设备开一个新会话（和用恢复码找回一致）。码输错时记一次，到 maxAttempts 次就作废。
 */
export function resetPasswordWithCode(
  db: Db,
  input: { email: string; code: string; newPasswordHash: string },
  now: Date,
  settings: { maxAttempts: number; sessionTtlDays: number },
): { user: UserRow; token: string } {
  const code = normalizeResetCode(input.code);
  if (code === null) throw resetCodeInvalid();
  // 输错次数要记下来，所以事务里不抛错，提交后再按结果报错。
  const outcome = db.transaction(
    (tx): ResetOutcome => {
      const user = tx
        .select({ id: users.id, nickname: users.nickname })
        .from(users)
        .where(and(eq(users.email, input.email), isNotNull(users.passwordHash)))
        .get();
      if (!user) return { ok: false };
      const row = tx
        .select({
          id: passwordResetCodes.id,
          codeHash: passwordResetCodes.codeHash,
          failedAttempts: passwordResetCodes.failedAttempts,
        })
        .from(passwordResetCodes)
        .where(
          and(
            eq(passwordResetCodes.userId, user.id),
            isNull(passwordResetCodes.usedAt),
            gt(passwordResetCodes.expiresAt, now),
          ),
        )
        .orderBy(desc(passwordResetCodes.createdAt))
        .get();
      if (!row) return { ok: false };
      if (!hashesEqual(hashResetCode(row.id, code), row.codeHash)) {
        const failedAttempts = row.failedAttempts + 1;
        tx.update(passwordResetCodes)
          .set({ failedAttempts, ...(failedAttempts >= settings.maxAttempts ? { usedAt: now } : {}) })
          .where(eq(passwordResetCodes.id, row.id))
          .run();
        return { ok: false };
      }
      // 条件更新：两个请求同时拿同一个码来，只有一个能用上。
      const claimed = tx
        .update(passwordResetCodes)
        .set({ usedAt: now })
        .where(and(eq(passwordResetCodes.id, row.id), isNull(passwordResetCodes.usedAt)))
        .run().changes;
      if (claimed !== 1) return { ok: false };
      tx.update(users).set({ passwordHash: input.newPasswordHash }).where(eq(users.id, user.id)).run();
      revokeOtherSessions(tx, user.id, now);
      const { token } = createSession(tx, user.id, now, settings.sessionTtlDays);
      return { ok: true, user, token };
    },
    { behavior: "immediate" },
  );
  if (!outcome.ok) throw resetCodeInvalid();
  return { user: outcome.user, token: outcome.token };
}

export function resetCodeEmail(code: string, ttlMinutes: number): { subject: string; text: string } {
  return {
    subject: "朋友眼里的我：重置密码的验证码",
    text: [
      `你的验证码是 ${code}，${ttlMinutes} 分钟内有效，只能用一次。`,
      "",
      "回到重置密码的页面，填这个验证码和新密码。重置后，其它设备上的登录会退出。",
      "如果不是你本人在重置密码，不用理会这封邮件，你的密码不会改。",
    ].join("\n"),
  };
}
