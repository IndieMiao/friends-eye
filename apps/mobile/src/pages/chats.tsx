import type { ComponentType } from "react";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import {
  findGroup,
  findMember,
  GROUPS,
  type Group,
  INVITE_CODE,
  ME_ID,
  MEMBERS,
  memberById,
  PHOTOS,
  photoById,
  SECRET_CODES,
  TEXT_MESSAGES,
} from "../placeholder/data.js";
import { useRouter } from "../router/Router.js";
import { Avatar, Button, ButtonLink, Chip, Empty, Field } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { Composer, MessageBubble, MissingPage, PhotoCard, ProfileHead, ProfileSections } from "./parts.js";

const NO_GROUP = "没有这个群";
const NO_MEMBER = "没有这个成员";

/** 地址里的群；不存在时为 undefined，页面显示 NO_GROUP 空状态。 */
function useGroupParam(): Group | undefined {
  return findGroup(useParam("groupId"));
}

/** B1 群聊列表。 */
export function ChatsPage() {
  return (
    <Page title="群聊" actions={<NavAction icon="plus" label="新建群" to={pathTo("groupNew")} />}>
      {GROUPS.length ? (
        <List label="群聊">
          {GROUPS.map((group) => (
            <Row
              key={group.id}
              to={pathTo("group", { groupId: group.id })}
              leading={<Avatar name={group.name} />}
              title={group.name}
              detail={
                <>
                  {group.draft ? <span className="draft">[草稿]</span> : null}
                  {group.preview}
                </>
              }
              trailing={group.time}
            />
          ))}
        </List>
      ) : (
        <Empty>没有群聊</Empty>
      )}
    </Page>
  );
}

/** A1 建群：内测码、群名、第一个暗号（可跳过）。 */
export function GroupNewPage() {
  return (
    <Page title="新建群">
      <Field label="内测码" placeholder="输入内测码" />
      <Field label="群名" placeholder="给群起个名字" />
      <Field label="第一个暗号（可跳过）" placeholder="选一个表情，写上含义" />
      <div className="actions">
        <ButtonLink to={pathTo("groupInvite", { groupId: GROUPS[0]?.id ?? "" })}>建好了，去邀请</ButtonLink>
      </div>
    </Page>
  );
}

function GroupTimeline({ groupId }: { groupId: string }) {
  const photos = PHOTOS.filter((photo) => photo.groupId === groupId);
  const messages = TEXT_MESSAGES.filter((message) => message.groupId === groupId);
  if (!photos.length && !messages.length) return <Empty>没有消息</Empty>;
  return (
    <>
      {photos.map((photo) => (
        <PhotoCard key={photo.id} photo={photo} />
      ))}
      {messages.map((message) => (
        <MessageBubble key={message.id} message={message} />
      ))}
    </>
  );
}

/**
 * 群聊页的展示模式。现在只有聊天时间线；以后加“照片墙”等模式时在这里登记一项，
 * 再在页面上加切换入口，时间线和路由不用改。
 */
const GROUP_VIEWS = {
  timeline: { label: "聊天", Component: GroupTimeline },
} as const satisfies Record<string, { label: string; Component: ComponentType<{ groupId: string }> }>;

type GroupViewId = keyof typeof GROUP_VIEWS;
const DEFAULT_GROUP_VIEW: GroupViewId = "timeline";

/** B2 群聊时间线；D 组回应、E3 长按暗号、C3 发送中和 S 组各状态都在这一页上。 */
export function GroupPage() {
  const group = useGroupParam();
  if (!group) return <MissingPage title="群聊">{NO_GROUP}</MissingPage>;
  const view = GROUP_VIEWS[DEFAULT_GROUP_VIEW];
  return (
    <Page
      title={group.name}
      subtitle={`${group.memberCount} 人`}
      actions={<NavAction icon="more" label="群设置" to={pathTo("groupSettings", { groupId: group.id })} />}
      footer={
        <Composer
          placeholder="发消息"
          extra={<NavAction icon="plus" label="发照片" to={`${pathTo("compose")}?group=${group.id}`} />}
        />
      }
    >
      <div className="timeline" data-view={DEFAULT_GROUP_VIEW}>
        <view.Component groupId={group.id} />
      </div>
    </Page>
  );
}

