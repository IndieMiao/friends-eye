import {
  ACCOUNT_DEFAULTS,
  type CreateInviteResponse,
  GROUP_NAME_MAX_LENGTH,
  type GroupDetail,
  IMPRESSION_MAX_LENGTH,
  type InviteSummary,
  NICKNAME_MAX_LENGTH,
} from "@friends-eye/shared";
import { type FormEvent, useState } from "react";
import { createGroup, createInvite, fetchGroup, fetchMe, listInvites, revokeInvite } from "../api/account.js";
import type { ApiFailure } from "../api/client.js";
import { type Loaded, useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { Avatar, Button, ButtonLink, Chip, Empty, ErrorText, Field } from "../ui/atoms.js";
import { useCopy } from "../ui/copy.js";
import { List, Row, RowAction } from "../ui/List.js";
import { Section } from "../ui/Section.js";
import { inviteStatusText } from "./inviteText.js";
import { InviteHead } from "./parts.js";
import { RecoveryCodeStep } from "./recovery.js";

function failureText(failure: ApiFailure): string {
  return failure.error.error === "network" ? "网络连不上，请重试" : failure.error.message;
}

/** 读不到群时（没登录、不是成员、网络）的整页提示。 */
function GroupUnavailable({ title, failure, retry }: { title: string; failure: ApiFailure; retry: () => void }) {
  const network = failure.error.error === "network";
  const text = network ? "网络连不上" : failure.status === 401 ? "没有登录" : "没有这个群";
  return (
    <Page title={title}>
      <Empty>{text}</Empty>
      {network ? (
        <div className="actions">
          <Button variant="secondary" onClick={retry}>
            重试
          </Button>
        </div>
      ) : null}
    </Page>
  );
}

/** A1 建群：种子用户凭建群码建群、取群名；第一次用时同时设昵称，建好后保存恢复码再去邀请。 */
export function GroupNewPage() {
  const { navigate } = useRouter();
  const [me] = useLoad(fetchMe, "me");
  const [groupCode, setGroupCode] = useState("");
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ groupId: string; recoveryCode: string } | null>(null);
  const needsNickname = me.state === "error";
  const ready =
    me.state !== "loading" &&
    groupCode.trim() !== "" &&
    name.trim() !== "" &&
    (!needsNickname || nickname.trim() !== "");

  const goInvite = (groupId: string) => navigate(pathTo("groupInvite", { groupId }), { replace: true });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    const result = await createGroup(
      needsNickname ? { groupCode, name: name.trim(), nickname: nickname.trim() } : { groupCode, name: name.trim() },
    );
    setSending(false);
    if (!result.ok) {
      setError(failureText(result));
      return;
    }
    const { group, recoveryCode } = result.data;
    if (recoveryCode) setCreated({ groupId: group.id, recoveryCode });
    else goInvite(group.id);
  };

  if (created) return <RecoveryCodeStep code={created.recoveryCode} onDone={() => goInvite(created.groupId)} />;

  return (
    <Page title="新建群">
      <form className="form" onSubmit={submit} noValidate>
        <Field
          label="建群码"
          name="groupCode"
          value={groupCode}
          onChange={setGroupCode}
          placeholder="输入建群码"
          autoComplete="off"
          autoCapitalize="characters"
        />
        <Field
          label="群名"
          name="groupName"
          value={name}
          onChange={setName}
          placeholder="给群起个名字"
          maxLength={GROUP_NAME_MAX_LENGTH}
          autoComplete="off"
        />
        {needsNickname ? (
          <Field
            label="昵称"
            name="nickname"
            value={nickname}
            onChange={setNickname}
            placeholder="朋友怎么叫你"
            maxLength={NICKNAME_MAX_LENGTH}
            autoComplete="nickname"
          />
        ) : null}
        <div className="actions">
          <Button type="submit" disabled={!ready || sending}>
            {sending ? "正在建群" : "建好了，去邀请"}
          </Button>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </div>
      </form>
    </Page>
  );
}

/** 写印象时可切换的三个提示问题（构想 v0.1 第 05 节）。 */
const PROMPTS = [
  { label: "如果给 TA 安排个群职位？", question: "如果给 TA 在群里安排一个职位，你会选什么？" },
  { label: "哪张照片最像 TA？", question: "你手机里哪张照片，最能说明 TA 是什么样的人？" },
  { label: "哪次 TA 一直记得？", question: "哪次你以为 TA 忘了，结果 TA 一直记得？" },
] as const;

function useGroupDetail(groupId: string): [Loaded<GroupDetail>, () => void] {
  return useLoad(() => fetchGroup(groupId), groupId);
}

