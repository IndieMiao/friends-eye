import {
  type EntryRecipientsResponse,
  type MemberProfileResponse,
  type MyProfileResponse,
  type OwnProfileEntry,
  PRIVACY_API_PATHS,
  PROFILE_API_PATHS,
  type ProfileInboxResponse,
  type SendProfileEntryRequest,
  type SentEntriesResponse,
  type SentProfileEntry,
} from "@friends-eye/shared";
import { type ApiFailure, type ApiResult, api } from "./client.js";

/*
 * 朋友投稿与“关于我”（FEY-C-21 的接口）。主页只有朋友能写：这里没有、也不能有本人自填简介或标签的调用。
 */

export const fetchMyProfile = (): Promise<ApiResult<MyProfileResponse>> => api(PROFILE_API_PATHS.myProfile);

export const fetchInbox = (): Promise<ApiResult<ProfileInboxResponse>> => api(PROFILE_API_PATHS.myInbox);

export const fetchMemberProfile = (groupId: string, userId: string): Promise<ApiResult<MemberProfileResponse>> =>
  api(PROFILE_API_PATHS.memberProfile(groupId, userId));

export const fetchSentEntries = (): Promise<ApiResult<SentEntriesResponse>> => api(PROFILE_API_PATHS.sentEntries);

export const fetchEntryRecipients = (groupId: string): Promise<ApiResult<EntryRecipientsResponse>> =>
  api(PRIVACY_API_PATHS.entryRecipients(groupId));

export const sendEntry = (
  groupId: string,
  userId: string,
  body: SendProfileEntryRequest,
): Promise<ApiResult<SentProfileEntry>> => api(PROFILE_API_PATHS.memberProfileEntries(groupId, userId), { body });

export const acceptEntry = (entryId: string): Promise<ApiResult<OwnProfileEntry>> =>
  api(PROFILE_API_PATHS.acceptEntry(entryId), { method: "POST" });

export const declineEntry = (entryId: string): Promise<ApiResult<unknown>> =>
  api(PROFILE_API_PATHS.declineEntry(entryId), { method: "POST" });

export const hideEntry = (entryId: string): Promise<ApiResult<OwnProfileEntry>> =>
  api(PROFILE_API_PATHS.hideEntry(entryId), { method: "POST" });

export const unhideEntry = (entryId: string): Promise<ApiResult<OwnProfileEntry>> =>
  api(PROFILE_API_PATHS.unhideEntry(entryId), { method: "POST" });

export const removeEntry = (entryId: string): Promise<ApiResult<unknown>> =>
  api(PROFILE_API_PATHS.removeEntry(entryId), { method: "DELETE" });

export const withdrawSentEntry = (entryId: string): Promise<ApiResult<unknown>> =>
  api(PROFILE_API_PATHS.withdrawSentEntry(entryId), { method: "DELETE" });

/**
 * 收下、不收再点一次时后端说“这条现在不能这样操作”：多半是上一次其实已经办成、只是回包没收到。
 * 读一次服务器确认——收下的已经在主页上、不收的已经不在待收也不在主页上——就当这次办成了，不报错也不会多出一条。
 */
export async function alreadyDecided(entryId: string, action: "accept" | "decline"): Promise<boolean> {
  const profile = await fetchMyProfile();
  if (!profile.ok) return false;
  const shown = profile.data.entries.some((entry) => entry.id === entryId);
  if (action === "accept") return shown;
  if (shown) return false;
  const inbox = await fetchInbox();
  return inbox.ok && !inbox.data.entries.some((entry) => entry.id === entryId);
}

/** 收下、不收、隐藏、移除、送出失败时按钮旁的原位提示。 */
export function entryFailureText(failure: ApiFailure, action: string): string {
  switch (failure.error.error) {
    case "network":
      return `没${action}，网络连不上`;
    case "unauthorized":
      return `没${action}，没有登录`;
    case "forbidden":
      return `没${action}，这条已经不在了`;
    default:
      return `没${action}，${failure.error.message}`;
  }
}
