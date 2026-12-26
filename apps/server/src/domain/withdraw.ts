import type { PhotoComment, PhotoRemovalResponse, TimelineItem } from "@friends-eye/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { messages, photoComments, profileEntries } from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { getComment } from "./comments.js";
import { forbidden, invalidInput } from "./errors.js";
import { checkVisiblePhoto } from "./photos.js";
import { recordReport } from "./reports.js";
import { getTimelineItem } from "./timeline.js";
import { canSeeGroupContent, requireJoinedAt } from "./visibility.js";

/*
 * 撤回与请求移除原图（FEY-C-23，构想 04 节“作者保有撤回权”“被拍的人可请求移除群内原图”）。
 * 只在原内容上打撤回标记，下游跟着读不到，不用逐处删除：
 * - 时间线、讨论留占位，不带原文、照片和回应；照片流、照片讨论、照片文件、评论、回应、通知都按 403 或跳过；
 * - 由它送到主页的条目（含照片下评论送出的）在 profile.ts 的 liveEntry 里一起下架；
 * - 照片文件由调用方在事务提交后从磁盘删掉（removedPhotoId）。
 */

export interface WithdrawnMessage {
  item: TimelineItem;
  /** 撤回的是照片时，要从磁盘删掉的照片编号。 */
  removedPhotoId: string | null;
}

/** 给一条时间线条目打撤回标记；已经撤回过的不改（重试不出错）。 */
function markMessageWithdrawn(tx: Q, messageId: string, by: string, reason: "author" | "subject", now: Date): void {
  tx.update(messages)
    .set({ withdrawnAt: now, withdrawnBy: by, withdrawReason: reason })
    .where(and(eq(messages.id, messageId), isNull(messages.withdrawnAt)))
    .run();
}

/**
 * 作者撤回自己在这个群发的一条文字消息或照片消息。不是自己的、不在这个群、不存在、
 * 或者自己现在看不到（退群后重新入群，入群前的内容）一律 403。已经撤回过的再撤回原样返回。
 */
function withdrawOwnMessage(
  db: Db,
  groupId: string,
  where: { messageId: string } | { photoId: string },
  user: UserRow,
  now: Date,
): WithdrawnMessage {
  return db.transaction(
    (tx) => {
      const joinedAt = requireJoinedAt(tx, groupId, user.id);
      const row = tx
        .select({
          id: messages.id,
          groupId: messages.groupId,
          authorId: messages.authorId,
          photoId: messages.photoId,
          createdAt: messages.createdAt,
          notice: messages.notice,
        })
        .from(messages)
        .where("messageId" in where ? eq(messages.id, where.messageId) : eq(messages.photoId, where.photoId))
        .get();
      if (!row || row.groupId !== groupId || row.authorId !== user.id) throw forbidden();
      if (!canSeeGroupContent(joinedAt, row.createdAt)) throw forbidden();
      // 系统提示（改群名）不是消息，撤不回（FEY-C-88）。
      if (row.notice !== null) throw forbidden();
      markMessageWithdrawn(tx, row.id, user.id, "author", now);
      return { item: getTimelineItem(tx, row.id, user.id, now), removedPhotoId: row.photoId };
    },
    { behavior: "immediate" },
  );
}

export function withdrawMessage(
  db: Db,
  groupId: string,
  messageId: string,
  user: UserRow,
  now: Date,
): WithdrawnMessage {
  return withdrawOwnMessage(db, groupId, { messageId }, user, now);
}

export function withdrawPhoto(db: Db, groupId: string, photoId: string, user: UserRow, now: Date): WithdrawnMessage {
  return withdrawOwnMessage(db, groupId, { photoId }, user, now);
}

