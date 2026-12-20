import { useCallback, useEffect, useState } from "react";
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
