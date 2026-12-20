import { useSyncExternalStore } from "react";

/**
 * 拍好或从相册选好、还没发出去的那张照片（交互稿 v2 C1→C2）。
 * 只留在内存里：在应用里来回切页面都在，刷新页面就没了；配文和所选群另存在本机草稿里（drafts.ts）。
 */

export interface PickedPhoto {
  file: File;
  /** 本机预览地址。 */
  url: string;
}

let picked: PickedPhoto | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => picked;

export function usePickedPhoto(): PickedPhoto | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function pickPhoto(file: File): void {
  releasePhoto();
  picked = { file, url: typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "" };
  emit();
}

/** 发出去以后交给发送队列，这里只清掉引用，预览地址由队列另建。 */
export function releasePhoto(): void {
  if (picked?.url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(picked.url);
  picked = null;
  emit();
}
