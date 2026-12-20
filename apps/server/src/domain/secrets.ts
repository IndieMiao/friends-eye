import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { INVITE_CODE_LENGTH } from "@friends-eye/shared";

/**
 * 所有令牌和码都用 node:crypto 的安全随机数生成，库里只存 SHA-256 哈希。
 * 码只用不易看错的字符：数字 2–9 加去掉 I、O 的 24 个大写字母，共 32 个，每个字符 5 位熵。
 */
export const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function randomId(): string {
  return randomUUID();
}

/** 128 位随机令牌（邀请链接）。 */
export function newInviteToken(): string {
  return randomBytes(16).toString("base64url");
}

/** 256 位随机令牌（会话 Cookie）。 */
export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function randomCode(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** 每张邀请单独的内测码，6 位，约 30 位熵；靠错误次数锁定防猜。 */
export function newInviteCode(): string {
  return randomCode(INVITE_CODE_LENGTH);
}

/** 建群码：12 位，约 60 位熵，显示成 XXXX-XXXX-XXXX。 */
export function newGroupCode(): string {
  return groupBy4(randomCode(12));
}

/** 恢复码：16 位，约 80 位熵，单凭它就能找回账号，显示成 XXXX-XXXX-XXXX-XXXX。 */
export function newRecoveryCode(): string {
  return groupBy4(randomCode(16));
}

/** 设备转移码：8 位，约 40 位熵，10 分钟有效、用一次就失效。 */
export function newTransferCode(): string {
  return groupBy4(randomCode(8));
}

function groupBy4(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** 用户输入的码统一成大写，去掉空格和连字符。 */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** 码的哈希：先规整再哈希，用户输入带不带连字符、大小写都能对上。 */
export function hashCode(code: string): string {
  return sha256Hex(`code:${normalizeCode(code)}`);
}

export function hashToken(token: string): string {
  return sha256Hex(`token:${token}`);
}

/** 内测码以邀请令牌加盐：数据库里没有令牌明文，泄露了也没法离线穷举 6 位码。 */
export function hashInviteCode(token: string, code: string): string {
  return sha256Hex(`invite-code:${token}:${normalizeCode(code)}`);
}

export function hashesEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}
