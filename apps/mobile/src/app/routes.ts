import { buildPath, matchPath, normalizePath, type Params } from "../router/path.js";
import { photoFeedEnabled } from "./features.js";

export type TabId = "photos" | "chats" | "camera" | "me";

export interface TabDef {
  id: TabId;
  label: string;
  path: string;
}

/** 底部四个主入口，顺序同交互稿 v2。照片流关着时不显示“照片”，见 `visibleTabs`。 */
export const TABS: readonly TabDef[] = [
  { id: "photos", label: "照片", path: "/photos" },
  { id: "chats", label: "群聊", path: "/chats" },
  { id: "camera", label: "拍照", path: "/camera" },
  { id: "me", label: "关于我", path: "/me" },
];

/** 底部入口栏现在显示的入口（FEY-C-66：照片流关着时没有“照片”）。 */
export function visibleTabs(): readonly TabDef[] {
  return photoFeedEnabled() ? TABS : TABS.filter((tab) => tab.id !== "photos");
}

/** 首页：入口栏的第一个入口。照片流开着时是照片，关着时是群聊。 */
export function homeTab(): TabDef {
  const [first] = visibleTabs();
  if (!first) throw new Error("没有主入口");
  return first;
}

export function homePath(): string {
  return homeTab().path;
}

export interface RouteDef {
  id: string;
  path: string;
  /** 交互稿 v2（FEY-C-3）里由这个页面承载的画面编号；FEY-C-30 交互稿 v1 的画面写成 `C30-P1` 这样，免得和 v2 同名画面混淆。 */
  screens: readonly string[];
  /** 只有入口首页带 tab，带 tab 的页面显示底部入口栏。 */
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
  // 照片（照片流关着时直接打开会跳到群聊，见 redirectFor）
  { id: "photos", path: "/photos", screens: ["B5"], tab: "photos" },

