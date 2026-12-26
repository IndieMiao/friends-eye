import {
  type AuthorRef,
  type GameQuote,
  type GameQuoteRef,
  MESSAGE_MAX_LENGTH,
  type PhotoImageInfo,
  type PhotoInfo,
  type ReactionSummary,
  type TimelineItem,
  type TimelineResponse,
} from "@friends-eye/shared";
import { and, asc, desc, eq, gt, gte, lt, or, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import type { Db } from "../db/index.js";
import { messages, photoComments, photos, users } from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { invalidInput } from "./errors.js";
import { loadGameQuotes, quotableAnswer } from "./game-social.js";
import { notifyMentions } from "./notifications.js";
import { loadBatchImages } from "./photo-batches.js";
import { loadReactions, type ReactionLookup } from "./reaction-summary.js";
import { randomId } from "./secrets.js";
import { cleanText } from "./text.js";
import { requireJoinedAt } from "./visibility.js";

export interface PageQuery {
  before?: string | undefined;
  after?: string | undefined;
  limit: number;
}

/** 同一毫秒发出的内容按插入顺序排：时间相同再比 rowid。 */
export const messageRowid = sql<number>`${messages}.rowid`;

/** 照片的评论和回复总数，撤回了的不算。 */
export const photoCommentCount = (photoId: AnySQLiteColumn) =>
  sql<number>`(select count(*) from ${photoComments} where ${photoComments.photoId} = ${photoId} and ${photoComments.withdrawnAt} is null)`;

/** 时间线条目连同作者和照片一起查出来的一行。 */
const timelineColumns = {
  id: messages.id,
  groupId: messages.groupId,
  kind: messages.kind,
  text: messages.text,
  clientId: messages.clientId,
  createdAt: messages.createdAt,
  withdrawnAt: messages.withdrawnAt,
  withdrawReason: messages.withdrawReason,
  notice: messages.notice,
  gameAnswerId: messages.gameAnswerId,
  authorId: users.id,
  authorNickname: users.nickname,
  photoId: photos.id,
  caption: photos.caption,
  width: photos.width,
  height: photos.height,
  thumbWidth: photos.thumbWidth,
  thumbHeight: photos.thumbHeight,
  commentCount: photoCommentCount(messages.photoId),
};

function timelineSelect(q: Q) {
  return q
    .select(timelineColumns)
    .from(messages)
    .innerJoin(users, eq(users.id, messages.authorId))
    .leftJoin(photos, eq(photos.id, messages.photoId));
}

type TimelineRow = Awaited<ReturnType<ReturnType<typeof timelineSelect>["all"]>>[number];

export interface PhotoRowFields {
  photoId: string;
  groupId: string;
  authorId: string;
  authorNickname: string;
  caption: string | null;
  width: number;
  height: number;
  thumbWidth: number;
  thumbHeight: number;
  createdAt: Date;
  commentCount: number;
}

/** extras：一批里第二张起的几张（loadBatchImages），单张照片为空。 */
export function toPhotoInfo(
  row: PhotoRowFields,
  reactions: ReactionSummary,
  extras: readonly PhotoImageInfo[],
): PhotoInfo {
  const full = { width: row.width, height: row.height };
  const thumb = { width: row.thumbWidth, height: row.thumbHeight };
  return {
    id: row.photoId,
    groupId: row.groupId,
    author: { id: row.authorId, nickname: row.authorNickname },
    caption: row.caption,
    createdAt: row.createdAt.toISOString(),
    full,
    thumb,
    images: [{ id: row.photoId, full, thumb }, ...extras],
    commentCount: Number(row.commentCount),
    reactions,
  };
}

/** 时间线条目上的回应挂在哪：照片卡挂在照片上，文字消息挂在消息上。 */
function reactionTargetOf(row: TimelineRow) {
  return row.kind === "photo" && row.photoId !== null
    ? { type: "photo" as const, id: row.photoId }
    : { type: "message" as const, id: row.id };
}

function toTimelineItem(
  row: TimelineRow,
  reactionsOf: ReactionLookup,
  extrasOf: (photoId: string) => PhotoImageInfo[],
  quotes: ReadonlyMap<string, GameQuote>,
): TimelineItem {
  const author: AuthorRef = { id: row.authorId, nickname: row.authorNickname };
  const base = { id: row.id, groupId: row.groupId, author, createdAt: row.createdAt.toISOString() };
  // 群活动的报名卡和战报（FEY-C-101）：text 是对局编号，卡片内容由手机端按对局快照显示。
  if (row.notice === "game_invite" || row.notice === "game_report")
    return { ...base, kind: "game", notice: row.notice, gameId: row.text ?? "" };
  // 系统提示（FEY-C-88）：改群名的一行，text 是新群名。
  if (row.notice !== null) return { ...base, kind: "notice", notice: "group_renamed", name: row.text ?? "" };
  // 撤回了的只留占位：不带原文、照片和回应（FEY-C-23）。
  if (row.withdrawnAt !== null) {
    return { ...base, kind: "withdrawn", was: row.kind, withdrawnBy: row.withdrawReason ?? "author" };
  }
  if (row.kind === "photo") {
    if (row.photoId === null) throw new Error(`照片消息 ${row.id} 缺少照片`);
    return {
      ...base,
      kind: "photo",
      photo: toPhotoInfo(
        {
          photoId: row.photoId,
          groupId: row.groupId,
          authorId: row.authorId,
          authorNickname: row.authorNickname,
          caption: row.caption,
          width: row.width ?? 0,
          height: row.height ?? 0,
          thumbWidth: row.thumbWidth ?? 0,
          thumbHeight: row.thumbHeight ?? 0,
          createdAt: row.createdAt,
          commentCount: row.commentCount,
        },
        reactionsOf("photo", row.photoId),
        extrasOf(row.photoId),
      ),
    };
  }
  const item = { ...base, kind: "text" as const, text: row.text ?? "", reactions: reactionsOf("message", row.id) };
  // 引用到群聊的游戏答案（FEY-C-105）：按答案现在的状态给，原答案被隐藏后只剩占位。
  const quote = row.gameAnswerId ? quotes.get(row.gameAnswerId) : undefined;
  return quote ? { ...item, gameQuote: quote } : item;
}

/** 查出若干行并带上回应条；userId 用来标出哪些表情是我点的，now 用来判断引用的对局过没过回看期。 */
function toTimelineItems(q: Q, rows: TimelineRow[], userId: string, now: Date): TimelineItem[] {
  const live = rows.filter((row) => row.withdrawnAt === null && row.notice === null);
  const reactionsOf = loadReactions(q, userId, live.map(reactionTargetOf));
  const extrasOf = loadBatchImages(
    q,
    live.flatMap((row) => (row.kind === "photo" && row.photoId !== null ? [row.photoId] : [])),
  );
  const quotes = loadGameQuotes(
    q,
    live.flatMap((row) => (row.gameAnswerId ? [row.gameAnswerId] : [])),
    now,
  );
  return rows.map((row) => toTimelineItem(row, reactionsOf, extrasOf, quotes));
}

export function getTimelineItem(q: Q, messageId: string, userId: string, now: Date): TimelineItem {
  const row = timelineSelect(q).where(eq(messages.id, messageId)).get();
  if (!row) throw new Error(`找不到时间线条目 ${messageId}`);
  return toTimelineItems(q, [row], userId, now)[0] as TimelineItem;
}

/**
 * 同一个人用过的 clientId 再来时返回第一次发出的那条（不重复发）。
 * 用在别的群里就说明手机端搞混了，按输入错误处理。
 */
export function findByClientId(
  q: Q,
  groupId: string,
  authorId: string,
  clientId: string,
  now: Date,
): TimelineItem | null {
  const row = q
    .select({ id: messages.id, groupId: messages.groupId })
    .from(messages)
    .where(and(eq(messages.authorId, authorId), eq(messages.clientId, clientId)))
    .get();
  if (!row) return null;
  if (row.groupId !== groupId) throw invalidInput("clientId 已经用过了");
  return getTimelineItem(q, row.id, authorId, now);
}

export interface Created<T> {
  value: T;
  /** false 表示按 clientId 认出是重发，返回的是之前那条。 */
  created: boolean;
}

/**
 * 在群里发一条文字消息。带 gameQuote 时是引用到群聊（FEY-C-105）：发的时候重新校验这份答案看得到、没被隐藏，
 * 不通过就不发。按 clientId 认出的重发直接返回第一次发出的那条，不再校验。
 */
export function sendTextMessage(
  db: Db,
  groupId: string,
  user: UserRow,
  input: {
    text: string;
    clientId?: string | undefined;
    mentions?: string[] | undefined;
    gameQuote?: GameQuoteRef | undefined;
  },
  now: Date,
): Created<TimelineItem> {
  const text = cleanText(input.text, "消息", MESSAGE_MAX_LENGTH);
  return db.transaction(
    (tx) => {
      requireJoinedAt(tx, groupId, user.id);
      if (input.clientId !== undefined) {
        const existing = findByClientId(tx, groupId, user.id, input.clientId, now);
        if (existing) return { value: existing, created: false };
      }
      const gameAnswerId = input.gameQuote ? quotableAnswer(tx, groupId, input.gameQuote, now) : null;
      const id = randomId();
      tx.insert(messages)
        .values({
          id,
          groupId,
          authorId: user.id,
          kind: "text",
          text,
          clientId: input.clientId ?? null,
          createdAt: now,
          gameAnswerId,
        })
        .run();
      notifyMentions(tx, { groupId, actorId: user.id, target: { type: "message", id } }, input.mentions, now, {
        visibleFrom: now,
      });
      return { value: getTimelineItem(tx, id, user.id, now), created: true };
    },
    { behavior: "immediate" },
  );
}

/** 找到游标那条，且必须是当前用户看得到的同群条目。 */
function messageCursor(db: Db, groupId: string, messageId: string, joinedAt: Date) {
  const row = db
    .select({ createdAt: messages.createdAt, rowid: messageRowid })
    .from(messages)
    .where(and(eq(messages.id, messageId), eq(messages.groupId, groupId), gte(messages.createdAt, joinedAt)))
    .get();
  if (!row) throw invalidInput("翻页位置不对");
  return row;
}

/**
 * 读群时间线。只返回入群之后发的条目；一页内按时间从早到晚。撤回了的留一条占位，翻页游标照常可用。
 * 不带游标读最新一页，before 往前翻，after 取之后新发的。
 */
export function listTimeline(db: Db, groupId: string, userId: string, query: PageQuery, now: Date): TimelineResponse {
  if (query.before !== undefined && query.after !== undefined) throw invalidInput("before 和 after 不能同时带");
  const joinedAt = requireJoinedAt(db, groupId, userId);
  const conditions: SQL[] = [eq(messages.groupId, groupId), gte(messages.createdAt, joinedAt)];
  const forward = query.after !== undefined;
  const cursorId = query.after ?? query.before;
  if (cursorId !== undefined) {
    const cursor = messageCursor(db, groupId, cursorId, joinedAt);
    const condition = forward
      ? or(
          gt(messages.createdAt, cursor.createdAt),
          and(eq(messages.createdAt, cursor.createdAt), sql`${messageRowid} > ${cursor.rowid}`),
        )
      : or(
          lt(messages.createdAt, cursor.createdAt),
          and(eq(messages.createdAt, cursor.createdAt), sql`${messageRowid} < ${cursor.rowid}`),
        );
    if (condition) conditions.push(condition);
  }
  const order = forward ? [asc(messages.createdAt), asc(messageRowid)] : [desc(messages.createdAt), desc(messageRowid)];
  const rows = timelineSelect(db)
    .where(and(...conditions))
    .orderBy(...order)
    .limit(query.limit + 1)
    .all();
  const hasMore = rows.length > query.limit;
  const page = toTimelineItems(db, rows.slice(0, query.limit), userId, now);
  if (!forward) page.reverse();
  return { items: page, hasMore };
}
