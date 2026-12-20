import type { GestureSettings, LongPressHintEvent } from "@friends-eye/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { ReactionSettings } from "../config.js";
import type { Db } from "../db/index.js";
import { codewords, gestureSettings } from "../db/schema.js";
import type { Q } from "./accounts.js";
import { cleanEmoji } from "./text.js";
import { requireJoinedAt } from "./visibility.js";

/**
 * 我在某个群的消息手势设置（FEY-C-35，依据 FEY-C-29 设计说明 v1.2 第 4、6、8 节）。
 * 每人每群一份，跟着账号存在服务器上；不是这个群的成员一律 403，和其它群接口一样。
 */

interface StoredGestures {
  quickEmoji: string | null;
  quickCodewordId: string | null;
  hintShown: number;
  hintUsed: boolean;
}

const EMPTY: StoredGestures = { quickEmoji: null, quickCodewordId: null, hintShown: 0, hintUsed: false };

const where = (groupId: string, userId: string) =>
  and(eq(gestureSettings.groupId, groupId), eq(gestureSettings.userId, userId));

function stored(q: Q, groupId: string, userId: string): StoredGestures {
  return (
    q
      .select({
        quickEmoji: gestureSettings.quickEmoji,
        quickCodewordId: gestureSettings.quickCodewordId,
        hintShown: gestureSettings.hintShown,
        hintUsed: gestureSettings.hintUsed,
      })
      .from(gestureSettings)
      .where(where(groupId, userId))
      .get() ?? EMPTY
  );
}

/**
 * 选的双击表情现在是什么：选的是本群暗号时跟着暗号走——暗号被删了回到默认（null），
 * 暗号换了表情就返回新表情；选的是普通表情原样返回。
 */
function quickReactionOf(q: Q, groupId: string, row: StoredGestures): string | null {
  if (row.quickEmoji === null) return null;
  if (row.quickCodewordId === null) return row.quickEmoji;
  const codeword = q
    .select({ emoji: codewords.emoji })
    .from(codewords)
    .where(and(eq(codewords.id, row.quickCodewordId), eq(codewords.groupId, groupId), isNull(codewords.deletedAt)))
    .get();
  return codeword?.emoji ?? null;
}

function toResponse(q: Q, groupId: string, row: StoredGestures, settings: ReactionSettings): GestureSettings {
  const limit = settings.longPressHintLimit;
  // 上限调小后，已经显示过的次数按新上限封顶。
  const shown = Math.min(row.hintShown, limit);
  return {
    quickReaction: quickReactionOf(q, groupId, row),
    longPressHint: { shown, limit, used: row.hintUsed, show: !row.hintUsed && shown < limit },
  };
}

function save(q: Q, groupId: string, userId: string, row: StoredGestures, now: Date): void {
  q.insert(gestureSettings)
    .values({ groupId, userId, ...row, updatedAt: now })
    .onConflictDoUpdate({ target: [gestureSettings.groupId, gestureSettings.userId], set: { ...row, updatedAt: now } })
    .run();
}

export function getGestures(db: Db, groupId: string, userId: string, settings: ReactionSettings): GestureSettings {
  requireJoinedAt(db, groupId, userId);
  return toResponse(db, groupId, stored(db, groupId, userId), settings);
}

/**
 * 改双击用的表情：只收一个系统 Emoji（本群暗号也是系统 Emoji），null 回到默认。
 * 这个表情现在是本群暗号时记下是哪个暗号。不合法时整个事务回滚，已保存的设置不变。
 */
export function setQuickReaction(
  db: Db,
  groupId: string,
  userId: string,
  emojiInput: string | null,
  settings: ReactionSettings,
  now: Date,
): GestureSettings {
  return db.transaction(
    (tx) => {
      requireJoinedAt(tx, groupId, userId);
      const current = stored(tx, groupId, userId);
      let next: StoredGestures;
      if (emojiInput === null) {
        next = { ...current, quickEmoji: null, quickCodewordId: null };
      } else {
        const emoji = cleanEmoji(emojiInput);
        const codeword = tx
          .select({ id: codewords.id })
          .from(codewords)
          .where(and(eq(codewords.groupId, groupId), eq(codewords.emoji, emoji), isNull(codewords.deletedAt)))
          .get();
        next = { ...current, quickEmoji: emoji, quickCodewordId: codeword?.id ?? null };
      }
      save(tx, groupId, userId, next, now);
      return toResponse(tx, groupId, next, settings);
    },
    { behavior: "immediate" },
  );
}

/**
 * 记新人长按提示：shown 记一次显示，到上限、或已经用长按回应过就不再加；used 记“用长按回应过”，之后不再提示。
 * 重复提交只会多记到上限为止，在 IMMEDIATE 事务里读写，两台手机同时报也不会超。
 */
export function recordLongPressHint(
  db: Db,
  groupId: string,
  userId: string,
  event: LongPressHintEvent,
  settings: ReactionSettings,
  now: Date,
): GestureSettings {
  return db.transaction(
    (tx) => {
      requireJoinedAt(tx, groupId, userId);
      const current = stored(tx, groupId, userId);
      const limit = settings.longPressHintLimit;
      let next = current;
      if (event === "used") {
        if (!current.hintUsed) next = { ...current, hintUsed: true };
      } else if (!current.hintUsed && current.hintShown < limit) {
        next = { ...current, hintShown: current.hintShown + 1 };
      }
      if (next !== current) save(tx, groupId, userId, next, now);
      return toResponse(tx, groupId, next, settings);
    },
    { behavior: "immediate" },
  );
}

/** 退群时删掉我在这个群的手势设置；重新入群按新人算。 */
export function deleteGestures(q: Q, groupId: string, userId: string): void {
  q.delete(gestureSettings).where(where(groupId, userId)).run();
}
