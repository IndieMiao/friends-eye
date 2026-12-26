import {
  CAPTION_MAX_LENGTH,
  CHAT_DEFAULTS,
  type PhotoFeedItem,
  type PhotoFeedResponse,
  type PhotoUploadResponse,
  type PhotoVariant,
  type SendPhotoBatchRequest,
  type TimelineItem,
} from "@friends-eye/shared";
import { and, count, desc, eq, gte, inArray, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { groups, memberships, messages, photoImages, photos, users } from "../db/schema.js";
import type { PhotoStore } from "../storage/photo-store.js";
import { type ImageLimits, processImage } from "../storage/process-image.js";
import type { Q, UserRow } from "./accounts.js";
import { ApiFailure, forbidden, invalidInput } from "./errors.js";
import { loadBatchImages } from "./photo-batches.js";
import { isPhotoOnVisibleEntry } from "./profile.js";
import { loadReactions } from "./reaction-summary.js";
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
export function existingPhotoPost(db: Db, groupId: string, user: UserRow, clientId: string | undefined, now: Date) {
  requireJoinedAt(db, groupId, user.id);
  return clientId === undefined ? null : findByClientId(db, groupId, user.id, clientId, now);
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
  const before = existingPhotoPost(db, groupId, user, upload.clientId, now());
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
          const existing = findByClientId(tx, groupId, user.id, upload.clientId, now());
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
        return { value: getTimelineItem(tx, messageId, user.id, createdAt), created: true };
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

/** 上传编号过了这个时间还没随一批发出，就算过期。 */
const uploadCutoff = (now: Date) => new Date(now.getTime() - CHAT_DEFAULTS.photoUploadTtlMs);

/**
 * 清掉过期没发出的上传：先删记录再删文件。删文件失败不影响这次请求，文件留在磁盘上（不会再被读到）。
 * 返回清掉了几张。
 */
export async function removeExpiredUploads(db: Db, store: PhotoStore, now: Date): Promise<number> {
  const stale = and(isNull(photoImages.photoId), lt(photoImages.createdAt, uploadCutoff(now)));
  const ids = db
    .delete(photoImages)
    .where(stale)
    .returning({ id: photoImages.id })
    .all()
    .map((row) => row.id);
  await Promise.all(ids.map((id) => store.remove(id).catch(() => undefined)));
  return ids.length;
}

/**
 * 一批照片的第一步（FEY-C-87）：先传上去一张，处理方式和单张一样（转正、去掉全部元数据、缩放），
 * 记成本人在这个群里的一张还没发出的照片，返回上传编号。顺带清掉过期没发的。
 * 一个人同时留着的没发出的照片有上限，超过时 429。
 */
export async function stagePhotoUpload(
  db: Db,
  store: PhotoStore,
  groupId: string,
  user: UserRow,
  image: Buffer,
  limits: ImageLimits,
  now: () => Date,
): Promise<PhotoUploadResponse> {
  requireJoinedAt(db, groupId, user.id);
  await removeExpiredUploads(db, store, now());
  const pending = db
    .select({ value: count() })
    .from(photoImages)
    .where(and(eq(photoImages.uploaderId, user.id), isNull(photoImages.photoId)))
    .get();
  if ((pending?.value ?? 0) >= CHAT_DEFAULTS.photoUploadPendingMax) {
    throw new ApiFailure(429, "rate_limited", "还没发出的照片太多了，请稍后再试");
  }

  const processed = await processImage(image, limits);
  const id = randomId();
  await store.save(id, processed.files);
  try {
    db.transaction(
      (tx) => {
        // 处理图片期间可能被移出群。
        requireJoinedAt(tx, groupId, user.id);
        tx.insert(photoImages)
          .values({
            id,
            groupId,
            uploaderId: user.id,
            width: processed.full.width,
            height: processed.full.height,
            thumbWidth: processed.thumb.width,
            thumbHeight: processed.thumb.height,
            createdAt: now(),
          })
          .run();
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    await store.remove(id);
    throw error;
  }
  return { id, full: processed.full, thumb: processed.thumb };
}

/**
 * 一批照片的第二步：把先传上去的几张按 uploads 的顺序作为一批发出，配文、回应、评论都算在整批上。
 * 第一张成为照片本身（编号不变），其余几张记上在批里的位置；一个事务里写完，整批要么都发出、要么都不发。
 * 有上传编号找不到（过期清掉了、不是本人在这个群传的、已经发出过）时 409 photo_upload_missing，带上是哪几个。
 */
export function postPhotoBatch(
  db: Db,
  groupId: string,
  user: UserRow,
  input: SendPhotoBatchRequest,
  now: Date,
): Created<TimelineItem> {
  const caption = cleanCaption(input.caption);
  const { uploads } = input;
  if (uploads.length < 1 || uploads.length > CHAT_DEFAULTS.photoBatchMax) {
    throw invalidInput(`一次最多发 ${CHAT_DEFAULTS.photoBatchMax} 张照片`);
  }
  if (new Set(uploads).size !== uploads.length) throw invalidInput("同一张照片放了两次");
  return db.transaction(
    (tx) => {
      requireJoinedAt(tx, groupId, user.id);
      if (input.clientId !== undefined) {
        const existing = findByClientId(tx, groupId, user.id, input.clientId, now);
        if (existing) return { value: existing, created: false };
      }
      const rows = tx
        .select()
        .from(photoImages)
        .where(
          and(
            inArray(photoImages.id, uploads),
            isNull(photoImages.photoId),
            eq(photoImages.uploaderId, user.id),
            eq(photoImages.groupId, groupId),
            gte(photoImages.createdAt, uploadCutoff(now)),
          ),
        )
        .all();
      const found = new Map(rows.map((row) => [row.id, row]));
      const missing = uploads.filter((id) => !found.has(id));
      if (missing.length > 0) {
        throw new ApiFailure(409, "photo_upload_missing", "有照片要重新上传", { missingUploads: missing });
      }
      const [first, ...rest] = uploads.map((id) => found.get(id) as (typeof rows)[number]);
      if (!first) throw invalidInput("没有照片");
      tx.delete(photoImages).where(eq(photoImages.id, first.id)).run();
      tx.insert(photos)
        .values({
          id: first.id,
          groupId,
          authorId: user.id,
          caption,
          width: first.width,
          height: first.height,
          thumbWidth: first.thumbWidth,
          thumbHeight: first.thumbHeight,
          createdAt: now,
        })
        .run();
      rest.forEach((row, index) => {
        tx.update(photoImages)
          .set({ photoId: first.id, position: index + 1 })
          .where(eq(photoImages.id, row.id))
          .run();
      });
      const messageId = randomId();
      tx.insert(messages)
        .values({
          id: messageId,
          groupId,
          authorId: user.id,
          kind: "photo",
          photoId: first.id,
          clientId: input.clientId ?? null,
          createdAt: now,
        })
        .run();
      return { value: getTimelineItem(tx, messageId, user.id, now), created: true };
    },
    { behavior: "immediate" },
  );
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

function toFeedItems(q: Q, rows: FeedRow[], userId: string): PhotoFeedItem[] {
  const reactionsOf = loadReactions(
    q,
    userId,
    rows.map((row) => ({ type: "photo" as const, id: row.photoId })),
  );
  const extrasOf = loadBatchImages(
    q,
    rows.map((row) => row.photoId),
  );
  return rows.map((row) => ({
    ...toPhotoInfo(row, reactionsOf("photo", row.photoId), extrasOf(row.photoId)),
    group: { id: row.groupId, name: row.groupName },
  }));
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
 * imageId：一批里第二张起的那几张（FEY-C-87），必须属于这一批，否则一律 403；不带就是第一张。
 */
export async function readPhotoImage(
  db: Db,
  store: PhotoStore,
  target: { groupId: string; photoId: string; imageId?: string | undefined },
  variant: PhotoVariant,
  userId: string,
): Promise<Buffer> {
  const { groupId, photoId } = target;
  try {
    checkVisiblePhoto(db, groupId, photoId, userId);
  } catch (error) {
    if (!(error instanceof ApiFailure) || !isPhotoOnVisibleEntry(db, groupId, photoId, userId)) throw error;
  }
  const imageId = target.imageId ?? photoId;
  if (imageId !== photoId && !loadBatchImages(db, [photoId])(photoId).some((image) => image.id === imageId)) {
    throw forbidden();
  }
  const file = await store.read(imageId, variant);
  // 查完权限到读文件之间照片刚好被撤回、文件已删：和撤回之后一样按无权访问处理。
  if (!file) throw forbidden();
  return file;
}