/** 一条评论下面的全部回复（回复的回复也算），不含它自己。 */
function descendantsOf(tx: Q, comment: { id: string; rootId: string | null }): string[] {
  const rootId = comment.rootId ?? comment.id;
  const thread = tx
    .select({ id: photoComments.id, parentId: photoComments.parentId })
    .from(photoComments)
    .where(eq(photoComments.rootId, rootId))
    .all();
  const children = new Map<string, string[]>();
  for (const row of thread) {
    if (row.parentId === null) continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row.id);
    children.set(row.parentId, list);
  }
  const result: string[] = [];
  const queue = [comment.id];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const child of children.get(next) ?? []) {
      result.push(child);
      queue.push(child);
    }
  }
  return result;
}

/**
 * 作者撤回自己的一条评论或回复。它下面的回复跟着下架（记为 parent，讨论里不留占位），
 * 它和这些回复上的回应、由它们送到主页的条目一起读不到。照片已撤回、不是自己的一律 403。
 */
export function withdrawComment(
  db: Db,
  groupId: string,
  photoId: string,
  commentId: string,
  user: UserRow,
  now: Date,
): PhotoComment {
  return db.transaction(
    (tx) => {
      checkVisiblePhoto(tx, groupId, photoId, user.id);
      const row = tx
        .select({
          id: photoComments.id,
          rootId: photoComments.rootId,
          authorId: photoComments.authorId,
          withdrawnAt: photoComments.withdrawnAt,
        })
        .from(photoComments)
        .where(and(eq(photoComments.id, commentId), eq(photoComments.photoId, photoId)))
        .get();
      if (!row || row.authorId !== user.id) throw forbidden();
      if (row.withdrawnAt === null) {
        tx.update(photoComments)
          .set({ withdrawnAt: now, withdrawnBy: user.id, withdrawReason: "author" })
          .where(eq(photoComments.id, row.id))
          .run();
        const below = descendantsOf(tx, row);
        if (below.length > 0) {
          tx.update(photoComments)
            .set({ withdrawnAt: now, withdrawnBy: user.id, withdrawReason: "parent" })
            .where(and(inArray(photoComments.id, below), isNull(photoComments.withdrawnAt)))
            .run();
        }
      }
      return getComment(tx, row.id, user.id);
    },
    { behavior: "immediate" },
  );
}

export interface PhotoRemovalResult {
  response: PhotoRemovalResponse;
  /** 已下架时要从磁盘删掉的照片编号。 */
  removedPhotoId: string | null;
}

/**
 * 被拍的人请求移除群里的原图。“被拍的人”是这张照片被送到其主页的那个人（照片条目的收件人，
 * 不管收没收下）：请求后立即下架，效果和作者撤回一样，并删掉文件。
 * 其他群成员请求时记一条“未经同意拍我”的举报交给运营者，照片不动，免得谁都能删别人的照片。
 * 自己发的照片请直接撤回。看不到这张照片一律 403。
 */
export function requestPhotoRemoval(
  db: Db,
  groupId: string,
  photoId: string,
  user: UserRow,
  now: Date,
): PhotoRemovalResult {
  return db.transaction(
    (tx) => {
      const photo = checkVisiblePhoto(tx, groupId, photoId, user.id);
      if (photo.authorId === user.id) throw invalidInput("自己发的照片可以直接撤回");
      const subject = tx
        .select({ id: profileEntries.id })
        .from(profileEntries)
        .where(
          and(
            eq(profileEntries.kind, "photo"),
            eq(profileEntries.sourcePhotoId, photoId),
            eq(profileEntries.recipientId, user.id),
          ),
        )
        .get();
      if (!subject) {
        recordReport(
          tx,
          groupId,
          user,
          { target: { kind: "photo", id: photoId }, reason: "unconsented_photo", note: "请求移除群里的原图" },
          now,
        );
        return { response: { status: "reported" }, removedPhotoId: null };
      }
      const message = tx.select({ id: messages.id }).from(messages).where(eq(messages.photoId, photoId)).get();
      if (!message) throw forbidden();
      markMessageWithdrawn(tx, message.id, user.id, "subject", now);
      return { response: { status: "removed" }, removedPhotoId: photoId };
    },
    { behavior: "immediate" },
  );
}
