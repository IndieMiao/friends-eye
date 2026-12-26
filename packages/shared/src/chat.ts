/** 群聊时间线、照片、照片评论接口的路径、请求和返回体，前后端共用。 */

import type { AuthorRef, GroupSummary } from "./account.js";
import type { GameQuote, GameQuoteRef } from "./game.js";
import type { ReactionSummary } from "./reactions.js";

export const CHAT_API_PATHS = {
  /** GET 读群时间线（文字和照片混排），POST 发文字消息。 */
  groupMessages: (groupId: string) => `/api/groups/${groupId}/messages`,
  /** POST 发一张照片（multipart：文件字段 photo，可选字段 caption、clientId）。 */
  groupPhotos: (groupId: string) => `/api/groups/${groupId}/photos`,
  /**
   * 一次发几张（FEY-C-87）分两步：先逐张 POST 到这里（multipart，只有文件字段 photo），每张返回一个上传编号；
   * 全部传完再 POST photoBatches 按顺序发出。哪张没传上只重传那一张，整批要么一起发出、要么都不发。
   */
  photoUploads: (groupId: string) => `/api/groups/${groupId}/photo-uploads`,
  /** POST 把先传上去的几张作为一批发出（JSON：SendPhotoBatchRequest）。 */
  photoBatches: (groupId: string) => `/api/groups/${groupId}/photo-batches`,
  /** 跨群的“照片”流：只列本人所在各群、入群后发的照片。 */
  photoFeed: "/api/photos",
  /**
   * 以照片为根的讨论：照片本身和全部评论、回复。
   * 下面三个接口都带群编号：照片必须属于地址里的这个群，且请求者是该群成员，跨群一律 403。
   */
  photo: (groupId: string, photoId: string) => `/api/groups/${groupId}/photos/${photoId}`,
  /** 照片文件，每次读取都校验登录和可见性。一批里的第一张就是照片本身，用这个地址。 */
  photoImage: (groupId: string, photoId: string, variant: PhotoVariant) =>
    `/api/groups/${groupId}/photos/${photoId}/image/${variant}`,
  /** 一批里第二张起的照片文件（imageId 见 PhotoInfo.images），权限和照片本身一样。 */
  photoBatchImage: (groupId: string, photoId: string, imageId: string, variant: PhotoVariant) =>
    `/api/groups/${groupId}/photos/${photoId}/images/${imageId}/${variant}`,
  /** POST 评论照片，或带 replyTo 回复某条评论。 */
  photoComments: (groupId: string, photoId: string) => `/api/groups/${groupId}/photos/${photoId}/comments`,
} as const;

/** 上传表单里的字段名。 */
export const PHOTO_UPLOAD_FIELDS = {
  file: "photo",
  caption: "caption",
  clientId: "clientId",
} as const;

/** full：长边不超过 2560 的原图；thumb：长边 480 的缩略图。都是去掉全部元数据的 JPEG。 */
export type PhotoVariant = "full" | "thumb";
export const PHOTO_VARIANTS: readonly PhotoVariant[] = ["full", "thumb"];

export interface PhotoSize {
  width: number;
  height: number;
}

/** 一批里的一张：编号和两种规格的宽高。 */
export interface PhotoImageInfo {
  id: string;
  full: PhotoSize;
  thumb: PhotoSize;
}

/**
 * 时间线上的一张照片，或一次发出的一批（FEY-C-87）。配文、回应、评论都算在整批上，以第一张的编号为准；
 * 发出后顺序和张数不能再改。full、thumb 是第一张的宽高。
 */
export interface PhotoInfo {
  id: string;
  groupId: string;
  author: AuthorRef;
  caption: string | null;
  createdAt: string;
  full: PhotoSize;
  thumb: PhotoSize;
  /** 整批按发出时的顺序，至少一张；第一张就是照片本身（id 相同）。升级前发的单张照片只有这一张。 */
  images: PhotoImageInfo[];
  /** 评论和回复的总数（撤回了的不算）；时间线上的照片卡只显示这个数。 */
  commentCount: number;
  /** 挂在照片上的回应；给评论、回复点的表情不算在这里。 */
  reactions: ReactionSummary;
}

export interface TextTimelineItem {
  kind: "text";
  /** 时间线条目编号，也是翻页游标。 */
  id: string;
  groupId: string;
  author: AuthorRef;
  text: string;
  createdAt: string;
  reactions: ReactionSummary;
  /** 引用到群聊的那份游戏答案（FEY-C-105）；普通消息没有这一项。 */
  gameQuote?: GameQuote;
}

export interface PhotoTimelineItem {
  kind: "photo";
  id: string;
  groupId: string;
  author: AuthorRef;
  createdAt: string;
  photo: PhotoInfo;
}

/**
 * 撤回了的消息或照片，时间线上留一条占位（“阿哲撤回了一条消息”），不带原文、照片和回应。
 * withdrawnBy：author 作者自己撤回；subject 被拍的人请求移除了这张照片（FEY-C-23）。
 */
