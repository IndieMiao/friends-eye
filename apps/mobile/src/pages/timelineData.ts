import type { TimelineItem } from "@friends-eye/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchTimeline } from "../api/chat.js";
import type { ApiFailure } from "../api/client.js";

/** 群聊页开着时多久补拉一次新消息（毫秒）。没有实时推送，回到前台时也会立刻补拉。 */
export const CHAT_POLL_MS = 15_000;
/** 一次补拉最多接着翻几页。 */
const CATCH_UP_PAGES = 5;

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

export type TimelineState =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ok"; items: TimelineItem[]; hasMore: boolean; loadingOlder: boolean; olderError: boolean };

/**
 * 群时间线：先读最新一页，往上翻更早的，开着时和回到前台时用 after 补拉新的。以服务器为准。
 * limit 是读最新一页和往前翻时每页多少条，不传按服务器默认（照片墙只看照片，一页读多一些）。
 */
export function useTimeline(groupId: string, limit?: number) {
  const [timeline, setTimeline] = useState<TimelineState>({ state: "loading" });
  const [round, setRound] = useState(0);
  const latest = useRef<TimelineState>(timeline);
  latest.current = timeline;

  // biome-ignore lint/correctness/useExhaustiveDependencies: round 用来手动重读。
  useEffect(() => {
    let live = true;
    setTimeline({ state: "loading" });
    fetchTimeline(groupId, limit ? { limit } : {}).then((result) => {
      if (!live) return;
      setTimeline(
        result.ok
          ? {
              state: "ok",
              items: mergeItems([], result.data.items),
              hasMore: result.data.hasMore,
              loadingOlder: false,
              olderError: false,
            }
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
    const timer = window.setInterval(() => void catchUp(), CHAT_POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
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
      };
    });
  }, [groupId, limit]);

  const reload = useCallback(() => setRound((value) => value + 1), []);

  /** 下拉刷新：重读最新一页并入已有的（往上翻过的不丢）；还没读到过时整个重读。 */
  const refresh = useCallback(async () => {
    const result = await fetchTimeline(groupId, limit ? { limit } : {});
    if (!result.ok) return;
    setTimeline((now) =>
      now.state === "ok"
        ? { ...now, items: mergeItems(now.items, result.data.items) }
        : {
            state: "ok",
            items: mergeItems([], result.data.items),
            hasMore: result.data.hasMore,
            loadingOlder: false,
            olderError: false,
          },
    );
  }, [groupId, limit]);
  return { timeline, loadOlder, reload, refresh };
}
