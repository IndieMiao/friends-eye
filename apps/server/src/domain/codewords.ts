import {
  CODEWORD_DESCRIPTION_MAX_LENGTH,
  CODEWORD_MEANING_MAX_LENGTH,
  type Codeword,
  type CodewordListResponse,
  type SaveCodewordRequest,
} from "@friends-eye/shared";
import { and, asc, count, eq, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { ReactionSettings } from "../config.js";
import type { Db } from "../db/index.js";
import { codewords, codewordVersions, groups, reactions, users } from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { ApiFailure, forbidden } from "./errors.js";
import { isActiveReaction, reactionTargetLive } from "./reaction-summary.js";
import { randomId } from "./secrets.js";
import { cleanEmoji, cleanLine, cleanText } from "./text.js";
import { requireJoinedAt } from "./visibility.js";

const codewordRowid = sql<number>`${codewords}.rowid`;
const updater = alias(users, "updater");

interface CodewordInput {
  emoji: string;
  meaning: string;
  description: string | null;
}

/** 暗号：一个系统 Emoji，含义最多 12 个字，说明可选（只有空白也当没写）。 */
function cleanCodeword(input: SaveCodewordRequest): CodewordInput {
  const description =
    input.description === undefined || input.description === null || input.description.trim() === ""
      ? null
      : cleanText(input.description, "说明", CODEWORD_DESCRIPTION_MAX_LENGTH);
  return {
    emoji: cleanEmoji(input.emoji),
    meaning: cleanLine(input.meaning, "含义", CODEWORD_MEANING_MAX_LENGTH),
    description,
  };
}

const notFound = () => new ApiFailure(404, "not_found", "找不到这个暗号");

function codewordSelect(q: Q) {
  return q
    .select({
      id: codewords.id,
      emoji: codewords.emoji,
      meaning: codewords.meaning,
      description: codewords.description,
      versionId: codewords.currentVersionId,
      createdById: users.id,
      createdByNickname: users.nickname,
      updatedById: updater.id,
      updatedByNickname: updater.nickname,
      createdAt: codewords.createdAt,
      updatedAt: codewords.updatedAt,
    })
    .from(codewords)
    .innerJoin(users, eq(users.id, codewords.createdBy))
    .innerJoin(updater, eq(updater.id, codewords.updatedBy));
}

type CodewordRow = Awaited<ReturnType<ReturnType<typeof codewordSelect>["all"]>>[number];

/** 一批暗号（各个版本合计）现在挂着的回应数；内容撤回了的不算。 */
function useCounts(q: Q, codewordIds: string[]): Map<string, number> {
  if (codewordIds.length === 0) return new Map();
  const rows = q
    .select({ codewordId: codewordVersions.codewordId, n: count() })
    .from(reactions)
    .innerJoin(codewordVersions, eq(codewordVersions.id, reactions.codewordVersionId))
    .where(and(inArray(codewordVersions.codewordId, codewordIds), isActiveReaction, reactionTargetLive))
    .groupBy(codewordVersions.codewordId)
    .all();
  return new Map(rows.map((row) => [row.codewordId, row.n]));
}

function toCodewords(q: Q, rows: CodewordRow[]): Codeword[] {
  const counts = useCounts(
    q,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    id: row.id,
    emoji: row.emoji,
    meaning: row.meaning,
    description: row.description,
    versionId: row.versionId,
    createdBy: { id: row.createdById, nickname: row.createdByNickname },
    updatedBy: { id: row.updatedById, nickname: row.updatedByNickname },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    useCount: counts.get(row.id) ?? 0,
  }));
}

function getCodeword(q: Q, codewordId: string): Codeword {
  const row = codewordSelect(q).where(eq(codewords.id, codewordId)).get();
  if (!row) throw new Error(`找不到暗号 ${codewordId}`);
  return toCodewords(q, [row])[0] as Codeword;
}

/** 当前用户能不能增改删这个群的暗号：首版成员都可以，配置成 creator 时只有建群的人可以。 */
function canEditCodewords(q: Q, groupId: string, userId: string, settings: ReactionSettings): boolean {
  if (settings.codewordEditors === "member") return true;
  const group = q.select({ createdBy: groups.createdBy }).from(groups).where(eq(groups.id, groupId)).get();
  return group?.createdBy === userId;
}

function requireEditor(q: Q, groupId: string, userId: string, settings: ReactionSettings): void {
  requireJoinedAt(q, groupId, userId);
  if (!canEditCodewords(q, groupId, userId, settings)) throw forbidden();
}

const activeIn = (groupId: string) => and(eq(codewords.groupId, groupId), isNull(codewords.deletedAt));

