/**
 * 我最近用过的表情（长按面板的快捷行、全部表情面板的“常用”），最近的在前。
 * 只记在本机（localStorage），存不进去时用默认的。
 */

/** 全部表情面板“常用”放几个。 */
export const RECENT_EMOJI_COUNT = 16;

/** 还没用过几个表情时用这些补。 */
export const DEFAULT_RECENT_EMOJIS = [
  "👍",
  "😂",
  "🔥",
  "❤️",
  "😭",
  "👀",
  "🎉",
  "🙏",
  "😮",
  "👏",
  "🤔",
  "🥲",
  "💯",
  "😍",
  "🍜",
  "🍺",
] as const;

const KEY = "fey.recentEmojis";

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** 最近用过的在前，不够 RECENT_EMOJI_COUNT 个时用默认的补，不重复。 */
export function recentEmojis(count: number = RECENT_EMOJI_COUNT): string[] {
  return [...new Set([...read(), ...DEFAULT_RECENT_EMOJIS])].slice(0, count);
}

/** 只是我自己用过的（不补默认的）。 */
export function usedEmojis(): string[] {
  return read();
}

/** 用了一个表情：挪到最前。 */
export function noteEmojiUsed(emoji: string): void {
  const next = [emoji, ...read().filter((item) => item !== emoji)].slice(0, RECENT_EMOJI_COUNT);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // 记不下来只是“常用”不准。
  }
}