/** I4 群设置：暗号、成员、邀请、投稿开关、举报、退群。 */
export function GroupSettingsPage() {
  const group = useGroupParam();
  if (!group) return <MissingPage title="群设置">{NO_GROUP}</MissingPage>;
  const groupId = group.id;
  return (
    <Page title={group.name} subtitle="群设置">
      <List>
        <Row title="本群暗号" trailing={SECRET_CODES.length} to={pathTo("groupCodes", { groupId })} />
        <Row title="成员" trailing={group.memberCount} to={pathTo("groupMembers", { groupId })} />
        <Row title="邀请朋友" to={pathTo("groupInvite", { groupId })} />
      </List>
      <List>
        <Row title="允许本群朋友给我投稿" trailing="开" />
      </List>
      <List>
        <Row title="举报" to={pathTo("report", { kind: "group", targetId: groupId })} />
        <Row title="退出群" tone="danger" />
      </List>
    </Page>
  );
}

/** A2 邀请朋友：可选首条印象，限次和过期。 */
export function GroupInvitePage() {
  const group = useGroupParam();
  if (!group) return <MissingPage title="邀请朋友">{NO_GROUP}</MissingPage>;
  return (
    <Page title="邀请朋友" subtitle={group.name}>
      <Field label="先写一句印象（可选）" placeholder="写给要邀请的朋友" />
      <List>
        <Row title="可用次数" trailing="1 次" />
        <Row title="有效期" trailing="3 天" />
      </List>
      <List>
        <Row title="已发出的邀请" to={pathTo("groupInvites", { groupId: group.id })} />
      </List>
    </Page>
  );
}

/** A3 已发出的邀请：外部只露邀请人和群名，可撤销。 */
export function GroupInvitesPage() {
  const group = useGroupParam();
  if (!group) return <MissingPage title="已发出的邀请">{NO_GROUP}</MissingPage>;
  return (
    <Page title="已发出的邀请" subtitle={group.name}>
      <List>
        <Row title="邀请链接" detail="剩 1 次 · 3 天后过期" to={pathTo("invite", { code: INVITE_CODE })} />
      </List>
    </Page>
  );
}

/** E1 本群暗号。 */
export function GroupCodesPage() {
  const group = useGroupParam();
  if (!group) return <MissingPage title="本群暗号">{NO_GROUP}</MissingPage>;
  const groupId = group.id;
  return (
    <Page
      title="本群暗号"
      subtitle={group.name}
      actions={<NavAction icon="plus" label="新建暗号" to={pathTo("groupCodeNew", { groupId })} />}
    >
      {SECRET_CODES.length ? (
        <List>
          {SECRET_CODES.map((code) => (
            <Row
              key={code.id}
              leading={<span className="emoji">{code.emoji}</span>}
              title={code.meaning}
              detail={`${memberById(code.setterId).name} 设 · 用过 ${code.uses} 次`}
              to={pathTo("groupCodeEdit", { groupId, codeId: code.id })}
            />
          ))}
        </List>
      ) : (
        <Empty>没有暗号</Empty>
      )}
    </Page>
  );
}

/** E2 新建暗号。 */
export function GroupCodeNewPage() {
  const group = useGroupParam();
  if (!group) return <MissingPage title="新建暗号">{NO_GROUP}</MissingPage>;
  return <CodeForm title="新建暗号" />;
}

/** E2 修改暗号：改了不影响历史消息。 */
export function GroupCodeEditPage() {
  const group = useGroupParam();
  const codeId = useParam("codeId");
  const code = SECRET_CODES.find((candidate) => candidate.id === codeId);
  if (!group) return <MissingPage title="修改暗号">{NO_GROUP}</MissingPage>;
  if (!code) return <MissingPage title="修改暗号">没有这个暗号</MissingPage>;
  return <CodeForm title="修改暗号" emoji={code.emoji} meaning={code.meaning} />;
}

