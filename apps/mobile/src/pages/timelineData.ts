import type { TimelineItem } from "@friends-eye/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchTimeline } from "../api/chat.js";
import type { ApiFailure } from "../api/client.js";
import { holdOwner, isTransient, keep, pageEntry, readKept, reportRefreshFailure } from "../api/pageCache.js";

/** 群聊页开着时多久补拉一次新消息（毫秒）。没有实时推送，回到前台时也会立刻补拉。 */
export const CHAT_POLL_MS = 15_000;
/** 一次补拉最多接着翻几页。 */
const CATCH_UP_PAGES = 5;

/** 群活动发起、打完时叫群聊马上补拉一次（报名卡、战报是新的消息），不等下一轮。 */
const nudges = new EventTarget();

/** reveal：补拉完滚到最下面（自己刚发起的报名卡）。 */
export function nudgeTimeline(groupId: string, options: { reveal?: boolean } = {}): void {
  nudges.dispatchEvent(new CustomEvent("nudge", { detail: { groupId, reveal: options.reveal ?? false } }));
}

export function byTime(a: { createdAt: string; id: string }, b: { createdAt: string; id: string }): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 合并两批条目：按编号去重，按时间从早到晚。 */
export function mergeItems<T extends { id: string; createdAt: string }>(
  current: readonly T[],
  incoming: readonly T[],
): T[] {
  const map = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()].sort(byTime);
}

/**
 * 把本机刚发出的条目并进读到的时间线：同一条以时间线里的为准，只补时间线里还没有的。
 * 发出时服务器回的那份停在发出那一刻（还没有回应、评论），不能盖掉之后重读到的（FEY-C-84）。
 */
export function withSent<T extends { id: string; createdAt: string }>(items: readonly T[], sent: readonly T[]): T[] {
  return mergeItems(sent, items);
}

export type TimelineState =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | {
      state: "ok";
      items: TimelineItem[];
      hasMore: boolean;
      loadingOlder: boolean;
      olderError: boolean;
      /** 每批（打开时读到的一页、往上翻每次读到的一页）第一条的编号：聊天时间行每批单独算（chatText 的 timeMarks）。 */
      starts: readonly string[];
    };

/** 存在 pageCache 里的样子：读到的条目、还有没有更早的、每批第一条。 */
interface KeptTimeline {
  items: TimelineItem[];
  hasMore: boolean;
  starts: readonly string[];
}

/** 一批读到的条目里最早那条的编号。 */
function batchStart(items: readonly TimelineItem[]): string[] {
  const first = mergeItems([], items)[0];
  return first ? [first.id] : [];
}

function okState(
  items: TimelineItem[],
  hasMore: boolean,
  starts: readonly string[] = batchStart(items),
): TimelineState {
  return { state: "ok", items, hasMore, loadingOlder: false, olderError: false, starts };
}

/**
 * 群时间线：先读最新一页，往上翻更早的，开着时和回到前台时用 after 补拉新的。以服务器为准。
 * limit 是读最新一页和往前翻时每页多少条，不传按服务器默认（照片墙只看照片，一页读多一些）。
 * 回到读过的历史记录（从讨论页、成员页返回）时先显示上次的条目，后台重读最新一页。
 */
