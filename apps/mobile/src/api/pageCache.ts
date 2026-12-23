import { entryKey } from "../router/entry.js";
import { onSessionChange } from "../state/session.js";
import type { ApiFailure } from "./client.js";

/**
 * 页面读到的数据，按历史记录（router/entry.ts 的编号）分开存：回到这条记录（返回、右滑返回、前进）时页面先显示上次的内容，
 * 后台再以服务器为准重读，换页时不闪成空白。新开的页面（编号不同）照常从头读。只存在内存里，换账号时清空。
 */

/** 最多记住多少份（每页一般一到三份，够来回十几页）。 */
const LIMIT = 48;

/** 一份存下的数据和是哪个读取存的；conflict：同一页上两个读取用了同一个名字、读到的又不一样，这一份不再用。 */
type Slot = { owner: object; value: unknown } | { conflict: true };

const kept = new Map<string, Slot>();
/** 还挂着的读取（useLoad、useTimeline 各一个）。 */
const live = new Set<object>();

onSessionChange(() => kept.clear());

function slot(entry: string, name: string): string {
  return `${entry}\n${name}`;
}

/** 当前这条历史记录的编号：页面挂上时取一次，之后都按它存取（面板开着时垫的记录、换页途中都不变）。 */
export const pageEntry = entryKey;

/** 读取挂上时登记、卸掉时撤销（返回 effect 的清理函数）：存的时候据此认出同一页上同名的另一个读取。 */
export function holdOwner(owner: object): () => void {
  live.add(owner);
  return () => {
    live.delete(owner);
  };
}

export function readKept<T>(entry: string | null, name: string): T | undefined {
  if (entry === null) return undefined;
  const found = kept.get(slot(entry, name));
  return found && !("conflict" in found) ? (found.value as T) : undefined;
}

/**
 * 存下 owner 这次读到的。同一条记录上另一个还挂着的读取已经用这个名字存了不一样的数据（名字撞了）：
 * 这一份作废，回到这页时两个都照常从头读，不会拿到对方的数据；开发时报错提示改名。
 */
export function keep(entry: string | null, name: string, value: unknown, owner: object): void {
  if (entry === null) return;
  const id = slot(entry, name);
  const previous = kept.get(id);
  if (previous && "conflict" in previous) return;
  const clash =
    previous !== undefined &&
    previous.owner !== owner &&
    live.has(previous.owner) &&
    JSON.stringify(previous.value) !== JSON.stringify(value);
  if (clash) {
    kept.set(id, { conflict: true });
    if (import.meta.env.DEV) console.error(`pageCache：同一页上两个读取都叫“${name}”，读到的不一样，已停用这一份`);
    return;
  }
  kept.delete(id);
  kept.set(id, { owner, value });
  while (kept.size > LIMIT) {
    const oldest = kept.keys().next().value;
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
}

/**
 * 本机刚改成功的（改群名）：每条历史记录里存着的 name 这一份都换成 revise 的结果，
 * 返回、右滑回那些页面时直接显示改好的，不先闪一下旧的；页面照常在后台重读。
 */
export function reviseKept<T>(name: string, revise: (value: T) => T): void {
  for (const [id, found] of kept) {
    if (!id.endsWith(`\n${name}`) || "conflict" in found) continue;
    kept.set(id, { owner: found.owner, value: revise(found.value as T) });
  }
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
