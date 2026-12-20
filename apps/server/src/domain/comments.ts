import {
  type AuthorRef,
  COMMENT_MAX_LENGTH,
  type PhotoComment,
  type PhotoDiscussionResponse,
  type PhotoThread,
  type ReactionSummary,
} from "@friends-eye/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { photoComments, users } from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { invalidInput } from "./errors.js";
import { notifyMentions, notifyReply } from "./notifications.js";
import { checkVisiblePhoto, requireVisiblePhoto } from "./photos.js";
import { emptyReactions, loadReactions } from "./reaction-summary.js";
import { randomId } from "./secrets.js";
import { cleanText } from "./text.js";
import type { Created } from "./timeline.js";

const commentRowid = sql<number>`${photoComments}.rowid`;

interface CommentRow {
  id: string;
  photoId: string;
  parentId: string | null;
  rootId: string | null;
  text: string;
  createdAt: Date;
  withdrawnAt: Date | null;
  withdrawReason: "author" | "parent" | null;
  authorId: string;
  authorNickname: string;
}

function commentSelect(q: Q) {
  return q
    .select({
      id: photoComments.id,
      photoId: photoComments.photoId,
      parentId: photoComments.parentId,
      rootId: photoComments.rootId,
      text: photoComments.text,
      createdAt: photoComments.createdAt,
      withdrawnAt: photoComments.withdrawnAt,
      withdrawReason: photoComments.withdrawReason,
      authorId: users.id,
      authorNickname: users.nickname,
    })
    .from(photoComments)
    .innerJoin(users, eq(users.id, photoComments.authorId));
}

function authorOf(row: CommentRow): AuthorRef {
  return { id: row.authorId, nickname: row.authorNickname };
}

/** 撤回了的评论只留占位：不带原文和回应。 */
function toComment(row: CommentRow, parent: CommentRow | undefined, reactions: ReactionSummary): PhotoComment {
  const withdrawn = row.withdrawnAt !== null;
  return {
    id: row.id,
    photoId: row.photoId,
    author: authorOf(row),
    text: withdrawn ? null : row.text,
    withdrawn,
    createdAt: row.createdAt.toISOString(),
    parentId: row.parentId,
    replyTo: parent ? { commentId: parent.id, author: authorOf(parent) } : null,
    reactions: withdrawn ? emptyReactions() : reactions,
  };
}

/**
 * 以照片为根的讨论：照片本身，加上全部直接评论；每条直接评论下平铺它的全部回复（含回复的回复），
 * 每条回复写明回的是哪一条评论、谁写的。
 * 作者撤回的评论留一条占位；因为它回复的那条被撤回而跟着下架的（parent）不列（FEY-C-23）。
 */
export function getPhotoDiscussion(db: Db, groupId: string, photoId: string, userId: string): PhotoDiscussionResponse {
  const photo = requireVisiblePhoto(db, groupId, photoId, userId);
  const all = commentSelect(db)
    .where(eq(photoComments.photoId, photoId))
    .orderBy(asc(photoComments.createdAt), asc(commentRowid))
    .all();
  const rows = all.filter((row) => row.withdrawReason !== "parent");
  const byId = new Map(rows.map((row) => [row.id, row]));
  const reactionsOf = loadReactions(
    db,
    userId,
    rows.filter((row) => row.withdrawnAt === null).map((row) => ({ type: "comment" as const, id: row.id })),
  );
  const threads: PhotoThread[] = [];
  const threadById = new Map<string, PhotoThread>();
  for (const row of rows) {
    if (row.rootId === null) {
      const thread: PhotoThread = { ...toComment(row, undefined, reactionsOf("comment", row.id)), replies: [] };
      threads.push(thread);
      threadById.set(row.id, thread);
    }
  }
  for (const row of rows) {
    if (row.rootId === null) continue;
    const parent = row.parentId === null ? undefined : byId.get(row.parentId);
    threadById.get(row.rootId)?.replies.push(toComment(row, parent, reactionsOf("comment", row.id)));
  }
  return { photo, threads };
}

export function getComment(q: Q, commentId: string, userId: string): PhotoComment {
  const row = commentSelect(q).where(eq(photoComments.id, commentId)).get();
  if (!row) throw new Error(`找不到评论 ${commentId}`);
  const parent = row.parentId === null ? undefined : commentSelect(q).where(eq(photoComments.id, row.parentId)).get();
  return toComment(row, parent, loadReactions(q, userId, [{ type: "comment", id: row.id }])("comment", row.id));
}

/**
 * 评论照片，或带 replyTo 回复同一张照片下的某条评论。
 * 被回复的人（直接评论时是照片作者）收到一条回复通知，提到的人各收到一条提及通知，都不合并。
 */
export function addPhotoComment(
  db: Db,
  groupId: string,
  photoId: string,
  user: UserRow,
  input: {
    text: string;
    replyTo?: string | undefined;
    clientId?: string | undefined;
    mentions?: string[] | undefined;
  },
  now: Date,
): Created<PhotoComment> {
  const text = cleanText(input.text, "评论", COMMENT_MAX_LENGTH);
  return db.transaction(
    (tx) => {
      const photo = checkVisiblePhoto(tx, groupId, photoId, user.id);
      if (input.clientId !== undefined) {
        const existing = tx
          .select({ id: photoComments.id, photoId: photoComments.photoId })
          .from(photoComments)
          .where(and(eq(photoComments.authorId, user.id), eq(photoComments.clientId, input.clientId)))
          .get();
        if (existing) {
          if (existing.photoId !== photoId) throw invalidInput("clientId 已经用过了");
          return { value: getComment(tx, existing.id, user.id), created: false };
        }
      }
      let parentId: string | null = null;
      let rootId: string | null = null;
      let repliedTo = photo.authorId;
      if (input.replyTo !== undefined) {
        const parent = tx
          .select({ id: photoComments.id, rootId: photoComments.rootId, authorId: photoComments.authorId })
          .from(photoComments)
          .where(
            and(
              eq(photoComments.id, input.replyTo),
              eq(photoComments.photoId, photoId),
              isNull(photoComments.withdrawnAt),
            ),
          )
          .get();
        // 撤回了的评论不能再回复。
        if (!parent) throw invalidInput("要回复的评论不在这张照片下");
        parentId = parent.id;
        rootId = parent.rootId ?? parent.id;
        repliedTo = parent.authorId;
      }
      const id = randomId();
      tx.insert(photoComments)
        .values({
          id,
          photoId,
          authorId: user.id,
          parentId,
          rootId,
          text,
          clientId: input.clientId ?? null,
          createdAt: now,
        })
        .run();
      const target = { type: "comment" as const, id };
      const notified = notifyReply(tx, { groupId, actorId: user.id, target }, repliedTo, now);
      // 评论跟着照片走：入群晚于照片的人看不到这条评论，提到也不通知。
      notifyMentions(tx, { groupId, actorId: user.id, target }, input.mentions, now, {
        visibleFrom: photo.createdAt,
        skip: notified,
      });
      return { value: getComment(tx, id, user.id), created: true };
    },
    { behavior: "immediate" },
  );
}
