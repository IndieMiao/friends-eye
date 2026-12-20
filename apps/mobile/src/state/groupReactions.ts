import type { Codeword, GestureSettings, LongPressHintEvent } from "@friends-eye/shared";
import { useEffect, useSyncExternalStore } from "react";
import { fetchGestures, noteLongPressHint, saveQuickReaction } from "../api/gestures.js";
import { fetchCodewords } from "../api/reactions.js";

/**
 * 一个群里回应相关的共用数据：本群暗号（快捷表情、双击默认表情要用），我在这个群的手势设置（双击表情、新人提示次数）。
 * 同一页上每条消息共用一份；每次有页面开始用这个群时重读一次，以服务器为准。
 */

/** 本群没有暗号、我也没选过时双击用的表情（FEY-C-29 v1.2 第 4 节）。 */
export const DEFAULT_QUICK_REACTION = "❤️";

export interface QuickFailure {
  /** 想改成的。 */
  emoji: string;
  /** 改之前的，双击仍用它。 */
  previous: string;
}

export interface GroupReactions {
  /** 读到之前、读不到时为空：普通表情照常可用。 */
  codewords: readonly Codeword[];
  /** 读到之前、读不到时为 null：双击用默认表情，不出新人提示。 */
  settings: GestureSettings | null;
  /** 改双击表情没改成。 */
  quickFailure: QuickFailure | null;
}

const EMPTY: GroupReactions = { codewords: [], settings: null, quickFailure: null };
const states = new Map<string, GroupReactions>();
const users = new Map<string, number>();
const listeners = new Set<() => void>();

function get(groupId: string): GroupReactions {
  return states.get(groupId) ?? EMPTY;
}

function set(groupId: string, change: Partial<GroupReactions>): void {
  states.set(groupId, { ...get(groupId), ...change });
  for (const listener of listeners) listener();
}

async function load(groupId: string): Promise<void> {
  const [codewords, gestures] = await Promise.all([fetchCodewords(groupId), fetchGestures(groupId)]);
  set(groupId, {
    ...(codewords.ok ? { codewords: codewords.data.codewords } : {}),
    ...(gestures.ok ? { settings: gestures.data } : {}),
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 双击用的表情：我选的；没选过用本群第一个暗号，本群没有暗号用 ❤️。 */
export function quickReactionOf(state: GroupReactions): string {
  return state.settings?.quickReaction ?? state.codewords[0]?.emoji ?? DEFAULT_QUICK_REACTION;
}

/** 这次进群要不要出新人提示：以服务器给的为准（没用长按回应过、出现次数还没满，次数上限在服务器配置）。 */
export function wantsLongPressHint(state: GroupReactions): boolean {
  return state.settings?.longPressHint.show ?? false;
}

/** 这个群的暗号和手势设置；第一个用到这个群的组件挂上时重读。groupId 为空时不读。 */
export function useGroupReactions(groupId: string): GroupReactions {
  useEffect(() => {
    if (!groupId) return;
    const count = users.get(groupId) ?? 0;
    users.set(groupId, count + 1);
    if (count === 0) void load(groupId);
    return () => {
      users.set(groupId, (users.get(groupId) ?? 1) - 1);
    };
  }, [groupId]);
  return useSyncExternalStore(
    subscribe,
    () => get(groupId),
    () => EMPTY,
  );
}

/** 改双击用的表情：点选就保存、立即生效；没改成时恢复原来的，提示行原位“没改成 重试”。 */
export async function setQuickReaction(groupId: string, emoji: string): Promise<void> {
  const state = get(groupId);
  const previous = quickReactionOf(state);
  const settings = state.settings ?? {
    quickReaction: null,
    longPressHint: { shown: 0, limit: 0, used: false, show: false },
  };
  set(groupId, { settings: { ...settings, quickReaction: emoji }, quickFailure: null });
  const result = await saveQuickReaction(groupId, emoji);
  if (result.ok) {
    set(groupId, { settings: result.data });
    return;
  }
  // 期间又改了别的：以最后一次为准，这次的失败不再提示。
  const now = get(groupId).settings ?? settings;
  if (now.quickReaction !== emoji) return;
  set(groupId, {
    settings: { ...now, quickReaction: state.settings?.quickReaction ?? null },
    quickFailure: { emoji, previous },
  });
}

/** 新人提示显示了一次、或用长按回应过一次：记到服务器，以返回的为准；没记上下次进群再说。 */
export async function noteHint(groupId: string, event: LongPressHintEvent): Promise<void> {
  const settings = get(groupId).settings;
  if (settings) {
    const hint = settings.longPressHint;
    if (event === "used" && hint.used) return;
    const next =
      event === "used"
        ? { ...hint, used: true, show: false }
        : { ...hint, shown: Math.min(hint.limit, hint.shown + 1), show: !hint.used && hint.shown + 1 < hint.limit };
    set(groupId, { settings: { ...settings, longPressHint: next } });
  }
  const result = await noteLongPressHint(groupId, event);
  if (result.ok) set(groupId, { settings: result.data });
}

/** 只给测试用：清掉全部缓存。 */
export function resetGroupReactions(): void {
  states.clear();
  users.clear();
  for (const listener of listeners) listener();
}
