import {
  type AuthorRef,
  GROUP_NAME_MAX_LENGTH,
  type GroupDetail,
  type MyGroupsResponse,
  type PhotoDiscussionResponse,
  type PhotoFeedItem,
  PROFILE_STORY_MAX_LENGTH,
  PROFILE_TAG_MAX_LENGTH,
  type ProfileEntrySource,
} from "@friends-eye/shared";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { fetchGroup, fetchMe, renameGroup } from "../api/account.js";
import { fetchDiscussion, findTimelineItem, newClientId } from "../api/chat.js";
import type { ApiFailure, ApiResult } from "../api/client.js";
import { isTransient } from "../api/pageCache.js";
import { fetchPrivacy, leaveGroup, privacyFailureText, setBlocked } from "../api/privacy.js";
import {
  entryFailureText,
  fetchEntryRecipients,
  fetchMemberProfile,
  fetchMyProfile,
  sendEntry,
} from "../api/profile.js";
import { fetchCodewords } from "../api/reactions.js";
import { reviseLoaded, useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { draftKeys, useDraft, writeDraft } from "../state/drafts.js";
import {
  Avatar,
  Button,
  ButtonLink,
  Chip,
  Empty,
  ErrorText,
  FailableAction,
  Field,
  Quote,
  Skeleton,
  useToast,
} from "../ui/atoms.js";
import { Icon } from "../ui/Icon.js";
import { List, RadioRow, Row, RowAction } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { ConfirmSheet, MenuSheet } from "../ui/Sheet.js";
import { PhotoPost } from "./chatParts.js";
import {
  type ContributeSource,
  contributeSearch,
  contributeSourceKey,
  parseContributeSource,
} from "./contributeSource.js";
import { MissingPage, UnavailablePage } from "./parts.js";
import { type GroupSwitchField, GroupSwitchRow } from "./privacyParts.js";
import { ProfileHead, VisitorView } from "./profileParts.js";
import { reportPath } from "./reportTarget.js";

const NO_GROUP = "没有这个群";
const NO_MEMBER = "没有这个成员";

/** 群设置里按群设的开关，点了就保存（所有者 FEY-C-24#63：按群设，不在“设置”页逐个列群）。 */
const GROUP_SWITCHES: readonly { field: GroupSwitchField; title: string }[] = [
  { field: "entriesOpen", title: "让本群朋友把话送到我主页" },
  { field: "newMembersSeeEarlier", title: "新成员能看到我入群前的主页条目" },
];

/**
 * I4 群设置：群名（FEY-C-88）、暗号、成员、拉好友进群、邀请朋友、本群的两个开关（点了就保存）、举报这个群、退群（确认后提交）。
 * “拉好友进群”给已注册的人，“邀请朋友”给没注册的人，两行挨着放（FEY-C-30 L1）。
 */
export function GroupSettingsPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [codewords] = useLoad(() => fetchCodewords(groupId), `codewords:${groupId}`);
  const [privacy, reloadPrivacy] = useLoad(fetchPrivacy, `privacy/${groupId}`);
  const [leaving, setLeaving] = useState(false);
  if (group.state === "error")
    return <UnavailablePage title="群设置" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading")
    return (
      <Page title="群设置">
        <Skeleton leading="none" lines={1} rows={4} />
      </Page>
    );
  const setting = privacy.state === "ok" ? privacy.data.groups.find((item) => item.group.id === groupId) : undefined;
  return (
    <Page title={group.data.name} subtitle="群设置">
      <List>
        <Row title="群名" trailing={group.data.name} truncateTrailing to={pathTo("groupName", { groupId })} />
      </List>
      <List>
        <Row
          title="本群暗号"
          trailing={codewords.state === "ok" ? String(codewords.data.codewords.length) : undefined}
          to={pathTo("groupCodes", { groupId })}
        />
        <Row title="成员" trailing={group.data.members.length} to={pathTo("groupMembers", { groupId })} />
        <Row title="拉好友进群" to={pathTo("groupPull", { groupId })} />
        <Row title="邀请朋友" to={pathTo("groupInvite", { groupId })} />
      </List>
      {setting ? (
        <List>
          {GROUP_SWITCHES.map(({ field, title }) => (
            <GroupSwitchRow
              key={`${groupId}:${field}:${setting[field]}`}
              groupId={groupId}
              field={field}
              title={title}
              value={setting[field]}
            />
          ))}
        </List>
      ) : privacy.state === "error" ? (
        <List>
          {GROUP_SWITCHES.map(({ field, title }) => (
            <Row
              key={field}
              title={title}
              detail={<ErrorText>{privacy.failure.error.error === "network" ? "网络连不上" : "没有读到"}</ErrorText>}
              trailing={<RowAction onClick={reloadPrivacy}>重试</RowAction>}
            />
          ))}
        </List>
      ) : null}
      <List>
        <Row title="举报" tone="danger" to={reportPath(groupId, { kind: "group" })} />
        <Row title="退出群" tone="danger" onClick={() => setLeaving(true)} />
      </List>
      {leaving ? <LeaveSheet groupId={groupId} name={group.data.name} onClose={() => setLeaving(false)} /> : null}
    </Page>
  );
}

