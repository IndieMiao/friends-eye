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
  /** 密码至少几个字符（FEY-C-59）。 */
  passwordMinLength: 8,
  /** 重置密码的邮箱验证码有效分钟数（FEY-C-121）。 */
  passwordResetCodeTtlMinutes: 15,
} as const;

/** 重置密码的邮箱验证码位数（纯数字）（FEY-C-121）。 */
export const PASSWORD_RESET_CODE_LENGTH = 6;

/** 邮箱和密码的长度上限（按字符计）（FEY-C-59）。 */
export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MAX_LENGTH = 128;

/** 通讯录邀请、好友列表与拉人进群的可调默认值（FEY-C-30 设计说明“我定的默认值”）。后端可用环境变量覆盖。 */
export const FRIEND_DEFAULTS = {
  /** 通讯录邀请一次最多生成几份。 */
  contactInviteBatchLimit: 10,
  /** 通讯录邀请每份可用次数，沿用单份邀请的 1 次。 */
  contactInviteMaxUses: 1,
  /** 通讯录邀请每份有效天数，沿用单份邀请的 3 天。 */
  contactInviteTtlDays: 3,
  /** 拉人进群的邀请有效天数。 */
  pullInviteTtlDays: 7,
  /** 被拒绝后，同一个群多少天内不再把邀请送给这个人。 */
  pullDeclineCooldownDays: 30,
  /** 谁能拉人进群：群成员都可以。 */
  pullInviters: "member",
  /** 好友列表大组默认显示前几人（界面用）。 */
  friendGroupPreviewSize: 3,
} as const;

/** 昵称、群名、印象的长度上限（按字符计）。 */
export const NICKNAME_MAX_LENGTH = 20;
export const GROUP_NAME_MAX_LENGTH = 20;
export const IMPRESSION_MAX_LENGTH = 200;

/** 邀请内测码长度。 */
export const INVITE_CODE_LENGTH = 6;

/** 群聊和照片的可调默认值（FEY-C-17）。后端可用环境变量覆盖照片大小上限和存放目录。 */
export const CHAT_DEFAULTS = {
  /** 上传照片文件的大小上限（字节）。 */
  photoMaxBytes: 20 * 1024 * 1024,
  /** 照片像素上限，防止解压炸弹；4800 万像素的手机原图也在范围内。 */
  photoMaxPixels: 120_000_000,
  /** 存储的原图长边上限（像素）。 */
  photoLongEdge: 2560,
  /** 缩略图长边（像素）。 */
  thumbLongEdge: 480,
  /** 时间线、照片流每页默认条数和上限。 */
  pageSize: 50,
  pageSizeLimit: 100,
  /** 一批照片最多几张（FEY-C-87）。 */
  photoBatchMax: 9,
  /** 先传上去、还没随一批发出的照片保留多久（毫秒），过期的文件和记录在下一次上传时清掉。 */
  photoUploadTtlMs: 24 * 60 * 60 * 1000,
  /** 一个人同时最多留着几张还没发出的照片，防止只传不发占满磁盘。 */
  photoUploadPendingMax: 36,
} as const;

/** 文字消息、照片配文、评论的长度上限（按字符计）。 */
export const MESSAGE_MAX_LENGTH = 2000;
export const CAPTION_MAX_LENGTH = 500;
export const COMMENT_MAX_LENGTH = 1000;

/** 表情回应和本群暗号的可调默认值（FEY-C-19、FEY-C-3#21）。后端可用环境变量覆盖。 */
export const REACTION_DEFAULTS = {
  /** 每群最多几个暗号。 */
  codewordLimit: 6,
  /** 谁能增改暗号：首版群成员都可以；有人起哄时改成只有建群的人。 */
  codewordEditors: "member",
  /** 一个人在同一条内容上最多同时点几种表情。 */
  reactionsPerUserPerTarget: 20,
  /** 超级回应限不限每天的次数：内测期间不限（FEY-C-85），要恢复限制时打开，按 superReactionsPerDay 算。 */
  superReactionsLimited: false,
  /** 限次数时每人每天能发几次超级回应（FEY-C-16 设计说明第 7、10 节）。 */
  superReactionsPerDay: 5,
  /** 超级回应次数按哪个时区的 0 点恢复（IANA 时区名）。 */
  superReactionTimeZone: "Asia/Shanghai",
  /** 一次最多记几条“看过的超级回应”（FEY-C-37）。 */
  superSeenPerRequest: 100,
  /** 每人在服务器上最多留几条“看过的超级回应”，旧的先清。 */
  superSeenPerUser: 5000,
  /** “看过的超级回应”在服务器上留多少天。 */
  superSeenDays: 365,
  /** 新人长按提示在每个群最多显示几次（FEY-C-29 设计说明第 6、10 节）。 */
  longPressHintLimit: 2,
  /** 一条消息或评论最多提到几个人。 */
  mentionsPerContent: 20,
  /** 通知每页默认条数和上限。 */
  notificationPageSize: 50,
  notificationPageSizeLimit: 100,
} as const;

/** 暗号含义、说明的长度上限（按字符计），通知里内容摘要的长度。 */
export const CODEWORD_MEANING_MAX_LENGTH = 12;
export const CODEWORD_DESCRIPTION_MAX_LENGTH = 100;
export const NOTIFICATION_EXCERPT_LENGTH = 60;
/** 朋友投稿：直接写的一条、标签的长度上限（按字符计）（FEY-C-21）。 */
export const PROFILE_STORY_MAX_LENGTH = 1000;
export const PROFILE_TAG_MAX_LENGTH = 20;
/** 举报的补充说明长度上限（按字符计）（FEY-C-23）。 */
export const REPORT_NOTE_MAX_LENGTH = 200;
