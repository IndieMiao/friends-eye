import { useCallback, useState } from "react";

/**
 * 没发出去的文字草稿，只存在本机（localStorage），不上传（交互稿 v2 S1）。
 * 群消息按群存，评论按“照片 + 回复对象”存，发照片的配文和所选群单独存一份。
 * 照片本身不进 localStorage，见 state/compose.ts。
 */

const PREFIX = "fey.draft.";

export interface ReplyTarget {
  commentId: string;
  nickname: string;
  /** 引用条里显示的原话开头。 */
  excerpt: string;
}

export interface CommentDraft {
  text: string;
  replyTo: ReplyTarget | null;
}

/** 评论草稿的“空”：没写字也没选回复对象。讨论页和照片墙用同一份草稿。 */
export const EMPTY_COMMENT_DRAFT: CommentDraft = { text: "", replyTo: null };
export const isEmptyCommentDraft = (draft: CommentDraft): boolean => draft.text.trim() === "" && draft.replyTo === null;

export interface ComposeDraft {
  caption: string;
  groupId: string | null;
}

export const draftKeys = {
  message: (groupId: string) => `message.${groupId}`,
  comment: (groupId: string, photoId: string) => `comment.${groupId}.${photoId}`,
  compose: "compose",
  /** 写进朋友主页（F3）：按群、收的人、原内容（或直接写的 story）各存一份。 */
  entry: (groupId: string, recipientId: string, source: string) => `entry.${groupId}.${recipientId}.${source}`,
  /** 群活动的答题草稿（FEY-C-101）：按对局和轮次存，收起面板保留，交卷、跳过或截止后清空；和群消息草稿互不影响。 */
  game: (gameId: string, roundId: string) => `game.${gameId}.${roundId}`,
} as const;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readDraft<T>(key: string): T | null {
  const raw = storage()?.getItem(PREFIX + key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** 传 null 删掉草稿。存不进去（隐私模式、空间满）时静默放弃，不影响发送。 */
export function writeDraft<T>(key: string, value: T | null): void {
  try {
    if (value === null) storage()?.removeItem(PREFIX + key);
    else storage()?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // 草稿只是锦上添花。
  }
}

/** 群列表上 [草稿] 后面显示的文字：先看群消息草稿，再看这个群里任一张照片的评论草稿。 */
export function groupDraftText(groupId: string): string | null {
  const message = readDraft<string>(draftKeys.message(groupId));
  if (message?.trim()) return message;
  const store = storage();
  if (!store) return null;
  const prefix = `${PREFIX}${draftKeys.comment(groupId, "")}`;
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (!key?.startsWith(prefix)) continue;
    const draft = readDraft<CommentDraft>(key.slice(PREFIX.length));
    if (draft?.text.trim()) return draft.text;
  }
  return null;
}

/** 输入时随手存草稿；值为“空”时删掉。 */
export function useDraft<T>(key: string, empty: T, isEmpty: (value: T) => boolean): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => readDraft<T>(key) ?? empty);
  const update = useCallback(
    (next: T) => {
      setValue(next);
      writeDraft(key, isEmpty(next) ? null : next);
    },
    [key, isEmpty],
  );
  return [value, update];
}
