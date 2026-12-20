import type { InviteSummary } from "@friends-eye/shared";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** “2 天 23 小时后过期”这样的剩余时间。 */
export function expiresIn(expiresAt: string, now: Date): string {
  const left = new Date(expiresAt).getTime() - now.getTime();
  if (left <= 0) return "已过期";
  const days = Math.floor(left / DAY);
  const hours = Math.floor((left % DAY) / HOUR);
  if (days > 0) return hours > 0 ? `${days} 天 ${hours} 小时后过期` : `${days} 天后过期`;
  if (hours > 0) return `${hours} 小时后过期`;
  return `${Math.max(1, Math.floor(left / MINUTE))} 分钟后过期`;
}

const STATUS_TEXT: Record<Exclude<InviteSummary["status"], "active">, string> = {
  used_up: "已用完",
  expired: "已过期",
  revoked: "已撤销",
  locked: "内测码输错太多次，已锁定",
};

/** “我发出的”每一行的状态：有效的写剩几次和多久后过期。 */
export function inviteStatusText(invite: InviteSummary, now: Date): string {
  if (invite.status !== "active") return STATUS_TEXT[invite.status];
  return `剩 ${invite.maxUses - invite.usedCount} 次 · ${expiresIn(invite.expiresAt, now)}`;
}

/** 恢复码统一显示成每 4 位一组（后端已分好组时保持不变）；输入时连字符会被忽略。 */
export function groupCode(code: string): string {
  const plain = code.replace(/[\s-]/g, "");
  return plain.match(/.{1,4}/g)?.join("-") ?? plain;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 邀请的有效天数（按生成时间和过期时间算，跟着服务器配置走）。 */
export function ttlDays(invite: Pick<InviteSummary, "createdAt" | "expiresAt">): number {
  const days = Math.round((new Date(invite.expiresAt).getTime() - new Date(invite.createdAt).getTime()) / DAY_MS);
  return Math.max(1, days);
}

/** 短信和分享的内容，链接和内测码放在同一条（FEY-C-30 设计说明默认值 3）。 */
export function inviteMessage(inviter: string, groupName: string, url: string, code: string, days: number): string {
  return `${inviter}邀请你加入「${groupName}」：${url} 内测码 ${code}，${days} 天内有效`;
}

/** 短信链接按哪种写法拼：iPhone 的“信息”认 `&body=`，安卓认 `?body=`。 */
export type SmsPlatform = "ios" | "android";

/** 看浏览器是不是 iPhone / iPad（iPadOS 13 起自称 Mac，用触点数区分）。 */
export function smsPlatform(nav: Pick<Navigator, "userAgent" | "maxTouchPoints"> = navigator): SmsPlatform {
  const ua = nav.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return "ios";
  if (/Macintosh/.test(ua) && nav.maxTouchPoints > 1) return "ios";
  return "android";
}

/** 打开手机自带短信，收件人和内容预填好，由用户自己按发送。 */
export function smsHref(phone: string, text: string, platform: SmsPlatform = smsPlatform()): string {
  const separator = platform === "ios" ? "&" : "?";
  return `sms:${phone.replace(/[^\d+]/g, "")}${separator}body=${encodeURIComponent(text)}`;
}
