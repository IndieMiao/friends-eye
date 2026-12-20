import { useSyncExternalStore } from "react";
import { fetchInbox } from "../api/profile.js";

/**
 * 待收条数，底部“关于我”入口的角标用（交互稿 v2 G1 注 1）。以服务器为准：
 * 每次回到入口首页重新读一次待收；待收页、关于我页读到的条数也写进来，角标和待收列表总是同一个数。
 * 读失败时保留上一次的数；没登录时为 0。
 */

let count = 0;
/** 每次写入加一；先发出的请求晚回来时，不覆盖后来写进来的数。 */
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function setInboxCount(next: number) {
  version += 1;
  if (next === count) return;
  count = next;
  emit();
}

export async function refreshInboxCount(): Promise<void> {
  const started = ++version;
  const result = await fetchInbox();
  if (started !== version) return;
  if (result.ok) setInboxCount(result.data.entries.length);
  else if (result.status === 401) setInboxCount(0);
}

export function useInboxCount(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => count,
  );
}

/** 测试之间清空。 */
export function resetInboxCount() {
  count = 0;
  version += 1;
  emit();
}
