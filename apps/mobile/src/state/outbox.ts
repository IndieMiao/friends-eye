import type { PhotoComment, TimelineItem } from "@friends-eye/shared";
import { useSyncExternalStore } from "react";
import { isRetryable, newClientId, sendComment, sendFailureText, sendMessage, uploadPhoto } from "../api/chat.js";
import type { ApiResult } from "../api/client.js";
import type { ReplyTarget } from "./drafts.js";

/**
 * 正在发和没发出去的消息、照片、评论（交互稿 v2 C3、S2）。
 * 点了就提交，先在原位显示“发送中”，以服务器返回为准；失败留在原位，点“重试”带同一个 clientId 再发，
 * 后端按 clientId 去重，不会发出两条。放在模块里而不是页面里，所以发照片后跳进群聊、或者离开再回来都还在。
 * 没发出去的文字消息和评论另存一份在本机，刷新或关掉页面再打开时作为“没发出去”恢复，可以重试；
 * 照片文件存不进 localStorage，刷新后没发出去的照片要重选。
 */

export type OutboxStatus = "sending" | "failed" | "sent";

interface EntryBase {
  clientId: string;
  groupId: string;
  status: OutboxStatus;
  /** 失败时那条内容旁的提示。 */
  error: string | null;
  /** 网络或服务器问题可以重试；内容本身不对（太大、不是图片）只能删掉。 */
  retryable: boolean;
}

export interface MessageEntry extends EntryBase {
  kind: "message";
  text: string;
  /** 提到的人（定向回复一条消息时是原作者），他们各收到一条提及通知。 */
  mentions?: string[];
  sent: TimelineItem | null;
}

export interface PhotoEntry extends EntryBase {
  kind: "photo";
  file: Blob;
  caption: string;
  /** 本机预览地址，发出去以后释放。 */
  previewUrl: string;
  /** 上传进度 0–100。 */
  progress: number;
  sent: TimelineItem | null;
}

export interface CommentEntry extends EntryBase {
  kind: "comment";
  photoId: string;
  text: string;
  replyTo: ReplyTarget | null;
  sent: PhotoComment | null;
}

export type OutboxEntry = MessageEntry | PhotoEntry | CommentEntry;

const STORE_KEY = "fey.outbox";

/** 刷新前没发出去的文字消息和评论，恢复成“没发出去”，可以重试。 */
function restore(): OutboxEntry[] {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const saved = raw ? (JSON.parse(raw) as (MessageEntry | CommentEntry)[]) : [];
    return saved
      .filter((entry) => entry && (entry.kind === "message" || entry.kind === "comment"))
      .map((entry) => ({ ...entry, status: "failed", error: "没发出去", retryable: true, sent: null }));
  } catch {
    return [];
  }
}

function persist() {
  const unsent = entries.filter((entry) => entry.kind !== "photo" && entry.status !== "sent");
  try {
    if (unsent.length) window.localStorage.setItem(STORE_KEY, JSON.stringify(unsent));
    else window.localStorage.removeItem(STORE_KEY);
  } catch {
    // 存不进去就只留在内存里。
  }
}

let entries: readonly OutboxEntry[] = restore();
const listeners = new Set<() => void>();

function emit() {
  persist();
  for (const listener of listeners) listener();
}

function update(clientId: string, change: Partial<OutboxEntry>) {
  entries = entries.map((entry) => (entry.clientId === clientId ? ({ ...entry, ...change } as OutboxEntry) : entry));
  emit();
}

function find(clientId: string): OutboxEntry | undefined {
  return entries.find((entry) => entry.clientId === clientId);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => entries;

/** 全部条目；页面自己按群、照片筛。 */
export function useOutbox(): readonly OutboxEntry[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function settle<T>(clientId: string, result: ApiResult<T>, onSent: (value: T) => Partial<OutboxEntry>) {
  if (!find(clientId)) return; // 发送途中被删掉了
  if (result.ok) {
    update(clientId, { status: "sent", error: null, ...onSent(result.data) });
    return;
  }
  update(clientId, { status: "failed", error: sendFailureText(result), retryable: isRetryable(result) });
}

async function deliver(entry: OutboxEntry) {
  const { clientId, groupId } = entry;
  update(clientId, { status: "sending", error: null, ...(entry.kind === "photo" ? { progress: 0 } : {}) });
  switch (entry.kind) {
    case "message":
      settle(
        clientId,
        await sendMessage(groupId, {
          text: entry.text,
          clientId,
          ...(entry.mentions?.length ? { mentions: entry.mentions } : {}),
        }),
        (sent) => ({ sent }),
      );
      return;
    case "comment": {
      const body = entry.replyTo
        ? { text: entry.text, clientId, replyTo: entry.replyTo.commentId }
        : { text: entry.text, clientId };
      settle(clientId, await sendComment(groupId, entry.photoId, body), (sent) => ({ sent }));
      return;
    }
    case "photo": {
      const result = await uploadPhoto(groupId, { file: entry.file, caption: entry.caption, clientId }, (progress) => {
        if (find(clientId)?.status === "sending") update(clientId, { progress });
      });
      settle(clientId, result, (sent) => {
        revoke(entry.previewUrl);
        return { sent, progress: 100 };
      });
      return;
    }
  }
}

function revoke(url: string) {
  if (url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

function add(entry: OutboxEntry): string {
  entries = [...entries, entry];
  emit();
  void deliver(entry);
  return entry.clientId;
}

const fresh = (groupId: string) => ({
  clientId: newClientId(),
  groupId,
  status: "sending" as const,
  error: null,
  retryable: true,
});

/** 返回这次发送的 clientId，页面用它找到原位那一条。 */
export function queueMessage(groupId: string, text: string, mentions: string[] = []): string {
  return add({ ...fresh(groupId), kind: "message", text, ...(mentions.length ? { mentions } : {}), sent: null });
}

export function queueComment(groupId: string, photoId: string, text: string, replyTo: ReplyTarget | null): string {
  return add({ ...fresh(groupId), kind: "comment", photoId, text, replyTo, sent: null });
}

export function queuePhoto(groupId: string, file: Blob, caption: string): string {
  const previewUrl = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "";
  return add({ ...fresh(groupId), kind: "photo", file, caption, previewUrl, progress: 0, sent: null });
}

/** 原位重试：同一个 clientId，内容和照片都不用重新选。 */
export function retrySend(clientId: string): void {
  const entry = find(clientId);
  if (entry && entry.status === "failed") void deliver(entry);
}

/** 删掉一条没发出去的。 */
export function discardSend(clientId: string): void {
  const entry = find(clientId);
  if (!entry || entry.status === "sent") return;
  if (entry.kind === "photo") revoke(entry.previewUrl);
  entries = entries.filter((candidate) => candidate.clientId !== clientId);
  emit();
}

/** 只给测试用：清空，或者按本机存的内容重新恢复。 */
export function resetOutbox(options: { restore?: boolean } = {}): void {
  entries = options.restore ? restore() : [];
  emit();
}