function CodeForm({
  title,
  emoji,
  meaning,
}: {
  title: string;
  emoji?: string | undefined;
  meaning?: string | undefined;
}) {
  return (
    <Page title={title}>
      <Field label="表情" value={emoji ?? ""} placeholder="选一个表情" />
      <Field label="含义" value={meaning ?? ""} placeholder="比如：算我一个" />
      <div className="actions">
        <Button disabled>保存</Button>
      </div>
    </Page>
  );
}

/** 群成员，点进同群访客视图。 */
export function GroupMembersPage() {
  const group = useGroupParam();
  if (!group) return <MissingPage title="成员">{NO_GROUP}</MissingPage>;
  return (
    <Page title="成员" subtitle={group.name}>
      <List>
        {MEMBERS.map((member) => (
          <Row
            key={member.id}
            leading={<Avatar name={member.name} />}
            title={member.id === ME_ID ? `${member.name}（我）` : member.name}
            detail={`@${member.handle}`}
            to={pathTo("memberProfile", { groupId: group.id, memberId: member.id })}
          />
        ))}
      </List>
    </Page>
  );
}

/** H3 同群访客视图：只有该群条目、写一句、屏蔽、举报。 */
export function MemberProfilePage() {
  const group = useGroupParam();
  const member = findMember(useParam("memberId"));
  if (!group) return <MissingPage title="成员">{NO_GROUP}</MissingPage>;
  if (!member)
    return (
      <MissingPage title="成员" subtitle={group.name}>
        {NO_MEMBER}
      </MissingPage>
    );
  return (
    <Page
      title={member.name}
      subtitle={group.name}
      actions={
        <NavAction icon="more" label="屏蔽或举报" to={pathTo("report", { kind: "member", targetId: member.id })} />
      }
    >
      <ProfileHead member={member} />
      <ButtonLink to={pathTo("contributeTo", { groupId: group.id, memberId: member.id })} variant="secondary">
        写一句给 {member.name}
      </ButtonLink>
      <ProfileSections pronoun="TA" groupId={group.id} />
    </Page>
  );
}

const COMMENTS = [
  { id: "k1", authorId: "m2", text: "她每次都说随便吃，收藏夹里有 47 家面馆。" },
  { id: "k2", authorId: "m3", text: "还按营业时间分好了组。", replyTo: "m2" },
];