export interface WithdrawnTimelineItem {
  kind: "withdrawn";
  id: string;
  groupId: string;
  author: AuthorRef;
  createdAt: string;
  /** 撤回的原来是文字还是照片。 */
  was: "text" | "photo";
  withdrawnBy: "author" | "subject";
}

/**
 * 群里的一行系统提示（FEY-C-88）：author 把群名改成了 name。不能回应、撤回、举报或写进主页。
 * 以后别的系统提示也按 notice 区分。
 */
export interface NoticeTimelineItem {
  kind: "notice";
  id: string;
  groupId: string;
  author: AuthorRef;
  createdAt: string;
  notice: "group_renamed";
  /** 改成的群名。 */
  name: string;
}

/**
 * 群活动的系统消息（FEY-C-100、FEY-C-101）：game_invite 发起时的报名卡，game_report 打完后的战报。
 * 只带对局编号，卡片上的状态由手机端按对局快照显示（原位更新，不另发消息）；author 是发起人。
 * 不能回应、撤回、举报或写进主页；一局最多这两条。
 */
export interface GameTimelineItem {
  kind: "game";
  id: string;
  groupId: string;
  author: AuthorRef;
  createdAt: string;
  notice: "game_invite" | "game_report";
  gameId: string;
}

export type TimelineItem =
  TextTimelineItem | PhotoTimelineItem | WithdrawnTimelineItem | NoticeTimelineItem | GameTimelineItem;

/**
 * 时间线查询参数：不带游标读最新一页；before=条目编号 往前翻更早的；
 * after=条目编号 取这条之后新发的（回到前台补拉）。两者不能同时带。
 */
export interface TimelineQuery {
  before?: string;
  after?: string;
  limit?: number;
}

export interface TimelineResponse {
  /** 一页内按时间从早到晚排列。 */
  items: TimelineItem[];
  /** 按请求的方向还有没有更多：不带游标或带 before 时指更早的，带 after 时指更新的。 */
  hasMore: boolean;
}

/**
 * clientId 由手机端为每次发送生成（字母、数字、- 和 _，最长 64）。
 * 同一个人带同一个 clientId 重发时不会重复发出，返回第一次发出的那条（状态码 200）。
 */
export interface SendMessageRequest {
  text: string;
  clientId?: string;
  /** 提到的群成员编号，他们各收到一条提及通知；不在群里的会被忽略。 */
  mentions?: string[];
  /** 引用一份已揭晓的游戏答案（FEY-C-105）：要看得到、没被隐藏，否则不发。 */
  gameQuote?: GameQuoteRef;
}

/** 先传上去、还没发出的一张（photoUploads 的返回）。 */
export interface PhotoUploadResponse {
  /** 上传编号：发出这一批时按顺序带上。 */
  id: string;
  full: PhotoSize;
  thumb: PhotoSize;
}

/**
 * 把先传上去的几张作为一批发出。uploads 是上传编号，按显示顺序，1～CHAT_DEFAULTS.photoBatchMax 张、不能重复，
 * 都得是本人在这个群里传的、还没发出也没过期。clientId 同 SendMessageRequest：重发时返回第一次发出的那条。
 */
export interface SendPhotoBatchRequest {
  uploads: string[];
  caption?: string;
  clientId?: string;
}

export interface PhotoFeedItem extends PhotoInfo {
  group: GroupSummary;
}

export interface PhotoFeedQuery {
  /** 照片编号，往前翻更早的。 */
  before?: string;
  limit?: number;
}

export interface PhotoFeedResponse {
  /** 按时间从新到旧。 */
  photos: PhotoFeedItem[];
  hasMore: boolean;
}

export interface PhotoComment {
  id: string;
  photoId: string;
  author: AuthorRef;
  /** 作者撤回了的评论只留占位：text 为 null、withdrawn 为 true，没有回应（FEY-C-23）。 */
  text: string | null;
  withdrawn: boolean;
  createdAt: string;
  /** 直接评论照片时为 null；回复时是被回复的那条评论。 */
  parentId: string | null;
  /** 回复时写明在回谁：被回复的评论和它的作者。 */
  replyTo: { commentId: string; author: AuthorRef } | null;
  /** 挂在这条评论或回复上的回应，各自单独计数。 */
  reactions: ReactionSummary;
}

/**
 * 一条直接评论照片的评论，以及它下面的全部回复（含回复的回复），按时间从早到晚平铺。
 * 每条回复的 parentId 指向它回复的那条评论，按 parentId 能还原完整的讨论树。
 */
export interface PhotoThread extends PhotoComment {
  replies: PhotoComment[];
}

export interface PhotoDiscussionResponse {
  photo: PhotoFeedItem;
  /** 直接评论按时间从早到晚。 */
  threads: PhotoThread[];
}

export interface CreateCommentRequest {
  text: string;
  /** 要回复的评论编号；不带就是直接评论照片。 */
  replyTo?: string;
  clientId?: string;
  /** 提到的群成员编号，同 SendMessageRequest.mentions。 */
  mentions?: string[];
}
