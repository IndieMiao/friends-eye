import { type CreateInviteResponse, FRIEND_DEFAULTS } from "@friends-eye/shared";
import { type FormEvent, useEffect, useState } from "react";
import { fetchGroup, fetchMe } from "../api/account.js";
import { createContactInvites } from "../api/friends.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import {
  clearInvitePrompt,
  handOffPicks,
  hasContactPicker,
  hasInvitePrompt,
  type PickedContact,
  peekPicks,
  phoneTail,
  pickContacts,
  saveLocalInvites,
  takePicks,
} from "../state/contacts.js";
import { Avatar, Button, Chip, Field, RetryState } from "../ui/atoms.js";
import { useCopy } from "../ui/copy.js";
import { List, RadioRow, Row, RowAction } from "../ui/List.js";
import { Section } from "../ui/Section.js";
import { Sheet } from "../ui/Sheet.js";
import { postTime } from "./chatText.js";
import { inviteMessage, smsHref, ttlDays } from "./inviteText.js";
import { UnavailablePage } from "./parts.js";

const LIMIT = FRIEND_DEFAULTS.contactInviteBatchLimit;

/**
 * 开始通讯录邀请：有联系人选择器就先弹出来挑人（必须在点按里调用），挑到人再进确认名单那一页；
 * 什么都没挑就留在原画面。没有选择器直接进填名字那一页。返回是否进了下一页。
 */
export function useStartContactInvite(groupId: string): () => Promise<boolean> {
  const { navigate } = useRouter();
  return async () => {
    const to = pathTo("groupContactInvite", { groupId });
    if (!hasContactPicker()) {
      navigate(to);
      return true;
    }
    const picks = await pickContacts();
    if (!picks.length) return false;
    handOffPicks(picks);
    navigate(to);
    return true;
  };
}

/**
 * P1 / Q1 新账号第一次进群后的底部弹层，只弹一次：点跳过、点外面、下滑或按 Esc 关掉后不再弹，
 * 以后在 群设置 › 邀请朋友 随时可用。选择器里什么都没挑时弹层留着。
 */
export function InvitePrompt({ groupId }: { groupId: string }) {
  const [open, setOpen] = useState(() => hasInvitePrompt(groupId));
  const [picker] = useState(hasContactPicker);
  const start = useStartContactInvite(groupId);
  if (!open) return null;
  const skip = () => {
    clearInvitePrompt(groupId);
    setOpen(false);
  };
  const go = async () => {
    if (await start()) clearInvitePrompt(groupId);
  };
  return (
    <Sheet
      title={picker ? "从通讯录邀请几位朋友" : "邀请几位朋友"}
      detail={picker ? "号码只在这台手机上用，不会上传。" : undefined}
      onClose={skip}
    >
      <div className="actions">
        <Button onClick={() => void go()}>{picker ? "从通讯录挑人" : "填名字邀请"}</Button>
        <Button variant="secondary" onClick={skip}>
          跳过
        </Button>
      </div>
    </Sheet>
  );
}

/** 名单里的一个人：从通讯录挑的带号码，手动填的只有名字。 */
export interface Invitee {
  key: string;
  name: string;
  phones: string[];
  phone: string | null;
}

let nextKey = 0;
const toInvitee = (contact: PickedContact): Invitee => {
  nextKey += 1;
  return { key: `p${nextKey}`, name: contact.name, phones: contact.phones, phone: contact.phones[0] ?? null };
};

/** 生成好的一份邀请；服务器多给的那几份没有对应的人（person 为 null）。 */
interface Created {
  person: Invitee | null;
  invite: CreateInviteResponse;
}

/**
 * 把服务器返回的邀请按顺序配给名单上的人。份数以服务器为准：少了就只展示返回的那几份，
 * 多了的也照样展示（“邀请 · 时间”），不当失败，免得重试再生成一批。
 */
export function pairInvites(people: readonly Invitee[], invites: readonly CreateInviteResponse[]): Created[] {
  return invites.map((invite, index) => ({ person: people[index] ?? null, invite }));
}

/**
 * P3 确认名单、生成邀请（Q2 填名字）→ P4 / Q3 逐个发短信或分享。
 * 名单只在这一页的内存里，离开就没了；生成后的邀请在“邀请朋友”里，名字留在本机。
 */
