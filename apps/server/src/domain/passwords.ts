import { randomBytes, type ScryptOptions, scrypt, timingSafeEqual } from "node:crypto";
import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH } from "@friends-eye/shared";
import type { NewCredentials } from "./accounts.js";
import { ApiFailure } from "./errors.js";

/**
 * 邮箱和密码（FEY-C-59）。密码用 scrypt 加盐慢哈希，库里存成
 * `scrypt$<log2 N>$<r>$<p>$<盐 base64url>$<哈希 base64url>`，参数跟着哈希走，以后调高成本不影响老密码。
 */
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 32;

function deriveKey(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  // scrypt 要 128·N·r 字节内存，Node 默认上限 32 MiB 不够 N=2^15，按需放宽。
  const options: ScryptOptions = { N: 2 ** logN, r, p, maxmem: 256 * 2 ** logN * r };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFC"), salt, KEY_BYTES, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string, logN: number): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, logN, SCRYPT_R, SCRYPT_P);
  return ["scrypt", logN, SCRYPT_R, SCRYPT_P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** 核对密码；哈希格式不认识时当作不对。 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [logN, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  if (![logN, r, p].every((n) => Number.isInteger(n) && n > 0) || logN > 20) return false;
  const expected = Buffer.from(parts[5] as string, "base64url");
  const key = await deriveKey(password, Buffer.from(parts[4] as string, "base64url"), logN, r, p);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

const dummyHashes = new Map<number, Promise<string>>();

/**
 * 邮箱没注册时也照样算一遍哈希再报错，让“邮箱不存在”和“密码不对”花的时间差不多，
 * 不能凭响应快慢猜出邮箱有没有注册。
 */
export async function verifyAgainstDummy(password: string, logN: number): Promise<false> {
  let dummy = dummyHashes.get(logN);
  if (!dummy) {
    dummy = hashPassword(randomBytes(SALT_BYTES).toString("base64url"), logN);
    dummyHashes.set(logN, dummy);
  }
  await verifyPassword(password, await dummy);
  return false;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/u;

/** 邮箱去掉首尾空白、统一成小写后存和比；不发验证邮件，只查格式。 */
export function cleanEmail(email: string): string {
  const cleaned = email.normalize("NFC").trim().toLowerCase();
  if (cleaned.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(cleaned) || /\p{Cc}/u.test(cleaned)) {
    throw new ApiFailure(400, "email_invalid", "邮箱格式不对");
  }
  return cleaned;
}

/** 新密码只查长度（按字符计），不去空白、不限字符种类。 */
export function checkNewPassword(password: string, minLength: number): string {
  const length = [...password].length;
  if (length < minLength) throw new ApiFailure(400, "password_too_short", `密码至少 ${minLength} 位`);
  if (length > PASSWORD_MAX_LENGTH) throw new ApiFailure(400, "invalid_input", `密码最多 ${PASSWORD_MAX_LENGTH} 位`);
  return password;
}

/**
 * 未登录建账号时读请求里的邮箱和密码（FEY-C-59）：两项都带才建邮箱账号，都不带返回 null 建老式账号，只带一项算输错。
 * 先查格式再算哈希；哈希要几十毫秒，放在事务外面算。
 */
export async function readNewCredentials(
  body: { email?: string | undefined; password?: string | undefined },
  settings: { passwordMinLength: number; passwordScryptLogN: number },
): Promise<NewCredentials | null> {
  if (body.email === undefined && body.password === undefined) return null;
  if (body.email === undefined) throw new ApiFailure(400, "email_invalid", "请填邮箱");
  if (body.password === undefined) throw new ApiFailure(400, "password_too_short", "请设一个密码");
  const email = cleanEmail(body.email);
  const password = checkNewPassword(body.password, settings.passwordMinLength);
  return { email, passwordHash: await hashPassword(password, settings.passwordScryptLogN) };
}
