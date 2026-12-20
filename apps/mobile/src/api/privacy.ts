import {
  type CreateReportRequest,
  type GroupEntrySetting,
  type MyReport,
  type MyReportsResponse,
  type PhotoComment,
  type PhotoRemovalResponse,
  PRIVACY_API_PATHS,
  type PrivacySettingsResponse,
  type SetGroupEntriesRequest,
  type TimelineItem,
} from "@friends-eye/shared";
import { type ApiFailure, type ApiResult, api } from "./client.js";

/*
 * 隐私、屏蔽、举报与撤回（FEY-C-23 的接口）。开关和名单以服务器为准：每次进页面重读。
 */

export const fetchPrivacy = (): Promise<ApiResult<PrivacySettingsResponse>> => api(PRIVACY_API_PATHS.privacy);

/** 改我在某个群的设置，只带要改的那一项；返回改完的设置。 */
export const setGroupSetting = (
  groupId: string,
  change: SetGroupEntriesRequest,
): Promise<ApiResult<GroupEntrySetting>> =>
  api(PRIVACY_API_PATHS.groupEntries(groupId), { method: "PUT", body: change });

/** 以后都不收这个人的投稿（refuse=true）或恢复。 */
export const setRefused = (userId: string, refuse: boolean): Promise<ApiResult<unknown>> =>
  api(PRIVACY_API_PATHS.refusal(userId), { method: refuse ? "PUT" : "DELETE" });

/** 屏蔽（block=true）或取消屏蔽。 */
export const setBlocked = (userId: string, block: boolean): Promise<ApiResult<unknown>> =>
  api(PRIVACY_API_PATHS.block(userId), { method: block ? "PUT" : "DELETE" });

export const leaveGroup = (groupId: string): Promise<ApiResult<unknown>> =>
  api(PRIVACY_API_PATHS.leaveGroup(groupId), { method: "POST" });

export const withdrawMessage = (groupId: string, messageId: string): Promise<ApiResult<TimelineItem>> =>
  api(PRIVACY_API_PATHS.withdrawMessage(groupId, messageId), { method: "POST" });

export const withdrawPhoto = (groupId: string, photoId: string): Promise<ApiResult<TimelineItem>> =>
  api(PRIVACY_API_PATHS.withdrawPhoto(groupId, photoId), { method: "POST" });

export const withdrawComment = (
  groupId: string,
  photoId: string,
  commentId: string,
): Promise<ApiResult<PhotoComment>> =>
  api(PRIVACY_API_PATHS.withdrawComment(groupId, photoId, commentId), { method: "POST" });

export const requestPhotoRemoval = (groupId: string, photoId: string): Promise<ApiResult<PhotoRemovalResponse>> =>
  api(PRIVACY_API_PATHS.photoRemovalRequest(groupId, photoId), { method: "POST" });

/** 同一个对象再举报返回原来那条（200），按成功处理。 */
export const createReport = (groupId: string, body: CreateReportRequest): Promise<ApiResult<MyReport>> =>
  api(PRIVACY_API_PATHS.groupReports(groupId), { body });

export const fetchMyReports = (): Promise<ApiResult<MyReportsResponse>> => api(PRIVACY_API_PATHS.myReports);

/** 开关、屏蔽、撤回、退群、举报失败时原位的提示：“没保存，网络连不上”。 */
export function privacyFailureText(failure: ApiFailure, action: string): string {
  switch (failure.error.error) {
    case "network":
      return `没${action}，网络连不上`;
    case "unauthorized":
      return `没${action}，没有登录`;
    case "forbidden":
      return `没${action}，已经不在了`;
    default:
      return `没${action}，${failure.error.message}`;
  }
}
