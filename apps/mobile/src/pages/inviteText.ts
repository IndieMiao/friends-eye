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
