import type { GameQuote, PhotoComment, TimelineItem } from "@friends-eye/shared";
import { useSyncExternalStore } from "react";
import {
  isRetryable,
  newClientId,
  sendComment,
  sendFailureText,
  sendMessage,
  sendPhotoBatch,
  stagePhoto,
  uploadPhoto,
} from "../api/chat.js";
import type { ApiResult } from "../api/client.js";
import type { ReplyTarget } from "./drafts.js";

/**
 * 正在发和没发出去的消息、照片、评论（交互稿 v2 C3、S2）。
 * 点了就提交，先在原位显示“发送中”，以服务器返回为准；失败留在原位，点“重试”带同一个 clientId 再发，
 * 后端按 clientId 去重，不会发出两条。放在模块里而不是页面里，所以发照片后跳进群聊、或者离开再回来都还在。
 * 没发出去的文字消息和评论另存一份在本机，刷新或关掉页面再打开时作为“没发出去”恢复，可以重试；
 * 照片文件存不进 localStorage，刷新后没发出去的照片要重选。
 * 一次发几张（FEY-C-87）：逐张先传上去，全部传上了才整批发出；哪张没传上就标出那一张，重试只重传没传上的，
 * 整批不拆开发。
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
  /**
   * 引用到群聊的游戏答案（FEY-C-105）：发的时候只带对局和答案编号，服务端重新校验；
   * 这里存一份引用小卡的内容，发送中、没发出去时气泡上方照样显示，重试时引用不丢。
   */
  gameQuote?: GameQuote;
  sent: TimelineItem | null;
}

/** 一批里的一张：本机文件和预览、传没传上。 */
export interface PendingImage {
  key: string;
  file: Blob;
  /** 本机预览地址，发出去或删掉以后释放。 */
  previewUrl: string;
  /** 先传上去以后拿到的上传编号；一张的照片不先传，一直为 null。 */
  uploadId: string | null;
  /**
   * 这一张没传上：标出来，重试时只重传这几张。retryable=false 是内容本身不对（太大、不是图片），
   * 重试也没用，只能去掉这一张；message 是那时的原因。
   */
  failure: { retryable: boolean; message: string } | null;
  /** 这一张上传进度 0–100。 */
  progress: number;
}

