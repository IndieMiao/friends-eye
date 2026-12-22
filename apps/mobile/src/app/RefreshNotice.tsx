import { useEffect, useRef } from "react";
import { onRefreshFailure } from "../api/pageCache.js";
import { useToast } from "../ui/atoms.js";

/**
 * 后台重读、下拉刷新没成功、页面留着旧内容时的出错提示条（规范第 6.12 节）：带“重试”，不自动消失，点 ✕ 收起。
 * 一页上几份数据都没读到时只出一条，点“重试”全部重读。外壳按当前地址挂它，换页时一起收掉。
 */
export function RefreshNotice() {
  const [toast, show] = useToast();
  const retries = useRef(new Set<() => void>());
  useEffect(
    () =>
      onRefreshFailure((failure, retry) => {
        retries.current.add(retry);
        show({
          text: failure.error.error === "network" ? "网络连不上" : "没刷新成功",
          tone: "error",
          onRetry: () => {
            const pending = [...retries.current];
            retries.current.clear();
            for (const again of pending) again();
          },
        });
      }),
    [show],
  );
  return toast;
}