/** A2 邀请朋友：可以先写一句印象，生成一次性链接和内测码。 */
export function GroupInvitePage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useGroupDetail(groupId);
  const [impression, setImpression] = useState("");
  const [prompt, setPrompt] = useState(0);
  const [sending, setSending] = useState<"with" | "without" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreateInviteResponse | null>(null);

  if (group.state === "loading") return <Page title="邀请朋友">{null}</Page>;
  if (group.state === "error") return <GroupUnavailable title="邀请朋友" failure={group.failure} retry={reload} />;
  const title = `邀请到 ${group.data.name}`;
  if (created) return <InviteCreated title={title} groupId={groupId} created={created} />;

  const generate = async (withImpression: boolean) => {
    if (sending) return;
    setSending(withImpression ? "with" : "without");
    setError(null);
    const text = impression.trim();
    const result = await createInvite(groupId, withImpression && text ? { impression: text } : {});
    setSending(null);
    if (result.ok) setCreated(result.data);
    else setError(failureText(result));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void generate(true);
  };

  return (
    <Page title={title}>
      <form className="form" onSubmit={submit} noValidate>
        <Section>
          <Field
            label="给 TA 写第一句印象（可选）"
            name="impression"
            value={impression}
            onChange={setImpression}
            placeholder={PROMPTS[prompt]?.question}
            maxLength={IMPRESSION_MAX_LENGTH}
            multiline
          />
          <div className="chips">
            {PROMPTS.map((item, index) => (
              <Chip key={item.label} selected={index === prompt} onClick={() => setPrompt(index)}>
                {item.label}
              </Chip>
            ))}
          </div>
        </Section>
        <Section title="邀请链接">
          <List>
            <Row title="可用次数" trailing={`${ACCOUNT_DEFAULTS.inviteMaxUses} 次`} />
            <Row title="有效期" trailing={`${ACCOUNT_DEFAULTS.inviteTtlDays} 天`} />
          </List>
        </Section>
        <div className="actions">
          <Button type="submit" disabled={sending !== null}>
            {sending === "with" ? "正在生成" : "生成邀请链接"}
          </Button>
          <Button variant="secondary" disabled={sending !== null} onClick={() => void generate(false)}>
            {sending === "without" ? "正在生成" : "不写了，直接邀请"}
          </Button>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </div>
      </form>
      <List>
        <Row title="已发出的邀请" to={pathTo("groupInvites", { groupId })} />
      </List>
    </Page>
  );
}

/** 生成后的链接和内测码：只在这一次显示，可以分别复制，也可以一起分享。 */
function InviteCreated({ title, groupId, created }: { title: string; groupId: string; created: CreateInviteResponse }) {
  const url = `${window.location.origin}${created.linkPath}`;
  const message = `${url}\n内测码 ${created.code}`;
  const [linkCopy, copyLink] = useCopy();
  const [codeCopy, copyCode] = useCopy();
  const [allCopy, copyAll] = useCopy();
  const canShare = typeof navigator.share === "function";
  const share = async () => {
    try {
      await navigator.share({ text: message });
    } catch {
      // 取消分享不算出错。
    }
  };
  const failed = [linkCopy, codeCopy, allCopy].includes("failed");
  return (
    <Page title={title}>
      <List>
        <Row
          title="邀请链接"
          detail={url}
          trailing={<RowAction onClick={() => copyLink(url)}>{linkCopy === "copied" ? "已复制" : "复制"}</RowAction>}
        />
        <Row
          title="内测码"
          detail={created.code}
          trailing={
            <RowAction onClick={() => copyCode(created.code)}>{codeCopy === "copied" ? "已复制" : "复制"}</RowAction>
          }
        />
      </List>
      <div className="actions">
        {canShare ? (
          <Button onClick={() => void share()}>分享邀请</Button>
        ) : (
          <Button onClick={() => copyAll(message)}>{allCopy === "copied" ? "已复制" : "复制链接和内测码"}</Button>
        )}
        <ButtonLink to={pathTo("groupInvites", { groupId })} variant="secondary">
          已发出的邀请
        </ButtonLink>
        {failed ? <ErrorText>没复制上，请长按选中后复制</ErrorText> : null}
      </div>
    </Page>
  );
}

/** A3 已发出的邀请：外部只露邀请人和群名；还有效的可以撤销。 */
export function GroupInvitesPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reloadGroup] = useGroupDetail(groupId);
  const [me] = useLoad(fetchMe, "me");
  const [list, reloadList] = useLoad(() => listInvites(groupId), groupId);
  // 撤销后用服务器返回的那条替换列表里的旧状态。
  const [updated, setUpdated] = useState<Readonly<Record<string, InviteSummary>>>({});
  const [now] = useState(() => new Date());

  if (group.state === "loading" || list.state === "loading") return <Page title="邀请">{null}</Page>;
  if (group.state === "error") return <GroupUnavailable title="邀请" failure={group.failure} retry={reloadGroup} />;
  if (list.state === "error") return <GroupUnavailable title="邀请" failure={list.failure} retry={reloadList} />;

  const invites = list.data.invites.map((invite) => updated[invite.id] ?? invite);
  const replace = (next: InviteSummary) => setUpdated((current) => ({ ...current, [next.id]: next }));

  return (
    <Page title="邀请" subtitle={group.data.name}>
      {me.state === "ok" ? (
        <Section title="外部看到的样子">
          <InviteHead inviter={me.data.nickname} groupName={group.data.name} framed />
        </Section>
      ) : null}
      <Section title="我发出的">
        {invites.length ? (
          <List>
            {invites.map((invite) => (
              <InviteRow key={invite.id} groupId={groupId} invite={invite} now={now} onChange={replace} />
            ))}
          </List>
        ) : (
          <Empty>没有发出的邀请</Empty>
        )}
      </Section>
    </Page>
  );
}

function InviteRow({
  groupId,
  invite,
  now,
  onChange,
}: {
  groupId: string;
  invite: InviteSummary;
  now: Date;
  onChange: (invite: InviteSummary) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const revoke = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await revokeInvite(groupId, invite.id);
    setPending(false);
    if (result.ok) onChange(result.data);
    else setError(result.error.error === "network" ? "没撤销，网络连不上" : `没撤销，${result.error.message}`);
  };
  return (
    <Row
      leading={<Avatar name="?" size="s" />}
      title={invite.impression ? `“${invite.impression}”` : "直接邀请"}
      detail={error ? <ErrorText>{error}</ErrorText> : inviteStatusText(invite, now)}
      trailing={
        invite.status === "active" ? (
          <RowAction tone="danger" disabled={pending} onClick={() => void revoke()}>
            {error ? "重试" : "撤销"}
          </RowAction>
        ) : undefined
      }
    />
  );
}
