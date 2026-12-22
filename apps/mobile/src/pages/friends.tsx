import {
  FRIEND_DEFAULTS,
  type FriendsResponse,
  type IncomingPull,
  type PullCandidate,
  type PullCandidatesResponse,
} from "@friends-eye/shared";
import { useState } from "react";
import { fetchGroup } from "../api/account.js";
import {
  acceptPull,
  createPulls,
  declinePull,
  fetchFriends,
  fetchIncomingPulls,
  fetchPullCandidates,
  isPullGone,
} from "../api/friends.js";
import { useLatest, useLoad, useReloadOnVisible } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { Avatar, Button, Card, Empty, RetryState, Skeleton } from "../ui/atoms.js";
import { CheckRow, List, Row } from "../ui/List.js";
import { Section } from "../ui/Section.js";
import { UnavailablePage } from "./parts.js";

const PREVIEW = FRIEND_DEFAULTS.friendGroupPreviewSize;

/**
 * F2 关于我 › 好友：和我至少同在一个群的人，按群分组，同在两个群的人两组各出现一次。
 * 分组标题的人数就是这一组列出的人数；大组先显示前 3 人，点“展开其余 N 人”看全部（V-37 第 1 条）。
 * 不存在本机：打开和回到前台时从服务器重读（F3）。没有搜人、没有加好友。
 */
export function FriendsPage() {
  const [loaded, reload] = useLoad(fetchFriends, "friends");
  useReloadOnVisible(reload);
  const friends = useLatest(loaded);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  if (friends.state === "loading")
    return (
      <Page title="好友">
        <Skeleton />
      </Page>
    );
  if (friends.state === "error")
    return <UnavailablePage title="好友" failure={friends.failure} retry={reload} missing="没有好友" />;
  const { groups } = friends.data;
  if (!groups.length) {
    return (
      <Page title="好友">
        <Empty icon="me">没有好友</Empty>
      </Page>
    );
  }
  const expand = (groupId: string) => setExpanded((current) => new Set([...current, groupId]));
  return (
    <Page title="好友">
      {groups.map(({ group, friends: people }) => {
        const open = expanded.has(group.id) || people.length <= PREVIEW;
        const shown = open ? people : people.slice(0, PREVIEW);
        return (
          <Section key={group.id} title={`${group.name} · ${people.length}`}>
            <List label={group.name}>
              {shown.map((person) => (
                <Row
                  key={person.id}
                  leading={<Avatar name={person.nickname} id={person.id} size="s" />}
                  title={person.nickname}
                  to={pathTo("memberProfile", { groupId: group.id, memberId: person.id })}
                />
              ))}
              {open ? null : (
                <Row tone="accent" title={`展开其余 ${people.length - PREVIEW} 人`} onClick={() => expand(group.id)} />
              )}
            </List>
          </Section>
        );
      })}
    </Page>
  );
}

interface CandidateSection {
  key: string;
  title?: string;
  candidates: PullCandidate[];
}

/** 按好友列表的分组排可拉的人；当前这个群不列。好友列表没读到或对不上的人放在最后一组。 */
function candidateSections(
  groupId: string,
  friends: FriendsResponse | null,
  candidates: PullCandidatesResponse,
): CandidateSection[] {
  const byId = new Map(candidates.candidates.map((candidate) => [candidate.user.id, candidate]));
  const placed = new Set<string>();
  const sections: CandidateSection[] = [];
  for (const { group, friends: people } of friends?.groups ?? []) {
    if (group.id === groupId) continue;
    const listed = people.flatMap((person) => {
      const candidate = byId.get(person.id);
      return candidate ? [candidate] : [];
    });
    for (const candidate of listed) placed.add(candidate.user.id);
    if (listed.length) sections.push({ key: group.id, title: group.name, candidates: listed });
  }
  const rest = candidates.candidates.filter((candidate) => !placed.has(candidate.user.id));
  if (rest.length) sections.push({ key: "rest", candidates: rest });
  return sections;
}

/**
 * L2 从好友里挑人拉进群：去掉已经在群里的人；已有人拉过、还在有效期内的显示“已邀请”，不能重复拉。
 * 同一个人在两组里出现时勾一处两处同步。点了就提交，回到群设置；失败在按钮下方原位提示，勾选保留（S2）。
 */