/** 同一个群里，一个表情同时只能是一个暗号。 */
function requireEmojiFree(q: Q, groupId: string, emoji: string, exceptId?: string): void {
  const conditions: SQL[] = [eq(codewords.emoji, emoji)];
  const active = activeIn(groupId);
  if (active) conditions.push(active);
  if (exceptId !== undefined) conditions.push(ne(codewords.id, exceptId));
  const taken = q
    .select({ id: codewords.id })
    .from(codewords)
    .where(and(...conditions))
    .get();
  if (taken) throw new ApiFailure(409, "codeword_taken", "这个表情已经是本群暗号了");
}

function insertVersion(q: Q, codewordId: string, input: CodewordInput, userId: string, now: Date): string {
  const id = randomId();
  q.insert(codewordVersions)
    .values({ id, codewordId, ...input, editedBy: userId, createdAt: now })
    .run();
  return id;
}

/** 本群暗号，按建立先后排列。 */
export function listCodewords(
  db: Db,
  groupId: string,
  userId: string,
  settings: ReactionSettings,
): CodewordListResponse {
  requireJoinedAt(db, groupId, userId);
  const rows = codewordSelect(db).where(activeIn(groupId)).orderBy(asc(codewords.createdAt), asc(codewordRowid)).all();
  return {
    codewords: toCodewords(db, rows),
    limit: settings.codewordLimit,
    editableBy: settings.codewordEditors,
    canEdit: canEditCodewords(db, groupId, userId, settings),
  };
}

/** 新建暗号。每群最多 limit 个，在 IMMEDIATE 事务里数，两个人同时加也不会超。 */
export function createCodeword(
  db: Db,
  groupId: string,
  user: UserRow,
  input: SaveCodewordRequest,
  settings: ReactionSettings,
  now: Date,
): Codeword {
  const cleaned = cleanCodeword(input);
  return db.transaction(
    (tx) => {
      requireEditor(tx, groupId, user.id, settings);
      const existing = tx.select({ n: count() }).from(codewords).where(activeIn(groupId)).get();
      if ((existing?.n ?? 0) >= settings.codewordLimit) {
        throw new ApiFailure(409, "codeword_limit", `每群最多 ${settings.codewordLimit} 个暗号`);
      }
      requireEmojiFree(tx, groupId, cleaned.emoji);
      const id = randomId();
      // 两张表互相指向：先写暗号（当前版本编号预先定好），再写那一版。
      const versionId = randomId();
      tx.insert(codewords)
        .values({
          id,
          groupId,
          ...cleaned,
          currentVersionId: versionId,
          createdBy: user.id,
          createdAt: now,
          updatedBy: user.id,
          updatedAt: now,
        })
        .run();
      tx.insert(codewordVersions)
        .values({ id: versionId, codewordId: id, ...cleaned, editedBy: user.id, createdAt: now })
        .run();
      return getCodeword(tx, id);
    },
    { behavior: "immediate" },
  );
}

function requireActiveCodeword(q: Q, groupId: string, codewordId: string): CodewordInput & { id: string } {
  const row = q
    .select({
      id: codewords.id,
      emoji: codewords.emoji,
      meaning: codewords.meaning,
      description: codewords.description,
    })
    .from(codewords)
    .where(and(eq(codewords.id, codewordId), activeIn(groupId)))
    .get();
  if (!row) throw notFound();
  return row;
}

/**
 * 修改暗号：另记一版，之后的回应记新版本；已经点下的回应仍指向点的时候那一版，历史消息保留原意。
 * 内容没变就不记新版本。
 */
export function updateCodeword(
  db: Db,
  groupId: string,
  codewordId: string,
  user: UserRow,
  input: SaveCodewordRequest,
  settings: ReactionSettings,
  now: Date,
): Codeword {
  const cleaned = cleanCodeword(input);
  return db.transaction(
    (tx) => {
      requireEditor(tx, groupId, user.id, settings);
      const current = requireActiveCodeword(tx, groupId, codewordId);
      if (
        current.emoji === cleaned.emoji &&
        current.meaning === cleaned.meaning &&
        current.description === cleaned.description
      ) {
        return getCodeword(tx, codewordId);
      }
      requireEmojiFree(tx, groupId, cleaned.emoji, codewordId);
      const versionId = insertVersion(tx, codewordId, cleaned, user.id, now);
      tx.update(codewords)
        .set({ ...cleaned, currentVersionId: versionId, updatedBy: user.id, updatedAt: now })
        .where(eq(codewords.id, codewordId))
        .run();
      return getCodeword(tx, codewordId);
    },
    { behavior: "immediate" },
  );
}

/** 删除暗号：只打标记，历史回应仍显示当时的含义；这个表情之后就是普通表情。 */
export function deleteCodeword(
  db: Db,
  groupId: string,
  codewordId: string,
  user: UserRow,
  settings: ReactionSettings,
  now: Date,
): void {
  db.transaction(
    (tx) => {
      requireEditor(tx, groupId, user.id, settings);
      requireActiveCodeword(tx, groupId, codewordId);
      tx.update(codewords).set({ deletedAt: now, deletedBy: user.id }).where(eq(codewords.id, codewordId)).run();
    },
    { behavior: "immediate" },
  );
}
