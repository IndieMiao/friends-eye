import type { ComponentType } from "react";
import type { RouteId } from "../app/routes.js";
import { CameraPage, ComposePage } from "./camera.js";
import {
  ContributePage,
  ContributeToPage,
  GroupMembersPage,
  GroupSettingsPage,
  MemberProfilePage,
  MessageWithdrawPage,
  PhotoWithdrawPage,
} from "./chats.js";
import { ChatsPage, GroupPage, PhotoPage } from "./groupChat.js";
import { GroupInvitePage, GroupInvitesPage, GroupNewPage } from "./groupInvite.js";
import { InvitePage } from "./invite.js";
import {
  BlockedPage,
  EntryPage,
  HiddenPage,
  InboxItemPage,
  InboxPage,
  MePage,
  MyReportsPage,
  PostsPage,
  PreviewPage,
  RefusedPage,
  SentPage,
  SettingsPage,
} from "./me.js";
import { PhotosPage } from "./photos.js";
import { GroupCodeEditPage, GroupCodeNewPage, GroupCodesPage, ReactionsPage } from "./reactions.js";
import { ReportPage } from "./report.js";

/** 路由编号到页面组件。少登记一个路由编译就会报错。 */
export const PAGES: Record<RouteId, ComponentType> = {
  photos: PhotosPage,
  chats: ChatsPage,
  groupNew: GroupNewPage,
  group: GroupPage,
  groupSettings: GroupSettingsPage,
  groupInvite: GroupInvitePage,
  groupInvites: GroupInvitesPage,
  groupCodes: GroupCodesPage,
  groupCodeNew: GroupCodeNewPage,
  groupCodeEdit: GroupCodeEditPage,
  groupMembers: GroupMembersPage,
  memberProfile: MemberProfilePage,
  photo: PhotoPage,
  photoWithdraw: PhotoWithdrawPage,
  messageWithdraw: MessageWithdrawPage,
  reactions: ReactionsPage,
  contribute: ContributePage,
  contributeTo: ContributeToPage,
  invite: InvitePage,
  camera: CameraPage,
  compose: ComposePage,
  me: MePage,
  inbox: InboxPage,
  inboxItem: InboxItemPage,
  entry: EntryPage,
  hidden: HiddenPage,
  posts: PostsPage,
  preview: PreviewPage,
  settings: SettingsPage,
  refused: RefusedPage,
  blocked: BlockedPage,
  sent: SentPage,
  myReports: MyReportsPage,
  report: ReportPage,
};
