import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiFailure, ApiResult } from "./client.js";

export type Loaded<T> = { state: "loading" } | { state: "ok"; data: T } | { state: "error"; failure: ApiFailure };

/**
 * 页面打开时读一次接口，以服务器为准；reload 重新读。
 * 组件卸载或参数变了以后回来的旧结果直接丢掉。
 */
export function useLoad<T>(load: () => Promise<ApiResult<T>>, key: string): [Loaded<T>, () => void] {
  const [result, setResult] = useState<Loaded<T>>({ state: "loading" });
  const [round, setRound] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 只按 key 和 round 重新读，load 每次渲染都是新函数。
  useEffect(() => {
    let live = true;
    setResult({ state: "loading" });
    load().then((response) => {
      if (!live) return;
      setResult(response.ok ? { state: "ok", data: response.data } : { state: "error", failure: response });
    });
    return () => {
      live = false;
    };
  }, [key, round]);

  const reload = useCallback(() => setRound((value) => value + 1), []);
  return [result, reload];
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