/**
 * 群设置 › 群名（FEY-C-88，没有交互稿）：本群任何成员都能改，规则同建群（最多 GROUP_NAME_MAX_LENGTH 个字，去掉首尾空白）。
 * 点保存才提交，成功回到群设置；没保存就离开直接丢掉，不问。空名字、超长在输入框下面说原因；
 * 保存失败弹出带“重试”的出错条，输入留着。改成功后群聊页标题、群聊列表跟着变，群里多一条“某某把群名改成了……”。
 */
export function GroupNamePage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  if (group.state === "error")
    return <UnavailablePage title="群名" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading")
    return (
      <Page title="群名">
        <Skeleton leading="none" lines={1} rows={1} />
      </Page>
    );
  // 后台重读到别人刚改的名字时不换掉正在输入的。
  return <GroupNameForm key={groupId} groupId={groupId} current={group.data.name} />;
}

/** 本机先查一遍和后端一样的规则（按字符计长度），说得出原因；其余以后端为准。 */
function groupNameProblem(name: string): string | null {
  const length = [...name.normalize("NFC")].length;
  if (length === 0) return "群名不能为空";
  if (length > GROUP_NAME_MAX_LENGTH) return `群名最多 ${GROUP_NAME_MAX_LENGTH} 个字`;
  return null;
}

function renameFailureText(failure: ApiFailure): string {
  switch (failure.error.error) {
    case "network":
      return "网络连不上，没保存";
    case "forbidden":
      return "你已经不在这个群里，改不了群名";
    case "invalid_input":
      return failure.error.message;
    default:
      return "没保存成功";
  }
}

function GroupNameForm({ groupId, current }: { groupId: string; current: string }) {
  const { back } = useRouter();
  const [name, setName] = useState(current);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, showToast] = useToast();
  const changed = name.trim() !== current;
  // 出错条上的“重试”按点重试时输入框里的字提交。
  const latest = useRef({ name, current, busy });
  // 保存途中已经离开这一页（返回、右滑）：回来的结果不再带着跳页。
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  latest.current = { name, current, busy };

  const save = async () => {
    const value = latest.current.name.trim();
    if (latest.current.busy || value === latest.current.current) return;
    const local = groupNameProblem(value);
    if (local) {
      setProblem(local);
      return;
    }
    setBusy(true);
    const result = await renameGroup(groupId, value);
    setBusy(false);
    if (!result.ok) {
      if (!mounted.current) return;
      // 连不上、服务器出错时可以重试；名字不对、不在群里了重试也没用，只说原因。
      const retryable = isTransient(result);
      showToast({
        text: renameFailureText(result),
        tone: "error",
        onRetry: retryable ? () => void save() : undefined,
      });
      return;
    }
    const renamed = result.data;
    // 返回群设置、群聊页、群聊列表时直接显示新名字（各页照常在后台重读）。
    reviseLoaded<GroupDetail>(groupId, () => renamed);
    for (const key of ["groups", "preview/groups"])
      reviseLoaded<MyGroupsResponse>(key, (data) => ({
        groups: data.groups.map((item) => (item.id === groupId ? { id: item.id, name: renamed.name } : item)),
      }));
    if (mounted.current) back(pathTo("groupSettings", { groupId }));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save();
  };

  return (
    <Page title="群名">
      {toast}
      <form className="form" onSubmit={submit} noValidate>
        <Field
          label="群名"
          hideLabel
          name="groupName"
          value={name}
          onChange={(next) => {
            setName(next);
            setProblem(null);
          }}
          placeholder="给群起个名字"
          autoComplete="off"
          error={problem}
        />
        <div className="actions">
          <Button type="submit" disabled={!changed} busy={busy}>
            {busy ? "正在保存" : "保存"}
          </Button>
        </div>
      </form>
    </Page>
  );
}

