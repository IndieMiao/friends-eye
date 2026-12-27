/** 账号、群和邀请接口的路径、请求和返回体，前后端共用。 */

export const API_PATHS = {
  me: "/api/me",
  /** 种子用户凭建群码建群；后端关掉建群码时不用码。 */
  createGroup: "/api/groups",
  /** 建群要不要建群码，不用登录就能读（新建群页按它决定显示不显示建群码一栏）。 */
  groupCreation: "/api/group-creation",
  myGroups: "/api/groups",
  group: (groupId: string) => `/api/groups/${groupId}`,
  /** 当前用户入群时那张邀请的邀请人和印象；接受邀请之后才读得到。 */
  groupWelcome: (groupId: string) => `/api/groups/${groupId}/welcome`,
  /** PUT 改群名（FEY-C-88）：本群任何成员都能改，改了群里出一条“某某把群名改成了……”。 */
  groupName: (groupId: string) => `/api/groups/${groupId}/name`,
  groupInvites: (groupId: string) => `/api/groups/${groupId}/invites`,
  revokeInvite: (groupId: string, inviteId: string) => `/api/groups/${groupId}/invites/${inviteId}/revoke`,
  /** 打开邀请链接：令牌放在请求体里，不进网址和访问日志。 */
  invitePreview: "/api/invites/preview",
  inviteAccept: "/api/invites/accept",
  /** 邮箱加密码登录（FEY-C-59）。 */
  login: "/api/auth/login",
  /** 我的账号：邮箱、有没有恢复码。 */
  account: "/api/auth/account",
  /** 老账号绑定邮箱和密码。 */
  bindEmail: "/api/auth/email",
  changePassword: "/api/auth/password",
  recover: "/api/auth/recover",
  /**
   * 用邮箱验证码重置密码（FEY-C-121）。GET 不用登录就能读：后端配没配发信，没配时前端不显示入口；
   * POST 带邮箱、验证码和新密码重置。
   */
  passwordReset: "/api/auth/password-reset",
  /** POST 给邮箱发重置密码的验证码；邮箱没注册时返回也一样。 */
  passwordResetCode: "/api/auth/password-reset/code",
  regenerateRecoveryCode: "/api/auth/recovery-code",
  createTransferCode: "/api/auth/transfer-codes",
  redeemTransferCode: "/api/auth/transfer",
  logout: "/api/auth/logout",
  sessions: "/api/auth/sessions",
  revokeSession: (sessionId: string) => `/api/auth/sessions/${sessionId}/revoke`,
  revokeOtherSessions: "/api/auth/sessions/revoke-others",
} as const;

/** 邀请链接在手机端的路径，令牌在最后一段。 */
export const INVITE_LINK_PREFIX = "/i/";

/** 会话 Cookie 名。 */
export const SESSION_COOKIE = "fey_session";

export type ApiErrorCode =
  | "invalid_input"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "group_code_invalid"
  | "group_code_used_up"
  | "group_code_expired"
  | "invite_not_found"
  | "invite_used_up"
  | "invite_expired"
  | "invite_revoked"
  | "invite_locked"
  | "wrong_code"
  | "already_member"
  | "recovery_code_invalid"
  | "transfer_code_invalid"
  | "email_invalid"
  | "email_taken"
  | "email_already_set"
  | "email_not_set"
  | "password_too_short"
  | "login_invalid"
  | "password_wrong"
  // 用邮箱验证码重置密码（FEY-C-121）：后端没配发信时功能关闭
  | "password_reset_disabled"
  // 验证码不对、过期、已用过、输错太多次作废，或邮箱没注册，都是这一个
  | "reset_code_invalid"
  | "photo_too_large"
  | "unsupported_image"
  | "reactions_closed"
  | "reaction_removed"
  | "reaction_limit"
  | "codeword_limit"
  | "codeword_taken"
  | "entries_closed"
  | "super_reaction_limit"
  | "pull_invalid"
  | "photo_upload_missing"
  // 群活动「这关怎么过？」（FEY-C-100）
  | "game_full"
  | "game_phase"
  | "game_not_host"
  | "game_not_player"
  | "game_not_enough_players"
  | "game_round_closed"
  | "game_already_answered"
  // 交卷前的内容检查没通过（FEY-C-104）：只告诉本人换个说法
  | "game_answer_rejected"
  // 答案已被群创建者隐藏，不能回应、引用（FEY-C-105）
  | "game_answer_hidden"
  // 只有群创建者能隐藏答案（FEY-C-105）
  | "game_not_moderator";

