/**
 * 界面框架阶段的占位数据，只用来把页面撑起来，不接后端。
 * 人物和内容取自交互稿 v2（FEY-C-3）。后续功能卡换成真实数据时整体删掉本文件。
 */

export interface Group {
  id: string;
  name: string;
  memberCount: number;
  preview: string;
  time: string;
  draft?: boolean;
}

export interface Member {
  id: string;
  name: string;
  handle: string;
}

export interface Photo {
  id: string;
  groupId: string;
  authorId: string;
  time: string;
  caption: string;
  commentCount: number;
}

export interface TextMessage {
  id: string;
  groupId: string;
  authorId: string;
  text: string;
}

export interface SecretCode {
  id: string;
  emoji: string;
  meaning: string;
  setterId: string;
  uses: number;
}

export interface InboxItem {
  id: string;
  fromId: string;
  groupId: string;
  title: string;
}

export interface Entry {
  id: string;
  title: string;
  byId: string;
  groupId: string;
}

export const ME_ID = "m1";

export const MEMBERS: readonly Member[] = [
  { id: "m1", name: "小满", handle: "xiaoman" },
  { id: "m2", name: "阿哲", handle: "azhe" },
  { id: "m3", name: "小鹿", handle: "xiaolu" },
  { id: "m4", name: "阿琪", handle: "aqi" },
];

export const GROUPS: readonly Group[] = [
  { id: "g1", name: "深夜食堂", memberCount: 6, preview: "还按营业时间分好了…", time: "21:28", draft: true },
  { id: "g2", name: "404 宿舍", memberCount: 4, preview: "小鹿：[照片]", time: "21:10" },
  { id: "g3", name: "周三羽毛球", memberCount: 8, preview: "🥢 ×3 回应了你的消息", time: "周一" },
];

export const PHOTOS: readonly Photo[] = [
  { id: "p1", groupId: "g1", authorId: "m1", time: "21:10", caption: "十点吃面吗？这家开到两点。", commentCount: 2 },
  { id: "p2", groupId: "g2", authorId: "m3", time: "20:02", caption: "宿舍阳台", commentCount: 0 },
];

export const TEXT_MESSAGES: readonly TextMessage[] = [
  { id: "t1", groupId: "g1", authorId: "m4", text: "我十点半才下班 😭" },
  { id: "t2", groupId: "g1", authorId: "m1", text: "那就十点半，等你" },
];

export const SECRET_CODES: readonly SecretCode[] = [
  { id: "c1", emoji: "🥢", meaning: "算我一个", setterId: "m2", uses: 23 },
  { id: "c2", emoji: "🌙", meaning: "今晚通宵", setterId: "m3", uses: 4 },
];

export const INBOX: readonly InboxItem[] = [
  { id: "i1", fromId: "m2", groupId: "g1", title: "🍜 人形美食地图" },
  { id: "i2", fromId: "m3", groupId: "g1", title: "蹲在门口看菜单" },
];

export const TAGS: readonly Entry[] = [
  { id: "e1", title: "🍜 人形美食地图", byId: "m2", groupId: "g1" },
  { id: "e2", title: "📸 全员摄影师", byId: "m4", groupId: "g2" },
  { id: "e3", title: "🌙 夜猫子", byId: "m3", groupId: "g1" },
];

export const LENS: readonly Entry[] = [
  { id: "e4", title: "看菜单", byId: "m3", groupId: "g1" },
  { id: "e5", title: "阳台", byId: "m4", groupId: "g2" },
];

export const QUOTES: readonly Entry[] = [
  { id: "e6", title: "“她每次都说随便吃，收藏夹里有 47 家面馆。”", byId: "m2", groupId: "g1" },
];

export const STORIES: readonly Entry[] = [{ id: "e7", title: "“大雨那天她带了三把伞…”", byId: "m4", groupId: "g2" }];

export const INVITE_CODE = "FEY7Q2K";

const UNKNOWN_GROUP: Group = { id: "", name: "群聊", memberCount: 0, preview: "", time: "" };
const UNKNOWN_MEMBER: Member = { id: "", name: "朋友", handle: "" };

/** 按地址里的编号找群，找不到返回 undefined，由页面显示空状态。 */
export function findGroup(id: string | undefined): Group | undefined {
  return GROUPS.find((group) => group.id === id);
}

/** 按地址里的编号找成员，找不到返回 undefined，由页面显示空状态。 */
export function findMember(id: string | undefined): Member | undefined {
  return MEMBERS.find((member) => member.id === id);
}

/** 占位数据内部互相引用时用，编号一定存在。 */
export function groupById(id: string | undefined): Group {
  return GROUPS.find((group) => group.id === id) ?? { ...UNKNOWN_GROUP, id: id ?? "" };
}

/** 占位数据内部互相引用时用，编号一定存在。 */
export function memberById(id: string | undefined): Member {
  return MEMBERS.find((member) => member.id === id) ?? { ...UNKNOWN_MEMBER, id: id ?? "" };
}

export function photoById(id: string | undefined): Photo | undefined {
  return PHOTOS.find((photo) => photo.id === id);
}

export function entryById(id: string | undefined): Entry | undefined {
  return [...TAGS, ...LENS, ...QUOTES, ...STORIES].find((entry) => entry.id === id);
}
