import { Writable } from "node:stream";
import { SESSION_COOKIE } from "@friends-eye/shared";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { buildApp } from "../src/app.js";
import { type AccountSettings, DEFAULT_ACCOUNT_SETTINGS } from "../src/config.js";
import { type DbHandle, openDatabase } from "../src/db/index.js";
import { runMigrations } from "../src/db/migrate.js";
import { createGroupCode } from "../src/domain/groups.js";

export interface TestApp {
  app: FastifyInstance;
  database: DbHandle;
  clock: { now: Date };
  logs: string[];
  /** 生成一个建群码（运营者命令的同一个函数）。 */
  groupCode(options?: { maxUses?: number; ttlDays?: number }): string;
  close(): Promise<void>;
}

export const T0 = new Date("2026-12-20T00:00:00.000Z");

export function buildTestApp(overrides: Partial<AccountSettings> = {}, path = ":memory:"): TestApp {
  const database = openDatabase(path);
  runMigrations(database.db);
  const clock = { now: new Date(T0) };
  const logs: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logs.push(String(chunk));
      callback();
    },
  });
  const app = buildApp(
    { db: database.db, settings: { ...DEFAULT_ACCOUNT_SETTINGS, ...overrides }, now: () => clock.now },
    { logger: { level: "info", stream } },
  );
  return {
    app,
    database,
    clock,
    logs,
    groupCode: (options = {}) =>
      createGroupCode(database.db, { maxUses: options.maxUses ?? 1, ttlDays: options.ttlDays ?? 7 }, clock.now).code,
    close: async () => {
      await app.close();
      database.close();
    },
  };
}

/** 从 set-cookie 里取会话令牌，拼成下一次请求的 Cookie 头。 */
export function sessionCookie(response: LightMyRequestResponse): string {
  const header = response.headers["set-cookie"];
  const raw = Array.isArray(header) ? header[0] : header;
  const match = raw?.match(new RegExp(`${SESSION_COOKIE}=([^;]*)`));
  if (!match?.[1]) throw new Error(`没有种下会话 Cookie：${String(raw)}`);
  return `${SESSION_COOKIE}=${match[1]}`;
}

export function tokenOf(cookie: string): string {
  return cookie.slice(SESSION_COOKIE.length + 1);
}

export interface Member {
  cookie: string;
  userId: string;
  recoveryCode: string;
}

export interface SeededGroup {
  groupId: string;
  owner: Member;
}

/** 种子用户凭建群码建群。 */
export async function seedGroup(t: TestApp, name = "深夜食堂", nickname = "阿哲"): Promise<SeededGroup> {
  const response = await t.app.inject({
    method: "POST",
    url: "/api/groups",
    payload: { groupCode: t.groupCode(), name, nickname },
  });
  if (response.statusCode !== 201) throw new Error(`建群失败：${response.body}`);
  const body = response.json();
  return {
    groupId: body.group.id,
    owner: { cookie: sessionCookie(response), userId: body.user.id, recoveryCode: body.recoveryCode },
  };
}

export async function createInvite(
  t: TestApp,
  groupId: string,
  cookie: string,
  payload: Record<string, unknown> = {},
): Promise<{ id: string; token: string; code: string; linkPath: string; expiresAt: string; maxUses: number }> {
  const response = await t.app.inject({
    method: "POST",
    url: `/api/groups/${groupId}/invites`,
    headers: { cookie },
    payload,
  });
  if (response.statusCode !== 201) throw new Error(`生成邀请失败：${response.body}`);
  const body = response.json();
  return { ...body.invite, token: body.token, code: body.code, linkPath: body.linkPath };
}

export function accept(t: TestApp, payload: Record<string, unknown>, cookie?: string) {
  return t.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload,
    ...(cookie ? { headers: { cookie } } : {}),
  });
}

/** 新人凭邀请入群。 */
export async function join(t: TestApp, groupId: string, inviterCookie: string, nickname: string): Promise<Member> {
  const invite = await createInvite(t, groupId, inviterCookie);
  const response = await accept(t, { token: invite.token, code: invite.code, nickname });
  if (response.statusCode !== 200) throw new Error(`入群失败：${response.body}`);
  const body = response.json();
  return { cookie: sessionCookie(response), userId: body.user.id, recoveryCode: body.recoveryCode };
}

/** 一个不会在码里出现的错误内测码。 */
export function wrongCode(code: string): string {
  return code === "222222" ? "333333" : "222222";
}
