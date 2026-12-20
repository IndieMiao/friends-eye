import {
  COMMENT_MAX_LENGTH,
  type GroupDetail,
  type GroupWelcomeResponse,
  MESSAGE_MAX_LENGTH,
  type MeResponse,
  type PhotoComment,
  type PhotoDiscussionResponse,
  type TimelineItem,
  type WithdrawnTimelineItem,
} from "@friends-eye/shared";
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fetchGroup, fetchMe } from "../api/account.js";
import { fetchDiscussion, fetchMyGroups, fetchTimeline } from "../api/chat.js";
import type { ApiFailure } from "../api/client.js";
import { fetchWelcome } from "../api/friends.js";
import { fetchSentEntries } from "../api/profile.js";
import { type Loaded, useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { type CommentDraft, draftKeys, groupDraftText, type ReplyTarget, useDraft } from "../state/drafts.js";
import { noteHint, useGroupReactions, wantsLongPressHint } from "../state/groupReactions.js";
import {
  type CommentEntry,
  discardSend,
  type OutboxEntry,
  queueComment,
  queueMessage,
  retrySend,
  useOutbox,
} from "../state/outbox.js";
import { Avatar, Button, Empty, Note, SendState, TextAction } from "../ui/atoms.js";
import { Composer } from "../ui/Composer.js";
import { List, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { reveal } from "../ui/reveal.js";
import { Section } from "../ui/Section.js";
import { PendingPhotoPost, PendingTextBubble, PhotoPost, TextBubble } from "./chatParts.js";
import { excerpt, postTime } from "./chatText.js";
import { InvitePrompt } from "./contactInvite.js";
import { contributeSearch } from "./contributeSource.js";
import { IncomingPulls } from "./friends.js";
import { MessageActionsProvider, type ReplyRequest } from "./messageRow.js";
import { UnavailablePage } from "./parts.js";
import { sentStatusText } from "./profileParts.js";
import { ReactionBar } from "./reactions.js";
import { reportPath } from "./reportTarget.js";
import { WithdrawSheet } from "./withdraw.js";

/** 群聊页开着时多久补拉一次新消息（毫秒）。没有实时推送，回到前台时也会立刻补拉。 */
export const CHAT_POLL_MS = 15_000;
/** 一次补拉最多接着翻几页。 */
const CATCH_UP_PAGES = 5;

/** B1 群聊列表：我所在的群；有没发出去的消息或评论时显示 [草稿]。别人拉我进群的卡片在最上面（FEY-C-30 L4）。 */
export function ChatsPage() {
  const [groups, reload] = useLoad(fetchMyGroups, "groups");
  const actions = <NavAction icon="plus" label="新建群" to={pathTo("groupNew")} />;
  let body: ReactNode = null;
  if (groups.state === "error" && groups.failure.error.error === "network") {
    body = (
      <>
        <Empty>网络连不上</Empty>
        <div className="actions">
          <Button variant="secondary" onClick={reload}>
            重试
          </Button>
        </div>
      </>
    );
  } else if (groups.state === "error" || (groups.state === "ok" && groups.data.groups.length === 0)) {
    body = <Empty>没有群聊</Empty>;
  } else if (groups.state === "ok") {
    body = (
      <List label="群聊">
        {groups.data.groups.map((group) => {
          const draft = groupDraftText(group.id);
          return (
            <Row
              key={group.id}
              to={pathTo("group", { groupId: group.id })}
              leading={<Avatar name={group.name} />}
              title={group.name}
              detail={
                draft ? (
                  <>
                    <span className="draft">[草稿]</span>
                    {draft}
                  </>
                ) : undefined
              }
            />
          );
        })}
      </List>
    );
  }
  return (
    <Page title="群聊" actions={actions}>
      <IncomingPulls />
      {body}
    </Page>
  );
}

function byTime(a: { createdAt: string; id: string }, b: { createdAt: string; id: string }): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 合并两批条目：按编号去重，按时间从早到晚。 */
function mergeItems<T extends { id: string; createdAt: string }>(current: readonly T[], incoming: readonly T[]): T[] {
  const map = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()].sort(byTime);
}

type TimelineState =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ok"; items: TimelineItem[]; hasMore: boolean; loadingOlder: boolean; olderError: boolean };

/** 群时间线：先读最新一页，往上翻更早的，开着时和回到前台时用 after 补拉新的。以服务器为准。 */
function useTimeline(groupId: string) {
  const [timeline, setTimeline] = useState<TimelineState>({ state: "loading" });
  const [round, setRound] = useState(0);
  const latest = useRef<TimelineState>(timeline);
  latest.current = timeline;

  // biome-ignore lint/correctness/useExhaustiveDependencies: round 用来手动重读。
  useEffect(() => {
    let live = true;
    setTimeline({ state: "loading" });
    fetchTimeline(groupId).then((result) => {
      if (!live) return;
      setTimeline(
        result.ok
          ? {
              state: "ok",
              items: mergeItems([], result.data.items),
              hasMore: result.data.hasMore,
              loadingOlder: false,
              olderError: false,
            }
          : { state: "error", failure: result },
      );
    });
    return () => {
      live = false;
    };
  }, [groupId, round]);

  // 补拉新消息：开着时定时拉，切回前台立刻拉。
  useEffect(() => {
    let live = true;
    let busy = false;
    const catchUp = async () => {
      const current = latest.current;
      if (busy || current.state !== "ok" || document.visibilityState === "hidden") return;
      busy = true;
      let last = current.items.at(-1);
      // 离开期间新消息超过一页时接着拉，最多 CATCH_UP_PAGES 页，剩下的等下一轮。
      for (let page = 0; page < CATCH_UP_PAGES; page += 1) {
        const after = last?.id;
        const result = await fetchTimeline(groupId, after ? { after } : {});
        if (!live || !result.ok) break;
        const fresh = result.data.items;
        setTimeline((now) => (now.state === "ok" ? { ...now, items: mergeItems(now.items, fresh) } : now));
        last = fresh.at(-1) ?? last;
        // 不带 after 时 hasMore 指的是更早的，不用接着拉。
        if (!after || !result.data.hasMore || fresh.length === 0) break;
      }
      busy = false;
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void catchUp();
    };
    const timer = window.setInterval(() => void catchUp(), CHAT_POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [groupId]);

  const loadOlder = useCallback(async () => {
    const current = latest.current;
    if (current.state !== "ok" || current.loadingOlder) return;
    const first = current.items[0];
    if (!first) return;
    setTimeline({ ...current, loadingOlder: true, olderError: false });
    const result = await fetchTimeline(groupId, { before: first.id });
    setTimeline((now) => {
      if (now.state !== "ok") return now;
      if (!result.ok) return { ...now, loadingOlder: false, olderError: true };
      return {
        ...now,
        items: mergeItems(now.items, result.data.items),
        hasMore: result.data.hasMore,
        loadingOlder: false,
      };
    });
  }, [groupId]);

  const reload = useCallback(() => setRound((value) => value + 1), []);
  return { timeline, loadOlder, reload };
}

const isBlank = (text: string) => text.trim() === "";

function scrollToEnd() {
  window.scrollTo(0, document.documentElement.scrollHeight);
}

/** 新人提示“长按消息可以回应”多久自己消失（毫秒）。 */
export const LONG_PRESS_HINT_MS = 6000;

/** 新人提示淡出后占着位置多久才收起（毫秒）：比双击两下的间隔长，第二下不会因为消息挪位置而点空。 */
const HINT_COLLAPSE_MS = 600;

/** 开始听滚动收起新人提示之前等多久（毫秒），避开第一次读到时自动滚到底。 */
const HINT_SCROLL_GRACE_MS = 500;

/** 群聊页里用长按面板回复了照片：那几条评论的 clientId，照片卡上的评论数加上它们，发送中和失败在卡片下方原位显示。 */
const PhotoRepliesContext = createContext<readonly string[]>([]);

/**
 * 新人前两次进群时，在时间线最下面那条别人发的消息上方提示一次“长按消息可以回应”（FEY-C-29 v1.2 第 6 节）。
 * 点任意处、滚动、长按任何消息，或者 6 秒后消失。本群还没有别人的消息时这次不出现，也不计数。
 */
function useLongPressHint(groupId: string, items: readonly TimelineItem[] | null, meId: string | null) {
  const group = useGroupReactions(groupId);
  const [hint, setHint] = useState<
    { state: "pending" } | { state: "show" | "leaving"; itemId: string } | { state: "done" }
  >({ state: "pending" });
  const ready = hint.state === "pending" && items !== null && meId !== null && group.settings !== null;
  // 每次进群只决定、只记一次（开发模式下副作用会跑两遍）。
  const decided = useRef(false);

  useEffect(() => {
    if (!ready || !items || decided.current) return;
    decided.current = true;
    const target = items.findLast((item) => item.kind !== "withdrawn" && item.author.id !== meId);
    if (!target || !wantsLongPressHint(group)) {
      setHint({ state: "done" });
      return;
    }
    setHint({ state: "show", itemId: target.id });
    void noteHint(groupId, "shown");
  }, [ready, items, meId, group, groupId]);

  const showing = hint.state === "show";
  useEffect(() => {
    if (!showing) return;
    // 先淡出、占着位置，等这一下点按（可能是双击的第一下）走完再收起，免得消息挪位置点空。
    const done = () => setHint((now) => (now.state === "show" ? { ...now, state: "leaving" } : now));
    const timer = window.setTimeout(done, LONG_PRESS_HINT_MS);
    const grace = window.setTimeout(
      () => window.addEventListener("scroll", done, { passive: true, once: true }),
      HINT_SCROLL_GRACE_MS,
    );
    document.addEventListener("pointerdown", done, { capture: true, once: true });
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(grace);
      window.removeEventListener("scroll", done);
      document.removeEventListener("pointerdown", done, { capture: true });
    };
  }, [showing]);

  const leaving = hint.state === "leaving";
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setHint({ state: "done" }), HINT_COLLAPSE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  return hint.state === "show" || hint.state === "leaving" ? { itemId: hint.itemId, leaving } : null;
}

/** 群聊展示模式的参数：start 是翻到最早时放在最上面的一行（“某人 拉你进了群”）。 */
interface GroupViewProps {
  groupId: string;
  start?: ReactNode;
}

/** B2 群聊时间线：文字和照片混排，照片卡只显示评论数；C3 发送中和失败重试在原位。 */
function GroupTimeline({ groupId, start }: GroupViewProps) {
  const [me] = useLoad(fetchMe, "me");
  const { timeline, loadOlder, reload } = useTimeline(groupId);
  const outbox = useOutbox();
  const photoReplies = useContext(PhotoRepliesContext);
  // 刚撤回的：换成服务器给的占位，压在本机刚发出的那份上面（I3）。
  const [withdrawnItems, setWithdrawnItems] = useState<readonly TimelineItem[]>([]);
  const actions = useMemo(
    () => ({
      withdrawn: (_target: unknown, item: TimelineItem) => setWithdrawnItems((list) => [...list, item]),
    }),
    [],
  );

  const mine = useMemo(
    () => outbox.filter((entry) => entry.groupId === groupId && entry.kind !== "comment"),
    [outbox, groupId],
  );
  const items = useMemo(() => {
    if (timeline.state !== "ok") return [];
    const sent = mine.flatMap((entry) => (entry.kind !== "comment" && entry.sent ? [entry.sent] : []));
    return mergeItems(mergeItems(timeline.items, sent), withdrawnItems);
  }, [timeline, mine, withdrawnItems]);
  const pending = mine.filter((entry) => entry.status !== "sent");
  const meId = me.state === "ok" ? me.data.id : null;
  const hintFor = useLongPressHint(groupId, timeline.state === "ok" ? items : null, meId);

  // 第一次读到时滚到最底下。
  const loaded = timeline.state === "ok";
  useEffect(() => {
    if (loaded) scrollToEnd();
  }, [loaded]);
  // 发出新内容、或者没发出去时滚到最底下，让原位的状态和“重试”看得见。
  const pendingKey = pending.map((entry) => `${entry.clientId}:${entry.status}`).join(",");
  useEffect(() => {
    if (pendingKey) scrollToEnd();
  }, [pendingKey]);

  if (timeline.state === "loading") return null;
  if (timeline.state === "error") {
    const network = timeline.failure.error.error === "network";
    return (
      <>
        <Empty>{network ? "网络连不上" : "没有读到消息"}</Empty>
        {network ? (
          <div className="actions">
            <Button variant="secondary" onClick={reload}>
              重试
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  const nickname = me.state === "ok" ? me.data.nickname : "";
  const replies = outbox.filter(
    (entry): entry is CommentEntry => entry.kind === "comment" && photoReplies.includes(entry.clientId),
  );
  return (
    <MessageActionsProvider value={actions}>
      {timeline.hasMore ? null : start}
      {timeline.hasMore ? (
        <div className="actions">
          <Button variant="secondary" disabled={timeline.loadingOlder} onClick={() => void loadOlder()}>
            {timeline.olderError ? "没读到，重试" : "更早的消息"}
          </Button>
        </div>
      ) : null}
      {items.length === 0 && pending.length === 0 ? <Empty>没有消息</Empty> : null}
      {items.map((item) => {
        const hint =
          item.id === hintFor?.itemId ? <LongPressHint key={`hint-${item.id}`} leaving={hintFor.leaving} /> : null;
        if (item.kind === "text")
          return [hint, <TextBubble key={item.id} item={item} mine={item.author.id === meId} />];
        if (item.kind === "photo") {
          const mineReplies = replies.filter((entry) => entry.photoId === item.photo.id);
          const added = mineReplies.filter((entry) => entry.status === "sent").length;
          return [
            hint,
            <PhotoPost
              key={item.id}
              photo={added ? { ...item.photo, commentCount: item.photo.commentCount + added } : item.photo}
              mine={item.photo.author.id === meId}
            >
              {mineReplies
                .filter((entry) => entry.status !== "sent")
                .map((entry) => (
                  <SendState
                    key={entry.clientId}
                    status={entry.status}
                    error={entry.error}
                    onRetry={entry.retryable ? () => retrySend(entry.clientId) : undefined}
                    onDiscard={() => discardSend(entry.clientId)}
                  />
                ))}
            </PhotoPost>,
          ];
        }
        return <WithdrawnLine key={item.id} id={item.id} text={withdrawnText(item)} />;
      })}
      {pending.map((entry) =>
        entry.kind === "photo" ? (
          <PendingPhotoPost key={entry.clientId} entry={entry} nickname={nickname} onImageLoad={scrollToEnd} />
        ) : entry.kind === "message" ? (
          <PendingTextBubble key={entry.clientId} entry={entry} />
        ) : null,
      )}
    </MessageActionsProvider>
  );
}

/** 新人提示的小气泡，小箭头朝下指着下面那条消息。 */
function LongPressHint({ leaving }: { leaving: boolean }) {
  return (
    <p className="press-hint" role="status" data-leaving={leaving || undefined}>
      长按消息可以回应
    </p>
  );
}

/**
 * 群聊页的展示模式。现在只有聊天时间线；以后加“照片墙”等模式时在这里登记一项，
 * 再在页面上加切换入口，路由和底部输入条不用改。
 */
export const GROUP_VIEWS = {
  timeline: { label: "聊天", Component: GroupTimeline },
} as const satisfies Record<string, { label: string; Component: ComponentType<GroupViewProps> }>;

type GroupViewId = keyof typeof GROUP_VIEWS;
const DEFAULT_GROUP_VIEW: GroupViewId = "timeline";

/** 底部输入条上方“回复 某人：原话”里原话的样子：照片写 [照片] 加配文。 */
function replyQuote(request: ReplyRequest): string {
  if (request.kind === "photo") {
    const { photo } = request;
    return `回复 ${photo.author.nickname}：[照片]${photo.caption ? ` ${excerpt(photo.caption)}` : ""}`;
  }
  return `回复 ${request.author.nickname}：${excerpt(request.text)}`;
}

/**
 * 时间线最上面的一行：被拉进群的人从“某人 拉你进了群”开始，入群前的内容看不到（FEY-C-30 L5）；
 * 凭邀请链接进的群写“你加入了群”（P1）；建群的人不写。
 */
function joinedNote(welcome: Loaded<GroupWelcomeResponse>, me: Loaded<MeResponse>, group: GroupDetail): ReactNode {
  if (welcome.state !== "ok") return null;
  const { via, inviterNickname } = welcome.data;
  if (via === "invite") return <Note>你加入了群</Note>;
  if (via !== "pull" || !inviterNickname) return null;
  const meId = me.state === "ok" ? me.data.id : null;
  const joinedAt = group.members.find((member) => member.id === meId)?.joinedAt;
  const time = joinedAt ? postTime(joinedAt) : "";
  return <Note>{time ? `${inviterNickname} 拉你进了群 · ${time}` : `${inviterNickname} 拉你进了群`}</Note>;
}

/**
 * B2 群聊页：D 组回应、E3 暗号含义、C3 发送中和 S 组各状态都在这一页上。没发出去的消息离开后保留草稿。
 * 长按面板里点“回复”：文字消息在输入条上方带“回复 某人：原话”，发出去提到原作者；
 * 照片带“回复 某人：[照片] 配文”，发出去是这张照片的一条评论（FEY-C-29 v1.2 第 2.3 节）。
 * 新账号第一次进群后在时间线最下面提示一次“邀请几位朋友”（FEY-C-30 P1 / Q1）。
 */
export function GroupPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reloadGroup] = useLoad(() => fetchGroup(groupId), groupId);
  const [welcome] = useLoad(() => fetchWelcome(groupId), `welcome/${groupId}`);
  const [me] = useLoad(fetchMe, "me");
  const [draft, setDraft] = useDraft<string>(draftKeys.message(groupId), "", isBlank);
  const [replying, setReplying] = useState<ReplyRequest | null>(null);
  const [photoReplies, setPhotoReplies] = useState<readonly string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const actions = useMemo(
    () => ({
      reply: (request: ReplyRequest) => {
        setReplying(request);
        input.current?.focus();
      },
    }),
    [],
  );

  if (group.state === "error")
    return <UnavailablePage title="群聊" failure={group.failure} retry={reloadGroup} missing="没有这个群" />;
  if (group.state === "loading") return <Page title="群聊">{null}</Page>;

  const view = GROUP_VIEWS[DEFAULT_GROUP_VIEW];
  const send = (text: string) => {
    if (replying?.kind === "photo") {
      const clientId = queueComment(groupId, replying.photo.id, text, null);
      setPhotoReplies((list) => [...list, clientId]);
    } else if (replying?.kind === "text") {
      const mention = `@${replying.author.nickname}`;
      queueMessage(groupId, text.startsWith(mention) ? text : `${mention} ${text}`, [replying.author.id]);
    } else {
      queueMessage(groupId, text);
    }
    setReplying(null);
    setDraft("");
  };
  return (
    <Page
      title={group.data.name}
      subtitle={`${group.data.members.length} 人`}
      actions={<NavAction icon="more" label="群设置" to={pathTo("groupSettings", { groupId })} />}
      footer={
        <Composer
          placeholder="发消息"
          value={draft}
          onChange={setDraft}
          onSend={send}
          maxLength={replying?.kind === "photo" ? COMMENT_MAX_LENGTH : MESSAGE_MAX_LENGTH}
          inputRef={input}
          quote={replying ? { text: replyQuote(replying), onCancel: () => setReplying(null) } : null}
          leading={<NavAction icon="plus" label="发照片" to={`${pathTo("compose")}?group=${groupId}`} />}
        />
      }
    >
      <MessageActionsProvider value={actions}>
        <PhotoRepliesContext value={photoReplies}>
          <div className="timeline" data-view={DEFAULT_GROUP_VIEW}>
            <view.Component groupId={groupId} start={joinedNote(welcome, me, group.data)} />
            <InvitePrompt groupId={groupId} />
          </div>
        </PhotoRepliesContext>
      </MessageActionsProvider>
    </Page>
  );
}

const EMPTY_COMMENT: CommentDraft = { text: "", replyTo: null };
const isEmptyComment = (draft: CommentDraft) => isBlank(draft.text) && draft.replyTo === null;

/** 讨论里的一条：服务器上的评论，或者正在发、没发出去的那条。 */
type CommentLine =
  { kind: "comment"; comment: PhotoComment; reply: boolean } | { kind: "pending"; entry: CommentEntry; reply: boolean };

/** 把服务器的讨论和本机发出的评论排成一列：直接评论在前，它的回复缩进一级跟在后面（FEY-C-3#21）。 */
function discussionLines(data: PhotoDiscussionResponse, entries: readonly OutboxEntry[], photoId: string) {
  const comments = entries.filter(
    (entry): entry is CommentEntry => entry.kind === "comment" && entry.photoId === photoId,
  );
  const sent = comments.flatMap((entry) => (entry.sent ? [entry.sent] : []));
  const known = new Set(data.threads.flatMap((thread) => [thread.id, ...thread.replies.map((reply) => reply.id)]));
  // 刚发出、服务器那份还没重读的，按 parentId 挂到对应的讨论下。
  const extra = sent.filter((comment) => !known.has(comment.id));
  const rootOf = new Map<string, string>();
  for (const thread of data.threads) {
    rootOf.set(thread.id, thread.id);
    for (const reply of thread.replies) rootOf.set(reply.id, thread.id);
  }
  const threads = data.threads.map((thread) => ({ root: thread as PhotoComment, replies: [...thread.replies] }));
  for (const comment of extra) {
    const rootId = comment.parentId ? rootOf.get(comment.parentId) : undefined;
    const thread = rootId ? threads.find((candidate) => candidate.root.id === rootId) : undefined;
    if (thread) {
      thread.replies.push(comment);
      rootOf.set(comment.id, thread.root.id);
    } else {
      threads.push({ root: comment, replies: [] });
      rootOf.set(comment.id, comment.id);
    }
  }
  const pending = comments.filter((entry) => entry.status !== "sent");
  const lines: CommentLine[] = [];
  for (const thread of threads) {
    lines.push({ kind: "comment", comment: thread.root, reply: false });
    for (const reply of thread.replies) lines.push({ kind: "comment", comment: reply, reply: true });
    for (const entry of pending) {
      const target = entry.replyTo ? rootOf.get(entry.replyTo.commentId) : undefined;
      if (target === thread.root.id) lines.push({ kind: "pending", entry, reply: true });
    }
  }
  for (const entry of pending) {
    const target = entry.replyTo ? rootOf.get(entry.replyTo.commentId) : undefined;
    if (!target) lines.push({ kind: "pending", entry, reply: entry.replyTo !== null });
  }
  const count = threads.reduce((sum, thread) => sum + 1 + thread.replies.length, 0);
  return { lines, count };
}

/** B3 以照片为根的讨论、B4 定向回复：回复缩进一级并写明“回复 某人”；评论点了就提交，失败原位重试。 */
export function PhotoPage() {
  const groupId = useParam("groupId") ?? "";
  const photoId = useParam("photoId") ?? "";
  const [discussion, reload] = useLoad(() => fetchDiscussion(groupId, photoId), `${groupId}/${photoId}`);
  const [me] = useLoad(fetchMe, "me");
  // 自己的评论送到了谁的主页、对方收没收（交互稿 v2 F4，只有作者自己看得到）。以服务器为准，进页面时重读。
  const [sent] = useLoad(fetchSentEntries, `sent/${groupId}/${photoId}`);
  const outbox = useOutbox();
  const { back } = useRouter();
  const [draft, setDraft] = useDraft(draftKeys.comment(groupId, photoId), EMPTY_COMMENT, isEmptyComment);
  const input = useRef<HTMLInputElement>(null);
  // 正在确认撤回的那条评论，和刚撤回、服务器那份还没重读的评论（换成占位，回复一起去掉）。
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [withdrawnComments, setWithdrawnComments] = useState<readonly PhotoComment[]>([]);
  // 刚发出的那条：发出、发送中、失败、发出去以后都滚到输入条上方看得见的位置（回复插在中间时滚到那条回复）。
  const [revealId, setRevealId] = useState<string | null>(null);
  const revealEntry = revealId ? outbox.find((entry) => entry.clientId === revealId) : undefined;
  const revealSent = revealEntry?.kind === "comment" ? revealEntry.sent?.id : undefined;
  const revealKey = revealEntry ? `${revealEntry.clientId}:${revealEntry.status}:${revealSent ?? ""}` : "";
  useEffect(() => {
    if (!revealKey) return;
    const selector = revealSent ? `[data-comment-id="${revealSent}"]` : `[data-client-id="${revealId}"]`;
    reveal(document.querySelector(selector));
  }, [revealKey, revealId, revealSent]);

  if (discussion.state === "error")
    return <UnavailablePage title="照片" failure={discussion.failure} retry={reload} missing="没有这张照片" />;
  if (discussion.state === "loading") return <Page title="照片">{null}</Page>;

  const data = applyWithdrawn(discussion.data, withdrawnComments);
  const { photo } = data;
  const { lines, count } = discussionLines(data, outbox, photoId);
  const meId = me.state === "ok" ? me.data.id : null;
  const meName = me.state === "ok" ? me.data.nickname : "";
  const sentNotes = (commentId: string): string[] =>
    sent.state === "ok"
      ? sent.data.entries
          .filter((entry) => entry.source?.kind === "comment" && entry.source.id === commentId)
          .map((entry) => sentStatusText(entry.recipient.nickname, entry.status))
      : [];
  const replyTo = (target: ReplyTarget) => {
    setDraft({ ...draft, replyTo: target });
    input.current?.focus();
  };
  const send = (text: string) => {
    setRevealId(queueComment(groupId, photoId, text, draft.replyTo));
    setDraft(EMPTY_COMMENT);
  };
  // 长按照片点“回复”：给照片写评论，去掉正在回复的那条评论。撤回了这张照片就回到群聊，那里只剩占位。
  const actions = {
    reply: () => {
      if (draft.replyTo) setDraft({ ...draft, replyTo: null });
      input.current?.focus();
    },
    withdrawn: () => back(pathTo("group", { groupId })),
  };
  const mine = photo.author.id === meId;

  return (
    <Page
      title="照片"
      subtitle={photo.group.name}
      actions={
        mine || meId === null ? undefined : (
          <NavAction icon="more" label="举报" to={reportPath(groupId, { kind: "photo", id: photo.id })} />
        )
      }
      footer={
        <Composer
          placeholder="写评论"
          value={draft.text}
          onChange={(text) => setDraft({ ...draft, text })}
          onSend={send}
          maxLength={COMMENT_MAX_LENGTH}
          inputRef={input}
          quote={
            draft.replyTo
              ? {
                  text: `回复 ${draft.replyTo.nickname}：${draft.replyTo.excerpt}`,
                  onCancel: () => setDraft({ ...draft, replyTo: null }),
                }
              : null
          }
        />
      }
    >
      <MessageActionsProvider value={actions}>
        <PhotoPost photo={photo} linked={false} mine={mine} />
      </MessageActionsProvider>
      <Section title={count ? `评论 ${count}` : "评论"}>
        {lines.length ? (
          <div className="comments">
            {lines.map((line) =>
              line.kind === "comment" ? (
                <CommentItem
                  key={line.comment.id}
                  groupId={groupId}
                  comment={line.comment}
                  reply={line.reply}
                  mine={line.comment.author.id === meId}
                  contributeTo={`${pathTo("contribute", { groupId })}${contributeSearch({ kind: "comment", photoId, commentId: line.comment.id })}`}
                  sentNotes={sentNotes(line.comment.id)}
                  targeted={draft.replyTo?.commentId === line.comment.id}
                  onWithdraw={() => setWithdrawing(line.comment.id)}
                  onReply={() =>
                    replyTo({
                      commentId: line.comment.id,
                      nickname: line.comment.author.nickname,
                      excerpt: excerpt(line.comment.text ?? ""),
                    })
                  }
                />
              ) : (
                <PendingCommentItem key={line.entry.clientId} entry={line.entry} reply={line.reply} nickname={meName} />
              ),
            )}
          </div>
        ) : (
          <p className="muted">没有评论</p>
        )}
      </Section>
      {withdrawing ? (
        <WithdrawSheet
          target={{ kind: "comment", groupId, photoId, id: withdrawing }}
          onClose={() => setWithdrawing(null)}
          onDone={(result) => {
            setWithdrawing(null);
            if (result.kind === "comment") {
              const { comment } = result;
              setWithdrawnComments((list) => [...list, comment]);
            }
          }}
        />
      ) : null}
    </Page>
  );
}

/**
 * 刚撤回的评论先按服务器给的占位显示（交互稿 v2 I3“阿哲撤回了一条评论”），它下面的回复一起去掉（后端不给回复留占位）。
 * 服务器那份重读以后本来就是这样。
 */
function applyWithdrawn(data: PhotoDiscussionResponse, withdrawn: readonly PhotoComment[]): PhotoDiscussionResponse {
  if (!withdrawn.length) return data;
  const gone = new Map(withdrawn.map((comment) => [comment.id, comment]));
  const parentOf = new Map<string, string | null>();
  for (const thread of data.threads) for (const reply of thread.replies) parentOf.set(reply.id, reply.parentId);
  // 回复的祖先里有撤回了的评论（不含它自己）就不显示。
  const underWithdrawn = (id: string): boolean => {
    let parent = parentOf.get(id) ?? null;
    while (parent) {
      if (gone.has(parent)) return true;
      parent = parentOf.get(parent) ?? null;
    }
    return false;
  };
  return {
    ...data,
    threads: data.threads.map((thread) => {
      const root = gone.get(thread.id);
      if (root) return { ...thread, ...root, replies: [] };
      return {
        ...thread,
        replies: thread.replies
          .filter((reply) => !underWithdrawn(reply.id))
          .map((reply) => gone.get(reply.id) ?? reply),
      };
    }),
  };
}

function CommentHead({ name, replyTo, time }: { name: string; replyTo?: string | undefined; time?: string }) {
  return (
    <span className="message__author">
      {name}
      {replyTo ? (
        <>
          {" "}
          <span className="comment__reply-to">回复 {replyTo}</span>
        </>
      ) : null}
      {time ? <span className="comment__time"> {time}</span> : null}
    </span>
  );
}

/** 撤回了的消息、照片只留一行占位（交互稿 I3）。 */
function withdrawnText(item: WithdrawnTimelineItem): string {
  if (item.withdrawnBy === "subject") return "一张照片已按被拍的人要求移除";
  return `${item.author.nickname}撤回了${item.was === "photo" ? "一张照片" : "一条消息"}`;
}

function WithdrawnLine({ id, text }: { id: string; text: string }) {
  return (
    <p className="muted" data-item-id={id} data-withdrawn>
      {text}
    </p>
  );
}

function CommentItem({
  groupId,
  comment,
  reply,
  mine,
  contributeTo,
  sentNotes,
  targeted,
  onWithdraw,
  onReply,
}: {
  groupId: string;
  comment: PhotoComment;
  reply: boolean;
  mine: boolean;
  /** 自己的评论可以“写进朋友主页”（交互稿 v2 F1，别人的评论没有这一项）。 */
  contributeTo: string;
  /** 自己送出过的：送给谁、对方收没收。 */
  sentNotes: readonly string[];
  targeted: boolean;
  /** 自己的评论可以撤回（交互稿 v2 I3），确认后才提交。 */
  onWithdraw: () => void;
  onReply: () => void;
}) {
  const { navigate } = useRouter();
  const name = mine ? `${comment.author.nickname}（我）` : comment.author.nickname;
  if (comment.withdrawn) {
    return (
      <div className="comment" data-comment-id={comment.id} data-reply={reply || undefined} data-withdrawn>
        <p className="muted">{comment.author.nickname}撤回了一条评论</p>
      </div>
    );
  }
  return (
    <div
      className="comment"
      data-comment-id={comment.id}
      data-reply={reply || undefined}
      data-targeted={targeted || undefined}
    >
      <Avatar name={comment.author.nickname} size="s" />
      <div className="message__stack">
        <CommentHead name={name} replyTo={comment.replyTo?.author.nickname} time={postTime(comment.createdAt)} />
        <p className="message__body">{comment.text}</p>
        <div className="comment__foot">
          <ReactionBar groupId={groupId} target={{ type: "comment", id: comment.id }} summary={comment.reactions} />
          <TextAction onClick={onReply}>回复</TextAction>
          {mine ? <TextAction onClick={() => navigate(contributeTo)}>写进朋友主页</TextAction> : null}
          {mine ? (
            <TextAction tone="danger" onClick={onWithdraw}>
              撤回
            </TextAction>
          ) : null}
        </div>
        {mine
          ? sentNotes.map((note) => (
              <span key={note} className="comment__note">
                {note}
              </span>
            ))
          : null}
      </div>
    </div>
  );
}

function PendingCommentItem({ entry, reply, nickname }: { entry: CommentEntry; reply: boolean; nickname: string }) {
  return (
    <div className="comment" data-client-id={entry.clientId} data-reply={reply || undefined} data-state={entry.status}>
      <Avatar name={nickname} size="s" />
      <div className="message__stack">
        <CommentHead name={`${nickname}（我）`} replyTo={entry.replyTo?.nickname} />
        <p className="message__body">{entry.text}</p>
        <SendState
          status={entry.status}
          error={entry.error}
          onRetry={entry.retryable ? () => retrySend(entry.clientId) : undefined}
          onDiscard={() => discardSend(entry.clientId)}
        />
      </div>
    </div>
  );
}
