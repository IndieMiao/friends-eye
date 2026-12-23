import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiFailure, ApiResult } from "./client.js";
import { holdOwner, isTransient, keep, pageEntry, readKept, reportRefreshFailure, reviseKept } from "./pageCache.js";

export type Loaded<T> = { state: "loading" } | { state: "ok"; data: T } | { state: "error"; failure: ApiFailure };

/** 存在 pageCache 里的样子：同一页上不同的 key 各存各的。 */
const slotName = (key: string) => `load/${key}`;

/**
 * 页面打开时读一次接口，以服务器为准；reload 重新读（先回到读取中），返回的 Promise 在这次读完时结束。
 * 回到读过的历史记录（返回、右滑返回）时先显示上次读到的，同时在后台重读，读到后换成新的。
 * refresh（下拉刷新）也在后台重读、留着已显示的内容。后台重读一时失败（连不上、服务器出错）时留着旧内容，
 * 弹出带“重试”的出错提示条；没登录、没有这个了等照常换成出错的样子。
 * 组件卸载或参数变了以后回来的旧结果直接丢掉。
 */
export function useLoad<T>(
  load: () => Promise<ApiResult<T>>,
  key: string,
): [Loaded<T>, () => Promise<void>, () => Promise<void>] {
  const [entry] = useState(pageEntry);
  /** 这一个读取：存数据时认出同一页上同名的另一个读取（pageCache.keep）。 */
  const [owner] = useState(() => ({}));
  useEffect(() => holdOwner(owner), [owner]);
  const [result, setResult] = useState<Loaded<T>>(() => restored(entry, key));
  /** 第几次读，以及这次要不要留着已显示的内容（下拉刷新、提示条上的重试）。 */
  const [round, setRound] = useState({ count: 0, background: false });
  const shown = useRef({ key, result });
  shown.current = { key: shown.current.key, result };
  /** 等着下一次读完的 reload / refresh。 */
  const waiting = useRef<(() => void)[]>([]);

  const reread = useCallback(
    (background: boolean) =>
      new Promise<void>((resolve) => {
        waiting.current.push(resolve);
        setRound((value) => ({ count: value.count + 1, background }));
      }),
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: 只按 key 和 round 重新读，load 每次渲染都是新函数。
  useEffect(() => {
    let live = true;
    const settled = waiting.current.splice(0);
    // 已经显示着这个 key 的内容（回到读过的页面、下拉刷新）：后台重读。换了 key 时先看这条记录上有没有存过新 key 的。
    let current = shown.current.key === key ? shown.current.result : restored<T>(entry, key);
    if (round.count > 0 && !round.background) current = { state: "loading" };
    const background = current.state === "ok";
    shown.current = { key, result: current };
    setResult(current);
    load().then((response) => {
      if (!live) return;
      if (response.ok) {
        keep(entry, slotName(key), response.data, owner);
        setResult({ state: "ok", data: response.data });
      } else if (background && isTransient(response)) {
        reportRefreshFailure(response, () => void reread(true));
      } else {
        setResult({ state: "error", failure: response });
      }
      for (const resolve of settled.splice(0)) resolve();
    });
    return () => {
      live = false;
      // 这次没读完就又要重读：没结束的交给下一次。
      waiting.current.unshift(...settled);
    };
  }, [key, round]);

  const reload = useCallback(() => reread(false), [reread]);
  const refresh = useCallback(() => reread(true), [reread]);
  return [result, reload, refresh];
}

/** 本机刚改成功的：各页存着的 key 这一份一起改掉（见 pageCache.reviseKept），已挂着的页面不受影响。 */
export function reviseLoaded<T>(key: string, revise: (data: T) => T): void {
  reviseKept(slotName(key), revise);
}

function restored<T>(entry: string | null, key: string): Loaded<T> {
  const data = readKept<T>(entry, slotName(key));
  return data === undefined ? { state: "loading" } : { state: "ok", data };
}

/** 回到前台时重读一次（好友列表、别人拉我进群的卡片：以服务器为准）。 */
export function useReloadOnVisible(reload: () => void): void {
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);
}

/** 重读期间先显示上一次读到的内容，不闪成空白；没读到过时同 useLoad。 */
export function useLatest<T>(loaded: Loaded<T>): Loaded<T> {
  const last = useRef<Loaded<T>>(loaded);
  if (loaded.state !== "loading") last.current = loaded;
  return loaded.state === "loading" ? last.current : loaded;
}
