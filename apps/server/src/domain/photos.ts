import {
  CAPTION_MAX_LENGTH,
  type PhotoFeedItem,
  type PhotoFeedResponse,
  type PhotoVariant,
  type TimelineItem,
} from "@friends-eye/shared";
import { and, desc, eq, gte, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { groups, memberships, messages, photos, users } from "../db/schema.js";
import type { PhotoStore } from "../storage/photo-store.js";
import { type ImageLimits, processImage } from "../storage/process-image.js";
import type { Q, UserRow } from "./accounts.js";
import { ApiFailure, forbidden, invalidInput } from "./errors.js";
import { isPhotoOnVisibleEntry } from "./profile.js";
import { loadReactions, type ReactionLookup } from "./reaction-summary.js";
import { randomId } from "./secrets.js";
import { cleanText } from "./text.js";
import { type Created, findByClientId, getTimelineItem, photoCommentCount, toPhotoInfo } from "./timeline.js";
import { canSeeGroupContent, joinedAtOf, requireJoinedAt } from "./visibility.js";

const photoRowid = sql<number>`${photos}.rowid`;

/** 配文可以不写；只有空白也当没写。 */
export function cleanCaption(caption: string | undefined): string | null {
  if (caption === undefined || caption.trim() === "") return null;
  return cleanText(caption, "配文", CAPTION_MAX_LENGTH);
}

export interface PhotoUpload {
  image: Buffer;
  caption?: string | undefined;
  clientId?: string | undefined;
}

/** 已经存在的同 clientId 照片；顺带确认还是成员。 */
export function existingPhotoPost(db: Db, groupId: string, user: UserRow, clientId: string | undefined) {
  requireJoinedAt(db, groupId, user.id);
  return clientId === undefined ? null : findByClientId(db, groupId, user.id, clientId);
}

/**
 * 发一张照片到一个群：处理图片（转正、去掉全部元数据、缩放）→ 写文件 → 一个事务里记照片和时间线条目。
 * 数据库写失败时删掉刚写的文件，不留孤儿文件。
 */
export async function postPhoto(
  db: Db,
  store: PhotoStore,
  groupId: string,
  user: UserRow,
  upload: PhotoUpload,
  limits: ImageLimits,
  now: () => Date,
): Promise<Created<TimelineItem>> {
  const caption = cleanCaption(upload.caption);
  const before = existingPhotoPost(db, groupId, user, upload.clientId);
  if (before) return { value: before, created: false };

  const processed = await processImage(upload.image, limits);
  const photoId = randomId();
  await store.save(photoId, processed.files);
  let result: Created<TimelineItem>;
  try {
    result = db.transaction(
      (tx) => {
        // 处理图片期间可能被移出群，或者同一个 clientId 的另一次请求先写进去了。
        requireJoinedAt(tx, groupId, user.id);
        if (upload.clientId !== undefined) {
          const existing = findByClientId(tx, groupId, user.id, upload.clientId);
          if (existing) return { value: existing, created: false };
        }
        const createdAt = now();
        tx.insert(photos)
          .values({
            id: photoId,
            groupId,
            authorId: user.id,
            caption,
            width: processed.full.width,
            height: processed.full.height,
            thumbWidth: processed.thumb.width,
            thumbHeight: processed.thumb.height,
            createdAt,
          })
          .run();
        const messageId = randomId();
        tx.insert(messages)
          .values({
            id: messageId,
            groupId,
            authorId: user.id,
            kind: "photo",
            photoId,
            clientId: upload.clientId ?? null,
            createdAt,
          })
          .run();
        return { value: getTimelineItem(tx, messageId, user.id), created: true };
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    await store.remove(photoId);
    throw error;
  }
  // 认出是重发时，这次处理出的文件用不上。
  if (!result.created) await store.remove(photoId);
  return result;
}

const feedColumns = {
  photoId: photos.id,
  groupId: photos.groupId,
  groupName: groups.name,
  authorId: users.id,
  authorNickname: users.nickname,
  caption: photos.caption,
  width: photos.width,
  height: photos.height,
  thumbWidth: photos.thumbWidth,
  thumbHeight: photos.thumbHeight,
  createdAt: photos.createdAt,
  commentCount: photoCommentCount(photos.id),
};

function feedSelect(q: Q, userId: string) {
  return q
    .select(feedColumns)
    .from(photos)
    .innerJoin(memberships, and(eq(memberships.groupId, photos.groupId), eq(memberships.userId, userId)))
    .innerJoin(groups, eq(groups.id, photos.groupId))
    .innerJoin(users, eq(users.id, photos.authorId))
    .innerJoin(messages, eq(messages.photoId, photos.id));
}

/** 照片还在：发它的那条时间线条目没撤回（作者撤回、被拍的人请求移除都记在那条上）。 */
const photoNotWithdrawn = isNull(messages.withdrawnAt);

type FeedRow = Awaited<ReturnType<ReturnType<typeof feedSelect>["all"]>>[number];

function toFeedItem(row: FeedRow, reactionsOf: ReactionLookup): PhotoFeedItem {
  return {
    ...toPhotoInfo(row, reactionsOf("photo", row.photoId)),
    group: { id: row.groupId, name: row.groupName },
  };
}

function toFeedItems(q: Q, rows: FeedRow[], userId: string): PhotoFeedItem[] {
  const reactionsOf = loadReactions(
    q,
    userId,
    rows.map((row) => ({ type: "photo" as const, id: row.photoId })),
  );
  return rows.map((row) => toFeedItem(row, reactionsOf));
}

/** 照片对当前用户可见的条件：是该群成员、照片发在他入群之后。 */
const visibleToMember = gte(photos.createdAt, memberships.joinedAt);

/**
 * 跨群的“照片”流：本人所在各群、入群之后发的照片，按时间从新到旧，每张带所属群。撤回了的不列。
 * 游标那张后来撤回了也照样能往下翻。
 */
export function listPhotoFeed(
  db: Db,
  userId: string,
  query: { before?: string | undefined; limit: number },
): PhotoFeedResponse {
  const conditions: SQL[] = [visibleToMember, photoNotWithdrawn];
  if (query.before !== undefined) {
    const cursor = db
      .select({ createdAt: photos.createdAt, rowid: photoRowid })
      .from(photos)
      .innerJoin(memberships, and(eq(memberships.groupId, photos.groupId), eq(memberships.userId, userId)))
      .where(and(eq(photos.id, query.before), visibleToMember))
      .get();
    if (!cursor) throw invalidInput("翻页位置不对");
    const condition = or(
      lt(photos.createdAt, cursor.createdAt),
      and(eq(photos.createdAt, cursor.createdAt), sql`${photoRowid} < ${cursor.rowid}`),
    );
    if (condition) conditions.push(condition);
  }
  const rows = feedSelect(db, userId)
    .where(and(...conditions))
    .orderBy(desc(photos.createdAt), desc(photoRowid))
    .limit(query.limit + 1)
    .all();
  return { photos: toFeedItems(db, rows.slice(0, query.limit), userId), hasMore: rows.length > query.limit };
}

/**
 * 当前用户在地址里这个群看得到的一张照片。照片不存在、已撤回或被移除、照片不属于这个群、
 * 不是该群成员、照片发在他入群之前，一律 403，不暴露照片是否存在。
 * 讨论页、照片文件、评论、回应、举报都先过这一关，所以撤回之后这些一起读不到。
 */
export function checkVisiblePhoto(q: Q, groupId: string, photoId: string, userId: string): FeedRow {
  const row = q
    .select(feedColumns)
    .from(photos)
    .innerJoin(groups, eq(groups.id, photos.groupId))
    .innerJoin(users, eq(users.id, photos.authorId))
    .innerJoin(messages, eq(messages.photoId, photos.id))
    .where(and(eq(photos.id, photoId), photoNotWithdrawn))
    .get();
  if (!row || row.groupId !== groupId) throw forbidden();
  if (!canSeeGroupContent(joinedAtOf(q, row.groupId, userId), row.createdAt)) throw forbidden();
  return row;
}

/** 同 checkVisiblePhoto，返回带回应条的照片。 */
export function requireVisiblePhoto(q: Q, groupId: string, photoId: string, userId: string): PhotoFeedItem {
  return toFeedItems(q, [checkVisiblePhoto(q, groupId, photoId, userId)], userId)[0] as PhotoFeedItem;
}

/**
 * 读照片文件：每次都先查可见性。在群里看不到的照片，如果是他在主页访客视图里看得到的照片条目
 * （本人放开了入群前的条目，FEY-C-40），也只放行文件本身。
 */
export async function readPhotoImage(
  db: Db,
  store: PhotoStore,
  target: { groupId: string; photoId: string },
  variant: PhotoVariant,
  userId: string,
): Promise<Buffer> {
  const { groupId, photoId } = target;
  try {
    checkVisiblePhoto(db, groupId, photoId, userId);
  } catch (error) {
    if (!(error instanceof ApiFailure) || !isPhotoOnVisibleEntry(db, groupId, photoId, userId)) throw error;
  }
  const file = await store.read(photoId, variant);
  // 查完权限到读文件之间照片刚好被撤回、文件已删：和撤回之后一样按无权访问处理。
  if (!file) throw forbidden();
  return file;
}
