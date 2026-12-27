import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { Writable } from "node:stream";
import { SESSION_COOKIE } from "@friends-eye/shared";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { type AppDeps, buildApp } from "../src/app.js";
import {
  type AccountSettings,
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_PHOTO_SETTINGS,
  DEFAULT_REACTION_SETTINGS,
  type PhotoSettings,
  type ReactionSettings,
} from "../src/config.js";
import { type DbHandle, openDatabase } from "../src/db/index.js";
import { runMigrations } from "../src/db/migrate.js";
import { GameService, type GameServiceOptions } from "../src/domain/game-service.js";
import { createGroupCode } from "../src/domain/groups.js";
import type { SuperReactionAllowance } from "../src/domain/super-reactions.js";
import { LocalDiskPhotoStore } from "../src/storage/photo-store.js";

export interface TestApp {
  app: FastifyInstance;
  database: DbHandle;
  clock: { now: Date };
  logs: string[];
  /** 这个测试专用的照片目录，close 时删掉。 */
  photoDir: string;
  photoStore: LocalDiskPhotoStore;
  /** 群活动的对局服务（不带定时任务：测试里拨时间后调 games.tick() 推进）。 */
  games: GameService;
  /** 生成一个建群码（运营者命令的同一个函数）。 */
  groupCode(options?: { maxUses?: number; ttlDays?: number }): string;
  close(): Promise<void>;
}

export const T0 = new Date("2026-12-20T00:00:00.000Z");

export function buildTestApp(
  overrides: Partial<AccountSettings> = {},
  path = ":memory:",
  photoSettings: Partial<PhotoSettings> = {},
  reactionSettings: Partial<ReactionSettings> = {},
  superReactionAllowance?: SuperReactionAllowance,
  gameOptions: Omit<GameServiceOptions, "db" | "now"> = {},
  appOptions: Pick<AppDeps, "mailer"> = {},
): TestApp {
  const database = openDatabase(path);
  const photoDir = mkdtempSync(joinPath(tmpdir(), "fey-photos-"));
  const photoStore = new LocalDiskPhotoStore(photoDir);
  runMigrations(database.db);
  const clock = { now: new Date(T0) };
  const logs: string[] = [];
  const games = new GameService({ db: database.db, now: () => clock.now, ...gameOptions });
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      logs.push(String(chunk));
      callback();
    },
  });
  const app = buildApp(
    {
      db: database.db,
      settings: { ...DEFAULT_ACCOUNT_SETTINGS, ...overrides },
      photoStore,
      photoSettings: { ...DEFAULT_PHOTO_SETTINGS, ...photoSettings },
      reactionSettings: { ...DEFAULT_REACTION_SETTINGS, ...reactionSettings },
      ...(superReactionAllowance ? { superReactionAllowance } : {}),
      now: () => clock.now,
      games,
      ...appOptions,
    },
    { logger: { level: "info", stream } },
  );
  return {
    app,
    database,
    clock,
    logs,
    photoDir,
    photoStore,
    games,
    groupCode: (options = {}) =>
      createGroupCode(database.db, { maxUses: options.maxUses ?? 1, ttlDays: options.ttlDays ?? 7 }, clock.now).code,
    close: async () => {
      await games.idle();
      await app.close();
      database.close();
      rmSync(photoDir, { recursive: true, force: true });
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

export interface MultipartPart {
  name: string;
  value: string | Buffer;
  filename?: string;
  contentType?: string;
}

/** 拼一个 multipart/form-data 请求体，和浏览器 FormData 发出的一样。 */
export function multipart(parts: MultipartPart[]): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----fey${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"`;
    if (part.filename !== undefined) head += `; filename="${part.filename}"`;
    head += "\r\n";
    if (part.contentType !== undefined) head += `Content-Type: ${part.contentType}\r\n`;
    chunks.push(
      Buffer.from(`${head}\r\n`),
      Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

/** 发一张照片到群里；fields 里可以带 caption、clientId。 */
export function uploadPhoto(
  t: TestApp,
  groupId: string,
  cookie: string | null,
  image: Buffer,
  fields: Record<string, string> = {},
) {
  const body = multipart([
    ...Object.entries(fields).map(([name, value]) => ({ name, value })),
    { name: "photo", value: image, filename: "IMG_0001.JPG", contentType: "image/jpeg" },
  ]);
  return t.app.inject({
    method: "POST",
    url: `/api/groups/${groupId}/photos`,
    payload: body.payload,
    headers: { ...body.headers, ...(cookie ? { cookie } : {}) },
  });
}

/** 一批照片先传上去一张（FEY-C-87）；fields 用来测多带了字段。 */
export function stagePhoto(
  t: TestApp,
  groupId: string,
  cookie: string | null,
  image: Buffer,
  fields: Record<string, string> = {},
) {
  const body = multipart([
    ...Object.entries(fields).map(([name, value]) => ({ name, value })),
    { name: "photo", value: image, filename: "IMG_0002.JPG", contentType: "image/jpeg" },
  ]);
  return t.app.inject({
    method: "POST",
    url: `/api/groups/${groupId}/photo-uploads`,
    payload: body.payload,
    headers: { ...body.headers, ...(cookie ? { cookie } : {}) },
  });
}

/** 把先传上去的几张作为一批发出。 */
export function sendBatch(
  t: TestApp,
  groupId: string,
  cookie: string,
  uploads: string[],
  extra: { caption?: string; clientId?: string } = {},
) {
  return t.app.inject({
    method: "POST",
    url: `/api/groups/${groupId}/photo-batches`,
    headers: { cookie },
    payload: { uploads, ...extra },
  });
}

/** 发一条文字消息。 */
export function sendText(t: TestApp, groupId: string, cookie: string, text: string, clientId?: string) {
  return t.app.inject({
    method: "POST",
    url: `/api/groups/${groupId}/messages`,
    headers: { cookie },
    payload: { text, ...(clientId ? { clientId } : {}) },
  });
}

/** 让时钟往前走一点，保证前后两条内容的时间不同。 */
export function tick(t: TestApp, ms = 1000): void {
  t.clock.now = new Date(t.clock.now.getTime() + ms);
}
