import { CHAT_DEFAULTS } from "@friends-eye/shared";
import { useEffect, useSyncExternalStore } from "react";

/**
 * 拍好或从相册选好、还没发出去的一批照片（交互稿 v2 C1→C2，FEY-C-87 一次最多 9 张），按要发的顺序。
 * 只留在内存里：从拍照页进发照片页还在；从发照片页离开要先确认放弃，放弃了就清掉；刷新页面就没了。
 * 配文和所选群另存在本机草稿里（drafts.ts）。
 */

export interface PickedPhoto {
  /** 本机编号：排序、去掉时认出是哪一张。 */
  key: string;
  file: File;
  /** 本机预览地址。 */
  url: string;
}

/** 一批最多几张。 */
export const PICK_MAX = CHAT_DEFAULTS.photoBatchMax;

const NONE: readonly PickedPhoto[] = [];
let picked: readonly PickedPhoto[] = NONE;
let counter = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => picked;

export function usePickedPhotos(): readonly PickedPhoto[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

const previewOf = (file: File) => (typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "");

function revoke(photo: PickedPhoto) {
  if (photo.url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(photo.url);
}

/** 加到末尾，最多到 PICK_MAX 张；返回多出来没加上的张数。 */
export function addPhotos(files: readonly File[]): number {
  const room = Math.max(0, PICK_MAX - picked.length);
  const added = files.slice(0, room).map((file) => {
    counter += 1;
    return { key: `pick-${counter}`, file, url: previewOf(file) };
  });
  if (added.length) {
    picked = [...picked, ...added];
    emit();
  }
  return files.length - added.length;
}

/** 去掉一张。 */
export function removePhoto(key: string): void {
  const photo = picked.find((candidate) => candidate.key === key);
  if (!photo) return;
  revoke(photo);
  picked = picked.filter((candidate) => candidate !== photo);
  emit();
}

/** 把一张挪到第 index 张（从 0 起），其余依次让开。 */
export function movePhoto(key: string, index: number): void {
  const from = picked.findIndex((candidate) => candidate.key === key);
  const to = Math.min(Math.max(index, 0), picked.length - 1);
  if (from === -1 || from === to) return;
  const next = [...picked];
  const [photo] = next.splice(from, 1);
  if (photo) next.splice(to, 0, photo);
  picked = next;
  emit();
}

/** 清掉全部：发出去了（发送队列另建预览地址），或者放弃了这批。 */
export function releasePhotos(): void {
  if (picked.length === 0) return;
  for (const photo of picked) revoke(photo);
  picked = NONE;
  emit();
}

let holders = 0;

/**
 * 发照片页挂上它：离开这一页（确认放弃了，或者发出去了）就清掉这批照片。
 * 开发模式下组件会先卸再挂一次，等这一轮过去还没有页面挂着才清。
 */
export function useReleaseOnLeave(): void {
  useEffect(() => {
    holders += 1;
    return () => {
      holders -= 1;
      window.setTimeout(() => {
        if (holders === 0) releasePhotos();
      }, 0);
    };
  }, []);
}