export function PullPage() {
  const groupId = useParam("groupId") ?? "";
  const { back } = useRouter();
  const [group, reloadGroup] = useLoad(() => fetchGroup(groupId), groupId);
  const [friends] = useLoad(fetchFriends, "friends");
  const [candidates, reloadCandidates] = useLoad(() => fetchPullCandidates(groupId), `pull/${groupId}`);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  if (group.state === "error")
    return <UnavailablePage title="拉好友进群" failure={group.failure} retry={reloadGroup} missing="没有这个群" />;
  if (candidates.state === "error")
    return (
      <UnavailablePage title="拉好友进群" failure={candidates.failure} retry={reloadCandidates} missing="没有这个群" />
    );
  if (group.state === "loading" || candidates.state === "loading" || friends.state === "loading")
    return (
      <Page title="拉好友进群">
        <Skeleton leading="avatar-s" lines={1} rows={4} />
      </Page>
    );

  const title = `拉进 ${group.data.name}`;
  const sections = candidateSections(groupId, friends.state === "ok" ? friends.data : null, candidates.data);
  if (!sections.length) {
    return (
      <Page title={title}>
        <Empty icon="me">没有可拉的好友</Empty>
      </Page>
    );
  }
  const toggle = (userId: string, on: boolean) =>
    setChecked((current) => {
      const next = new Set(current);
      if (on) next.add(userId);
      else next.delete(userId);
      return next;
    });
  const submit = async () => {
    if (sending || !checked.size) return;
    setSending(true);
    setFailed(false);
    const result = await createPulls(groupId, [...checked]);
    setSending(false);
    if (result.ok) back(pathTo("groupSettings", { groupId }));
    else setFailed(true);
  };

  return (
    <Page title={title}>
      {sections.map((section) => (
        <Section key={section.key} title={section.title}>
          <List label={section.title ?? title}>
            {section.candidates.map(({ user, invited }) => (
              <CheckRow
                key={user.id}
                leading={<Avatar name={user.nickname} id={user.id} size="s" />}
                title={user.nickname}
                trailing={invited ? "已邀请" : undefined}
                checked={!invited && checked.has(user.id)}
                disabled={invited}
                onChange={(on) => toggle(user.id, on)}
              />
            ))}
          </List>
        </Section>
      ))}
      <div className="actions">
        <Button disabled={!checked.size || sending} onClick={() => void submit()}>
          {sending ? "正在发出" : checked.size ? `邀请 ${checked.size} 人进群` : "邀请进群"}
        </Button>
        {failed ? <RetryState text="没发出" onRetry={() => void submit()} /> : null}
      </div>
    </Page>
  );
}

/** L4 群聊列表顶部：别人拉我进群的卡片，回到前台时重读。只露拉人的人、群名和人数。 */
export function IncomingPulls() {
  const [loaded, reload] = useLoad(fetchIncomingPulls, "pulls");
  useReloadOnVisible(reload);
  const pulls = useLatest(loaded);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  if (pulls.state !== "ok") return null;
  const shown = pulls.data.pulls.filter((pull) => !hidden.has(pull.id));
  const hide = (pullId: string) => setHidden((current) => new Set([...current, pullId]));
  return (
    <>
      {shown.map((pull) => (
        <PullCard key={pull.id} pull={pull} onClose={() => hide(pull.id)} />
      ))}
    </>
  );
}

/**
 * 同意直接进群（L5）；拒绝卡片消失，不通知拉人的人（L6）。点了就提交，失败在按钮下方原位提示（S3）；
 * 点的时候邀请已过期或群已解散，卡片原位变灰写“这个邀请已失效”，点“知道了”收起。
 */
function PullCard({ pull, onClose }: { pull: IncomingPull; onClose: () => void }) {
  const { navigate } = useRouter();
  const [sending, setSending] = useState<"accept" | "decline" | null>(null);
  const [failed, setFailed] = useState<"accept" | "decline" | null>(null);
  const [gone, setGone] = useState(false);
  const title = `${pull.inviter.nickname} 拉你进「${pull.group.name}」群`;
  const enter = () => navigate(pathTo("group", { groupId: pull.group.id }));

  const accept = async () => {
    if (sending) return;
    setSending("accept");
    setFailed(null);
    const result = await acceptPull(pull.id);
    setSending(null);
    if (result.ok || result.error.error === "already_member") enter();
    else if (isPullGone(result)) setGone(true);
    else setFailed("accept");
  };
  const decline = async () => {
    if (sending) return;
    setSending("decline");
    setFailed(null);
    const result = await declinePull(pull.id);
    setSending(null);
    if (result.ok || isPullGone(result)) onClose();
    else setFailed("decline");
  };

  if (gone) {
    return (
      <Card title={title} detail="这个邀请已失效" muted>
        <div className="actions">
          <Button variant="secondary" onClick={onClose}>
            知道了
          </Button>
        </div>
      </Card>
    );
  }
  return (
    <Card
      title={title}
      detail={`${pull.memberCount} 人`}
      leading={<Avatar name={pull.inviter.nickname} id={pull.inviter.id} size="s" />}
    >
      <div className="actions actions--row">
        <Button variant="secondary" disabled={sending !== null} onClick={() => void decline()}>
          {sending === "decline" ? "正在拒绝" : "拒绝"}
        </Button>
        <Button disabled={sending !== null} onClick={() => void accept()}>
          {sending === "accept" ? "正在加入" : "同意"}
        </Button>
      </div>
      {failed ? (
        <RetryState
          text={failed === "accept" ? "没加入" : "没拒绝"}
          onRetry={() => void (failed === "accept" ? accept() : decline())}
        />
      ) : null}
    </Card>
  );
}
