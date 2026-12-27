import type { ComponentType } from "react";
import type { RouteId } from "../app/routes.js";
import { BindEmailPage, ChangePasswordPage, LoginPage, RecoverPage, ResetPasswordPage } from "./account.js";
import { CameraPage, ComposePage } from "./camera.js";
import {
  ContributePage,
  ContributeToPage,
  GroupMembersPage,
  GroupNamePage,
  GroupSettingsPage,
  MemberProfilePage,
} from "./chats.js";
import { ContactInvitePage } from "./contactInvite.js";
import { FriendsPage, PullPage } from "./friends.js";
import { ChatsPage, GroupPage, PhotoPage } from "./groupChat.js";
import { GroupInviteLinkPage, GroupInvitePage, GroupNewPage } from "./groupInvite.js";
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
  groupName: GroupNamePage,
  groupInvite: GroupInvitePage,
  groupInviteLink: GroupInviteLinkPage,
  groupContactInvite: ContactInvitePage,
  groupPull: PullPage,
  groupCodes: GroupCodesPage,
  groupCodeNew: GroupCodeNewPage,
  groupCodeEdit: GroupCodeEditPage,
  groupMembers: GroupMembersPage,
  memberProfile: MemberProfilePage,
  photo: PhotoPage,
  reactions: ReactionsPage,
  contribute: ContributePage,
  contributeTo: ContributeToPage,
  invite: InvitePage,
  login: LoginPage,
  recover: RecoverPage,
  resetPassword: ResetPasswordPage,
  camera: CameraPage,
  compose: ComposePage,
  me: MePage,
  friends: FriendsPage,
  inbox: InboxPage,
  inboxItem: InboxItemPage,
  entry: EntryPage,
  hidden: HiddenPage,
  posts: PostsPage,
  preview: PreviewPage,
  settings: SettingsPage,
  bindEmail: BindEmailPage,
  changePassword: ChangePasswordPage,
  refused: RefusedPage,
  blocked: BlockedPage,
  sent: SentPage,
  myReports: MyReportsPage,
  report: ReportPage,
};