export interface ApiError {
  error: ApiErrorCode;
  message: string;
  /** 只在 wrong_code 时返回：还能再输几次。 */
  attemptsLeft?: number;
  /** 只在 super_reaction_limit 时返回：今天还剩几次（0）。 */
  remaining?: number;
  /** 只在 super_reaction_limit 时返回：次数下一次恢复的时间（下一天 0 点）。 */
  resetsAt?: string;
  /** 只在 photo_upload_missing 时返回：哪几个上传编号找不到了（过期清掉了），重传这几张再发。 */
  missingUploads?: string[];
}

export interface MeResponse {
  id: string;
  nickname: string;
}

/** 内容的作者、回应的人等：只带编号和昵称。 */
export interface AuthorRef {
  id: string;
  nickname: string;
}

export interface GroupSummary {
  id: string;
  name: string;
}

export interface GroupMember {
  id: string;
  nickname: string;
  joinedAt: string;
}

export interface GroupDetail extends GroupSummary {
  createdAt: string;
  members: GroupMember[];
}

export interface MyGroupsResponse {
  groups: GroupSummary[];
}

/** 建群前要知道的后端设置。 */
export interface GroupCreationResponse {
  /** 建群要不要建群码；false 时只填群名（和昵称）。 */
  groupCodeRequired: boolean;
}

/**
 * 新账号的邮箱和密码（FEY-C-59）：两项要么都带、要么都不带。
 * 带了就建邮箱账号，可以用邮箱加密码登录，不返回恢复码；都不带时沿用只靠恢复码的老做法。已登录时忽略。
 */
export interface NewAccountCredentials {
  email?: string;
  password?: string;
}

/** 未登录时要带 nickname，会同时建账号；已登录时忽略 nickname。后端不要建群码时可不带 groupCode，带了也忽略。 */
export interface CreateGroupRequest extends NewAccountCredentials {
  groupCode?: string;
  name: string;
  nickname?: string;
}

/** 改群名：长度和字符规则同建群（GROUP_NAME_MAX_LENGTH，去掉首尾空白，不能换行）。返回改好的群。 */
export interface RenameGroupRequest {
  name: string;
}

/** 不带邮箱和密码新建账号时才有 recoveryCode，只在这一次返回；邮箱账号要恢复码时在设置里自己生成。 */
export interface AccountCreatedFields {
  user: MeResponse;
  recoveryCode?: string;
}

export interface CreateGroupResponse extends AccountCreatedFields {
  group: GroupSummary;
}

export interface CreateInviteRequest {
  maxUses?: number;
  ttlDays?: number;
  impression?: string;
}

/** 令牌和内测码只在生成时返回这一次，服务器只存哈希。 */
export interface CreateInviteResponse {
  invite: InviteSummary;
  token: string;
  /** 形如 /i/<令牌>，手机端拼上自己的域名。 */
  linkPath: string;
  code: string;
}

export type InviteStatus = "active" | "used_up" | "expired" | "revoked" | "locked";

/** link 单独生成的一份邀请链接；contacts 从通讯录挑人时一次生成的（名字只存在邀请人手机上）。 */
export type InviteSource = "link" | "contacts";