  // 群聊
  // L4、L6、S3：别人拉我进群的卡片在群聊列表顶部。
  { id: "chats", path: "/chats", screens: ["B1", "C30-L4", "C30-L6", "C30-S3"], tab: "chats" },
  { id: "groupNew", path: "/groups/new", screens: ["A1"], parent: "/chats" },
  {
    id: "group",
    path: "/groups/:groupId",
    // P1、Q1 新账号第一次进群后的邀请提示；L5 被拉进群后时间线从“拉你进了群”开始（FEY-C-30）。
    // C10-*：群聊照片墙模式（FEY-C-10 v1.2 方案 A），A3 点开即 B3 讨论页。
    // I3：长按自己的消息、照片点“撤回”，在本页底部面板里确认（FEY-C-24）。
    screens: [
      "B2",
      "C3",
      "D1",
      "D2",
      "D3",
      "D5",
      "E3",
      "I3",
      "S1",
      "S2",
      "S3",
      "S4",
      "C30-P1",
      "C30-Q1",
      "C30-L5",
      "C10-M1",
      "C10-M2",
      "C10-M4",
      "C10-M5",
      "C10-A1",
      "C10-A2",
      "C10-A5",
      "C10-S1",
      "C10-S2",
      "C10-S3",
    ],
    parent: "/chats",
  },
  { id: "groupSettings", path: "/groups/:groupId/settings", screens: ["I4", "C30-L1"], parent: "/groups/:groupId" },
  // FEY-C-88：群设置 › 群名，没有交互稿。
  { id: "groupName", path: "/groups/:groupId/name", screens: [], parent: "/groups/:groupId/settings" },
  // FEY-C-30：v2 A2 邀请页变成 P6 / Q4，顶部加“从通讯录挑人 / 填名字邀请”，下面合并 v2 A3 的“我发出的”。
  {
    id: "groupInvite",
    path: "/groups/:groupId/invite",
    screens: ["A3", "C30-P6", "C30-Q4", "C30-S4"],
    parent: "/groups/:groupId/settings",
  },
  { id: "groupInviteLink", path: "/groups/:groupId/invite/link", screens: ["A2"], parent: "/groups/:groupId/invite" },
  {
    id: "groupContactInvite",
    path: "/groups/:groupId/invite/contacts",
    screens: ["C30-P2", "C30-P3", "C30-P4", "C30-P5", "C30-Q2", "C30-Q3", "C30-S1"],
    parent: "/groups/:groupId/invite",
  },
  {
    id: "groupPull",
    path: "/groups/:groupId/pull",
    screens: ["C30-L2", "C30-L3", "C30-S2"],
    parent: "/groups/:groupId/settings",
  },
  { id: "groupCodes", path: "/groups/:groupId/codes", screens: ["E1"], parent: "/groups/:groupId/settings" },
  { id: "groupCodeNew", path: "/groups/:groupId/codes/new", screens: ["E2"], parent: "/groups/:groupId/codes" },
  { id: "groupCodeEdit", path: "/groups/:groupId/codes/:codeId", screens: ["E2"], parent: "/groups/:groupId/codes" },
  { id: "groupMembers", path: "/groups/:groupId/members", screens: ["I4"], parent: "/groups/:groupId/settings" },
  // I2 举报：都发到某个群（照片、配文、文字、评论、表情、主页条目和标签、首条印象、成员、群），
  // 预选的对象写在查询串里（src/pages/reportTarget.ts）。
  { id: "report", path: "/groups/:groupId/report", screens: ["I2"], parent: "/groups/:groupId" },
  {
    id: "memberProfile",
    path: "/groups/:groupId/members/:memberId",
    screens: ["H3"],
    parent: "/groups/:groupId/members",
  },
  {
    id: "photo",
    path: "/groups/:groupId/photos/:photoId",
    screens: ["B3", "B4", "D6", "F1", "I3"],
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
  // A4 输码（新账号同时填昵称、邮箱、密码）→ A5 首条印象 → A6 进群都在这一页里走完，中途离开再打开从头开始。
  { id: "invite", path: "/i/:token", screens: ["A4", "A5", "A6"], parent: "/chats" },

  // 账号（FEY-C-60，没有交互稿）：没登录时读后端的页面原位换成登录表单；这里是单独的登录页（注册页上“已有账号，去登录”）
  // 和忘记密码时凭恢复码找回、凭邮箱验证码重置（FEY-C-122，后端配了发信才有入口）。
  { id: "login", path: "/login", screens: [] },
  { id: "recover", path: "/login/recover", screens: [], parent: "/login" },
  { id: "resetPassword", path: "/login/reset", screens: [], parent: "/login" },

  // 拍照
  { id: "camera", path: "/camera", screens: ["C1"], tab: "camera" },
  { id: "compose", path: "/camera/compose", screens: ["C2"], parent: "/camera" },

  // 关于我
  { id: "me", path: "/me", screens: ["H1", "C30-F1"], tab: "me" },
  { id: "friends", path: "/me/friends", screens: ["C30-F2", "C30-F3", "C30-F4"], parent: "/me" },
  { id: "inbox", path: "/me/inbox", screens: ["G1"], parent: "/me" },
  { id: "inboxItem", path: "/me/inbox/:itemId", screens: ["G2", "G3"], parent: "/me/inbox" },
  { id: "entry", path: "/me/entries/:entryId", screens: ["G4"], parent: "/me" },
  { id: "hidden", path: "/me/hidden", screens: ["H1"], parent: "/me" },
  { id: "posts", path: "/me/posts", screens: ["H1"], parent: "/me" },
  { id: "preview", path: "/me/preview", screens: ["H2"], parent: "/me" },
  { id: "settings", path: "/me/settings", screens: ["I1"], parent: "/me" },
  // 设置 › 账号（FEY-C-60）：老账号绑定邮箱和密码、改密码。
  { id: "bindEmail", path: "/me/settings/email", screens: [], parent: "/me/settings" },
  { id: "changePassword", path: "/me/settings/password", screens: [], parent: "/me/settings" },
  { id: "refused", path: "/me/settings/refused", screens: ["I1", "G3"], parent: "/me/settings" },
  { id: "blocked", path: "/me/settings/blocked", screens: ["I1"], parent: "/me/settings" },
  { id: "sent", path: "/me/settings/sent", screens: ["I1"], parent: "/me/settings" },
  { id: "myReports", path: "/me/settings/reports", screens: ["I1", "I2"], parent: "/me/settings" },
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

/**
 * 地址要换到别处时给出新地址，不用换时为 null：根地址进首页；照片流关着时直接打开 /photos 进群聊。
 */
export function redirectFor(pathname: string): string | null {
  const path = normalizePath(pathname);
  if (path === "/") return homePath();
  if (path === pathTo("photos") && !photoFeedEnabled()) return pathTo("chats");
  return null;
}

/** 两个地址之间换页要不要做转场：入口首页之间（点底部入口栏）直接换页，同一页只改参数也不做（规范第 8 节）。 */
export function wantsPageTransition(from: string, to: string): boolean {
  const before = resolveRoute(redirectFor(from) ?? from);
  const after = resolveRoute(redirectFor(to) ?? to);
  if (normalizePath(from) === normalizePath(to)) return false;
  return !(before?.route.tab && after?.route.tab);
}

/** 深链接直接打开时的返回目标；没有上级的页面回到首页。 */
export function parentPath(resolved: ResolvedRoute): string {
  const { parent } = resolved.route;
  return parent ? buildPath(parent, resolved.params) : homePath();
}

/** 用路由编号和参数拼地址，页面里的链接都走这里，路由改了编译期就能发现。 */
export function pathTo(id: RouteId, params: Params = {}): string {
  const route = ROUTES.find((candidate) => candidate.id === id);
  if (!route) throw new Error(`未知路由 ${id}`);
  return buildPath(route.path, params);
}
