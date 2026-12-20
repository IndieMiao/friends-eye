/**
 * 账号与邀请的可调默认值（FEY-C-3#21、FEY-C-2 方案第 4 节）。
 * 后端可用环境变量覆盖，见 apps/server/src/config.ts。
 */
export const ACCOUNT_DEFAULTS = {
  /** 邀请默认可用次数。 */
  inviteMaxUses: 1,
  /** 邀请默认有效天数。 */
  inviteTtlDays: 3,
  /** 邀请人能设的可用次数上限。 */
  inviteMaxUsesLimit: 20,
  /** 邀请人能设的有效天数上限。 */
  inviteTtlDaysLimit: 30,
  /** 同一张邀请连续输错内测码多少次后锁定。 */
  inviteCodeMaxAttempts: 5,
  /** 建群码默认可用次数。 */
  groupCodeMaxUses: 1,
  /** 建群码默认有效天数。 */
  groupCodeTtlDays: 7,
  /** 登录会话有效天数。 */
  sessionTtlDays: 180,
  /** 设备转移码有效分钟数。 */
  transferCodeTtlMinutes: 10,
} as const;

/** 昵称、群名、印象的长度上限（按字符计）。 */
export const NICKNAME_MAX_LENGTH = 20;
export const GROUP_NAME_MAX_LENGTH = 20;
export const IMPRESSION_MAX_LENGTH = 200;

/** 邀请内测码长度。 */
export const INVITE_CODE_LENGTH = 6;
