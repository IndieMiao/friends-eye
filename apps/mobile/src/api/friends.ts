import {
  type AcceptPullResponse,
  API_PATHS,
  type CreateContactInvitesResponse,
  FRIEND_API_PATHS,
  type FriendsResponse,
  type GroupWelcomeResponse,
  type IncomingPullsResponse,
  type PullCandidatesResponse,
} from "@friends-eye/shared";
import { type ApiFailure, type ApiResult, api } from "./client.js";

/** 通讯录邀请：请求里只有份数，名字和号码不发给服务器（FEY-C-31）。 */
export const createContactInvites = (
  groupId: string,
  count: number,
): Promise<ApiResult<CreateContactInvitesResponse>> =>
  api(FRIEND_API_PATHS.contactInvites(groupId), { body: { count } });

export const fetchFriends = (): Promise<ApiResult<FriendsResponse>> => api(FRIEND_API_PATHS.friends);

export const fetchPullCandidates = (groupId: string): Promise<ApiResult<PullCandidatesResponse>> =>
  api(FRIEND_API_PATHS.pullCandidates(groupId));

export const createPulls = (groupId: string, userIds: string[]): Promise<ApiResult<PullCandidatesResponse>> =>
  api(FRIEND_API_PATHS.groupPulls(groupId), { body: { userIds } });

export const fetchIncomingPulls = (): Promise<ApiResult<IncomingPullsResponse>> => api(FRIEND_API_PATHS.myPulls);

export const acceptPull = (pullId: string): Promise<ApiResult<AcceptPullResponse>> =>
  api(FRIEND_API_PATHS.acceptPull(pullId), { method: "POST" });

/** 拒绝返回 204 没有返回体，按状态码算成功。 */
export async function declinePull(pullId: string, fetcher: typeof fetch = fetch): Promise<ApiResult<null>> {
  const result = await api<null>(FRIEND_API_PATHS.declinePull(pullId), { method: "POST" }, fetcher);
  if (!result.ok && result.status >= 200 && result.status < 300) return { ok: true, data: null };
  return result;
}

/** 我是怎么进这个群的：建群、凭邀请链接、被拉进来。 */
export const fetchWelcome = (groupId: string): Promise<ApiResult<GroupWelcomeResponse>> =>
  api(API_PATHS.groupWelcome(groupId));

/** 点同意时邀请已过期、群已解散、拉人的人退群或被屏蔽：卡片上原位写“这个邀请已失效”。 */
export function isPullGone(failure: ApiFailure): boolean {
  return failure.error.error === "pull_invalid" || failure.error.error === "not_found";
}
