/**
 * 通讯录邀请、好友列表与拉人进群接口的路径、请求和返回体，前后端共用（FEY-C-31，FEY-C-30 交互稿 v1）。
 * 都要登录。没有搜人、加好友的接口：好友就是和我至少同在一个群的人。
 */

import type { AuthorRef, CreateInviteResponse, GroupSummary } from "./account.js";

export const FRIEND_API_PATHS = {
  /**
   * POST 通讯录邀请：一次生成 `count` 份邀请（P3 / Q2），每人一份。请求里只有份数，
   * 不收名字和号码——从通讯录挑的人只在手机上用，邀请上显示的名字也只存在手机上。
   */
  contactInvites: (groupId: string) => `/api/groups/${groupId}/contact-invites`,
  /** GET 好友列表（F1、F2）：和我同群的人，按群分组。 */
  friends: "/api/friends",
  /** GET 拉好友进群时选人（L2）：不在这个群里的好友，带上是不是已邀请。 */
  pullCandidates: (groupId: string) => `/api/groups/${groupId}/pull-candidates`,
  /** POST 拉好友进群 `{ userIds }`，返回发出后的选人列表（L3）。 */
  groupPulls: (groupId: string) => `/api/groups/${groupId}/pulls`,
  /** GET 别人拉我进群的邀请（L4，群聊列表顶部的卡片）。 */
  myPulls: "/api/pulls",
  /** POST 同意，直接进群（L5）。 */
  acceptPull: (pullId: string) => `/api/pulls/${pullId}/accept`,
  /** POST 拒绝（L6）：卡片消失，不通知拉人的人。 */
  declinePull: (pullId: string) => `/api/pulls/${pullId}/decline`,
} as const;

/** 谁能拉人进群：首版群成员都可以；要收紧时改成只有建群的人。 */
export type PullInviters = "member" | "creator";

export interface CreateContactInvitesRequest {
  /** 这次挑了几个人；1 到上限（默认 10）。 */
  count: number;
}

/** 每份邀请的链接令牌和内测码都只在这里返回这一次，和单独生成一份邀请时一样。 */
export interface CreateContactInvitesResponse {
  invites: CreateInviteResponse[];
}

export interface FriendGroup {
  group: GroupSummary;
  /** 这个群里除我以外的人，按入群先后。 */
  friends: AuthorRef[];
}

/**
 * 好友列表：分组顺序和 GET /api/groups 一致，同在两个群的人两组各出现一次；没有别人的群不列。
 * 我屏蔽了的人从所有分组消失；退群的人从那一组消失。每次都按服务器现在的群算。
 */
export interface FriendsResponse {
  /** 去重后的人数。 */
  total: number;
  groups: FriendGroup[];
}

/**
 * 拉人时可选的好友。invited=true 表示这个群已经有人拉过他、邀请还在有效期内：
 * 不管对方是没理、拒绝了，还是这次邀请根本没送到他那里，看起来都一样，有效期结束才变回可选。
 */
export interface PullCandidate {
  user: AuthorRef;
  invited: boolean;
}

export interface PullCandidatesResponse {
  /** 不在这个群里的好友，顺序同好友列表，每人一次。 */
  candidates: PullCandidate[];
}

export interface CreatePullsRequest {
  userIds: string[];
}

/** 被拉的人收到的卡片：只露拉人的人、群名和人数，不露成员和内容。 */
export interface IncomingPull {
  id: string;
  group: GroupSummary;
  memberCount: number;
  inviter: AuthorRef;
  createdAt: string;
  expiresAt: string;
}

export interface IncomingPullsResponse {
  /** 最近的在前。 */
  pulls: IncomingPull[];
}

/** 同意后进群；时间线从“〈拉人的人〉拉你进了群”开始，入群前的内容都看不到。 */
export interface AcceptPullResponse {
  group: GroupSummary;
  inviter: AuthorRef;
}
