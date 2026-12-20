/** 表情回应、本群暗号、通知接口的路径、请求和返回体，前后端共用（FEY-C-19）。 */

import type { AuthorRef, GroupSummary } from "./account.js";

/**
 * 能挂表情的内容：照片、文字消息、照片下的评论（回复也是评论，按 parentId 区分）。
 * 照片卡在时间线上的回应挂在照片上，用 photo；message 只指文字消息。
 */
export type ReactionTargetType = "photo" | "message" | "comment";
export const REACTION_TARGET_TYPES: readonly ReactionTargetType[] = ["photo", "message", "comment"];

export interface ReactionTarget {
  type: ReactionTargetType;
  id: string;
}

export const REACTION_API_PATHS = {
  /** GET 这条内容的回应名单（按表情分组）；POST `{ emoji }` 点一个表情，已点过的不重复计。 */
  reactions: (groupId: string, type: ReactionTargetType, targetId: string) =>
    `/api/groups/${groupId}/reactions/${type}/${targetId}`,
  /** POST `{ emoji }` 撤回自己点的这个表情；没点过也返回成功。 */
  withdraw: (groupId: string, type: ReactionTargetType, targetId: string) =>
    `/api/groups/${groupId}/reactions/${type}/${targetId}/withdraw`,
  /** POST `{ emoji }` 内容作者移除某个表情：所有人点的这个表情都去掉，之后也不能再点。 */
  remove: (groupId: string, type: ReactionTargetType, targetId: string) =>
    `/api/groups/${groupId}/reactions/${type}/${targetId}/remove`,
  /** PUT `{ closed }` 内容作者关闭或重新打开这条内容的回应。 */
  closed: (groupId: string, type: ReactionTargetType, targetId: string) =>
    `/api/groups/${groupId}/reactions/${type}/${targetId}/closed`,
  /** GET 本群暗号；POST 新建暗号。 */
  codewords: (groupId: string) => `/api/groups/${groupId}/codewords`,
  /** PUT 修改暗号（只影响之后的回应）；DELETE 删除暗号（历史回应仍显示当时的含义）。 */
  codeword: (groupId: string, codewordId: string) => `/api/groups/${groupId}/codewords/${codewordId}`,
  /** GET 我的通知：同一条内容的回应合并成一条，文字回复和提及各自一条。 */
  notifications: "/api/notifications",
  /** POST 标为已读：带 ids 只标这几条，不带就全部标为已读。 */
  notificationsRead: "/api/notifications/read",
} as const;

/** 点表情时这个表情是本群暗号：记下当时那一版的含义，暗号改了也不影响这条回应。 */
export interface CodewordMeaning {
  codewordId: string;
  versionId: string;
  meaning: string;
  description: string | null;
}

export interface ReactionCount {
  emoji: string;
  /** 点这个表情的人数；每人每种只计一次。 */
  count: number;
  /** 我点过这个表情。 */
  mine: boolean;
  /** 这个表情在这条内容上第一次按本群暗号点下时的含义；不是暗号时为 null。 */
  codeword: CodewordMeaning | null;
}

/** 一条内容下的回应条。时间线、照片流、讨论页里每条内容都带。 */
export interface ReactionSummary {
  /** 作者关闭了这条内容的回应：不显示已有回应，也不能再点。 */
  closed: boolean;
  /** 按每个表情第一次出现的先后排列。 */
  counts: ReactionCount[];
}

export interface ReactRequest {
  /** 一个系统 Emoji（Unicode RGI Emoji，含肤色、组合和旗帜）。 */
  emoji: string;
}

export interface SetReactionsClosedRequest {
  closed: boolean;
}

/** 点表情、撤回、移除、关闭之后都返回这条内容最新的回应条，以服务器为准。 */
export interface ReactionStateResponse {
  target: ReactionTarget;
  reactions: ReactionSummary;
}

export interface ReactionRosterEntry {
  user: AuthorRef;
  reactedAt: string;
  /** 这个人点的时候这个表情是暗号：当时的含义。 */
  codeword: CodewordMeaning | null;
}

export interface ReactionGroup extends ReactionCount {
  /** 按点的先后排列。 */
  users: ReactionRosterEntry[];
}

/** 回应名单：按表情分组列出成员。 */
export interface ReactionRosterResponse {
  target: ReactionTarget;
  closed: boolean;
  groups: ReactionGroup[];
  /** 作者移除过的表情，不能再点。 */
  removedEmojis: string[];
  /** 我是这条内容的作者，能关闭回应、移除表情。 */
  canManage: boolean;
}

/** 谁能增改暗号：member 群成员都可以（首版默认），creator 只有建群的人。 */
export type CodewordEditors = "member" | "creator";

export interface Codeword {
  id: string;
  emoji: string;
  /** 含义，最多 12 个字。 */
  meaning: string;
  /** 说明，可选。 */
  description: string | null;
  /** 当前版本；修改一次换一个版本，历史回应记的是点的时候的版本。 */
  versionId: string;
  createdBy: AuthorRef;
  updatedBy: AuthorRef;
  createdAt: string;
  updatedAt: string;
  /** 这个暗号（各个版本合计）现在挂着的回应数。 */
  useCount: number;
}

export interface CodewordListResponse {
  /** 按建立先后排列。 */
  codewords: Codeword[];
  /** 每群最多几个暗号。 */
  limit: number;
  editableBy: CodewordEditors;
  /** 我能不能增改删暗号。 */
  canEdit: boolean;
}

export interface SaveCodewordRequest {
  emoji: string;
  meaning: string;
  description?: string | null;
}

/** reactions：同一条内容的回应合并成一条；reply：评论了我的照片或回复了我的评论；mention：在消息或评论里提到我。 */
export type NotificationKind = "reactions" | "reply" | "mention";

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  group: GroupSummary;
  /** reactions 是被回应的内容；reply、mention 是那条新评论或新消息。 */
  target: ReactionTarget;
  /** 内容在哪张照片的讨论里（照片本身、评论、回复）；文字消息为 null。手机端用它拼讨论页地址。 */
  photoId: string | null;
  /** 内容的开头一段：照片配文、消息或评论的文字。 */
  excerpt: string | null;
  /** reactions：这段时间里回应的人，最近的在前；reply、mention：写的人。 */
  actors: AuthorRef[];
  actorCount: number;
  /** reactions：这段时间里点的表情，按出现先后；其它为空。 */
  emojis: string[];
  createdAt: string;
  /** 最近一次合并进来的时间；列表按它从新到旧。 */
  updatedAt: string;
  read: boolean;
}

export interface NotificationQuery {
  /** 上一页返回的 nextCursor，往前翻更早的。 */
  before?: string;
  limit?: number;
}

export interface NotificationListResponse {
  notifications: NotificationItem[];
  unreadCount: number;
  hasMore: boolean;
  /** 还有更早的时，下一页的 before；没有时为 null。 */
  nextCursor: string | null;
}

export interface MarkNotificationsReadRequest {
  /** 不带就把全部未读标为已读。 */
  ids?: string[];
}

export interface MarkNotificationsReadResponse {
  unreadCount: number;
}