/**
 * 退群确认（交互稿 v2 I4）：确认后提交，成功回到群聊列表；失败在“退出”上方原位提示。
 * 自己主页上来自这个群的条目会一起下架（重新入群也不恢复），有的话写明几条。
 */
function LeaveSheet({ groupId, name, onClose }: { groupId: string; name: string; onClose: () => void }) {
  const { navigate } = useRouter();
  const [profile] = useLoad(fetchMyProfile, `leave/${groupId}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = profile.state === "ok" ? profile.data.entries.filter((entry) => entry.group.id === groupId).length : 0;
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await leaveGroup(groupId);
    setBusy(false);
    if (result.ok) navigate(pathTo("chats"), { replace: true });
    else setError(privacyFailureText(result, "退出"));
  };
  return (
    <ConfirmSheet
      title={`退出 ${name}？`}
      detail={count ? `你主页上来自 ${name} 的 ${count} 条会一起下架。` : null}
      confirm="退出"
      busyText="正在退出"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    />
  );
}

/** 群成员，点进同群访客视图（H3）；自己那行进可见范围预览。 */
export function GroupMembersPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [me] = useLoad(fetchMe, "me");
  if (group.state === "error")
    return <UnavailablePage title="成员" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading")
    return (
      <Page title="成员">
        <Skeleton leading="avatar-s" lines={1} rows={5} />
      </Page>
    );
  const meId = me.state === "ok" ? me.data.id : null;
  return (
    <Page title="成员" subtitle={group.data.name}>
      <List>
        {group.data.members.map((member) => (
          <Row
            key={member.id}
            leading={<Avatar name={member.nickname} id={member.id} me={member.id === meId} size="s" />}
            title={member.id === meId ? `${member.nickname}（我）` : member.nickname}
            to={pathTo("memberProfile", { groupId, memberId: member.id })}
          />
        ))}
      </List>
    </Page>
  );
}

/**
 * H3 同群访客视图：标题注明是哪个群的视角；只有这个群里、本人已收下没隐藏的条目，每条 ⋯ 可以举报；
 * 可以写一句给 TA；右上 ⋯ 屏蔽（确认后提交）或举报这个人。屏蔽以后互相看不到主页，取消屏蔽恢复。
 * 没有待收、已隐藏、“全部”、设置这些本人才有的入口。
 */
export function MemberProfilePage() {
  const groupId = useParam("groupId") ?? "";
  const memberId = useParam("memberId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [me] = useLoad(fetchMe, "me");
  const [privacy] = useLoad(fetchPrivacy, `privacy/member/${memberId}`);
  // 本页刚屏蔽、刚取消屏蔽的，先按办成的样子显示；以服务器为准，下次进来重读。
  const [blockedNow, setBlockedNow] = useState<boolean | null>(null);
  const [sheet, setSheet] = useState<"menu" | "block" | null>(null);
  if (group.state === "error")
    return <UnavailablePage title="成员" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading")
    return (
      <Page title="成员">
        <Skeleton variant="cards" rows={2} />
      </Page>
    );
  const member = group.data.members.find((candidate) => candidate.id === memberId);
  if (!member)
    return (
      <MissingPage title="成员" subtitle={group.data.name}>
        {NO_MEMBER}
      </MissingPage>
    );
  const self = me.state === "ok" && me.data.id === member.id;
  const blocked =
    blockedNow ?? (privacy.state === "ok" && privacy.data.blocked.some((person) => person.id === member.id));
  return (
    <Page
      title={member.nickname}
      subtitle={group.data.name}
      actions={
        self || me.state !== "ok" ? undefined : (
          <NavAction icon="more" label="屏蔽或举报" onClick={() => setSheet("menu")} />
        )
      }
    >
      <ProfileHead name={member.nickname} id={member.id} />
      {blocked ? (
        <Empty icon="me">已屏蔽</Empty>
      ) : (
        <>
          {self || me.state !== "ok" ? null : (
            <ButtonLink to={pathTo("contributeTo", { groupId, memberId: member.id })} variant="secondary">
              写一句给 {member.nickname}
            </ButtonLink>
          )}
          <VisitorView groupId={groupId} userId={member.id} reportable={!self} />
        </>
      )}
      {sheet === "menu" ? (
        <MemberMenuSheet
          member={member}
          groupId={groupId}
          blocked={blocked}
          onBlock={() => setSheet("block")}
          onUnblocked={() => {
            setBlockedNow(false);
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {sheet === "block" ? (
        <BlockSheet
          member={member}
          onBlocked={() => {
            setBlockedNow(true);
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </Page>
  );
}

/** 成员主页右上 ⋯：屏蔽（下一步确认）或取消屏蔽（点了就生效）、举报这个人。 */
function MemberMenuSheet({
  member,
  groupId,
  blocked,
  onBlock,
  onUnblocked,
  onClose,
}: {
  member: AuthorRef;
  groupId: string;
  blocked: boolean;
  onBlock: () => void;
  onUnblocked: () => void;
  onClose: () => void;
}) {
  const { navigate } = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unblock = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await setBlocked(member.id, false);
    setBusy(false);
    if (result.ok) onUnblocked();
    else setError(privacyFailureText(result, "取消屏蔽"));
  };
  return (
    <MenuSheet
      label="屏蔽或举报"
      busy={busy}
      error={error}
      onClose={onClose}
      items={[
        blocked
          ? { key: "unblock", label: `取消屏蔽 ${member.nickname}`, onClick: () => void unblock() }
          : { key: "block", label: `屏蔽 ${member.nickname}`, onClick: onBlock },
        {
          key: "report",
          label: `举报 ${member.nickname}`,
          tone: "danger",
          onClick: () => navigate(reportPath(groupId, { kind: "member", id: member.id })),
        },
      ]}
    />
  );
}

/** 屏蔽确认：确认后提交；失败在“屏蔽”上方原位提示。 */
function BlockSheet({ member, onBlocked, onClose }: { member: AuthorRef; onBlocked: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await setBlocked(member.id, true);
    setBusy(false);
    if (result.ok) onBlocked();
    else setError(privacyFailureText(result, "屏蔽"));
  };
  return (
    <ConfirmSheet
      title={`屏蔽 ${member.nickname}？`}
      confirm="屏蔽"
      busyText="正在屏蔽"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    />
  );
}

function useContributeSource(): ContributeSource | null {
  const { location } = useRouter();
  return parseContributeSource(location.search);
}

/** F2 选朋友：只列同群的人，自己不在里面；没开放投稿的置灰写明，不能选。选好后进 F3（替换这一步，送出后返回原处）。 */
export function ContributePage() {
  const groupId = useParam("groupId") ?? "";
  const source = useContributeSource();
  const { navigate } = useRouter();
  const [group, reloadGroup] = useLoad(() => fetchGroup(groupId), groupId);
  const [recipients, reloadRecipients] = useLoad(() => fetchEntryRecipients(groupId), `recipients/${groupId}`);
  const [picked, setPicked] = useState<string | null>(null);
  if (group.state === "error")
    return <UnavailablePage title="写进谁的主页" failure={group.failure} retry={reloadGroup} missing={NO_GROUP} />;
  if (recipients.state === "error")
    return (
      <UnavailablePage title="写进谁的主页" failure={recipients.failure} retry={reloadRecipients} missing={NO_GROUP} />
    );
  if (group.state === "loading" || recipients.state === "loading")
    return (
      <Page title="写进谁的主页">
        <Skeleton leading="avatar-s" lines={1} rows={5} />
      </Page>
    );
  const { members } = recipients.data;
  const next = () => {
    if (!picked) return;
    navigate(`${pathTo("contributeTo", { groupId, memberId: picked })}${contributeSearch(source)}`, { replace: true });
  };
  return (
    <Page title="写进谁的主页" subtitle={group.data.name}>
      {members.length ? (
        <List label="同群的朋友">
          {members.map(({ user, open }) => (
            <RadioRow
              key={user.id}
              name="recipient"
              leading={<Avatar name={user.nickname} id={user.id} size="s" />}
              title={user.nickname}
              detail={open ? undefined : "没开放"}
              checked={picked === user.id}
              disabled={!open}
              onChange={() => setPicked(user.id)}
            />
          ))}
        </List>
      ) : (
        <Empty icon="me">群里没有别人</Empty>
      )}
      <div className="actions">
        <Button disabled={!picked} onClick={next}>
          下一步
        </Button>
      </div>
    </Page>
  );
}

/** F3 写给某人：从照片讨论进来时原话锁定只读；从主页“写一句”进来时直接写。 */
export function ContributeToPage() {
  const groupId = useParam("groupId") ?? "";
  const memberId = useParam("memberId") ?? "";
  const source = useContributeSource();
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [me] = useLoad(fetchMe, "me");
  if (group.state === "error")
    return <UnavailablePage title="写进谁的主页" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading" || me.state === "loading") return <Page title="写进谁的主页">{null}</Page>;
  if (me.state === "error")
    return <UnavailablePage title="写进谁的主页" failure={me.failure} retry={reload} missing={NO_GROUP} />;
  const member = group.data.members.find((candidate) => candidate.id === memberId && candidate.id !== me.data.id);
  if (!member)
    return (
      <MissingPage title="写进谁的主页" subtitle={group.data.name}>
        {NO_MEMBER}
      </MissingPage>
    );
  const target = { groupId, groupName: group.data.name, recipient: member, me: me.data };
  return source ? <SourcedForm target={target} source={source} /> : <ContributeForm target={target} source={null} />;
}

interface ContributeTarget {
  groupId: string;
  groupName: string;
  recipient: AuthorRef;
  me: AuthorRef;
}

/** 原内容要从照片讨论或群时间线里找：必须是自己在这个群发的、没撤回的。 */
function SourcedForm({ target, source }: { target: ContributeTarget; source: ContributeSource }) {
  const [original, reload] = useLoad(
    () => findSource(target.groupId, source, target.me.id),
    `source/${target.groupId}/${contributeSourceKey(source)}`,
  );
  const title = `写给 ${target.recipient.nickname}`;
  if (original.state === "error")
    return <UnavailablePage title={title} failure={original.failure} retry={reload} missing="没有这条内容" />;
  if (original.state === "loading") return <Page title={title}>{null}</Page>;
  if (!original.data)
    return (
      <MissingPage title={title} subtitle={target.groupName}>
        没有这条内容
      </MissingPage>
    );
  return <ContributeForm target={target} source={source} original={original.data} />;
}

async function findSource(
  groupId: string,
  source: ContributeSource,
  meId: string,
): Promise<ApiResult<Original | null>> {
  if (source.kind !== "message") {
    const discussion = await fetchDiscussion(groupId, source.photoId);
    return discussion.ok ? { ok: true, data: findOriginal(discussion.data, source, meId) } : discussion;
  }
  const found = await findTimelineItem(groupId, source.messageId);
  if (!found.ok) return found;
  const item = found.data;
  const mine = item?.kind === "text" && item.author.id === meId;
  return {
    ok: true,
    data:
      mine && item.kind === "text"
        ? { text: item.text, photo: null, kind: "message", label: "消息", leftOut: [] }
        : null,
  };
}

interface Original {
  /** 只带入的那条：消息、评论或回复的文字，照片和配文。 */
  text: string | null;
  photo: PhotoFeedItem | null;
  kind: "message" | "comment" | "photo";
  /** 锁定说明里写的出处：“你在 深夜食堂 的评论 · 不可改”。 */
  label: "消息" | "评论" | "回复" | "照片";
  /** 所在讨论里别人的内容：照片原图、回复，都不会带上（只在有时才列出，交互稿 v2 F3 注 2）。 */
  leftOut: string[];
}

function findOriginal(
  data: PhotoDiscussionResponse,
  source: Exclude<ContributeSource, { kind: "message" }>,
  meId: string,
): Original | null {
  const { photo } = data;
  if (source.kind === "photo") {
    if (photo.author.id !== meId) return null;
    const others = new Set(
      data.threads.flatMap((thread) => [thread, ...thread.replies]).filter((comment) => comment.author.id !== meId),
    );
    return { text: photo.caption, photo, kind: "photo", label: "照片", leftOut: others.size ? ["照片下的评论"] : [] };
  }
  for (const thread of data.threads) {
    const all = [thread, ...thread.replies];
    const comment = all.find((candidate) => candidate.id === source.commentId);
    if (!comment) continue;
    if (comment.author.id !== meId || comment.withdrawn) return null;
    const leftOut: string[] = [];
    if (photo.author.id !== meId) leftOut.push(`${photo.author.nickname}的原照`);
    const repliers = new Set(
      all.filter((other) => other.author.id !== meId && !other.withdrawn).map((other) => other.author.nickname),
    );
    // 自己的是直接评论时，别人的都是回复；自己的是回复时，别人的里还有那条评论。
    const label = thread.id === comment.id ? "回复" : "评论";
    for (const name of repliers) leftOut.push(`${name}的${label}`);
    return {
      text: comment.text,
      photo: null,
      kind: "comment",
      label: thread.id === comment.id ? "评论" : "回复",
      leftOut,
    };
  }
  return null;
}

function sourceRef(source: ContributeSource): ProfileEntrySource {
  switch (source.kind) {
    case "message":
      return { kind: "message", id: source.messageId };
    case "comment":
      return { kind: "comment", id: source.commentId };
    case "photo":
      return { kind: "photo", id: source.photoId };
  }
}

interface EntryDraft {
  text: string;
  tag: string;
  /** 第一次点“送出”时生成；失败重试带同一个，后端不会重复送出。 */
  clientId: string | null;
}

const EMPTY_ENTRY: EntryDraft = { text: "", tag: "", clientId: null };
const isEmptyEntry = (draft: EntryDraft) => draft.text.trim() === "" && draft.tag.trim() === "";

/** 原话锁定只读的说明（交互稿 v2 F3）：“🔒 你在 深夜食堂 的评论 · 不可改”。 */
const lockNote = (groupName: string, label: Original["label"]) => `🔒 你在 ${groupName} 的${label} · 不可改`;

/**
 * 对方主页上已有的标签（这个群里自己看得到的），F3 配标签时做成胶囊直接选。
 * 还在读时为 null；读不到就是空的，只有“＋ 新标签”。
 */
function useExistingTags(groupId: string, userId: string): string[] | null {
  const [profile] = useLoad(() => fetchMemberProfile(groupId, userId), `tags/${groupId}/${userId}`);
  if (profile.state === "loading") return null;
  if (profile.state === "error") return [];
  return [...new Set(profile.data.entries.flatMap((entry) => (entry.tag ? [entry.tag] : [])))];
}

/**
 * F3 确认要送的内容：原话锁定只读（或直接写一句）、配一个标签（可选：已有标签胶囊或“＋ 新标签”）、
 * “收下前只有你们两人能看到”。
 * 点了就提交；失败在按钮旁原位提示，内容不丢，可重试；写了一半离开保留草稿（只存在本机）。
 */
function ContributeForm({
  target,
  source,
  original,
}: {
  target: ContributeTarget;
  source: ContributeSource | null;
  original?: Original;
}) {
  const { back } = useRouter();
  const sourceKey = source ? contributeSourceKey(source) : "story";
  const [draft, setDraft] = useDraft<EntryDraft>(
    draftKeys.entry(target.groupId, target.recipient.id, sourceKey),
    EMPTY_ENTRY,
    isEmptyEntry,
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const existingTags = useExistingTags(target.groupId, target.recipient.id);
  const [adding, setAdding] = useState(false);
  const name = target.recipient.nickname;
  const ready = source !== null || draft.text.trim() !== "";
  // 草稿里的标签不是已有标签时，是上次写到一半的新标签：输入框展开着。
  // 标签还没读回来时先不判定，免得已有标签的草稿让输入框闪一下。
  const customTag = existingTags !== null && draft.tag !== "" && !existingTags.includes(draft.tag);
  const writingTag = adding || customTag;
  const pickTag = (tag: string) => {
    setAdding(false);
    setDraft({ ...draft, tag: draft.tag === tag ? "" : tag });
  };
  const toggleNewTag = () => {
    // 标签还在读时不知道草稿里的是不是新标签，先不动，免得把写到一半的新标签清掉。
    if (existingTags === null) return;
    setAdding(!writingTag);
    setDraft({ ...draft, tag: "" });
  };

  const send = async () => {
    if (!ready || sending) return;
    const clientId = draft.clientId ?? newClientId();
    setDraft({ ...draft, clientId });
    setSending(true);
    setError(null);
    const tag = draft.tag.trim() || undefined;
    const body = source
      ? { source: sourceRef(source), clientId, ...(tag ? { tag } : {}) }
      : { text: draft.text.trim(), clientId, ...(tag ? { tag } : {}) };
    const result = await sendEntry(target.groupId, target.recipient.id, body);
    setSending(false);
    if (!result.ok) {
      setError(entryFailureText(result, "送出"));
      return;
    }
    writeDraft(draftKeys.entry(target.groupId, target.recipient.id, sourceKey), null);
    const fallback = !source
      ? pathTo("memberProfile", { groupId: target.groupId, memberId: target.recipient.id })
      : source.kind === "message"
        ? pathTo("group", { groupId: target.groupId })
        : pathTo("photo", { groupId: target.groupId, photoId: source.photoId });
    back(fallback);
  };

  return (
    <Page title={`写给 ${name}`} subtitle={target.groupName}>
      {original ? (
        <Section title="你的原话">
          {original.photo ? (
            <>
              <PhotoPost photo={original.photo} linked={false} mine gestures={false} />
              <p className="muted">{lockNote(target.groupName, original.label)}</p>
            </>
          ) : (
            <Quote note={lockNote(target.groupName, original.label)}>“{original.text}”</Quote>
          )}
          {original.leftOut.length ? <p className="muted">不会带上：{original.leftOut.join(" · ")}</p> : null}
        </Section>
      ) : (
        <Field
          label="写一句"
          multiline
          value={draft.text}
          onChange={(text) => setDraft({ ...draft, text })}
          maxLength={PROFILE_STORY_MAX_LENGTH}
        />
      )}
      <Section title="配一个标签（可选）">
        <div className="chips">
          {(existingTags ?? []).map((tag) => (
            <Chip key={tag} selected={draft.tag === tag} onClick={() => pickTag(tag)}>
              {tag}
            </Chip>
          ))}
          <Chip selected={writingTag} onClick={toggleNewTag}>
            ＋ 新标签
          </Chip>
        </div>
        {writingTag ? (
          <Field
            label="新标签"
            hideLabel
            value={draft.tag}
            onChange={(tag) => setDraft({ ...draft, tag })}
            maxLength={PROFILE_TAG_MAX_LENGTH}
          />
        ) : null}
      </Section>
      <p className="scope">
        <Icon name="eye" />
        {name} 收下前，只有你们两人能看到
      </p>
      <div className="actions">
        <FailableAction error={error}>
          <Button disabled={!ready || sending} onClick={() => void send()}>
            {sending ? "正在送出" : `送给 ${name}`}
          </Button>
        </FailableAction>
      </div>
    </Page>
  );
}
