import {
  type AccountInfoResponse,
  API_PATHS,
  type BindEmailRequest,
  type ChangePasswordRequest,
  type CreateGroupRequest,
  type CreateGroupResponse,
  type CreateInviteRequest,
  type CreateInviteResponse,
  type GroupCreationResponse,
  type GroupDetail,
  type InviteAcceptRequest,
  type InviteAcceptResponse,
  type InviteListResponse,
  type InvitePreviewResponse,
  type InviteSummary,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type PasswordResetOptionsResponse,
  type RecoverRequest,
  type RecoverResponse,
  type RegenerateRecoveryCodeResponse,
  type RenameGroupRequest,
  type ResetPasswordRequest,
  type ResetPasswordResponse,
  type SendPasswordResetCodeRequest,
  type SendPasswordResetCodeResponse,
} from "@friends-eye/shared";
import { type ApiFailure, type ApiResult, api } from "./client.js";

export const fetchMe = (): Promise<ApiResult<MeResponse>> => api(API_PATHS.me);

export const fetchGroupCreation = (): Promise<ApiResult<GroupCreationResponse>> => api(API_PATHS.groupCreation);

export const createGroup = (body: CreateGroupRequest): Promise<ApiResult<CreateGroupResponse>> =>
  api(API_PATHS.createGroup, { body });

export const fetchGroup = (groupId: string): Promise<ApiResult<GroupDetail>> => api(API_PATHS.group(groupId));

/** 改群名（FEY-C-88）：本群成员都能改，返回改好的群。 */
export const renameGroup = (groupId: string, name: string): Promise<ApiResult<GroupDetail>> =>
  api(API_PATHS.groupName(groupId), { method: "PUT", body: { name } satisfies RenameGroupRequest });

export const createInvite = (groupId: string, body: CreateInviteRequest): Promise<ApiResult<CreateInviteResponse>> =>
  api(API_PATHS.groupInvites(groupId), { body });

export const listInvites = (groupId: string): Promise<ApiResult<InviteListResponse>> =>
  api(API_PATHS.groupInvites(groupId));

export const revokeInvite = (groupId: string, inviteId: string): Promise<ApiResult<InviteSummary>> =>
  api(API_PATHS.revokeInvite(groupId, inviteId), { method: "POST" });

export const previewInvite = (token: string): Promise<ApiResult<InvitePreviewResponse>> =>
  api(API_PATHS.invitePreview, { body: { token } });

export const acceptInvite = (body: InviteAcceptRequest): Promise<ApiResult<InviteAcceptResponse>> =>
  api(API_PATHS.inviteAccept, { body });

/** 接受邀请失败时按钮旁的原位提示：码错带剩余次数，其余用后端给的原因。 */
export function acceptFailureText(failure: ApiFailure): string {
  const { error } = failure;
  switch (error.error) {
    case "wrong_code":
      return "attemptsLeft" in error && typeof error.attemptsLeft === "number"
        ? `内测码不对，还能再试 ${error.attemptsLeft} 次`
        : "内测码不对";
    case "network":
      return "网络连不上，请重试";
    case "rate_limited":
      return "试得太频繁，请稍后再试";
    default:
      return error.message;
  }
}

/** 邀请失效（撤销、过期、用完、锁定、链接无效）后不能再重试。 */
export function isInviteGone(failure: ApiFailure): boolean {
  return ["invite_not_found", "invite_used_up", "invite_expired", "invite_revoked", "invite_locked"].includes(
    failure.error.error,
  );
}

// ---------- 邮箱加密码账号（FEY-C-59 接口，FEY-C-60 界面） ----------

export const login = (body: LoginRequest): Promise<ApiResult<LoginResponse>> => api(API_PATHS.login, { body });

export const fetchAccount = (): Promise<ApiResult<AccountInfoResponse>> => api(API_PATHS.account);

export const bindEmail = (body: BindEmailRequest): Promise<ApiResult<AccountInfoResponse>> =>
  api(API_PATHS.bindEmail, { body });

export const changePassword = (body: ChangePasswordRequest): Promise<ApiResult<{ ok: true }>> =>
  api(API_PATHS.changePassword, { body });

export const recover = (body: RecoverRequest): Promise<ApiResult<RecoverResponse>> => api(API_PATHS.recover, { body });

// ---------- 用邮箱验证码重置密码（FEY-C-121 接口，FEY-C-122 界面） ----------

/** 后端配没配发信：没配时登录页不显示“用邮箱验证码重置”。不用登录。 */
export const fetchPasswordResetOptions = (): Promise<ApiResult<PasswordResetOptionsResponse>> =>
  api(API_PATHS.passwordReset);

export const sendPasswordResetCode = (
  body: SendPasswordResetCodeRequest,
): Promise<ApiResult<SendPasswordResetCodeResponse>> => api(API_PATHS.passwordResetCode, { body });

/** 成功后后端让这个账号的其它设备都退出，当前设备登上。 */
export const resetPassword = (body: ResetPasswordRequest): Promise<ApiResult<ResetPasswordResponse>> =>
  api(API_PATHS.passwordReset, { body });

/**
 * 发验证码、凭验证码重置失败时的原位提示。验证码不对或过期、功能没开、密码太短等用后端的原话；
 * 太频繁按是发信还是试码分开说。
 */
export function passwordResetFailureText(failure: ApiFailure, step: "send" | "reset"): string {
  if (failure.error.error === "rate_limited") {
    return step === "send" ? "发得太频繁，请稍后再试" : "试得太频繁，请稍后再试";
  }
  return authFailureText(failure);
}

export const regenerateRecoveryCode = (): Promise<ApiResult<RegenerateRecoveryCodeResponse>> =>
  api(API_PATHS.regenerateRecoveryCode, { method: "POST" });

export const logout = (): Promise<ApiResult<{ ok: true }>> => api(API_PATHS.logout, { method: "POST" });

/**
 * 注册、登录、绑定邮箱、改密码、恢复码找回失败时按钮旁的原位提示。
 * 其余（邮箱或密码不对、邮箱已被用、密码太短、恢复码不对、当前密码不对）用后端的原话，密码最短几位以后端设置为准。
 */
export function authFailureText(failure: ApiFailure): string {
  switch (failure.error.error) {
    case "network":
      return "网络连不上，请重试";
    case "rate_limited":
      return "试得太频繁，请稍后再试";
    case "unauthorized":
      return "没有登录";
    default:
      return failure.error.message;
  }
}
