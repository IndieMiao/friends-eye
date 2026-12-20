/**
 * 朋友投稿与“关于我”接口的路径、请求和返回体，前后端共用（FEY-C-21）。
 * 主页只有朋友能写：没有本人自填简介、标签的接口；本人只能收下、不收、隐藏、恢复、移除。
 */

import type { AuthorRef, GroupSummary } from "./account.js";
import type { PhotoSize } from "./chat.js";

export const PROFILE_API_PATHS = {
  /** GET 同群访客视图：只有这个群里、本人已收下且没隐藏的条目。 */
  memberProfile: (groupId: string, userId: string) => `/api/groups/${groupId}/members/${userId}/profile`,
  /** POST 写给同群朋友：直接写一条，或从自己发的消息、评论、回复、照片送一条。 */
  memberProfileEntries: (groupId: string, userId: string) => `/api/groups/${groupId}/members/${userId}/profile/entries`,
  /** GET 本人私人视图：各群已收下的条目（含已隐藏）和待收条数。 */
  myProfile: "/api/me/profile",
  /** GET 本人的待收：朋友送来、还没决定的条目，只有本人看得到。 */
  myInbox: "/api/me/profile/inbox",
  /** POST 收下，之后同群朋友能在主页上看到。 */
  acceptEntry: (entryId: string) => `/api/me/profile/inbox/${entryId}/accept`,
  /** POST 不收：从待收里去掉，不通知作者。 */
  declineEntry: (entryId: string) => `/api/me/profile/inbox/${entryId}/decline`,
  /** POST 从主页隐藏，只有本人在私人视图里看得到，可以恢复。 */
  hideEntry: (entryId: string) => `/api/me/profile/entries/${entryId}/hide`,
  /** POST 恢复隐藏的条目。 */
  unhideEntry: (entryId: string) => `/api/me/profile/entries/${entryId}/unhide`,
  /** DELETE 从主页移除，不通知作者。 */
  removeEntry: (entryId: string) => `/api/me/profile/entries/${entryId}`,
  /** GET 作者自己送出的条目和状态。 */
  sentEntries: "/api/me/sent-entries",
  /** DELETE 作者撤回自己送出的条目，已收下的也一起从主页下架。 */
  withdrawSentEntry: (entryId: string) => `/api/me/sent-entries/${entryId}`,
} as const;

/** story：直接写的一条；quote：从自己的消息、评论或回复送来的原话；photo：从自己发的照片送来的。 */
export type ProfileEntryKind = "story" | "quote" | "photo";

/** 送到主页时引用的原内容：群里的文字消息、照片评论（含回复）、照片。 */
export type ProfileSourceKind = "message" | "comment" | "photo";

export interface ProfileEntrySource {
  kind: ProfileSourceKind;
  id: string;
}

/** 照片条目带的照片尺寸；照片文件用 CHAT_API_PATHS.photoImage(group.id, photo.id, variant) 读。 */
export interface ProfileEntryPhoto {
  id: string;
  full: PhotoSize;
  thumb: PhotoSize;
}

export interface ProfileEntry {
  id: string;
  kind: ProfileEntryKind;
  /** 投稿来源群，也是这条的可见范围：只有这个群的成员能看到。 */
  group: GroupSummary;
  /** 署名：写这条的朋友。 */
  author: AuthorRef;
  /** 作者本人的原话：直接写的内容、原消息或评论的文字、照片的配文（没配文时为 null）。 */
  text: string | null;
  /** 只有照片条目才有；从评论送来的原话不带上所在的照片。 */
  photo: ProfileEntryPhoto | null;
  /** 直接写的为 null。 */
  source: ProfileEntrySource | null;
  /** 作者配的标签，比如“🍜 人形美食地图”。 */
  tag: string | null;
  /** 送出的时间。 */
  createdAt: string;
}

/** 本人私人视图里的条目：多一个“是否已从主页隐藏”。 */
export interface OwnProfileEntry extends ProfileEntry {
  hidden: boolean;
}

/**
 * 作者看到的投稿状态：waiting 等对方收下（对方不收也一直是 waiting，不显示“被拒”）；
 * shown 已收下、在主页上；not_shown 收下后又被隐藏或移除（不区分是哪一种）。
 */
export type SentEntryStatus = "waiting" | "shown" | "not_shown";

export interface SentProfileEntry extends ProfileEntry {
  recipient: AuthorRef;
  status: SentEntryStatus;
}

/**
 * 写给同群朋友。text 和 source 二选一：带 text 是直接写一条；
 * 带 source 是从自己在这个群里发的文字消息、评论或回复、照片送一条，只带入那条内容本身。
 * 同一个人带同一个 clientId 重发时不会重复送出，返回第一次那条（状态码 200）。
 */
export interface SendProfileEntryRequest {
  text?: string;
  source?: ProfileEntrySource;
  tag?: string;
  clientId?: string;
}

export interface MyProfileResponse {
  user: AuthorRef;
  /** 待收条数，“关于我”入口的角标用。 */
  pendingCount: number;
  /** 各群已收下的条目（含已隐藏），按送出时间从新到旧；按 group 分组即“全部 / 各群”。 */
  entries: OwnProfileEntry[];
}

export interface ProfileInboxResponse {
  /** 按送出时间从新到旧。 */
  entries: ProfileEntry[];
}

export interface MemberProfileResponse {
  user: AuthorRef;
  /** 以哪个群的视角看。 */
  group: GroupSummary;
  /** 按送出时间从新到旧。 */
  entries: ProfileEntry[];
}

export interface SentEntriesResponse {
  /** 按送出时间从新到旧。 */
  entries: SentProfileEntry[];
}