/** B3 以照片为根的讨论、B4 定向回复、D6 评论单独挂表情、F1 长按自己的话。 */
export function PhotoPage() {
  const group = useGroupParam();
  const photo = photoById(useParam("photoId"));
  if (!group) return <MissingPage title="照片">{NO_GROUP}</MissingPage>;
  if (!photo) {
    return (
      <MissingPage title="照片" subtitle={group.name}>
        没有这张照片
      </MissingPage>
    );
  }
  const groupId = group.id;
  const mine = photo.authorId === ME_ID;
  return (
    <Page
      title="照片"
      subtitle={group.name}
      actions={<NavAction icon="more" label="举报" to={pathTo("report", { kind: "photo", targetId: photo.id })} />}
      footer={<Composer placeholder="写评论" />}
    >
      <PhotoCard photo={photo} linked={false} />
      <Section title={`${COMMENTS.length} 条评论`}>
        <div className="comments">
          {COMMENTS.map((comment) => (
            <div key={comment.id} className="comment" data-reply={comment.replyTo ? true : undefined}>
              <Avatar name={memberById(comment.authorId).name} size="s" />
              <div className="message__stack">
                <span className="message__author">
                  {memberById(comment.authorId).name}
                  {comment.replyTo ? ` 回复 ${memberById(comment.replyTo).name}` : ""}
                </span>
                <p className="message__body">{comment.text}</p>
                <div className="reactions">
                  <Chip>🙂＋</Chip>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Section>
      <List>
        <Row title="回应名单" to={pathTo("reactions", { groupId, messageId: photo.id })} />
        <Row title="写进朋友主页" to={`${pathTo("contribute", { groupId })}?photo=${photo.id}`} />
        {mine ? <Row title="撤回" tone="danger" to={pathTo("photoWithdraw", { groupId, photoId: photo.id })} /> : null}
      </List>
    </Page>
  );
}

/** I3 撤回自己的内容，连带主页条目一起下架。 */
export function PhotoWithdrawPage() {
  const group = useGroupParam();
  const photo = photoById(useParam("photoId"));
  if (!group) return <MissingPage title="撤回照片">{NO_GROUP}</MissingPage>;
  if (!photo) {
    return (
      <MissingPage title="撤回照片" subtitle={group.name}>
        没有这张照片
      </MissingPage>
    );
  }
  return (
    <Page title="撤回照片" subtitle={group.name}>
      <p className="lead">撤回后，这张照片和由它送到主页的条目一起下架。</p>
      <div className="actions">
        <Button disabled>撤回</Button>
      </div>
    </Page>
  );
}

const REACTION_GROUPS = [
  { emoji: "🥢", memberIds: ["m2", "m3", "m4"] },
  { emoji: "🔥", memberIds: ["m1", "m3"] },
];

/** D4 回应名单：按表情分组，别人那行可举报这个回应。 */
export function ReactionsPage() {
  const group = useGroupParam();
  const messageId = useParam("messageId") ?? "";
  if (!group) return <MissingPage title="回应">{NO_GROUP}</MissingPage>;
  return (
    <Page title="回应" subtitle={group.name}>
      {REACTION_GROUPS.map((reaction) => (
        <Section key={reaction.emoji} title={`${reaction.emoji} ${reaction.memberIds.length}`}>
          <List>
            {reaction.memberIds.map((id) => {
              const member = memberById(id);
              return (
                <Row
                  key={id}
                  leading={<Avatar name={member.name} size="s" />}
                  title={id === ME_ID ? `${member.name}（我）` : member.name}
                  to={id === ME_ID ? undefined : pathTo("report", { kind: "reaction", targetId: `${messageId}-${id}` })}
                />
              );
            })}
          </List>
        </Section>
      ))}
    </Page>
  );
}

/** F2 选朋友：只列同群且开放投稿的人。 */
export function ContributePage() {
  const group = useGroupParam();
  const { location } = useRouter();
  if (!group) return <MissingPage title="写进谁的主页">{NO_GROUP}</MissingPage>;
  const photo = new URLSearchParams(location.search).get("photo");
  const suffix = photo ? `?photo=${encodeURIComponent(photo)}` : "";
  return (
    <Page title="写进谁的主页" subtitle={group.name}>
      <List>
        {MEMBERS.filter((member) => member.id !== ME_ID).map((member) => (
          <Row
            key={member.id}
            leading={<Avatar name={member.name} />}
            title={member.name}
            to={`${pathTo("contributeTo", { groupId: group.id, memberId: member.id })}${suffix}`}
          />
        ))}
      </List>
    </Page>
  );
}

/** F3 确认要送的内容：原话锁定，收下前只有双方能看到。 */
export function ContributeToPage() {
  const group = useGroupParam();
  const member = findMember(useParam("memberId"));
  if (!group) return <MissingPage title="写进谁的主页">{NO_GROUP}</MissingPage>;
  if (!member)
    return (
      <MissingPage title="写进谁的主页" subtitle={group.name}>
        {NO_MEMBER}
      </MissingPage>
    );
  return (
    <Page title={`写给 ${member.name}`} subtitle={group.name}>
      <Section title="原话">
        <blockquote className="quote">“她每次都说随便吃，收藏夹里有 47 家面馆。”</blockquote>
      </Section>
      <Field label="标签" placeholder="比如：🍜 人形美食地图" />
      <List>
        <Row title="可见范围" detail={`收下前只有你和 ${member.name} 能看到`} />
      </List>
      <div className="actions">
        <Button disabled>送出</Button>
      </div>
    </Page>
  );
}
