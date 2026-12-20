import { useMemo } from "react";
import { useRouter } from "../router/Router.js";

/**
 * 新人前几次看到某个本群暗号时，回应条上表情后面直接带含义（交互稿 v2 E3、FEY-C-3#21），之后只显示表情。
 * “看到一次”按打开一次页面算：同一页里这个暗号出现在几条回应上都只算一次，翻页、补拉不重算。
 * 次数只记在本机（localStorage），换手机重新计。
 */
export const CODEWORD_HINT_VIEWS = 3;

const KEY = "fey.codewordViews";

/** 每次打开页面（路由的 location 对象）里已经算过的暗号。 */
const countedIn = new WeakMap<object, Set<string>>();

function readViews(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeViews(views: Record<string, number>): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(views));
  } catch {
    // 存不进去（隐私模式、空间满）时只是多显示几次含义。
  }
}

/** 记下这次打开页面看到了这个暗号；返回这次要不要带含义。 */
export function noteCodewordSeen(visit: object, codewordId: string): boolean {
  const views = readViews();
  let counted = countedIn.get(visit);
  if (!counted) {
    counted = new Set();
    countedIn.set(visit, counted);
  }
  if (!counted.has(codewordId)) {
    counted.add(codewordId);
    views[codewordId] = (views[codewordId] ?? 0) + 1;
    writeViews(views);
  }
  return (views[codewordId] ?? 0) <= CODEWORD_HINT_VIEWS;
}

/** 回应条上这个暗号要不要在表情后带含义；不是暗号时为 false。 */
export function useCodewordHint(codewordId: string | null): boolean {
  const { location } = useRouter();
  return useMemo(() => (codewordId ? noteCodewordSeen(location, codewordId) : false), [location, codewordId]);
}
