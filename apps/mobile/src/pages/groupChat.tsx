import {
  COMMENT_MAX_LENGTH,
  type GameQuote,
  type GroupDetail,
  type GroupWelcomeResponse,
  MESSAGE_MAX_LENGTH,
  type MeResponse,
  type NoticeTimelineItem,
  type PhotoComment,
  type PhotoDiscussionResponse,
  type PhotoInfo,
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
import { fetchDiscussion, fetchMyGroups } from "../api/chat.js";
import { fetchWelcome } from "../api/friends.js";
import { fetchSentEntries } from "../api/profile.js";
import { type Loaded, useLatest, useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import {
  draftKeys,
  EMPTY_COMMENT_DRAFT,
  groupDraftText,
  isEmptyCommentDraft,
  type ReplyTarget,
  useDraft,
} from "../state/drafts.js";
import { useGamePolling } from "../state/game.js";
import { noteHint, useGroupReactions, wantsLongPressHint } from "../state/groupReactions.js";
import { type GroupViewId, readGroupView, saveGroupViewMode, saveViewAnchor } from "../state/groupView.js";
import {
  type CommentEntry,
  discardSend,
  type OutboxEntry,
  queueComment,
  queueMessage,
  retrySend,
  useOutbox,
} from "../state/outbox.js";
import {
  Avatar,
  Button,
  ButtonLink,
  Empty,
  FloatingLink,
  Note,
  Segmented,
  SendState,
  Skeleton,
  TextAction,
} from "../ui/atoms.js";
import { Composer } from "../ui/Composer.js";
import { List, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { reveal } from "../ui/reveal.js";
import { Section } from "../ui/Section.js";
import { SwipeViews } from "../ui/SwipeViews.js";
import { isAtEnd, scrollItemToTop, topVisibleItem, useScrollSettle } from "../ui/scrollAnchor.js";
import { SignInForm } from "./account.js";
import { PendingPhotoPost, PendingTextBubble, PhotoPost, TextBubble, TimeRow } from "./chatParts.js";
import { excerpt, needsTime, postTime, timeMarks } from "./chatText.js";
import { useCommentRow } from "./commentRow.js";
import { InvitePrompt } from "./contactInvite.js";
import { contributeSearch } from "./contributeSource.js";
import { IncomingPulls } from "./friends.js";
import {
  GameBar,
  GameEntrySheet,
  type GameFocusTarget,
  GamePreviewSheet,
  GameTimelineCard,
  GameUiContext,
} from "./game.js";
import { GamePanel } from "./gamePanel.js";
import { quoteBar } from "./gameSocial.js";
import { MessageActionsProvider, type ReplyRequest } from "./messageRow.js";
import { LoadFailed, UnavailablePage } from "./parts.js";
import { GroupPhotoWall, WallComposer } from "./photoWall.js";
import { sentStatusText } from "./profileParts.js";
import { reportPath } from "./reportTarget.js";
import { mergeItems, useTimeline, withSent } from "./timelineData.js";

export { CHAT_POLL_MS } from "./timelineData.js";

/** B1 群聊列表：我所在的群；有没发出去的消息或评论时显示 [草稿]。别人拉我进群的卡片在最上面（FEY-C-30 L4）。 */
export function ChatsPage() {
  const [loaded, reload, refresh] = useLoad(fetchMyGroups, "groups");
  // 重读时先留着上一次读到的，不闪成骨架。
  const groups = useLatest(loaded);
  const actions = <NavAction icon="plus" label="新建群" to={pathTo("groupNew")} />;
  let body: ReactNode = <Skeleton />;
  if (groups.state === "error" && groups.failure.error.error === "network") {
    body = (
      <LoadFailed network retry={reload}>
        没有群聊
      </LoadFailed>
    );
  } else if (groups.state === "error" && groups.failure.status === 401) {
    body = <SignInForm />;
  } else if (groups.state === "error" || (groups.state === "ok" && groups.data.groups.length === 0)) {
    // 空状态带一个主按钮“建群”，和导航栏的“＋”去同一页。
    body = (
      <Empty icon="chats" action={<ButtonLink to={pathTo("groupNew")}>建群</ButtonLink>}>
        没有群聊
      </Empty>
    );
  } else if (groups.state === "ok") {
    body = (
      <List label="群聊">
        {groups.data.groups.map((group) => {
          const draft = groupDraftText(group.id);
          return (
            <Row
              key={group.id}
              to={pathTo("group", { groupId: group.id })}
              leading={<Avatar name={group.name} id={group.id} />}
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
    <Page title="群聊" actions={actions} onRefresh={groups.state === "ok" ? refresh : undefined}>
      <IncomingPulls />
      {body}
    </Page>
  );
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
    const target = items.findLast((item) => (item.kind === "text" || item.kind === "photo") && item.author.id !== meId);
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

/**
 * 群聊展示模式的参数：start 是翻到最早时放在最上面的一行（“某人 拉你进了群”）；
 * onRenamed：开着时有人改了群名（时间线上新出现“某某把群名改成了……”），群聊页重读标题。
 */
interface GroupViewProps {
  groupId: string;
  start?: ReactNode;
  onRenamed?: () => void;
}

/**
 * B2 群聊时间线：文字和照片混排，照片卡只显示评论数；C3 发送中和失败重试在原位。
 * 进来时停在最新处（最下面）；上次往上翻着离开的，回到那条（每群只存本机，FEY-C-10 M3、M4）。
 */
function GroupTimeline({ groupId, start, onRenamed }: GroupViewProps) {
  const [me] = useLoad(fetchMe, "me");
  const { timeline, loadOlder, reload } = useTimeline(groupId);
  const container = useRef<HTMLDivElement>(null);
  // 进来时记下的位置只读一次：之后滚动会不停地改它。
  const anchor = useRef(readGroupView(groupId).anchors.timeline ?? null);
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
    return mergeItems(withSent(timeline.items, sent), withdrawnItems);
  }, [timeline, mine, withdrawnItems]);
  const pending = mine.filter((entry) => entry.status !== "sent");
  const starts = timeline.state === "ok" ? timeline.starts : null;
  const marks = useMemo(() => timeMarks(items, starts ?? []), [items, starts]);
  const meId = me.state === "ok" ? me.data.id : null;
  const hintFor = useLongPressHint(groupId, timeline.state === "ok" ? items : null, meId);
  useRenameWatch(timeline.state === "ok" ? items : null, onRenamed);

  // 停在最下面时，后读到内容的群活动卡片变高了也接着停在最下面（V-187）：内容变高不触发滚动事件，
  // 所以按最后一次滚动时在不在底部算；进来时滚到底算在底部，回到上次停的那条算不在底部。
  const pinned = useRef(true);
  // 第一次读到时滚到最底下；上次停在别处、那条还在这一页里时滚回那条。
  const loaded = timeline.state === "ok";
  useEffect(() => {
    if (!loaded) return;
    const saved = anchor.current;
    const element = saved ? container.current?.querySelector(`[data-item-id="${saved.itemId}"]`) : null;
    if (element) {
      scrollItemToTop(element);
      // 记着那条说明离开时不在最下面。回到的那条本来就在顶部时页面不滚、没有滚动事件；卡片还没读到、
      // 整页不满一屏时又会被当成在底部。这两种都要停在那条，不跟着卡片变高滚到最新处（FEY-C-109）。
      pinned.current = false;
    } else {
      scrollToEnd();
      pinned.current = true;
    }
  }, [loaded]);
  // 滚动停下时记下停在哪条；在最下面时不记具体哪条（回来还是最新处）。
  useScrollSettle(() => {
    const element = isAtEnd() ? null : topVisibleItem(container.current);
    const item = element ? items.find((candidate) => candidate.id === element.dataset.itemId) : undefined;
    saveViewAnchor(groupId, "timeline", item ? { itemId: item.id, createdAt: item.createdAt } : null);
  }, loaded);
  useEffect(() => {
    const onScroll = () => {
      pinned.current = isAtEnd();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const keepAtEnd = useCallback(() => {
    if (pinned.current) scrollToEnd();
  }, []);
  // 发出新内容、或者没发出去时滚到最底下，让原位的状态和“重试”看得见。
  const pendingKey = pending.map((entry) => `${entry.clientId}:${entry.status}`).join(",");
  useEffect(() => {
    if (pendingKey) scrollToEnd();
  }, [pendingKey]);

  if (timeline.state === "loading") return <Skeleton variant="chat" />;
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
  // 正在发的按现在的时间接着最新一批算：要插时间行时插在第一条正在发的上面，发出去以后换成服务器的时间，位置不变。
  const lastShown = items.findLast((item) => marks.has(item.id))?.createdAt;
  const now = new Date();
  const pendingTime =
    pending.length > 0 && (!lastShown || needsTime(new Date(lastShown), now)) ? now.toISOString() : null;
  return (
    <MessageActionsProvider value={actions}>
      <div className="timeline" data-view="timeline" ref={container}>
        {timeline.hasMore ? null : start}
        {timeline.hasMore ? (
          <div className="actions">
            <Button variant="secondary" disabled={timeline.loadingOlder} onClick={() => void loadOlder()}>
              {timeline.olderError ? "没读到，重试" : "更早的消息"}
            </Button>
          </div>
        ) : null}
        {items.length === 0 && pending.length === 0 ? <Empty>没有消息</Empty> : null}
        {items.map((item, index) => {
          const time = marks.has(item.id) ? <TimeRow key={`time-${item.id}`} at={item.createdAt} /> : null;
          const hint =
            item.id === hintFor?.itemId ? <LongPressHint key={`hint-${item.id}`} leaving={hintFor.leaving} /> : null;
          // 同一个人连着发的：只在第一条显示头像和名字，后面的紧跟着（时间行、新人提示插在中间时不算连着）。
          const follow =
            !time && !hint && authorOf(items[index - 1]) !== null && authorOf(items[index - 1]) === authorOf(item);
          if (item.kind === "text")
            return [
              time,
              hint,
              <TextBubble key={item.id} item={item} mine={item.author.id === meId} follow={follow} />,
            ];
          if (item.kind === "photo") {
            const mineReplies = replies.filter((entry) => entry.photoId === item.photo.id);
            const added = mineReplies.filter((entry) => entry.status === "sent").length;
            return [
              time,
              hint,
              <PhotoPost
                key={item.id}
                itemId={item.id}
                photo={added ? { ...item.photo, commentCount: item.photo.commentCount + added } : item.photo}
                mine={item.photo.author.id === meId}
                layout="paper"
                follow={follow}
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
          if (item.kind === "game") return [time, <GameTimelineCard key={item.id} item={item} onResize={keepAtEnd} />];
          if (item.kind === "notice")
            return [
              time,
              <Note key={item.id} itemId={item.id}>
                {noticeText(item, meId)}
              </Note>,
            ];
          return [time, <WithdrawnLine key={item.id} id={item.id} text={withdrawnText(item)} />];
        })}
        {pendingTime ? <TimeRow at={pendingTime} /> : null}
        {pending.map((entry, index) => {
          // 正在发的都是我的：紧跟在我自己的上一条（或上一条正在发的）后面，上面插了时间行时不算。
          const follow = index > 0 || (!pendingTime && meId !== null && authorOf(items.at(-1)) === meId);
          return entry.kind === "photo" ? (
            <PendingPhotoPost
              key={entry.clientId}
              entry={entry}
              nickname={nickname}
              onImageLoad={scrollToEnd}
              layout="paper"
              follow={follow}
            />
          ) : entry.kind === "message" ? (
            <PendingTextBubble key={entry.clientId} entry={entry} nickname={nickname} follow={follow} />
          ) : null;
        })}
        <InvitePrompt groupId={groupId} />
      </div>
    </MessageActionsProvider>
  );
}

/**
 * 读到时间线以后又出现了新的改群名提示（别人刚改的，补拉到的）：叫群聊页重读一次标题。
 * 第一次读到的、回到页面时存着的不算，那时群名本来就是一起读的。
 */
function useRenameWatch(items: readonly TimelineItem[] | null, onRenamed: (() => void) | undefined) {
  const last = items ? (items.findLast((item) => item.kind === "notice")?.id ?? null) : undefined;
  const seen = useRef<string | null | undefined>(undefined);
  const notify = useRef(onRenamed);
  notify.current = onRenamed;
  useEffect(() => {
    if (last === undefined) return;
    if (seen.current !== undefined && seen.current !== last) notify.current?.();
    seen.current = last;
  }, [last]);
}

/** 时间线里一条的作者（撤回的占位、系统提示不算，后面的一条重新显示头像和名字）。 */
function authorOf(item: TimelineItem | undefined): string | null {
  if (item?.kind === "text") return item.author.id;
  if (item?.kind === "photo") return item.photo.author.id;
  return null;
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
 * 群聊页的展示模式：聊天时间线和照片墙（FEY-C-10 方案 A）。顶部“聊天 / 照片墙”切换按这里的顺序排；
 * 以后再加模式时在这里登记一项（编号加进 state/groupView.ts 的 GroupViewId），路由不用改。
 */
export const GROUP_VIEWS = {
  timeline: { label: "聊天", Component: GroupTimeline },
  wall: { label: "照片墙", Component: GroupPhotoWall },
} as const satisfies Record<GroupViewId, { label: string; Component: ComponentType<GroupViewProps> }>;

const VIEW_ORDER = Object.keys(GROUP_VIEWS) as GroupViewId[];

const VIEW_OPTIONS = VIEW_ORDER.map((value) => ({
  value,
  label: GROUP_VIEWS[value].label,
}));

/** 底部输入条上方“回复 某人：原话”里原话的样子：照片写 [照片] 加配文。 */
function replyQuote(request: Exclude<ReplyRequest, { kind: "comment" }>): string {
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
  const [group, reloadGroup, refreshGroup] = useLoad(() => fetchGroup(groupId), groupId);
  const [welcome] = useLoad(() => fetchWelcome(groupId), `welcome/${groupId}`);
  const [me] = useLoad(fetchMe, "me");
  const [draft, setDraft] = useDraft<string>(draftKeys.message(groupId), "", isBlank);
  const [replying, setReplying] = useState<Exclude<ReplyRequest, { kind: "comment" }> | null>(null);
  const [photoReplies, setPhotoReplies] = useState<readonly string[]>([]);
  // 每群记住的模式（只存本机）；新群、没切换过的群是聊天模式。
  const [view, setView] = useState<GroupViewId>(() => readGroupView(groupId).view);
  // 照片墙里正在给哪张照片写评论：底部弹出评论输入条（FEY-C-10 A5）；长按缩略里的评论点“回复”时带上回复对象。
  const [commenting, setCommenting] = useState<{ photo: PhotoInfo; replyTo: ReplyTarget | null } | null>(null);
  // 群活动（FEY-C-101）：输入栏“＋”弹出的群活动面板、预览，和打开着的那一局的游戏面板。
  const [gameSheet, setGameSheet] = useState<"entry" | "preview" | null>(null);
  const [panel, setPanel] = useState<{ gameId: string; focus: GameFocusTarget | null } | null>(null);
  // 引用到群聊（FEY-C-105）：输入栏上方的引用条；取消就不发，输入框里原有的草稿不变。
  const [quoting, setQuoting] = useState<GameQuote | null>(null);
  const panelGameId = panel?.gameId ?? null;
  useGamePolling(groupId, panelGameId);
  const meId = me.state === "ok" ? me.data.id : null;
  const input = useRef<HTMLInputElement>(null);
  const gameUi = useMemo(
    () => ({
      groupId,
      meId,
      openPanel: (gameId: string, focus?: GameFocusTarget) => setPanel({ gameId, focus: focus ?? null }),
      quote: (quote: GameQuote) => {
        setPanel(null);
        setReplying(null);
        setQuoting(quote);
        window.requestAnimationFrame(() => input.current?.focus());
      },
    }),
    [groupId, meId],
  );
  const actions = useMemo(
    () => ({
      reply: (request: ReplyRequest) => {
        if (request.kind === "comment") {
          setCommenting({ photo: request.photo, replyTo: request.target });
          return;
        }
        if (view === "wall" && request.kind === "photo") {
          setCommenting({ photo: request.photo, replyTo: null });
          return;
        }
        setQuoting(null);
        setReplying(request);
        input.current?.focus();
      },
    }),
    [view],
  );
  // 弹出评论输入条后，把那张照片滚到输入条上方看得见的位置。
  const commentingId = commenting?.photo.id;
  useEffect(() => {
    if (commentingId) reveal(document.querySelector(`[data-ui="wall-post"][data-photo-id="${commentingId}"]`));
  }, [commentingId]);

  if (group.state === "error")
    return <UnavailablePage title="群聊" failure={group.failure} retry={reloadGroup} missing="没有这个群" />;
  if (group.state === "loading") return <Page title="群聊">{null}</Page>;

  const View = GROUP_VIEWS[view].Component;
  const switchView = (next: GroupViewId) => {
    saveGroupViewMode(groupId, next);
    setView(next);
    setReplying(null);
    setQuoting(null);
    setCommenting(null);
  };
  const send = (text: string) => {
    if (quoting) {
      queueMessage(groupId, text, [], quoting);
    } else if (replying?.kind === "photo") {
      const clientId = queueComment(groupId, replying.photo.id, text, null);
      setPhotoReplies((list) => [...list, clientId]);
    } else if (replying?.kind === "text") {
      const mention = `@${replying.author.nickname}`;
      queueMessage(groupId, text.startsWith(mention) ? text : `${mention} ${text}`, [replying.author.id]);
    } else {
      queueMessage(groupId, text);
    }
    setReplying(null);
    setQuoting(null);
    setDraft("");
  };
  let footer: ReactNode = null;
  if (view === "timeline") {
    footer = (
      <Composer
        placeholder="发消息"
        value={draft}
        onChange={setDraft}
        onSend={send}
        maxLength={replying?.kind === "photo" ? COMMENT_MAX_LENGTH : MESSAGE_MAX_LENGTH}
        inputRef={input}
        quote={
          quoting
            ? { ...quoteBar(quoting), onCancel: () => setQuoting(null), cancelLabel: "取消引用" }
            : replying
              ? { text: replyQuote(replying), onCancel: () => setReplying(null) }
              : null
        }
        leading={<NavAction icon="camera" label="发照片" to={`${pathTo("compose")}?group=${groupId}`} />}
        trailing={
          <span className="composer__more">
            <NavAction icon="plus" label="群活动" onClick={() => setGameSheet("entry")} />
          </span>
        }
      />
    );
  } else if (commenting) {
    footer = (
      <WallComposer
        key={`${commenting.photo.id}:${commenting.replyTo?.commentId ?? ""}`}
        photo={commenting.photo}
        replyTo={commenting.replyTo}
        onSend={(text, replyTo) => {
          queueComment(groupId, commenting.photo.id, text, replyTo);
          setCommenting(null);
        }}
        onClose={() => setCommenting(null)}
      />
    );
  }
  return (
    <Page
      title={group.data.name}
      subtitle={`${group.data.members.length} 人`}
      actions={<NavAction icon="more" label="群设置" to={pathTo("groupSettings", { groupId })} />}
      toolbar={<Segmented label="展示模式" options={VIEW_OPTIONS} value={view} onChange={switchView} />}
      footer={footer}
    >
      <GameUiContext value={gameUi}>
        {view === "timeline" ? <GameBar groupId={groupId} /> : null}
        <MessageActionsProvider value={actions}>
          <PhotoRepliesContext value={photoReplies}>
            <SwipeViews
              index={VIEW_ORDER.indexOf(view)}
              count={VIEW_ORDER.length}
              onSwitch={(next) => switchView(VIEW_ORDER[next] ?? view)}
            >
              <View
                key={view}
                groupId={groupId}
                start={joinedNote(welcome, me, group.data)}
                onRenamed={() => void refreshGroup()}
              />
            </SwipeViews>
          </PhotoRepliesContext>
        </MessageActionsProvider>
        {gameSheet === "entry" ? (
          <GameEntrySheet
            groupId={groupId}
            onClose={() => setGameSheet(null)}
            onPreview={() => setGameSheet("preview")}
          />
        ) : null}
        {gameSheet === "preview" ? <GamePreviewSheet groupId={groupId} onClose={() => setGameSheet(null)} /> : null}
        {panel ? (
          <GamePanel
            key={`${panel.gameId}:${panel.focus?.answerId ?? ""}`}
            groupId={groupId}
            gameId={panel.gameId}
            focus={panel.focus}
            onClose={() => setPanel(null)}
          />
        ) : null}
      </GameUiContext>
      {view === "wall" && !commenting ? (
        <FloatingLink to={`${pathTo("compose")}?group=${groupId}`} icon="camera" label="发照片" />
      ) : null}
    </Page>
  );
}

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

/**
 * B3 以照片为根的讨论、B4 定向回复：回复缩进一级并写明“回复 某人”；评论点了就提交，失败原位重试。
 * 一批照片（FEY-C-87）在这里看大图，左右滑看整批，从地址里 ?image= 那一张看起。
 */
export function PhotoPage() {
  const groupId = useParam("groupId") ?? "";
  const photoId = useParam("photoId") ?? "";
  const [discussion, reload] = useLoad(() => fetchDiscussion(groupId, photoId), `discussion/${groupId}/${photoId}`);
  const [me] = useLoad(fetchMe, "me");
  // 自己的评论送到了谁的主页、对方收没收（交互稿 v2 F4，只有作者自己看得到）。以服务器为准，进页面时重读。
  const [sent] = useLoad(fetchSentEntries, `sent/${groupId}/${photoId}`);
  const outbox = useOutbox();
  const { back, location } = useRouter();
  const startImage = Number(new URLSearchParams(location.search).get("image")) || 0;
  const [draft, setDraft] = useDraft(draftKeys.comment(groupId, photoId), EMPTY_COMMENT_DRAFT, isEmptyCommentDraft);
  const input = useRef<HTMLInputElement>(null);
  // 刚撤回、服务器那份还没重读的评论（换成占位，回复一起去掉）。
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
  if (discussion.state === "loading")
    return (
      <Page title="照片">
        <Skeleton variant="cards" rows={1} />
      </Page>
    );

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
    setDraft(EMPTY_COMMENT_DRAFT);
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
        <PhotoPost photo={photo} linked={false} mine={mine} start={startImage} />
      </MessageActionsProvider>
      <Section title={count ? `评论 ${count}` : "评论"}>
        {lines.length ? (
          <div className="comments">
            {lines.map((line) =>
              line.kind === "comment" ? (
                <CommentItem
                  key={line.comment.id}
                  groupId={groupId}
                  photoId={photoId}
                  comment={line.comment}
                  reply={line.reply}
                  mine={line.comment.author.id === meId}
                  contributeTo={`${pathTo("contribute", { groupId })}${contributeSearch({ kind: "comment", photoId, commentId: line.comment.id })}`}
                  sentNotes={sentNotes(line.comment.id)}
                  targeted={draft.replyTo?.commentId === line.comment.id}
                  onWithdrawn={(comment) => setWithdrawnComments((list) => [...list, comment])}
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

/** 系统提示（FEY-C-88）：“阿哲把群名改成了“周末爬山””，自己改的写“你”。 */
function noticeText(item: NoticeTimelineItem, meId: string | null): string {
  const who = item.author.id === meId ? "你" : item.author.nickname;
  return `${who}把群名改成了“${item.name}”`;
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

/**
 * 讨论里的一条评论或回复：长按气泡出 v2 F1 菜单（useCommentRow），评论下面的回应条和菜单里的表情是同一份回应。
 * 自己的评论旁另有“写进朋友主页”“撤回”文字按钮，和菜单里的同一项走同一个流程。
 */
function CommentItem({
  groupId,
  photoId,
  comment,
  reply,
  mine,
  contributeTo,
  sentNotes,
  targeted,
  onWithdrawn,
  onReply,
}: {
  groupId: string;
  photoId: string;
  comment: PhotoComment;
  reply: boolean;
  mine: boolean;
  /** 自己的评论可以“写进朋友主页”（交互稿 v2 F1，别人的评论没有这一项）。 */
  contributeTo: string;
  /** 自己送出过的：送给谁、对方收没收。 */
  sentNotes: readonly string[];
  targeted: boolean;
  /** 自己的评论可以撤回（交互稿 v2 I3），确认后才提交；成功后给服务器的占位。 */
  onWithdrawn: (comment: PhotoComment) => void;
  onReply: () => void;
}) {
  const { navigate } = useRouter();
  const row = useCommentRow({ groupId, photoId, comment, mine, react: true, onReply, onWithdrawn });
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
      {...row.row}
    >
      <Avatar name={comment.author.nickname} id={comment.author.id} size="s" />
      <div className="message__stack">
        <CommentHead name={name} replyTo={comment.replyTo?.author.nickname} time={postTime(comment.createdAt)} />
        <button type="button" className="message__body" aria-haspopup="dialog" {...row.area}>
          {comment.text}
        </button>
        <div className="comment__foot">
          {row.strip}
          <TextAction onClick={onReply}>回复</TextAction>
          {mine ? <TextAction onClick={() => navigate(contributeTo)}>写进朋友主页</TextAction> : null}
          {mine ? (
            <TextAction tone="danger" onClick={row.withdraw}>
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
      {row.overlays}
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
