/** 群聊、照片里显示的时间和引用文字。 */

const pad = (value: number) => String(value).padStart(2, "0");

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** 今天只写时分；昨天写“昨天 21:10”；今年写“12月19日 21:10”；更早带年份。 */
export function postTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (sameDay(date, now)) return clock;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return `昨天 ${clock}`;
  const day = `${date.getMonth() + 1}月${date.getDate()}日`;
  if (date.getFullYear() === now.getFullYear()) return `${day} ${clock}`;
  return `${date.getFullYear()}年${day}`;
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
