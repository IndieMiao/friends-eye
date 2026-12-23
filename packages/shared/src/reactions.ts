/** 表情回应、超级回应、本群暗号、通知接口的路径、请求和返回体，前后端共用（FEY-C-19、FEY-C-25）。 */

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
  /** POST `{ emoji }` 发一个超级回应：同时算一次这个表情的普通回应，用掉今天的一次超级回应（FEY-C-25）。 */
  superReaction: (groupId: string, type: ReactionTargetType, targetId: string) =>
    `/api/groups/${groupId}/reactions/${type}/${targetId}/super`,
  /** GET 我今天的超级回应次数。 */
  mySuperReactions: "/api/me/super-reactions",
  /**
   * 我在这个群看过哪些超级回应，跟着账号存（FEY-C-37）。GET `?ids=a,b` 查其中哪些看过；
   * POST `{ ids }` 记下看过，已记过的不重复记。
   */
  superSeen: (groupId: string) => `/api/groups/${groupId}/super-reactions/seen`,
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
  /**
   * 这个表情上还挂着的超级回应，按发出的先后排；没有时为空。撤回或被作者移除的回应不带。
   * 界面据此判断别人发的超级回应要不要在首次看到时播一次。
   */
  supers: SuperReactionMark[];
}

/** 一个超级回应：谁发的、什么时候。 */
export interface SuperReactionMark {
  /** 每次超级回应一个编号；界面记“看过没有”用它。 */
  id: string;
  user: AuthorRef;
  sentAt: string;
  /** 我看过这个超级回应（按账号记在服务器上，FEY-C-37）；自己发的也算看过。 */
  seen: boolean;
}

/** 记下看过的超级回应，跟着账号存。 */
export interface MarkSuperSeenRequest {
  /** 超级回应编号，一次最多 REACTION_DEFAULTS.superSeenPerRequest 条。 */
  ids: string[];
}

/** 查或记“看过没有”之后：问到的编号里我看过的那些（含自己发的），按问的先后排。 */
export interface SuperSeenResponse {
  seen: string[];
}

/** 我今天的超级回应次数。以服务器为准。 */
export interface SuperReactionQuota {
  /** 今天一共能发几次；null 是不限次数（后端配置关了限制）。 */
  limit: number | null;
  /** 今天已经用掉几次；撤回不退。不限次数时照样计数。 */
  used: number;
  /** 今天还剩几次；不限次数时为 null。 */
  remaining: number | null;
  /** 算的是哪一天（YYYY-MM-DD，按服务器配置的时区）。 */
  day: string;
  /** 下一次恢复的时间：下一天 0 点。 */
  resetsAt: string;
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

/** 发超级回应之后：这条内容最新的回应条，加上我今天剩下的次数。 */
export interface SuperReactionResponse extends ReactionStateResponse {
  quota: SuperReactionQuota;
}

export interface ReactionRosterEntry {
  user: AuthorRef;
  reactedAt: string;
  /** 这个人点的时候这个表情是暗号：当时的含义。 */
  codeword: CodewordMeaning | null;
  /** 这个人在这个表情上发了超级回应：发出的时间；没发为 null。 */
  superSentAt: string | null;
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
