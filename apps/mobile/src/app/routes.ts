import { buildPath, matchPath, normalizePath, type Params } from "../router/path.js";

export type TabId = "photos" | "chats" | "camera" | "me";

export interface TabDef {
  id: TabId;
  label: string;
  path: string;
}

/** 底部四个主入口，顺序同交互稿 v2。 */
export const TABS: readonly TabDef[] = [
  { id: "photos", label: "照片", path: "/photos" },
  { id: "chats", label: "群聊", path: "/chats" },
  { id: "camera", label: "拍照", path: "/camera" },
  { id: "me", label: "关于我", path: "/me" },
];

export const HOME_PATH = "/photos";

export interface RouteDef {
  id: string;
  path: string;
  /** 交互稿 v2 里由这个页面承载的画面编号。 */
  screens: readonly string[];
  /** 只有四个入口首页带 tab，带 tab 的页面显示底部入口栏。 */
  tab?: TabId;
  /** 直接打开深链接时“返回”去的页面，可以引用本路由的参数。 */
  parent?: string;
}

/**
 * 页面路由表。先匹配先用，所以 `/groups/new` 要排在 `/groups/:groupId` 前面。
 * 交互稿里 D 组（表情回应和表情面板）、E3（暗号含义）、C3（发送中）和 S 组（状态与保存）是群聊页上的状态或浮层，
 * 由群聊时间线承载，不单独占路由；只有 D4 回应名单单独一页。
 */
export const ROUTES = [
  // 照片
  { id: "photos", path: "/photos", screens: ["B5"], tab: "photos" },

  // 群聊
  { id: "chats", path: "/chats", screens: ["B1"], tab: "chats" },
  { id: "groupNew", path: "/groups/new", screens: ["A1"], parent: "/chats" },
  {
    id: "group",
    path: "/groups/:groupId",
    screens: ["B2", "C3", "D1", "D2", "D3", "D5", "E3", "S1", "S2", "S3", "S4"],
    parent: "/chats",
  },
  { id: "groupSettings", path: "/groups/:groupId/settings", screens: ["I4"], parent: "/groups/:groupId" },
  { id: "groupInvite", path: "/groups/:groupId/invite", screens: ["A2"], parent: "/groups/:groupId/settings" },
  { id: "groupInvites", path: "/groups/:groupId/invites", screens: ["A3"], parent: "/groups/:groupId/invite" },
  { id: "groupCodes", path: "/groups/:groupId/codes", screens: ["E1"], parent: "/groups/:groupId/settings" },
  { id: "groupCodeNew", path: "/groups/:groupId/codes/new", screens: ["E2"], parent: "/groups/:groupId/codes" },
  { id: "groupCodeEdit", path: "/groups/:groupId/codes/:codeId", screens: ["E2"], parent: "/groups/:groupId/codes" },
  { id: "groupMembers", path: "/groups/:groupId/members", screens: ["I4"], parent: "/groups/:groupId/settings" },
  {
    id: "memberProfile",
    path: "/groups/:groupId/members/:memberId",
    screens: ["H3"],
    parent: "/groups/:groupId/members",
  },
  {
    id: "photo",
    path: "/groups/:groupId/photos/:photoId",
    screens: ["B3", "B4", "D6", "F1"],
    parent: "/groups/:groupId",
  },
  {
    id: "photoWithdraw",
    path: "/groups/:groupId/photos/:photoId/withdraw",
    screens: ["I3"],
    parent: "/groups/:groupId/photos/:photoId",
  },
  {
    id: "messageWithdraw",
    path: "/groups/:groupId/messages/:messageId/withdraw",
    screens: ["I3"],
    parent: "/groups/:groupId",
  },
  {
    id: "reactions",
    path: "/groups/:groupId/reactions/:targetType/:targetId",
    screens: ["D4"],
    parent: "/groups/:groupId",
  },
  { id: "contribute", path: "/groups/:groupId/contribute", screens: ["F2"], parent: "/groups/:groupId" },
  {
    id: "contributeTo",
    path: "/groups/:groupId/contribute/:memberId",
    screens: ["F3", "F4"],
    parent: "/groups/:groupId/contribute",
  },

  // 邀请链接（从群外打开）。地址和后端生成的 linkPath（INVITE_LINK_PREFIX + 令牌）一致；
  // A4 输码 → A5 首条印象 → 保存恢复码 → A6 进群都在这一页里走完，中途离开再打开从头开始。
  { id: "invite", path: "/i/:token", screens: ["A4", "A5", "A6"], parent: "/chats" },

  // 拍照
  { id: "camera", path: "/camera", screens: ["C1"], tab: "camera" },
  { id: "compose", path: "/camera/compose", screens: ["C2"], parent: "/camera" },

  // 关于我
  { id: "me", path: "/me", screens: ["H1"], tab: "me" },
  { id: "inbox", path: "/me/inbox", screens: ["G1"], parent: "/me" },
  { id: "inboxItem", path: "/me/inbox/:itemId", screens: ["G2", "G3"], parent: "/me/inbox" },
  { id: "entry", path: "/me/entries/:entryId", screens: ["G4"], parent: "/me" },
  { id: "hidden", path: "/me/hidden", screens: ["H1"], parent: "/me" },
  { id: "posts", path: "/me/posts", screens: ["H1"], parent: "/me" },
  { id: "preview", path: "/me/preview", screens: ["H2"], parent: "/me" },
  { id: "settings", path: "/me/settings", screens: ["I1"], parent: "/me" },
  { id: "refused", path: "/me/settings/refused", screens: ["I1", "G3"], parent: "/me/settings" },
  { id: "blocked", path: "/me/settings/blocked", screens: ["I1"], parent: "/me/settings" },
  { id: "sent", path: "/me/settings/sent", screens: ["I1"], parent: "/me/settings" },
  { id: "myReports", path: "/me/settings/reports", screens: ["I1", "I2"], parent: "/me/settings" },

  // 举报（标签、照片、文字、表情、成员都从这里报）
  { id: "report", path: "/report/:kind/:targetId", screens: ["I2"], parent: "/chats" },
] as const satisfies readonly RouteDef[];

export type RouteId = (typeof ROUTES)[number]["id"];

export interface ResolvedRoute {
  route: RouteDef & { id: RouteId };
  params: Params;
}

export function resolveRoute(pathname: string): ResolvedRoute | null {
  const path = normalizePath(pathname);
  for (const route of ROUTES) {
    const params = matchPath(route.path, path);
    if (params) return { route, params };
  }
  return null;
}

/** 深链接直接打开时的返回目标；没有上级的页面回到照片首页。 */
export function parentPath(resolved: ResolvedRoute): string {
  const { parent } = resolved.route;
  return parent ? buildPath(parent, resolved.params) : HOME_PATH;
}

/** 用路由编号和参数拼地址，页面里的链接都走这里，路由改了编译期就能发现。 */
export function pathTo(id: RouteId, params: Params = {}): string {
  const route = ROUTES.find((candidate) => candidate.id === id);
  if (!route) throw new Error(`未知路由 ${id}`);
  return buildPath(route.path, params);
}
