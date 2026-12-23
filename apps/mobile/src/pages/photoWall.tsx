import {
  CHAT_DEFAULTS,
  COMMENT_MAX_LENGTH,
  type PhotoComment,
  type PhotoDiscussionResponse,
  type PhotoInfo,
  type PhotoTimelineItem,
  type TimelineItem,
} from "@friends-eye/shared";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchMe } from "../api/account.js";
import { batchImageSrc, batchImages, fetchDiscussion } from "../api/chat.js";
import { useLoad, useReloadOnVisible } from "../api/useLoad.js";
import { usePageRefresh } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { Link, useRouter } from "../router/Router.js";
import { draftKeys, EMPTY_COMMENT_DRAFT, isEmptyCommentDraft, type ReplyTarget, useDraft } from "../state/drafts.js";
import { compareAnchor, readGroupView, saveViewAnchor, saveWallSeen, type ViewAnchor } from "../state/groupView.js";
import { type CommentEntry, discardSend, type OutboxEntry, retrySend, useOutbox } from "../state/outbox.js";
import { Avatar, Button, Chip, Empty, SendState, Skeleton } from "../ui/atoms.js";
import { Composer } from "../ui/Composer.js";
import { GESTURE, ignoreTaps } from "../ui/gestures.js";
import { Icon } from "../ui/Icon.js";
import { NavAction } from "../ui/NavBar.js";
import { PhotoCarousel } from "../ui/PhotoBatch.js";
import { scrollItemToTop, topVisibleItem, useScrollSettle } from "../ui/scrollAnchor.js";
import { discussionPath, PendingPhotoPost } from "./chatParts.js";
import { commentLabel, excerpt, photoLabel, postTime } from "./chatText.js";
import { useCommentRow } from "./commentRow.js";
import { MessageActionsProvider, useMessageActions, useMessageRow } from "./messageRow.js";
import { mergeItems, useTimeline, withSent } from "./timelineData.js";

/** 照片墙一页读多少条时间线（只留其中的照片，一页读满服务器允许的上限）。 */
export const WALL_PAGE_SIZE = CHAT_DEFAULTS.pageSizeLimit;
/** 每张照片下面的评论缩略最多几条（最新的），超过时末尾加“共 N 条评论 ›”（FEY-C-10 默认值 5）。 */
export const WALL_COMMENT_PREVIEW = 2;
/** 一页里一张照片都没有、或者还没翻到上次停的那张时，自动接着往前翻最多几页。 */
export const WALL_AUTO_PAGES = 5;
/** 离页面顶部不到这么多（像素）算在最上面：新照片直接看得到，不用提示。 */
const WALL_TOP_SLACK_PX = 48;

const atTop = () => window.scrollY <= WALL_TOP_SLACK_PX;

const anchorOf = (item: { id: string; createdAt: string }): ViewAnchor => ({
  itemId: item.id,
  createdAt: item.createdAt,
});

/** 照片墙的参数：groupId 是哪个群。 */
interface WallProps {
  groupId: string;
}

/**
 * FEY-C-10 方案 A 单列图文流：只列本群的照片，最新的在上。每条是发布人、时间、配文、大图、回应条和评论缩略，
 * 能直接点表情、写评论；点开进同一个讨论页。每群记住停在哪张（只存本机），回来时滚回去，
 * 离开期间的新照片只在顶部提示“↑ N 张新照片”，点了才回到最上面（M3、M4）。
 */
