import { entryKey } from "../router/entry.js";
import { onSessionChange } from "../state/session.js";
import type { ApiFailure } from "./client.js";

/**
 * 页面读到的数据，按历史记录（router/entry.ts 的编号）分开存：回到这条记录（返回、右滑返回、前进）时页面先显示上次的内容，
 * 后台再以服务器为准重读，换页时不闪成空白。新开的页面（编号不同）照常从头读。只存在内存里，换账号时清空。
 */

/** 最多记住多少份（每页一般一到三份，够来回十几页）。 */
const LIMIT = 48;

const kept = new Map<string, unknown>();

onSessionChange(() => kept.clear());

function slot(entry: string, name: string): string {
  return `${entry}\n${name}`;
}

/** 当前这条历史记录的编号：页面挂上时取一次，之后都按它存取（面板开着时垫的记录、换页途中都不变）。 */
export const pageEntry = entryKey;

export function readKept<T>(entry: string | null, name: string): T | undefined {
  if (entry === null) return undefined;
  return kept.get(slot(entry, name)) as T | undefined;
}

export function keep(entry: string | null, name: string, value: unknown): void {
  if (entry === null) return;
  const id = slot(entry, name);
  kept.delete(id);
  kept.set(id, value);
  while (kept.size > LIMIT) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
}

/** 测试用：清空。 */
export function clearKept(): void {
  kept.clear();
}

/**
 * 重读失败时是不是一时的（连不上、服务器出错）：这时留着上次的内容并提示，可以重试。
 * 没登录、没权限、没有这个了（4xx）不算，页面照常换成对应的样子。
 */
export function isTransient(failure: ApiFailure): boolean {
  return failure.error.error === "network" || failure.status >= 500;
}

// ---------- 后台刷新失败的提示 ----------

type FailureListener = (failure: ApiFailure, retry: () => void) => void;

const failureListeners = new Set<FailureListener>();

/** 后台重读或下拉刷新没成功、留着旧内容时调：外壳弹出带“重试”的出错提示条（规范第 6.12 节）。 */
export function reportRefreshFailure(failure: ApiFailure, retry: () => void): void {
  for (const listener of failureListeners) listener(failure, retry);
}

export function onRefreshFailure(listener: FailureListener): () => void {
  failureListeners.add(listener);
  return () => {
    failureListeners.delete(listener);
  };
}