export function ContactInvitePage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reload] = useLoad(() => fetchGroup(groupId), groupId);
  const [me] = useLoad(fetchMe, "me");
  const [people, setPeople] = useState<Invitee[]>(() => peekPicks().slice(0, LIMIT).map(toInvitee));
  const [created, setCreated] = useState<Created[] | null>(null);
  useEffect(() => {
    takePicks();
  }, []);

  if (group.state === "error")
    return <UnavailablePage title="邀请朋友" failure={group.failure} retry={reload} missing="没有这个群" />;
  if (group.state === "loading") return <Page title="邀请朋友">{null}</Page>;
  const title = `邀请到 ${group.data.name}`;
  if (created) {
    const inviter = me.state === "ok" ? me.data.nickname : "";
    return (
      <InvitesCreated title={title} groupId={groupId} groupName={group.data.name} inviter={inviter} created={created} />
    );
  }
  return <InviteeList title={title} groupId={groupId} people={people} setPeople={setPeople} onCreated={setCreated} />;
}

function InviteeList({
  title,
  groupId,
  people,
  setPeople,
  onCreated,
}: {
  title: string;
  groupId: string;
  people: Invitee[];
  setPeople: (update: (current: Invitee[]) => Invitee[]) => void;
  onCreated: (created: Created[]) => void;
}) {
  const [picker] = useState(hasContactPicker);
  const [typing, setTyping] = useState(!picker);
  const [name, setName] = useState("");
  const [choosing, setChoosing] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const full = people.length >= LIMIT;

  const add = (incoming: Invitee[]) => setPeople((current) => [...current, ...incoming].slice(0, LIMIT));
  const remove = (key: string) => setPeople((current) => current.filter((person) => person.key !== key));
  const choose = (key: string, phone: string) => {
    setPeople((current) => current.map((person) => (person.key === key ? { ...person, phone } : person)));
    setChoosing(null);
  };
  const pickMore = async () => add((await pickContacts()).map(toInvitee));
  const addName = (event: FormEvent) => {
    event.preventDefault();
    const text = name.trim();
    if (!text || full) return;
    add([toInvitee({ name: text, phones: [] })]);
    setName("");
  };
  const generate = async () => {
    if (sending || !people.length) return;
    setSending(true);
    setFailed(false);
    const result = await createContactInvites(groupId, people.length);
    setSending(false);
    if (!result.ok) {
      setFailed(true);
      return;
    }
    const created = pairInvites(people, result.data.invites);
    saveLocalInvites(
      created.flatMap(({ person, invite }) =>
        person
          ? [
              {
                inviteId: invite.invite.id,
                groupId,
                name: person.name,
                phone: person.phone,
                linkPath: invite.linkPath,
                code: invite.code,
              },
            ]
          : [],
      ),
    );
    onCreated(created);
  };

  const nameField = (
    <form onSubmit={addName} noValidate>
      <Field
        label="名字"
        name="inviteeName"
        value={name}
        onChange={setName}
        placeholder="朋友的名字或备注"
        autoComplete="off"
        action={
          <Button type="submit" variant="secondary" disabled={!name.trim() || full}>
            添加
          </Button>
        }
      />
    </form>
  );

  return (
    <Page title={title}>
      {picker && people.length ? (
        <List label="要邀请的人">
          {people.map((person) => (
            <InviteeRow
              key={person.key}
              person={person}
              choosing={choosing === person.key}
              onChoose={() => setChoosing(choosing === person.key ? null : person.key)}
              onPick={(phone) => choose(person.key, phone)}
              onRemove={() => remove(person.key)}
            />
          ))}
        </List>
      ) : null}
      {picker ? (
        <div className="actions actions--row">
          <Button variant="secondary" disabled={full} onClick={() => void pickMore()}>
            {people.length ? "＋ 再挑几位" : "＋ 从通讯录挑人"}
          </Button>
          <Button variant="secondary" disabled={full || typing} onClick={() => setTyping(true)}>
            ＋ 填名字
          </Button>
        </div>
      ) : null}
      {typing ? nameField : null}
      {!picker && people.length ? (
        <div className="chips">
          {people.map((person) => (
            <Chip key={person.key} onRemove={() => remove(person.key)} removeLabel={`去掉 ${person.name}`}>
              {person.name}
            </Chip>
          ))}
        </div>
      ) : null}
      <div className="actions">
        <Button disabled={!people.length || sending} onClick={() => void generate()}>
          {sending ? "正在生成" : people.length ? `生成 ${people.length} 份邀请` : "生成邀请"}
        </Button>
        {failed ? <RetryState text="没生成" onRetry={() => void generate()} /> : null}
      </div>
    </Page>
  );
}