/** 邀请人在“我发出的”里看到的邀请。 */
export interface InviteSummary {
  id: string;
  groupId: string;
  status: InviteStatus;
  maxUses: number;
  usedCount: number;
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  impression: string | null;
  source: InviteSource;
}

export interface InviteListResponse {
  invites: InviteSummary[];
}

export interface InvitePreviewRequest {
  token: string;
}

/** 打开邀请链接时只返回这两项，不返回群里任何内容，也不返回印象。 */
export interface InvitePreviewResponse {
  inviterNickname: string;
  groupName: string;
}

export interface InviteAcceptRequest extends NewAccountCredentials {
  token: string;
  code: string;
  /** 未登录时必填。 */
  nickname?: string;
}

export interface InviteAcceptResponse extends AccountCreatedFields {
  group: GroupSummary;
  inviterNickname: string;
  impression: string | null;
  /**
   * 有印象时，它已作为邀请人写的一条送到新成员的待收（FEY-C-22，交互稿 v2 A5）：
   * 用 PROFILE_API_PATHS.acceptEntry 收下，跳过就留在待收。没有印象或没送成（邀请人已退群、不收他的投稿）时为 null。
   */
  impressionEntryId: string | null;
}

/** created 建群的人；invite 凭邀请链接进的群；pull 被群成员拉进来的。 */
export type JoinedVia = "created" | "invite" | "pull";

export interface GroupWelcomeResponse {
  via: JoinedVia;
  /** 发邀请或拉我进群的人；建群的人为 null。 */
  inviterNickname: string | null;
  impression: string | null;
}

export interface RecoverRequest {
  recoveryCode: string;
  /** 忘记密码时顺便设新密码；只有已绑定邮箱的账号能带（FEY-C-59）。 */
  newPassword?: string;
}

/** 恢复后旧恢复码作废，返回新的恢复码（只显示这一次），其它设备的会话全部退出。 */
export interface RecoverResponse {
  user: MeResponse;
  recoveryCode: string;
}

export interface RegenerateRecoveryCodeResponse {
  recoveryCode: string;
}

export interface TransferCodeResponse {
  code: string;
  expiresAt: string;
}

export interface RedeemTransferRequest {
  code: string;
}

export interface RedeemTransferResponse {
  user: MeResponse;
}

export interface SessionInfo {
  id: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface SessionListResponse {
  sessions: SessionInfo[];
}

export interface LoginRequest {
  email: string;
  password: string;
}

/** 登录成功后种下会话 Cookie；其它设备保持登录。 */
export interface LoginResponse {
  user: MeResponse;
}

/** 我的账号。没绑定邮箱时 email 为 null；hasRecoveryCode 表示用户拿到过、现在还有效的恢复码。 */
export interface AccountInfoResponse {
  email: string | null;
  hasRecoveryCode: boolean;
}

/** 老账号绑定邮箱和密码；已经绑定过的不能再绑。 */
export interface BindEmailRequest {
  email: string;
  password: string;
}

/** 改密码后，除当前设备外的设备全部退出。 */
export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

/** 用邮箱验证码重置密码能不能用（FEY-C-121）。后端没配发信（SMTP）时为 false，前端不显示入口。 */
export interface PasswordResetOptionsResponse {
  emailCode: boolean;
}

/** 发验证码：邮箱没注册时也返回同样的结果，不暴露谁注册过。 */
export interface SendPasswordResetCodeRequest {
  email: string;
}

export interface SendPasswordResetCodeResponse {
  /** 验证码有效分钟数（界面提示用）。 */
  expiresInMinutes: number;
}

/**
 * 凭邮箱验证码设新密码：验证码 6 位数字、只能用一次；成功后这个账号原来所有设备都退出登录，
 * 当前设备用新密码登录（和用恢复码找回一致）。
 */
export interface ResetPasswordRequest {
  email: string;
  code: string;
  newPassword: string;
}

export interface ResetPasswordResponse {
  user: MeResponse;
}
