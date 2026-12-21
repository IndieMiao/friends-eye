import {
  API_PATHS,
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
  type MeResponse,
} from "@friends-eye/shared";
import { type ApiFailure, type ApiResult, api } from "./client.js";

export const fetchMe = (): Promise<ApiResult<MeResponse>> => api(API_PATHS.me);

export const fetchGroupCreation = (): Promise<ApiResult<GroupCreationResponse>> => api(API_PATHS.groupCreation);

export const createGroup = (body: CreateGroupRequest): Promise<ApiResult<CreateGroupResponse>> =>
  api(API_PATHS.createGroup, { body });

export const fetchGroup = (groupId: string): Promise<ApiResult<GroupDetail>> => api(API_PATHS.group(groupId));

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