export interface PhotoEntry extends EntryBase {
  kind: "photo";
  /** 按要显示的顺序，1～9 张。 */
  images: PendingImage[];
  caption: string;
  /** 整批的上传进度 0–100。 */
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

/** 改一批里的一张，顺带重算整批的进度。 */
function updateImage(clientId: string, key: string, change: Partial<PendingImage>) {
  const entry = find(clientId);
  if (entry?.kind !== "photo") return;
  const images = entry.images.map((image) => (image.key === key ? { ...image, ...change } : image));
  const progress = Math.round(images.reduce((sum, image) => sum + image.progress, 0) / images.length);
  update(clientId, { images, progress });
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

/** 没传上的几张写在整批下面：“第 2、5 张没传上”，内容本身不对时带上原因。 */
function batchFailure(images: readonly PendingImage[]): { error: string; retryable: boolean } {
  const numbers = images.flatMap((image, index) => (image.failure ? [index + 1] : []));
  const bad = images.find((image) => image.failure && !image.failure.retryable)?.failure;
  const which = `第 ${numbers.join("、")} 张没传上`;
  return { error: bad ? `${which}，${bad.message}` : which, retryable: !bad };
}

/**
 * 发一批（两张以上）：没传上的几张逐张先传上去（一张一张传，手机上不同时占满网络），全部传上了再整批发出。
 * 发出时服务器说哪几张找不到了（放太久过期清掉了），重传那几张再发一次。
 */
async function deliverBatch(clientId: string, groupId: string, caption: string) {
  for (let round = 0; round < 2; round += 1) {
    for (const image of (find(clientId) as PhotoEntry | undefined)?.images ?? []) {
      if (image.uploadId) continue;
      updateImage(clientId, image.key, { failure: null, progress: 0 });
      const result = await stagePhoto(groupId, image.file, (progress) => {
        if (find(clientId)?.status === "sending") updateImage(clientId, image.key, { progress });
      });
      if (!find(clientId)) return; // 发送途中被删掉了
      if (result.ok) {
        updateImage(clientId, image.key, { uploadId: result.data.id, progress: 100 });
      } else {
        const failure = { retryable: isRetryable(result), message: result.error.message };
        updateImage(clientId, image.key, { failure, progress: 0 });
      }
    }
    const entry = find(clientId);
    if (entry?.kind !== "photo") return;
    if (entry.images.some((image) => image.failure)) {
      update(clientId, { status: "failed", ...batchFailure(entry.images) });
      return;
    }
    const uploads = entry.images.map((image) => image.uploadId as string);
    const result = await sendPhotoBatch(groupId, { uploads, clientId, ...(caption ? { caption } : {}) });
    const missing = !result.ok && result.error.error === "photo_upload_missing" ? result.error.missingUploads : null;
    if (missing?.length && round === 0) {
      update(clientId, {
        images: entry.images.map((image) =>
          image.uploadId && missing.includes(image.uploadId) ? { ...image, uploadId: null, progress: 0 } : image,
        ),
      });
      continue;
    }
    settle(clientId, result, (sent) => {
      for (const image of entry.images) revoke(image.previewUrl);
      return { sent, progress: 100 };
    });
    return;
  }
}

async function deliver(entry: OutboxEntry) {
  const { clientId, groupId } = entry;
  update(clientId, { status: "sending", error: null });
  switch (entry.kind) {
    case "message":
      settle(
        clientId,
        await sendMessage(groupId, {
          text: entry.text,
          clientId,
          ...(entry.mentions?.length ? { mentions: entry.mentions } : {}),
          ...(entry.gameQuote
            ? { gameQuote: { gameId: entry.gameQuote.gameId, answerId: entry.gameQuote.answerId } }
            : {}),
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
      const [only, ...rest] = entry.images;
      if (!only) return;
      if (rest.length > 0) {
        await deliverBatch(clientId, groupId, entry.caption);
        return;
      }
      // 只有一张：带着配文一次发出。
      update(clientId, { progress: 0 });
      const result = await uploadPhoto(groupId, { file: only.file, caption: entry.caption, clientId }, (progress) => {
        if (find(clientId)?.status === "sending") update(clientId, { progress });
      });
      settle(clientId, result, (sent) => {
        revoke(only.previewUrl);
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

/** 返回这次发送的 clientId，页面用它找到原位那一条。gameQuote：引用到群聊的那份游戏答案（FEY-C-105）。 */
export function queueMessage(groupId: string, text: string, mentions: string[] = [], gameQuote?: GameQuote): string {
  return add({
    ...fresh(groupId),
    kind: "message",
    text,
    ...(mentions.length ? { mentions } : {}),
    ...(gameQuote ? { gameQuote } : {}),
    sent: null,
  });
}

export function queueComment(groupId: string, photoId: string, text: string, replyTo: ReplyTarget | null): string {
  return add({ ...fresh(groupId), kind: "comment", photoId, text, replyTo, sent: null });
}

/** 发一张或一批照片，按 files 的顺序。 */
export function queuePhotos(groupId: string, files: readonly Blob[], caption: string): string {
  const images = files.map((file, index) => ({
    key: `image-${index}`,
    file,
    previewUrl: typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "",
    uploadId: null,
    failure: null,
    progress: 0,
  }));
  return add({ ...fresh(groupId), kind: "photo", images, caption, progress: 0, sent: null });
}

/** 原位重试：同一个 clientId，内容和照片都不用重新选。 */
export function retrySend(clientId: string): void {
  const entry = find(clientId);
  if (entry && entry.status === "failed") void deliver(entry);
}

/**
 * 没发出去的一批里去掉没传上的那一张（内容本身不对、传不上去时），剩下的再重试；只剩一张时不能再去掉。
 */
export function dropPendingImage(clientId: string, key: string): void {
  const entry = find(clientId);
  if (entry?.kind !== "photo" || entry.status !== "failed" || entry.images.length < 2) return;
  const image = entry.images.find((candidate) => candidate.key === key);
  if (!image) return;
  revoke(image.previewUrl);
  const images = entry.images.filter((candidate) => candidate !== image);
  const progress = Math.round(images.reduce((sum, candidate) => sum + candidate.progress, 0) / images.length);
  const left = images.some((candidate) => candidate.failure)
    ? batchFailure(images)
    : { error: "没发出去", retryable: true };
  update(clientId, { images, progress, ...left });
}

/** 删掉一条没发出去的。 */
export function discardSend(clientId: string): void {
  const entry = find(clientId);
  if (!entry || entry.status === "sent") return;
  if (entry.kind === "photo") for (const image of entry.images) revoke(image.previewUrl);
  entries = entries.filter((candidate) => candidate.clientId !== clientId);
  emit();
}

/** 只给测试用：清空，或者按本机存的内容重新恢复。 */
export function resetOutbox(options: { restore?: boolean } = {}): void {
  entries = options.restore ? restore() : [];
  emit();
}