/** P3 名单里的一行：一个人有多个号码时可以换（V-37 第 4 条），✕ 只是从这次名单里去掉。 */
function InviteeRow({
  person,
  choosing,
  onChoose,
  onPick,
  onRemove,
}: {
  person: Invitee;
  choosing: boolean;
  onChoose: () => void;
  onPick: (phone: string) => void;
  onRemove: () => void;
}) {
  return (
    <>
      <Row
        leading={<Avatar name={person.name} />}
        title={person.name}
        detail={person.phone ? `尾号 ${phoneTail(person.phone)}` : undefined}
        trailing={
          <>
            {person.phones.length > 1 ? <RowAction onClick={onChoose}>{choosing ? "收起" : "换号码"}</RowAction> : null}
            <RowAction icon label={`去掉 ${person.name}`} onClick={onRemove}>
              ✕
            </RowAction>
          </>
        }
      />
      {choosing
        ? person.phones.map((phone) => (
            <RadioRow
              key={phone}
              name={`phone-${person.key}`}
              title={phone}
              checked={person.phone === phone}
              onChange={() => onPick(phone)}
            />
          ))
        : null}
    </>
  );
}

/** P4 / Q3 已生成：有号码的人发短信，另给一个看得见的“其它方式”；只有名字的人分享（没有分享功能时复制）。 */
function InvitesCreated({
  title,
  groupId,
  groupName,
  inviter,
  created,
}: {
  title: string;
  groupId: string;
  groupName: string;
  inviter: string;
  created: Created[];
}) {
  const { navigate } = useRouter();
  return (
    <Page title={title}>
      <Section title={`已生成 ${created.length} 份`}>
        <List>
          {created.map(({ person, invite }) => (
            <Row
              key={invite.invite.id}
              leading={person ? <Avatar name={person.name} /> : undefined}
              title={person ? person.name : `邀请 · ${postTime(invite.invite.createdAt)}`}
              detail={`内测码 ${invite.code}`}
              trailing={
                <SendActions
                  phone={person?.phone}
                  message={inviteMessage(
                    inviter,
                    groupName,
                    `${window.location.origin}${invite.linkPath}`,
                    invite.code,
                    ttlDays(invite.invite),
                  )}
                />
              }
            />
          ))}
        </List>
      </Section>
      <div className="actions">
        <Button onClick={() => navigate(pathTo("group", { groupId }), { replace: true })}>完成</Button>
      </div>
    </Page>
  );
}

/**
 * 一份邀请的发出按钮。网页不知道短信有没有真的发出，所以点过只变成“再发短信”，不标“已发”；
 * 分享面板里选了去处才标“已分享”，关掉面板不算。again 用在“我发出的”里（再发 / 再分享）。
 */
export function SendActions({
  phone,
  message,
  again = false,
}: {
  phone?: string | null | undefined;
  message: string;
  again?: boolean;
}) {
  const [texted, setTexted] = useState(false);
  const [shared, setShared] = useState(false);
  const [copy, doCopy] = useCopy();
  const canShare = typeof navigator.share === "function";
  const share = async () => {
    try {
      await navigator.share({ text: message });
      setShared(true);
    } catch {
      // 关掉分享面板不算出错，也不算分享过。
    }
  };
  const copyLabel = copy === "copied" ? "已复制" : copy === "failed" ? "没复制上" : "复制";
  const copyAction = <RowAction onClick={() => void doCopy(message)}>{copyLabel}</RowAction>;
  if (phone) {
    const sms = (
      <RowAction href={smsHref(phone, message)} onClick={() => setTexted(true)}>
        {again ? "再发" : texted ? "再发短信" : "发短信"}
      </RowAction>
    );
    if (again) return sms;
    return (
      <>
        {sms}
        {canShare ? <RowAction onClick={() => void share()}>其它方式</RowAction> : copyAction}
      </>
    );
  }
  if (!canShare) return copyAction;
  return <RowAction onClick={() => void share()}>{shared ? "已分享" : again ? "再分享" : "分享"}</RowAction>;
}
