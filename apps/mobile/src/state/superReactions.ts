import type { ReactionTarget, SuperReactionQuota } from "@friends-eye/shared";
import { useEffect, useSyncExternalStore } from "react";
import { fetchMe } from "../api/account.js";
import { fetchSuperQuota } from "../api/reactions.js";

/**
 * 超级回应在界面上的共用状态（FEY-C-26，设计说明 FEY-C-16 v2 第 7、8 节）：
 * 今天的次数（以服务器为准，发出时先在本地减一）、别人发的超级回应看过没有、名单里点的重播。
 */

// ---------- 今天的次数 ----------

let quota: SuperReactionQuota | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 当前记着的次数；还没读到时为 null。 */
export function currentQuota(): SuperReactionQuota | null {
  return quota;
}

/** 以服务器返回的为准。 */
export function setQuota(next: SuperReactionQuota | null): void {
  quota = next;
  emit();
}

/** 发出时先在本地减一，失败时加回来；服务器说用完了就记成 0。 */
export function adjustQuota(change: number | "out"): void {
  if (!quota) return;
  const remaining = change === "out" ? 0 : Math.min(quota.limit, Math.max(0, quota.remaining + change));
  quota = { ...quota, remaining, used: quota.limit - remaining };
  emit();
}

/** 重新读一次次数；正在读时不重复请求。读不到时保留原来记着的。 */
export function refreshQuota(): Promise<void> {
  loading ??= fetchSuperQuota()
    .then((result) => {
      if (result.ok) setQuota(result.data);
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** 没读过或已经过了恢复时间时读一次。 */
export function ensureQuota(): void {
  if (!quota || Date.now() >= Date.parse(quota.resetsAt)) void refreshQuota();
}

/** 面板次数行用：打开时重新读一次，之后跟着本地的增减变。 */
export function useSuperQuota(refresh = false): SuperReactionQuota | null {
  useEffect(() => {
    if (refresh) void refreshQuota();
  }, [refresh]);
  return useSyncExternalStore(subscribe, currentQuota);
}

// ---------- 我是谁 ----------

let me: Promise<string | null> | null = null;

/** 我的编号，只读一次；读不到时为 null，下次再试。别人发的超级回应要和自己的区分开。 */
export function loadMeId(): Promise<string | null> {
  me ??= fetchMe().then((result) => {
    if (result.ok) return result.data.id;
    me = null;
    return null;
  });
  return me;
}

// ---------- 别人发的超级回应看过没有 ----------

const SEEN_KEY = "fey.superSeen";
/** 本机最多记这么多条，旧的先丢。 */
export const SUPER_SEEN_LIMIT = 500;

/** 上次读到的原文和解析结果：原文没变就不再解析（回应条每次渲染都要查）。 */
let seenCache: { raw: string | null; ids: string[]; set: ReadonlySet<string> } | null = null;

function readSeen(): { ids: string[]; set: ReadonlySet<string> } {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SEEN_KEY);
  } catch {
    // 读不到时当作都没看过。
  }
  if (seenCache?.raw === raw) return seenCache;
  let ids: string[] = [];
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) ids = parsed.filter((id): id is string => typeof id === "string");
  } catch {
    // 坏数据当作都没看过。
  }
  seenCache = { raw, ids, set: new Set(ids) };
  return seenCache;
}

/** 这条超级回应在这台手机上播过没有。 */
export function isSuperSeen(id: string): boolean {
  return readSeen().set.has(id);
}

/** 记下已经播过（或是自己发的），之后不再自动播。 */
export function markSuperSeen(ids: readonly string[]): void {
  if (ids.length === 0) return;
  const marking = new Set(ids);
  const seen = readSeen().ids.filter((id) => !marking.has(id));
  const next = [...seen, ...ids].slice(-SUPER_SEEN_LIMIT);
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(next));
  } catch {
    // 存不进去（隐私模式、空间满）时下次打开会再播一次。
  }
}

// ---------- 名单里点的重播 ----------

export interface ReplayRequest {
  groupId: string;
  target: ReactionTarget;
  emoji: string;
  /** 别人发的写名字；自己发的为 null。 */
  who: string | null;
}

let replay: ReplayRequest | null = null;

/** 名单里点“重播”：回到那条内容所在的页面后，那条内容露出来时播一次。 */
export function requestReplay(request: ReplayRequest): void {
  replay = request;
}

/** 回应条挂上时取走发给自己的重播。 */
export function takeReplay(groupId: string, target: ReactionTarget): ReplayRequest | null {
  if (!replay || replay.groupId !== groupId || replay.target.type !== target.type || replay.target.id !== target.id)
    return null;
  const request = replay;
  replay = null;
  return request;
}

/** 只给测试用：清掉模块里记着的状态。 */
export function resetSuperReactionState(): void {
  quota = null;
  loading = null;
  me = null;
  replay = null;
  seenCache = null;
  emit();
}
