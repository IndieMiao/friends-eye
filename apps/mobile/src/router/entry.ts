/**
 * 历史记录里的每一条都带上序号 idx 和一个编号 key：序号大于 0 说明能在应用内退回；
 * 编号用来认出“回到了同一条记录”（返回、右滑返回、浏览器前进），页面读到的数据按它存（见 api/pageCache.ts）。
 */

export interface EntryState {
  idx: number;
  key: string;
  /** 底部面板开着时垫的那条记录的编号（useBackClose）。 */
  overlay?: string;
}

function state(): Record<string, unknown> | null {
  const value: unknown = window.history.state;
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export function historyIndex(): number {
  const idx = state()?.idx;
  return typeof idx === "number" ? idx : 0;
}

/** 当前这条记录的编号；不经过本路由进来的（还没登记）为 null。 */
export function entryKey(): string | null {
  const key = state()?.key;
  return typeof key === "string" ? key : null;
}

export function newEntryKey(): string {
  return Math.random().toString(36).slice(2);
}

/** 新开或替换一条记录时写进去的样子。 */
export function freshEntry(idx: number): EntryState {
  return { idx, key: newEntryKey() };
}

/** 刚打开应用（或刷新过、没带编号的旧记录）：给当前这条补上序号和编号，不改地址。 */
export function ensureEntry(): void {
  if (entryKey() !== null) return;
  window.history.replaceState({ ...state(), idx: historyIndex(), key: newEntryKey() }, "");
}
