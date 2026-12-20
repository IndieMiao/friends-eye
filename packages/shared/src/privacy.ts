/**
 * 隐私、屏蔽、举报与撤回接口的路径、请求和返回体，前后端共用（FEY-C-23，构想 04 节）。
 * 都要登录。举报只记录，运营者在主机上用命令导出，没有对外的读取接口。
 */

import type { AuthorRef, GroupSummary } from "./account.js";
import type { ReactionTargetType } from "./reactions.js";

export const PRIVACY_API_PATHS = {
  /** GET 我的隐私设置：各群投稿开没开、拒收的人、屏蔽的人。 */
  privacy: "/api/privacy",
  /**
   * GET 我在这个群的设置；PUT 改某个群的设置 `{ entriesOpen?, newMembersSeeEarlier? }`，至少带一项，没带的不变：
   * entriesOpen 投稿开关（设置 › 投稿权限、群设置里的“允许本群朋友给我投稿”）；
   * newMembersSeeEarlier 新成员能不能看到入群前的条目（FEY-C-40）。
   */
  groupEntries: (groupId: string) => `/api/privacy/groups/${groupId}`,
  /** PUT 以后都不收这个人的投稿；DELETE 恢复。 */
  refusal: (userId: string) => `/api/privacy/refusals/${userId}`,
  /** PUT 屏蔽这个人；DELETE 取消屏蔽。 */
  block: (userId: string) => `/api/privacy/blocks/${userId}`,
  /** GET 写进朋友主页时选人（F2）：这个群里的其他成员和他们开没开放投稿。 */
  entryRecipients: (groupId: string) => `/api/groups/${groupId}/entry-recipients`,
  /** POST 退群。 */
  leaveGroup: (groupId: string) => `/api/groups/${groupId}/leave`,
  /** POST 作者撤回自己的文字消息或照片消息。 */
  withdrawMessage: (groupId: string, messageId: string) => `/api/groups/${groupId}/messages/${messageId}/withdraw`,
  /** POST 作者撤回自己发的照片（同撤回那条照片消息）。 */
  withdrawPhoto: (groupId: string, photoId: string) => `/api/groups/${groupId}/photos/${photoId}/withdraw`,
  /** POST 作者撤回自己的评论或回复。 */
  withdrawComment: (groupId: string, photoId: string, commentId: string) =>
    `/api/groups/${groupId}/photos/${photoId}/comments/${commentId}/withdraw`,
  /** POST 被拍的人请求移除群里的原图。 */
  photoRemovalRequest: (groupId: string, photoId: string) => `/api/groups/${groupId}/photos/${photoId}/removal-request`,
  /** POST 在这个群里举报一样东西。 */
  groupReports: (groupId: string) => `/api/groups/${groupId}/reports`,
  /** GET 我的举报（设置 › 我的举报）。 */
  myReports: "/api/reports/mine",
} as const;

export interface GroupEntrySetting {
  group: GroupSummary;
  /** 这个群的朋友能不能给我投稿；默认 true。 */
  entriesOpen: boolean;
  /**
   * 这个群的新成员能不能看到我主页上原内容发在他入群前的条目；默认 false。
   * 只放开主页条目（含照片条目的照片文件），群聊里入群前的消息、照片、评论、回应仍然看不到。
   */
  newMembersSeeEarlier: boolean;
}

export interface PrivacySettingsResponse {
  /** 我所在的各群，顺序同 GET /api/groups。 */
  groups: GroupEntrySetting[];
  /** 不收投稿的人（跨群），最近拒收的在前。 */
  refused: AuthorRef[];
  /** 已屏蔽的人，最近屏蔽的在前。 */
  blocked: AuthorRef[];
}

/** 至少带一项；没带的保持原样。 */
export interface SetGroupEntriesRequest {
  entriesOpen?: boolean;
  newMembersSeeEarlier?: boolean;
}

/**
 * 写进朋友主页时可选的人。open=false 表示现在不能给他投稿：
 * 他关了这个群的投稿、拒收了我、或者两人之间有屏蔽，三种情况看起来完全一样。
 */
export interface EntryRecipient {
  user: AuthorRef;
  open: boolean;
}

export interface EntryRecipientsResponse {
  /** 不含自己，按入群先后。 */
  members: EntryRecipient[];
}

/** offensive 冒犯或起哄；harassment 骚扰；unconsented_photo 未经同意拍我；other 其它。 */
export type ReportReason = "offensive" | "harassment" | "unconsented_photo" | "other";
export const REPORT_REASONS: readonly ReportReason[] = ["offensive", "harassment", "unconsented_photo", "other"];

/**
 * 能举报的对象，各自单独记：
 * photo 照片本身、caption 照片配文（id 都是照片编号）；message 文字消息；comment 评论或回复；
 * reaction 某个人点的某个表情（id 是表情挂着的内容，另带 targetType、emoji、userId）；
 * entry 主页上的一条（直接写的文字或送来的原话）、tag 那条的标签（id 都是条目编号）；
 * impression 我入群时那张邀请上的首条印象（不带 id）；member 群里某个成员（id 是用户编号）；group 这个群（不带 id）。
 */
export type ReportTargetKind =
  "photo" | "caption" | "message" | "comment" | "reaction" | "entry" | "tag" | "impression" | "member" | "group";
export const REPORT_TARGET_KINDS: readonly ReportTargetKind[] = [
  "photo",
  "caption",
  "message",
  "comment",
  "reaction",
  "entry",
  "tag",
  "impression",
  "member",
  "group",
];

export interface ReportTargetInput {
  kind: ReportTargetKind;
  id?: string;
  /** 只有 reaction：表情挂在哪类内容上。 */
  targetType?: ReactionTargetType;
  /** 只有 reaction：哪个表情。 */
  emoji?: string;
  /** 只有 reaction：谁点的。 */
  userId?: string;
}

/** 同一个人再次举报同一个对象时不重复记，返回原来那条（状态码 200）。 */
export interface CreateReportRequest {
  target: ReportTargetInput;
  reason: ReportReason;
  /** 补充说明，可不填。 */
  note?: string;
}

export interface MyReport {
  id: string;
  group: GroupSummary;
  targetKind: ReportTargetKind;
  reason: ReportReason;
  note: string | null;
  /** 举报时看到的文字开头（照片本身、群没有文字时为 null）。 */
  excerpt: string | null;
  createdAt: string;
  /** 处理进度：首版只有“已收到”，运营者线下处理。 */
  status: "received";
}

export interface MyReportsResponse {
  /** 最近的在前。 */
  reports: MyReport[];
}

/**
 * 请求移除群里的原图：removed 已经下架（你是这张照片送到主页的那个人）；
 * reported 记成一条“未经同意拍我”的举报交给运营者处理，照片暂时还在。
 */
export interface PhotoRemovalResponse {
  status: "removed" | "reported";
}
