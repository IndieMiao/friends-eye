import {
  type AuthorRef,
  type PhotoDiscussionResponse,
  type PhotoFeedItem,
  PROFILE_STORY_MAX_LENGTH,
  PROFILE_TAG_MAX_LENGTH,
} from "@friends-eye/shared";
import { useState } from "react";
import { fetchGroup, fetchMe } from "../api/account.js";
import { fetchDiscussion, newClientId } from "../api/chat.js";
import { entryFailureText, fetchEntryRecipients, fetchMemberProfile, sendEntry } from "../api/profile.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { findGroup, type Group, ME_ID, memberById, photoById, SECRET_CODES } from "../placeholder/data.js";
import { useRouter } from "../router/Router.js";
import { draftKeys, useDraft, writeDraft } from "../state/drafts.js";
import { Avatar, Button, ButtonLink, Chip, Empty, ErrorText, Field, Quote } from "../ui/atoms.js";
import { List, RadioRow, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { PhotoPost } from "./chatParts.js";
import { MissingPage, UnavailablePage } from "./parts.js";
import { ProfileHead, VisitorView } from "./profileParts.js";

const NO_GROUP = "没有这个群";
const NO_MEMBER = "没有这个成员";

/** 地址里的群；不存在时为 undefined，页面显示 NO_GROUP 空状态。 */
function useGroupParam(): Group | undefined {
  return findGroup(useParam("groupId"));
}

/** I4 群设置：暗号、成员、邀请、投稿开关、举报、退群。群名和人数读后端，其余各项由对应功能卡接上。 */
export function GroupSettingsPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  if (group.state === "error")
    return <UnavailablePage title="群设置" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading") return <Page title="群设置">{null}</Page>;
  return (
    <Page title={group.data.name} subtitle="群设置">
      <List>
        <Row title="本群暗号" trailing={SECRET_CODES.length} to={pathTo("groupCodes", { groupId })} />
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

/** 群成员，点进同群访客视图（H3）；自己那行进可见范围预览。 */
export function GroupMembersPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [me] = useLoad(fetchMe, "me");
  if (group.state === "error")
    return <UnavailablePage title="成员" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading") return <Page title="成员">{null}</Page>;
  const meId = me.state === "ok" ? me.data.id : null;
  return (
    <Page title="成员" subtitle={group.data.name}>
      <List>
        {group.data.members.map((member) => (
          <Row
            key={member.id}
            leading={<Avatar name={member.nickname} />}
            title={member.id === meId ? `${member.nickname}（我）` : member.nickname}
            to={pathTo("memberProfile", { groupId, memberId: member.id })}
          />
        ))}
      </List>
    </Page>
  );
}

/**
 * H3 同群访客视图：标题注明是哪个群的视角；只有这个群里、本人已收下没隐藏的条目；
 * 可以写一句给 TA；没有待收、已隐藏、“全部”、设置这些本人才有的入口。
 */
export function MemberProfilePage() {
  const groupId = useParam("groupId") ?? "";
  const memberId = useParam("memberId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [me] = useLoad(fetchMe, "me");
  if (group.state === "error")
    return <UnavailablePage title="成员" failure={group.failure} retry={reload} missing={NO_GROUP} />;
  if (group.state === "loading") return <Page title="成员">{null}</Page>;
  const member = group.data.members.find((candidate) => candidate.id === memberId);
  if (!member)
    return (
      <MissingPage title="成员" subtitle={group.data.name}>
        {NO_MEMBER}
      </MissingPage>
    );
  const self = me.state === "ok" && me.data.id === member.id;
  return (
    <Page
      title={member.nickname}
      subtitle={group.data.name}
      actions={
        self ? undefined : (
          <NavAction icon="more" label="屏蔽或举报" to={pathTo("report", { kind: "member", targetId: member.id })} />
        )
      }
    >
      <ProfileHead name={member.nickname} />
      {self || me.state !== "ok" ? null : (
        <ButtonLink to={pathTo("contributeTo", { groupId, memberId: member.id })} variant="secondary">
          写一句给 {member.nickname}
        </ButtonLink>
      )}
      <VisitorView groupId={groupId} userId={member.id} />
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

/** 送到主页的原内容，写在地址的查询串里：?photo=照片 是照片本身，再带 &comment=评论 是那条评论或回复。 */
export interface ContributeSource {
  photoId: string;
  commentId: string | null;
}

export function contributeSearch(source: ContributeSource | null): string {
  if (!source) return "";
  const params = new URLSearchParams({ photo: source.photoId });
  if (source.commentId) params.set("comment", source.commentId);
  return `?${params.toString()}`;
}

function useContributeSource(): ContributeSource | null {
  const { location } = useRouter();
  const params = new URLSearchParams(location.search);
  const photoId = params.get("photo");
  return photoId ? { photoId, commentId: params.get("comment") } : null;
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
  if (group.state === "loading" || recipients.state === "loading") return <Page title="写进谁的主页">{null}</Page>;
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
              leading={<Avatar name={user.nickname} />}
              title={user.nickname}
              detail={open ? undefined : "没开放投稿"}
              checked={picked === user.id}
              disabled={!open}
              onChange={() => setPicked(user.id)}
            />
          ))}
        </List>
      ) : (
        <Empty>群里没有别人</Empty>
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

/** 原内容要从照片讨论里找：必须是自己在这个群发的、没撤回的。 */
function SourcedForm({ target, source }: { target: ContributeTarget; source: ContributeSource }) {
  const [discussion, reload] = useLoad(
    () => fetchDiscussion(target.groupId, source.photoId),
    `${target.groupId}/${source.photoId}`,
  );
  const title = `写给 ${target.recipient.nickname}`;
  if (discussion.state === "error")
    return <UnavailablePage title={title} failure={discussion.failure} retry={reload} missing="没有这条内容" />;
  if (discussion.state === "loading") return <Page title={title}>{null}</Page>;
  const original = findOriginal(discussion.data, source, target.me.id);
  if (!original)
    return (
      <MissingPage title={title} subtitle={target.groupName}>
        没有这条内容
      </MissingPage>
    );
  return <ContributeForm target={target} source={source} original={original} />;
}

interface Original {
  /** 只带入的那条：评论或回复的文字、照片和配文。 */
  text: string | null;
  photo: PhotoFeedItem | null;
  kind: "comment" | "photo";
  /** 锁定说明里写的出处：“你在 深夜食堂 的评论 · 不可改”。 */
  label: "评论" | "回复" | "照片";
  /** 所在讨论里别人的内容：照片原图、回复，都不会带上（只在有时才列出，交互稿 v2 F3 注 2）。 */
  leftOut: string[];
}

function findOriginal(data: PhotoDiscussionResponse, source: ContributeSource, meId: string): Original | null {
  const { photo } = data;
  if (!source.commentId) {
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

/** 对方主页上已有的标签（这个群里自己看得到的），F3 配标签时做成胶囊直接选。读不到就只有“＋ 新标签”。 */
function useExistingTags(groupId: string, userId: string): string[] {
  const [profile] = useLoad(() => fetchMemberProfile(groupId, userId), `tags/${groupId}/${userId}`);
  if (profile.state !== "ok") return [];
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
  const sourceKey = source
    ? `${source.commentId ? `comment.${source.commentId}` : `photo.${source.photoId}`}`
    : "story";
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
  const customTag = draft.tag !== "" && !existingTags.includes(draft.tag);
  const writingTag = adding || customTag;
  const pickTag = (tag: string) => {
    setAdding(false);
    setDraft({ ...draft, tag: draft.tag === tag ? "" : tag });
  };
  const toggleNewTag = () => {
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
      ? {
          source: source.commentId
            ? { kind: "comment" as const, id: source.commentId }
            : { kind: "photo" as const, id: source.photoId },
          clientId,
          ...(tag ? { tag } : {}),
        }
      : { text: draft.text.trim(), clientId, ...(tag ? { tag } : {}) };
    const result = await sendEntry(target.groupId, target.recipient.id, body);
    setSending(false);
    if (!result.ok) {
      setError(entryFailureText(result, "送出"));
      return;
    }
    writeDraft(draftKeys.entry(target.groupId, target.recipient.id, sourceKey), null);
    const fallback = source
      ? pathTo("photo", { groupId: target.groupId, photoId: source.photoId })
      : pathTo("memberProfile", { groupId: target.groupId, memberId: target.recipient.id });
    back(fallback);
  };

  return (
    <Page title={`写给 ${name}`} subtitle={target.groupName}>
      {original ? (
        <Section title="你的原话">
          {original.photo ? (
            <>
              <PhotoPost photo={original.photo} linked={false} />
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
          {existingTags.map((tag) => (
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
      <p className="scope">🔒 {name} 收下前，只有你们两人能看到</p>
      <div className="actions">
        <Button disabled={!ready || sending} onClick={() => void send()}>
          {sending ? "正在送出" : `送给 ${name}`}
        </Button>
        {error ? <ErrorText>{error}</ErrorText> : null}
      </div>
    </Page>
  );
}
