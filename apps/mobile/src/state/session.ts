import { useSyncExternalStore } from "react";

/**
 * 登录状态变了（登录、恢复码找回、退出）：外壳按它重新挂载当前页面，页面上的群列表、主页等全部重读，以服务器为准。
 * 本机记着“我是谁”的缓存也在这时丢掉。
 */
let epoch = 0;
const listeners = new Set<() => void>();
const resets = new Set<() => void>();

export function sessionChanged(): void {
  epoch += 1;
  for (const reset of resets) reset();
  for (const listener of listeners) listener();
}

/** 换账号时要清掉的本机缓存（我的编号等）。 */
export function onSessionChange(reset: () => void): void {
  resets.add(reset);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 登录状态变过几次；外壳拿它当页面的 key。 */
export function useSessionEpoch(): number {
  return useSyncExternalStore(
    subscribe,
    () => epoch,
    () => epoch,
  );
}
