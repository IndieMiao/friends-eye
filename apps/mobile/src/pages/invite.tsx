import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { GROUPS, INVITE_CODE, MEMBERS } from "../placeholder/data.js";
import { ButtonLink, Field } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";

const INVITER = MEMBERS[1] ?? { id: "", name: "朋友", handle: "" };
const INVITE_GROUP = GROUPS[0] ?? { id: "", name: "群聊", memberCount: 0, preview: "", time: "" };

/** A4 接受邀请：内测码 + 昵称和 ID。 */
export function InvitePage() {
  const code = useParam("code") ?? INVITE_CODE;
  return (
    <Page title={`加入 ${INVITE_GROUP.name}`}>
      <List>
        <Row title={`${INVITER.name} 邀请你加入`} detail={INVITE_GROUP.name} />
      </List>
      <Field label="内测码" placeholder="输入内测码" />
      <Field label="昵称" placeholder="朋友怎么叫你" />
      <Field label="ID" placeholder="设置你的 ID" />
      <div className="actions">
        <ButtonLink to={pathTo("inviteImpression", { code })}>加入</ButtonLink>
      </div>
    </Page>
  );
}

/** A5 首条印象：收下或跳过，写明可见范围。 */
export function InviteImpressionPage() {
  const code = useParam("code") ?? INVITE_CODE;
  return (
    <Page
      title={`${INVITER.name}写给你`}
      actions={<NavAction icon="more" label="举报" to={pathTo("report", { kind: "impression", targetId: code })} />}
    >
      <blockquote className="quote">“她每次都说随便吃，收藏夹里有 47 家面馆。”</blockquote>
      <List>
        <Row title="署名" trailing={INVITER.name} />
        <Row title="可见范围" trailing={`${INVITE_GROUP.name} 的成员`} />
      </List>
      <div className="actions">
        <ButtonLink to={pathTo("inviteJoined", { code })}>收下</ButtonLink>
        <ButtonLink to={pathTo("inviteJoined", { code })} variant="secondary">
          跳过
        </ButtonLink>
      </div>
    </Page>
  );
}

/** A6 进群：可选“也写一句给 TA”。 */
export function InviteJoinedPage() {
  return (
    <Page title={`已加入 ${INVITE_GROUP.name}`}>
      <div className="actions">
        <ButtonLink to={pathTo("group", { groupId: INVITE_GROUP.id })}>进群</ButtonLink>
        <ButtonLink to={pathTo("contributeTo", { groupId: INVITE_GROUP.id, memberId: INVITER.id })} variant="secondary">
          也写一句给 {INVITER.name}
        </ButtonLink>
      </div>
    </Page>
  );
}