export function useTimeline(groupId: string, limit?: number) {
  const [entry] = useState(pageEntry);
  const [owner] = useState(() => ({}));
  useEffect(() => holdOwner(owner), [owner]);
  const slot = `timeline/${groupId}/${limit ?? ""}`;
  const [initial] = useState(() => readKept<KeptTimeline>(entry, slot));
  const [timeline, setTimeline] = useState<TimelineState>(() =>
    initial ? okState(initial.items, initial.hasMore, initial.starts) : { state: "loading" },
  );
  const [round, setRound] = useState(0);
  const latest = useRef<TimelineState>(timeline);
  latest.current = timeline;
  /** 挂上时显示的是存过的哪一份：还没手动重读、还是这个群时在后台重读（开发模式下 effect 跑两次也一样）。 */
  const restoredFor = initial ? slot : null;

  useEffect(() => {
    if (timeline.state === "ok")
      keep(entry, slot, { items: timeline.items, hasMore: timeline.hasMore, starts: timeline.starts }, owner);
  }, [entry, slot, timeline, owner]);

  /** 下拉刷新：重读最新一页并入已有的（往上翻过的不丢）；一时失败时留着并提示，还没读到过时整个重读。 */
  const refresh = useCallback(async () => {
    const result = await fetchTimeline(groupId, limit ? { limit } : {});
    if (!result.ok) {
      const now = latest.current;
      if (now.state === "ok" && isTransient(result)) reportRefreshFailure(result, () => void refresh());
      else setTimeline({ state: "error", failure: result });
      return;
    }
    setTimeline((now) =>
      now.state === "ok"
        ? { ...now, items: mergeItems(now.items, result.data.items) }
        : okState(mergeItems([], result.data.items), result.data.hasMore),
    );
  }, [groupId, limit]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: round 用来手动重读。
  useEffect(() => {
    let live = true;
    // 回到读过的页面：先显示上次的，后台重读最新一页，读到后和平常打开一样换成它（离开期间撤回、移除的都以服务器为准）。
    const background = round === 0 && restoredFor === slot && latest.current.state === "ok";
    if (!background) setTimeline({ state: "loading" });
    fetchTimeline(groupId, limit ? { limit } : {}).then((result) => {
      if (!live) return;
      if (!result.ok && background && isTransient(result)) {
        reportRefreshFailure(result, () => void refresh());
        return;
      }
      setTimeline(
        result.ok
          ? okState(mergeItems([], result.data.items), result.data.hasMore)
          : { state: "error", failure: result },
      );
    });
    return () => {
      live = false;
    };
  }, [groupId, round, limit]);

  // 补拉新消息：开着时定时拉，切回前台立刻拉。
  useEffect(() => {
    let live = true;
    let busy = false;
    const catchUp = async () => {
      const current = latest.current;
      if (busy || current.state !== "ok" || document.visibilityState === "hidden") return;
      busy = true;
      let last = current.items.at(-1);
      // 离开期间新消息超过一页时接着拉，最多 CATCH_UP_PAGES 页，剩下的等下一轮。
      for (let page = 0; page < CATCH_UP_PAGES; page += 1) {
        const after = last?.id;
        const result = await fetchTimeline(groupId, after ? { after } : {});
        if (!live || !result.ok) break;
        const fresh = result.data.items;
        setTimeline((now) => (now.state === "ok" ? { ...now, items: mergeItems(now.items, fresh) } : now));
        last = fresh.at(-1) ?? last;
        // 不带 after 时 hasMore 指的是更早的，不用接着拉。
        if (!after || !result.data.hasMore || fresh.length === 0) break;
      }
      busy = false;
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void catchUp();
    };
    const onNudge = (event: Event) => {
      const detail = (event as CustomEvent<{ groupId: string; reveal: boolean }>).detail;
      if (detail.groupId !== groupId) return;
      void catchUp().then(() => {
        if (live && detail.reveal)
          window.requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight));
      });
    };
    const timer = window.setInterval(() => void catchUp(), CHAT_POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    nudges.addEventListener("nudge", onNudge);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      nudges.removeEventListener("nudge", onNudge);
    };
  }, [groupId]);

  const loadOlder = useCallback(async () => {
    const current = latest.current;
    if (current.state !== "ok" || current.loadingOlder) return;
    const first = current.items[0];
    if (!first) return;
    setTimeline({ ...current, loadingOlder: true, olderError: false });
    const result = await fetchTimeline(groupId, limit ? { before: first.id, limit } : { before: first.id });
    setTimeline((now) => {
      if (now.state !== "ok") return now;
      if (!result.ok) return { ...now, loadingOlder: false, olderError: true };
      return {
        ...now,
        items: mergeItems(now.items, result.data.items),
        hasMore: result.data.hasMore,
        loadingOlder: false,
        starts: [...now.starts, ...batchStart(result.data.items)],
      };
    });
  }, [groupId, limit]);

  const reload = useCallback(() => setRound((value) => value + 1), []);

  return { timeline, loadOlder, reload, refresh };
}
