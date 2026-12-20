import { fetchGroup } from "../api/account.js";
import { fetchCodewords } from "../api/reactions.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { findGroup, findMember, type Group, ME_ID, MEMBERS, photoById } from "../placeholder/data.js";
import { useRouter } from "../router/Router.js";
import { Avatar, Button, ButtonLink, Field } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { MissingPage, ProfileHead, ProfileSections, UnavailablePage } from "./parts.js";

const NO_GROUP = "没有这个群";
const NO_MEMBER = "没有这个成员";

/** 地址里的群；不存在时为 undefined，页面显示 NO_GROUP 空状态。 */
function useGroupParam(): Group | undefined {
  return findGroup(useParam("groupId"));
}

/** I4 群设置：暗号、成员、邀请、投稿开关、举报、退群。群名、人数和暗号数读后端，其余各项由对应功能卡接上。 */
export function GroupSettingsPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [codewords] = useLoad(() => fetchCodewords(groupId), `codewords:${groupId}`);
  if (group.state === "error")
    return <UnavailablePage title="群设置" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading") return <Page title="群设置">{null}</Page>;
  return (
    <Page title={group.data.name} subtitle="群设置">
      <List>
        <Row
          title="本群暗号"
          trailing={codewords.state === "ok" ? codewords.data.codewords.length : undefined}
          to={pathTo("groupCodes", { groupId })}
        />
        <Row title="成员" trailing={group.data.members.length} to={pathTo("groupMembers", { groupId })} />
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
