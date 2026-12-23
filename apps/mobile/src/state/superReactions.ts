import {
  REACTION_DEFAULTS,
  type ReactionCount,
  type ReactionTarget,
  type SuperReactionMark,
  type SuperReactionQuota,
} from "@friends-eye/shared";
import { useEffect, useSyncExternalStore } from "react";
import { fetchMe } from "../api/account.js";
import { fetchSuperQuota, recordSuperSeen } from "../api/reactions.js";
import { onSessionChange } from "./session.js";

/**
 * 超级回应在界面上的共用状态（FEY-C-26，设计说明 FEY-C-16 v2 第 7、8 节）：
 * 今天的次数（以服务器为准，发出时先在本地减一）、别人发的超级回应看过没有（跟着账号存，FEY-C-37）、名单里点的重播。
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

/** 发出时先在本地减一，失败时加回来；服务器说用完了就记成 0。不限次数时不用增减。 */
export function adjustQuota(change: number | "out"): void {
  if (!quota || quota.limit === null || quota.remaining === null) return;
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
// 换了账号：我的编号和今天的次数都要按新账号重读。
onSessionChange(() => {
  me = null;
  quota = null;
});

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
// 以服务器为准：回应条里每个超级回应带 seen，跟着账号存（FEY-C-37）。本机另记一份最近看过的，
// 服务器暂时记不上时不重复播；没记上的排队，恢复后补记。

const SEEN_KEY = "fey.superSeen";
const PENDING_KEY = "fey.superSeenPending";
/** 本机最多记这么多条（看过的、待补记的各自算），旧的先丢。 */
export const SUPER_SEEN_LIMIT = 500;
/** 补记失败后隔多久再试：从这么久起每次翻倍，最多 SEEN_RETRY_MAX_MS。 */
export const SEEN_RETRY_MS = 5_000;
export const SEEN_RETRY_MAX_MS = 5 * 60_000;

/** 每个键上次读到的原文和解析结果：原文没变就不再解析（回应条每次渲染都要查）。 */
const listCache = new Map<string, { raw: string | null; ids: string[]; set: ReadonlySet<string> }>();

function readList(key: string): { ids: string[]; set: ReadonlySet<string> } {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    // 读不到时当作空的。
  }
  const cached = listCache.get(key);
  if (cached?.raw === raw) return cached;
  let ids: string[] = [];
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) ids = parsed.filter((id): id is string => typeof id === "string");
  } catch {
    // 坏数据当作空的。
  }
  const entry = { raw, ids, set: new Set(ids) };
  listCache.set(key, entry);
  return entry;
}

/** 加到末尾（已有的挪到末尾）、去掉 drop 里的，只留最近 SUPER_SEEN_LIMIT 条。 */
function writeList(key: string, add: readonly string[], drop: ReadonlySet<string> = new Set()): void {
  const adding = new Set(add);
  const kept = readList(key).ids.filter((id) => !adding.has(id) && !drop.has(id));
  try {
    window.localStorage.setItem(key, JSON.stringify([...kept, ...add].slice(-SUPER_SEEN_LIMIT)));
  } catch {
    // 存不进去（隐私模式、空间满）时只靠服务器的记录。
  }
}

/** 待补记的一条：哪个群的哪个超级回应。 */
const pendingKey = (groupId: string, id: string) => `${groupId} ${id}`;

/** 这次打开以来播过的；本机存不进去（隐私模式、空间满）时靠它不重复播。 */
const played = new Set<string>();
/** 这次打开以来服务器已经确认记下的；旧的回应条还写着没看过时不再重复补记。 */
const confirmed = new Set<string>();
let flushing: Promise<void> | null = null;
let flushAgain = false;
let retryTimer = 0;
let retryDelay = SEEN_RETRY_MS;
let listening = false;

/** 这条超级回应看过没有：服务器说看过，或这台手机上播过。 */
export function isSuperSeen(mark: SuperReactionMark): boolean {
  return mark.seen || played.has(mark.id) || readList(SEEN_KEY).set.has(mark.id);
}

/** 记下已经播过（或是自己发的），之后不再自动播：本机先记，再记到服务器上。 */
export function markSuperSeen(groupId: string, ids: readonly string[]): void {
  if (ids.length === 0) return;
  for (const id of ids) played.add(id);
  writeList(SEEN_KEY, ids);
  writeList(
    PENDING_KEY,
    ids.map((id) => pendingKey(groupId, id)),
  );
  void flushSuperSeen();
}

/**
 * 回应条拿到服务器的数据后对一遍：本机播过、服务器还写着没看过的（之前没记上、或是本机先记的），
 * 排队补记；之前没补记完的也接着记。
 */
export function syncSuperSeen(groupId: string, counts: readonly ReactionCount[]): void {
  const local = readList(SEEN_KEY).set;
  const pending = readList(PENDING_KEY).set;
  const missing = counts.flatMap((count) =>
    count.supers
      .filter((mark) => !mark.seen && local.has(mark.id) && !confirmed.has(mark.id))
      .map((mark) => pendingKey(groupId, mark.id))
      .filter((key) => !pending.has(key)),
  );
  if (missing.length > 0) writeList(PENDING_KEY, missing);
  if (readList(PENDING_KEY).ids.length > 0 && !flushing && !retryTimer) void flushSuperSeen();
}

/** 把待补记的按群分批记到服务器。没连上、服务器出错时留着，隔一会儿或网络恢复时再试；请求本身不对的丢掉。 */
export function flushSuperSeen(): Promise<void> {
  if (flushing) {
    flushAgain = true;
    return flushing;
  }
  window.clearTimeout(retryTimer);
  retryTimer = 0;
  if (!listening) {
    listening = true;
    window.addEventListener("online", onOnline);
  }
  flushing = (async () => {
    let failed = false;
    const byGroup = new Map<string, string[]>();
    for (const key of readList(PENDING_KEY).ids) {
      const [groupId = "", id = ""] = key.split(" ");
      byGroup.set(groupId, [...(byGroup.get(groupId) ?? []), id]);
    }
    for (const [groupId, ids] of byGroup) {
      for (let start = 0; start < ids.length; start += REACTION_DEFAULTS.superSeenPerRequest) {
        const batch = ids.slice(start, start + REACTION_DEFAULTS.superSeenPerRequest);
        const result = await recordSuperSeen(groupId, batch);
        if (!result.ok && (result.status === 0 || result.status === 429 || result.status >= 500)) {
          failed = true;
          continue;
        }
        if (result.ok) for (const id of batch) confirmed.add(id);
        writeList(PENDING_KEY, [], new Set(batch.map((id) => pendingKey(groupId, id))));
      }
    }
    if (failed) {
      retryTimer = window.setTimeout(() => void flushSuperSeen(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, SEEN_RETRY_MAX_MS);
    } else retryDelay = SEEN_RETRY_MS;
  })().finally(() => {
    flushing = null;
    if (flushAgain) {
      flushAgain = false;
      if (!retryTimer) void flushSuperSeen();
    }
  });
  return flushing;
}

function onOnline(): void {
  if (readList(PENDING_KEY).ids.length > 0) void flushSuperSeen();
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
  listCache.clear();
  played.clear();
  confirmed.clear();
  flushing = null;
  flushAgain = false;
  window.clearTimeout(retryTimer);
  retryTimer = 0;
  retryDelay = SEEN_RETRY_MS;
  emit();
}
