import { SESSION_COOKIE } from "@friends-eye/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AccountSettings } from "../config.js";
import type { Db } from "../db/index.js";
import { type CurrentSession, findSession } from "../domain/accounts.js";
import { unauthorized } from "../domain/errors.js";

const DAY_SECONDS = 24 * 60 * 60;

/** 从 Cookie 头里取出会话令牌；令牌是 base64url，不需要解码。 */
export function readSessionToken(request: FastifyRequest): string | null {
  const header = request.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : null;
  }
  return null;
}

function cookieAttributes(settings: AccountSettings, maxAgeSeconds: number): string {
  const parts = ["Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (settings.cookieSecure) parts.push("Secure");
  return parts.join("; ");
}

export function setSessionCookie(reply: FastifyReply, token: string, settings: AccountSettings): void {
  reply.header(
    "set-cookie",
    `${SESSION_COOKIE}=${token}; ${cookieAttributes(settings, settings.sessionTtlDays * DAY_SECONDS)}`,
  );
}

export function clearSessionCookie(reply: FastifyReply, settings: AccountSettings): void {
  reply.header("set-cookie", `${SESSION_COOKIE}=; ${cookieAttributes(settings, 0)}`);
}

export function currentSession(db: Db, request: FastifyRequest, now: Date): CurrentSession | null {
  const token = readSessionToken(request);
  return token ? findSession(db, token, now) : null;
}

export function requireSession(db: Db, request: FastifyRequest, now: Date): CurrentSession {
  const session = currentSession(db, request, now);
  if (!session) throw unauthorized();
  return session;
}
