import {
  CHAT_DEFAULTS,
  COMMENT_MAX_LENGTH,
  type PhotoComment,
  type PhotoInfo,
  type PhotoTimelineItem,
  type TimelineItem,
} from "@friends-eye/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchMe } from "../api/account.js";
import { batchImageSrc, batchImages, photoSrc } from "../api/chat.js";
import { useLoad } from "../api/useLoad.js";
import { usePageRefresh } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { Link, useRouter } from "../router/Router.js";
import { draftKeys, EMPTY_COMMENT_DRAFT, isEmptyCommentDraft, type ReplyTarget, useDraft } from "../state/drafts.js";
import { compareAnchor, readGroupView, saveViewAnchor, saveWallSeen, type ViewAnchor } from "../state/groupView.js";
import { type CommentEntry, discardSend, retrySend, useOutbox } from "../state/outbox.js";
import { Avatar, Button, Chip, Empty, PhotoFailed, SendState, Skeleton } from "../ui/atoms.js";
import { Composer } from "../ui/Composer.js";
import { GESTURE, ignoreTaps } from "../ui/gestures.js";
import { NavAction } from "../ui/NavBar.js";
import { PhotoCarousel } from "../ui/PhotoBatch.js";
import { scrollItemToTop, topVisibleItem, useScrollSettle } from "../ui/scrollAnchor.js";
import { discussionPath, PendingPhotoPost } from "./chatParts.js";
import { excerpt, photoLabel, postTime } from "./chatText.js";
import { useCommentRow } from "./commentRow.js";
import { MessageActionsProvider, useMessageActions, useMessageRow } from "./messageRow.js";
import {
  CommentRow,
  commentRowLabel,
  LatestText,
  latestOf,
  PaperPhoto,
  previewOf,
  useDiscussion,
  useNearViewport,
} from "./photoPaper.js";
import { mergeItems, useTimeline, withSent } from "./timelineData.js";

/** 照片墙一页读多少条时间线（只留其中的照片，一页读满服务器允许的上限）。 */
export const WALL_PAGE_SIZE = CHAT_DEFAULTS.pageSizeLimit;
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
 * FEY-C-10 方案 A 单列图文流：只列本群的照片，最新的在上。每条是发布人和时间，下面一张相纸：大图、配文、回应条和
 * 一行评论（FEY-C-93 方案 B），能直接点表情；点照片或评论行进同一个讨论页。每群记住停在哪张（只存本机），回来时滚回去，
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
          entry.kind === "photo" ? (
            <PendingPhotoPost key={entry.clientId} entry={entry} nickname={nickname} layout="wall" />
          ) : null,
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

/**
 * 照片墙的一条：卡头在相纸外面，相纸里是大图、配文、回应条和评论行。消息区只有配文和大图：长按出操作面板（整张卡片高亮），双击快速回应，单击进讨论页（FEY-C-29 v1.2 第 5、7 节）。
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
  const [watch, near] = useNearViewport<HTMLDivElement>();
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
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const images = batchImages(photo);
  const label = photoLabel(photo, images.length);
  const name = mine ? `${photo.author.nickname}（我）` : photo.author.nickname;

  return (
    <article className="card" data-ui="wall-post" data-item-id={itemId} data-photo-id={photo.id} {...message.row}>
      <div className="card__meta">
        <Avatar name={photo.author.nickname} id={photo.author.id} size="card" me={mine} />
        <span className="card__author">{name}</span>
        <span className="card__time">{postTime(photo.createdAt)}</span>
        <NavAction icon="more" label="更多操作" onClick={message.openActions} />
      </div>
      <div className="paper">
        {images.length > 1 ? (
          // 一批照片：贴纸贴在当前那张的右上角、“1/N”下面（FEY-C-94）。
          <div className="photo-batch">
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
            {message.stickers}
          </div>
        ) : failed ? (
          <PhotoFailed
            label={label}
            onRetry={() => {
              setFailed(false);
              setAttempt((value) => value + 1);
            }}
          />
        ) : (
          <Link to={to} className="card__link" aria-haspopup="dialog" {...message.area}>
            <PaperPhoto
              key={attempt}
              src={photoSrc(groupId, photo.id, "thumb")}
              size={photo.thumb}
              alt={label}
              fit="wall"
              onError={() => setFailed(true)}
            >
              {message.stickers}
            </PaperPhoto>
          </Link>
        )}
        {photo.caption ? (
          <Link to={to} className="card__link" aria-haspopup="dialog" {...message.area}>
            <p className="paper__caption">{photo.caption}</p>
          </Link>
        ) : null}
        <div className="paper__foot" ref={watch}>
          {message.strip}
          <WallComments
            to={to}
            photo={photo}
            latest={preview.latest}
            pending={preview.pending}
            count={preview.count}
            nickname={nickname}
            meId={meId}
            onWithdrawn={(comment) => {
              setWithdrawn((ids) => new Set([...ids, comment.id]));
              reloadDiscussion();
            }}
          />
        </div>
      </div>
      {message.overlays}
    </article>
  );
}

/**
 * 相纸底部的评论行（FEY-C-93）：评论图标 + 最新一条 + 条数，整行点了进讨论页；不再单独放“写评论”。
 * 最新一条能长按出 v2 F1 菜单（照片墙没有回应条，菜单里不放表情），单击立即进讨论页。
 * 正在发、没发出去的评论在评论行下面原位显示“没发出去 重试”。
 */
function WallComments({
  to,
  photo,
  latest,
  pending,
  count,
  nickname,
  meId,
  onWithdrawn,
}: {
  to: string;
  photo: PhotoInfo;
  latest: PhotoComment | null;
  pending: readonly CommentEntry[];
  count: number;
  nickname: string;
  meId: string | null;
  onWithdrawn: (comment: PhotoComment) => void;
}) {
  return (
    <>
      {latest ? (
        <PreviewComment
          key={latest.id}
          to={to}
          photo={photo}
          comment={latest}
          count={count}
          mine={latest.author.id === meId}
          onWithdrawn={onWithdrawn}
        />
      ) : (
        <CommentRow to={to} count={count} latest={null} label={commentRowLabel(count, null)} />
      )}
      {pending.map((entry) => (
        <div key={entry.clientId} className="wall-comments__line" data-state={entry.status}>
          <LatestText comment={{ author: nickname, replyTo: entry.replyTo?.nickname, text: entry.text }} />
          <SendState
            status={entry.status}
            error={entry.error}
            onRetry={entry.retryable ? () => retrySend(entry.clientId) : undefined}
            onDiscard={() => discardSend(entry.clientId)}
          />
        </div>
      ))}
    </>
  );
}

/**
 * 评论行里服务器上的最新一条：长按出菜单，单击进讨论页（抬起就换页，这一下补发的 click 和双击的第二下都不落到讨论页上）。
 * 菜单里“回复”弹出评论输入条并带上“回复 某人”，没有照片墙时进讨论页。
 */
function PreviewComment({
  to,
  photo,
  comment,
  count,
  mine,
  onWithdrawn,
}: {
  to: string;
  photo: PhotoInfo;
  comment: PhotoComment;
  count: number;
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
    onTap: () => {
      ignoreTaps(GESTURE.afterNavigateMs);
      navigate(to);
    },
    onReply: () => (reply ? reply({ kind: "comment", photo, target }) : navigate(to)),
    onWithdrawn,
  });
  const latest = latestOf(comment);
  return (
    <>
      <CommentRow
        to={to}
        count={count}
        latest={<LatestText comment={latest} press={{ ...row.row, ...row.area }} />}
        label={commentRowLabel(count, latest)}
      />
      {row.overlays}
    </>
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
