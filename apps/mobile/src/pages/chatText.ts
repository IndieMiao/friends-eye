/** 群聊、照片里显示的时间和引用文字。 */

const pad = (value: number) => String(value).padStart(2, "0");

/** 本地日历上的第几天：只用来算隔了几个自然日，不受夏令时影响。 */
function dayNumber(date: Date): number {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

/**
 * 聊天时间行、照片卡头、评论里的时间（规范第 6.14 节），按手机本地时区、24 小时制：
 * 今天“15:30”；昨天“昨天 22:14”；2～6 天前“周六 15:30”；今年更早“12月3日 15:30”；往年“2025年12月3日 15:30”。
 */
export function postTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const daysAgo = dayNumber(now) - dayNumber(date);
  if (daysAgo === 0) return clock;
  if (daysAgo === 1) return `昨天 ${clock}`;
  if (daysAgo >= 2 && daysAgo <= 6) return `${WEEKDAYS[date.getDay()]} ${clock}`;
  const day = `${date.getMonth() + 1}月${date.getDate()}日`;
  if (date.getFullYear() === now.getFullYear()) return `${day} ${clock}`;
  return `${date.getFullYear()}年${day} ${clock}`;
}

/** 聊天里离上一次显示的时间超过多久再插一条时间行（毫秒）。 */
export const TIME_GAP_MS = 5 * 60_000;

/** 上一次显示的时间是 shown，at 这条上面要不要再插一条时间：超过 5 分钟，或者跨了自然日。 */
export function needsTime(shown: Date, at: Date): boolean {
  return at.getTime() - shown.getTime() > TIME_GAP_MS || dayNumber(at) !== dayNumber(shown);
}

/**
 * 聊天里哪几条上面插时间行（规范第 6.14 节），items 按时间从早到晚。
 * 每批（打开时读到的一页、往上翻每次读到的一页）的第一条一定插，批内各自往下算：
 * 往上翻加载更早的不会动已经显示的时间行，新消息接着最新一批往下算。batchStarts 是每批第一条的编号。
 */
export function timeMarks(
  items: readonly { id: string; createdAt: string }[],
  batchStarts: readonly string[] = [],
): Set<string> {
  const starts = new Set(batchStarts);
  const marks = new Set<string>();
  let shown: Date | null = null;
  for (const item of items) {
    const at = new Date(item.createdAt);
    if (Number.isNaN(at.getTime())) continue;
    if (shown === null || starts.has(item.id) || needsTime(shown, at)) {
      marks.add(item.id);
      shown = at;
    }
  }
  return marks;
}

/** 署名里的日期：今年写“12/20”，往年带上年份“2025/12/20”。 */
export function shortDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const day = `${date.getMonth() + 1}/${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? day : `${date.getFullYear()}/${day}`;
}

/** 定向回复引用条里原话的开头。 */
export function excerpt(text: string, length = 20): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > length ? `${chars.slice(0, length).join("")}…` : flat;
}

/** 评论数：没有评论时只写“评论”。 */
export function commentLabel(count: number): string {
  return count > 0 ? `${count} 条评论` : "评论";
}

/** 读屏念的照片说明：“小满 的照片：配文”；一批几张写“小满 的 3 张照片：配文”（FEY-C-87）。 */
export function photoLabel(photo: { author: { nickname: string }; caption: string | null }, count = 1): string {
  const what = count > 1 ? `${photo.author.nickname} 的 ${count} 张照片` : `${photo.author.nickname} 的照片`;
  return photo.caption ? `${what}：${photo.caption}` : what;
}