export function GroupPhotoWall({ groupId }: WallProps) {
  const [me] = useLoad(fetchMe, "me");
  const { timeline, loadOlder, reload, refresh } = useTimeline(groupId, WALL_PAGE_SIZE);
  usePageRefresh(refresh);
  const outbox = useOutbox();
  const container = useRef<HTMLDivElement>(null);
  // 进来时记下的位置只读一次：之后滚动会不停地改它。
  const memory = useRef(readGroupView(groupId));
  const [restored, setRestored] = useState(false);
  const autoPages = useRef(0);
  const meId = me.state === "ok" ? me.data.id : null;
  // 刚撤回的照片：换成服务器给的占位，照片墙只列照片，于是不再显示（FEY-C-24 I3）。
  const [withdrawnItems, setWithdrawnItems] = useState<readonly TimelineItem[]>([]);
  const actions = useMemo(
    () => ({
      withdrawn: (_target: unknown, item: TimelineItem) => setWithdrawnItems((list) => [...list, item]),
    }),
    [],
  );

  const mine = useMemo(
    () => outbox.filter((entry) => entry.groupId === groupId && entry.kind === "photo"),
    [outbox, groupId],
  );
  const photos = useMemo(() => {
    if (timeline.state !== "ok") return [];
    const sent = mine.flatMap((entry) => (entry.kind === "photo" && entry.sent ? [entry.sent] : []));
    return mergeItems(withSent(timeline.items, sent), withdrawnItems)
      .filter((item): item is PhotoTimelineItem => item.kind === "photo")
      .reverse();
  }, [timeline, mine, withdrawnItems]);
  const pending = mine.filter((entry) => entry.status !== "sent");

  const ready = timeline.state === "ok" && !timeline.loadingOlder;
  const hasMore = timeline.state === "ok" && timeline.hasMore && !timeline.olderError;
  const loadMore = useCallback(() => {
    autoPages.current += 1;
    void loadOlder();
  }, [loadOlder]);

  // 回到上次停的那张；它被撤回了就停在后面相邻的一张（更早的）。还没翻到时接着往前翻几页。
  useEffect(() => {
    if (!ready || restored) return;
    const anchor = memory.current.anchors.wall;
    if (anchor) {
      const target =
        photos.find((photo) => photo.id === anchor.itemId) ??
        photos.find((photo) => compareAnchor(anchorOf(photo), anchor) < 0);
      if (!target && hasMore && autoPages.current < WALL_AUTO_PAGES) {
        loadMore();
        return;
      }
      const element = target ? container.current?.querySelector(`[data-item-id="${target.id}"]`) : null;
      if (element) scrollItemToTop(element);
      else window.scrollTo(0, 0);
    } else {
      window.scrollTo(0, 0);
    }
    setRestored(true);
  }, [ready, restored, photos, hasMore, loadMore]);

  // 这一页里一张照片都没有：接着往前翻，免得有照片却显示空。
  useEffect(() => {
    if (ready && restored && photos.length === 0 && hasMore && autoPages.current < WALL_AUTO_PAGES) loadMore();
  }, [ready, restored, photos.length, hasMore, loadMore]);

  // 看到过的最新一张：比它新的（别人发的）算新照片。第一次进照片墙时现有的都算看过。
  const [seen, setSeen] = useState<ViewAnchor | null>(memory.current.wallSeen);
  const newest = photos[0];
  const markSeen = useCallback(() => {
    if (!newest) return;
    const anchor = anchorOf(newest);
    setSeen((current) => (current && compareAnchor(current, anchor) >= 0 ? current : anchor));
    saveWallSeen(groupId, anchor);
  }, [newest, groupId]);
  useEffect(() => {
    if (restored && (seen === null || atTop())) markSeen();
  }, [restored, seen, markSeen]);
  const fresh = seen
    ? photos.filter((photo) => photo.author.id !== meId && compareAnchor(anchorOf(photo), seen) > 0).length
    : 0;

  // 滚动停下时记下停在哪张：在最上面时不记具体哪张（回来还是最上面），顺便把新照片算作看过。
  useScrollSettle(() => {
    if (atTop()) {
      saveViewAnchor(groupId, "wall", null);
      markSeen();
      return;
    }
    const element = topVisibleItem(container.current);
    const photo = photos.find((candidate) => candidate.id === element?.dataset.itemId);
    if (photo) saveViewAnchor(groupId, "wall", anchorOf(photo));
  }, restored);

  if (timeline.state === "loading") return <Skeleton variant="cards" rows={2} />;
  if (timeline.state === "error") {
    const network = timeline.failure.error.error === "network";
    return (
      <>
        <Empty>{network ? "网络连不上" : "没有读到照片"}</Empty>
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
  // 自动往前翻的几页里不显示按钮；翻够了、或者往前翻没读到时给“更早的照片 / 没读到，重试”。
  const showMore =
    timeline.hasMore && (photos.length > 0 || autoPages.current >= WALL_AUTO_PAGES || timeline.olderError);
  return (
    <MessageActionsProvider value={actions}>
      <div className="timeline" data-view="wall" ref={container}>
        {fresh > 0 ? (
          <div className="wall__fresh">
            <Chip
              onClick={() => {
                window.scrollTo(0, 0);
                markSeen();
              }}
            >
              ↑ {fresh} 张新照片
            </Chip>
          </div>
        ) : null}
        {pending.map((entry) =>
          entry.kind === "photo" ? <PendingPhotoPost key={entry.clientId} entry={entry} nickname={nickname} /> : null,
        )}
        {photos.length === 0 && pending.length === 0 && !timeline.hasMore ? (
          <Empty icon="image">还没有照片</Empty>
        ) : null}
        {photos.map((item) => (
          <WallPost
            key={item.id}
            itemId={item.id}
            photo={item.photo}
            mine={item.photo.author.id === meId}
            nickname={nickname}
            meId={meId}
          />
        ))}
        {showMore || timeline.loadingOlder ? (
          <div className="actions">
            <Button variant="secondary" disabled={timeline.loadingOlder} onClick={loadMore}>
              {timeline.olderError ? "没读到，重试" : "更早的照片"}
            </Button>
          </div>
        ) : null}
      </div>
    </MessageActionsProvider>
  );
}

/** 进到页面里（或者快要滚到）才为真；不支持 IntersectionObserver 的环境一开始就为真。 */
function useNearViewport(): [RefObject<HTMLDivElement | null>, boolean] {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const element = ref.current;
    if (near || !element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      // 上下各提前一屏读评论，滚到时已经读好，不跳。
      { rootMargin: "100% 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  return [ref, near];
}

/** 评论缩略里的一行：服务器上的评论（含刚发出去的），或者正在发、没发出去的那条。 */
type PreviewLine = { kind: "comment"; comment: PhotoComment } | { kind: "pending"; entry: CommentEntry };

/**
 * 这张照片的评论缩略：讨论里没撤回的评论和回复按时间排，取最新几条；本机刚发出、服务器那份还没重读的也算上。
 * 总数以服务器为准，加上刚发出去的；没读到讨论时用照片上的评论数。
 * “共 N 条评论 ›”：读到讨论后，有没列出来的就写；没读到时缩略还是空的，总数超过缩略条数才写。
 */
function previewOf(
  discussion: PhotoDiscussionResponse | null,
  outbox: readonly OutboxEntry[],
  photo: PhotoInfo,
  withdrawn: ReadonlySet<string>,
): { lines: PreviewLine[]; count: number; more: boolean } {
  const entries = outbox.filter(
    (entry): entry is CommentEntry => entry.kind === "comment" && entry.photoId === photo.id,
  );
  const server = discussion ? discussion.threads.flatMap((thread) => [thread, ...thread.replies]) : [];
  const known = new Set(server.map((comment) => comment.id));
  const extra = entries.flatMap((entry) => (entry.sent && !known.has(entry.sent.id) ? [entry.sent] : []));
  const comments = mergeItems(
    server.filter((comment) => !comment.withdrawn && !withdrawn.has(comment.id)),
    extra.filter((comment) => !withdrawn.has(comment.id)),
  );
  const lines: PreviewLine[] = comments.slice(-WALL_COMMENT_PREVIEW).map((comment) => ({ kind: "comment", comment }));
  for (const entry of entries) if (entry.status !== "sent") lines.push({ kind: "pending", entry });
  const added = extra.filter((comment) => !withdrawn.has(comment.id)).length;
  const base = discussion ? comments.length - added : Math.max(0, photo.commentCount - withdrawn.size);
  const count = base + added;
  const shown = Math.min(comments.length, WALL_COMMENT_PREVIEW);
  return { lines, count, more: count > (discussion ? shown : WALL_COMMENT_PREVIEW) };
}

/**
 * 照片墙的一条。消息区只有配文和大图：长按出操作面板（整张卡片高亮），双击快速回应，单击进讨论页（FEY-C-29 v1.2 第 5、7 节）。
 * 一批照片左右滑，右边露出下一张、右上角“1/N”，单击从点的那一张看起（FEY-C-87）。
 */
function WallPost({
  itemId,
  photo: listed,
  mine,
  nickname,
  meId,
}: {
  itemId: string;
  photo: PhotoInfo;
  mine: boolean;
  /** 我的昵称：没发出去的评论前面写谁。 */
  nickname: string;
  /** 我的编号：缩略里哪几条评论是自己的（长按菜单不同）。 */
  meId: string | null;
}) {
  const { navigate } = useRouter();
  const { groupId } = listed;
  const [watch, near] = useNearViewport();
  const [loaded, reloadDiscussion] = useDiscussion(groupId, listed.id, near);
  // 讨论读到了就用它的那份（更新）：回应条、评论数都以服务器为准。
  const photo: PhotoInfo = loaded ? loaded.photo : listed;
  const outbox = useOutbox();
  // 刚在缩略里长按撤回的评论：先去掉，重读讨论后本来就没有了（它下面的回复也一起没了）。
  const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(() => new Set());
  const preview = previewOf(loaded, outbox, photo, withdrawn);
  const to = pathTo("photo", { groupId, photoId: photo.id });
  // 一批里手指按在、或者滑到了第几张：单击从这一张看起。
  const shown = useRef(0);
  const message = useMessageRow({
    groupId,
    target: { type: "photo", id: photo.id },
    summary: photo.reactions,
    kind: "photo",
    mine,
    author: photo.author,
    text: photo.caption,
    photo,
    onTap: () => navigate(discussionPath(groupId, photo.id, shown.current)),
  });
  const images = batchImages(photo);
  const label = photoLabel(photo, images.length);
  const name = mine ? `${photo.author.nickname}（我）` : photo.author.nickname;

  return (
    <article className="card" data-ui="wall-post" data-item-id={itemId} data-photo-id={photo.id} {...message.row}>
      <div className="card__meta">
        <Avatar name={photo.author.nickname} id={photo.author.id} size="card" />
        <span className="card__author">{name}</span>
        <span className="card__time">{postTime(photo.createdAt)}</span>
        <NavAction icon="more" label="更多操作" onClick={message.openActions} />
      </div>
      <PhotoCarousel
        slides={images.map((image) => ({
          key: image.id,
          src: batchImageSrc(photo, image, "thumb"),
          width: image.thumb.width,
          height: image.thumb.height,
        }))}
        label={label}
        onIndex={(index) => {
          shown.current = index;
        }}
        wrap={(content, index) => (
          <Link
            to={discussionPath(groupId, photo.id, index)}
            className="card__link"
            aria-haspopup="dialog"
            {...message.area}
          >
            {content}
          </Link>
        )}
      />
      {photo.caption ? (
        <Link to={to} className="card__link" aria-haspopup="dialog" {...message.area}>
          <p className="card__caption">{photo.caption}</p>
        </Link>
      ) : null}
      <div className="card__foot">
        {message.strip}
        <Link to={to} className="card__comments tap-target" aria-label={commentLabel(photo.commentCount)}>
          <Icon name="comment" />
          {photo.commentCount > 0 ? <span>{photo.commentCount}</span> : null}
        </Link>
      </div>
      <div className="wall-comments" ref={watch}>
        <WallComments
          to={to}
          photo={photo}
          lines={preview.lines}
          count={preview.count}
          more={preview.more}
          nickname={nickname}
          meId={meId}
          onWithdrawn={(comment) => {
            setWithdrawn((ids) => new Set([...ids, comment.id]));
            reloadDiscussion();
          }}
        />
      </div>
      {message.overlays}
    </article>
  );
}

/**
 * 这张照片的讨论（评论缩略要用）：滚到附近才读，回到前台时重读；重读期间和读不到时留着上一次的，
 * 一次都没读到时为 null（评论数用照片上的）。另给一个立即重读（缩略里撤回了评论）。
 */
function useDiscussion(
  groupId: string,
  photoId: string,
  enabled: boolean,
): [PhotoDiscussionResponse | null, () => void] {
  const [data, setData] = useState<PhotoDiscussionResponse | null>(null);
  const [round, setRound] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: round 用来回到前台时重读。
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void fetchDiscussion(groupId, photoId).then((result) => {
      if (live && result.ok) setData(result.data);
    });
    return () => {
      live = false;
    };
  }, [groupId, photoId, enabled, round]);
  const reload = useCallback(() => setRound((value) => value + 1), []);
  useReloadOnVisible(reload);
  return [data, reload];
}

/**
 * 评论缩略：最新两条，超过时“共 N 条评论 ›”；没发出去的原位“没发出去 重试”；最下面“写评论…”。
 * 评论行不属于消息区，不响应双击：单击立即进讨论页，之后一小会儿的点按不响应；长按一条出 v2 F1 菜单（FEY-C-29 v1.2 第 5.1 节）。
 */
function WallComments({
  to,
  photo,
  lines,
  count,
  more,
  nickname,
  meId,
  onWithdrawn,
}: {
  to: string;
  photo: PhotoInfo;
  lines: readonly PreviewLine[];
  count: number;
  /** 写不写“共 N 条评论 ›”。 */
  more: boolean;
  nickname: string;
  meId: string | null;
  onWithdrawn: (comment: PhotoComment) => void;
}) {
  const { reply } = useMessageActions();
  const { navigate } = useRouter();
  const comments = lines.filter((line) => line.kind === "comment");
  let list: ReactNode = null;
  if (comments.length > 0 || more) {
    list = (
      // 点了立即进讨论页：双击的第二下不落到讨论页的“回复”、照片上。评论行自己处理点按（已拦下默认动作），
      // 长按菜单挂在评论行下面，菜单里的点按也会冒泡到这里，都不算点了链接。
      <Link
        to={to}
        className="wall-comments__list"
        onClick={(event) => {
          if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
          ignoreTaps(GESTURE.afterNavigateMs);
        }}
      >
        {comments.map((line) => (
          <PreviewComment
            key={line.comment.id}
            to={to}
            photo={photo}
            comment={line.comment}
            mine={line.comment.author.id === meId}
            onWithdrawn={onWithdrawn}
          />
        ))}
        {more ? <span className="wall-comments__more">共 {count} 条评论 ›</span> : null}
      </Link>
    );
  }
  return (
    <>
      {list}
      {lines.map((line) =>
        line.kind === "pending" ? (
          <div key={line.entry.clientId} className="wall-comments__line" data-state={line.entry.status}>
            <PreviewText author={nickname} replyTo={line.entry.replyTo?.nickname} text={line.entry.text} />
            <SendState
              status={line.entry.status}
              error={line.entry.error}
              onRetry={line.entry.retryable ? () => retrySend(line.entry.clientId) : undefined}
              onDiscard={() => discardSend(line.entry.clientId)}
            />
          </div>
        ) : null,
      )}
      <button
        type="button"
        className="wall-comments__write"
        onClick={() => (reply ? reply({ kind: "photo", photo }) : navigate(to))}
      >
        写评论…
      </button>
    </>
  );
}

/**
 * 缩略里服务器上的一条评论：长按出菜单（照片墙缩略没有回应条，菜单里不放表情），单击进讨论页。
 * 菜单里“回复”弹出评论输入条并带上“回复 某人”，没有照片墙时进讨论页。
 */
function PreviewComment({
  to,
  photo,
  comment,
  mine,
  onWithdrawn,
}: {
  to: string;
  photo: PhotoInfo;
  comment: PhotoComment;
  mine: boolean;
  onWithdrawn: (comment: PhotoComment) => void;
}) {
  const { reply } = useMessageActions();
  const { navigate } = useRouter();
  const target = { commentId: comment.id, nickname: comment.author.nickname, excerpt: excerpt(comment.text ?? "") };
  const row = useCommentRow({
    groupId: photo.groupId,
    photoId: photo.id,
    comment,
    mine,
    react: false,
    // 抬起就换页：这一下补发的 click 和双击的第二下都不落到讨论页上。
    onTap: () => {
      ignoreTaps(GESTURE.afterNavigateMs);
      navigate(to);
    },
    onReply: () => (reply ? reply({ kind: "comment", photo, target }) : navigate(to)),
    onWithdrawn,
  });
  return (
    <>
      <PreviewText
        author={comment.author.nickname}
        replyTo={comment.replyTo?.author.nickname}
        text={comment.text ?? ""}
        press={{ ...row.row, ...row.area }}
      />
      {row.overlays}
    </>
  );
}

/** 缩略里的一行：“阿哲：原话”，回复写“小鹿 回复 阿哲：原话”。press 是长按菜单要挂的属性（没发出去的那条没有）。 */
function PreviewText({
  author,
  replyTo,
  text,
  press,
}: {
  author: string;
  replyTo?: string | undefined;
  text: string;
  press?: ReturnType<typeof useCommentRow>["area"] & ReturnType<typeof useCommentRow>["row"];
}) {
  return (
    <span className="wall-comments__text" {...press}>
      <b>{author}</b>
      {replyTo ? (
        <>
          <span className="comment__reply-to"> 回复 </span>
          <b>{replyTo}</b>
        </>
      ) : null}
      ：{text}
    </span>
  );
}

/**
 * 照片墙底部弹出的评论输入条（FEY-C-10 A5，输入条同 v2 B4）：上方写明评论的是哪张照片，✕ 收起。
 * 草稿和讨论页是同一份（按照片存在本机）；讨论页里选了回复某条时这里也带着，✕ 先去掉回复对象。
 * 点发送即提交，新评论马上出现在这张的评论缩略里，不离开照片墙。
 */
export function WallComposer({
  photo,
  replyTo,
  onSend,
  onClose,
}: {
  photo: PhotoInfo;
  /** 长按缩略里的评论点了“回复”：打开时带上回复对象（写了一半的字留着）。 */
  replyTo?: ReplyTarget | null | undefined;
  onSend: (text: string, replyTo: ReplyTarget | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useDraft(
    draftKeys.comment(photo.groupId, photo.id),
    EMPTY_COMMENT_DRAFT,
    isEmptyCommentDraft,
  );
  const input = useRef<HTMLInputElement>(null);
  const opening = useRef({ replyTo, draft, setDraft });
  useEffect(() => {
    const { replyTo: target, draft: current, setDraft: set } = opening.current;
    if (target) set({ ...current, replyTo: target });
    input.current?.focus();
  }, []);
  const quote = draft.replyTo
    ? {
        text: `回复 ${draft.replyTo.nickname}：${draft.replyTo.excerpt}`,
        onCancel: () => setDraft({ ...draft, replyTo: null }),
      }
    : { text: `评论 ${photo.author.nickname} 的照片`, onCancel: onClose, cancelLabel: "收起评论" };
  return (
    <Composer
      placeholder="写评论"
      value={draft.text}
      onChange={(text) => setDraft({ ...draft, text })}
      onSend={(text) => {
        onSend(text, draft.replyTo);
        setDraft(EMPTY_COMMENT_DRAFT);
      }}
      maxLength={COMMENT_MAX_LENGTH}
      inputRef={input}
      quote={quote}
    />
  );
}
