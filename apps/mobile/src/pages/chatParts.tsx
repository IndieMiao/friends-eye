import type { GroupSummary, PhotoInfo, TextTimelineItem } from "@friends-eye/shared";
import type { ReactNode } from "react";
import { photoSrc } from "../api/chat.js";
import { pathTo } from "../app/routes.js";
import { Link, useRouter } from "../router/Router.js";
import type { MessageEntry, PhotoEntry } from "../state/outbox.js";
import { discardSend, retrySend } from "../state/outbox.js";
import { Avatar, PhotoImage, SendState } from "../ui/atoms.js";
import { commentLabel, postTime } from "./chatText.js";
import { useMessageRow } from "./messageRow.js";

interface PhotoPostProps {
  photo: PhotoInfo;
  /** 照片流里在左上显示群名标签；群聊里不重复显示。 */
  group?: GroupSummary | undefined;
  /** 列表里单击照片进讨论页；讨论页里本身不再链接，显示原图。 */
  linked?: boolean;
  /** 是我发的：长按面板里有写进朋友主页、管理回应、撤回，没有举报。 */
  mine?: boolean;
  /** 卡片最下面再放的东西（群聊里回复这张照片的评论正在发、没发出去）。 */
  children?: ReactNode;
  /** false：只展示（写进朋友主页时的原图预览），不响应长按和双击。 */
  gestures?: boolean;
  /** 群时间线里这张照片的条目编号：记下停在哪条、回来时滚回去。 */
  itemId?: string | undefined;
}

/**
 * 时间线、照片流、讨论页里的一张照片：作者、时间、照片、配文、回应条和评论数。
 * 照片卡整块是消息区：长按出操作面板，双击快速回应，单击（等 0.28 秒确认不是双击）进讨论页（FEY-C-29 v1.2 第 5 节）。
 */
export function PhotoPost({
  photo,
  group,
  linked = true,
  mine = false,
  children,
  gestures = true,
  itemId,
}: PhotoPostProps) {
  const { navigate } = useRouter();
  const discussion = pathTo("photo", { groupId: photo.groupId, photoId: photo.id });
  const message = useMessageRow({
    groupId: photo.groupId,
    target: { type: "photo", id: photo.id },
    summary: photo.reactions,
    kind: "photo",
    mine,
    author: photo.author,
    text: photo.caption,
    photo,
    onTap: linked ? () => navigate(discussion) : undefined,
  });
  const size = linked ? photo.thumb : photo.full;
  const label = photo.caption ? `${photo.author.nickname} 的照片：${photo.caption}` : `${photo.author.nickname} 的照片`;
  const body = (
    <>
      <div className="card__meta">
        {group ? <span className="card__group">{group.name}</span> : null}
        <Avatar name={photo.author.nickname} size="s" />
        <span className="card__author">{photo.author.nickname}</span>
        <span className="card__time">{postTime(photo.createdAt)}</span>
      </div>
      <PhotoImage
        src={photoSrc(photo.groupId, photo.id, linked ? "thumb" : "full")}
        width={size.width}
        height={size.height}
        alt={label}
      />
      {photo.caption ? <p className="card__caption">{photo.caption}</p> : null}
    </>
  );
  return (
    <article className="card" data-ui="photo-card" data-item-id={itemId} {...message.row}>
      {linked ? (
        <Link to={discussion} className="card__link" aria-haspopup="dialog" {...message.area}>
          {body}
        </Link>
      ) : (
        <div
          className="card__link"
          // 讨论页的照片本身不是链接：能聚焦，键盘的菜单键、Shift+F10 打开操作面板。
          tabIndex={gestures ? 0 : undefined}
          aria-haspopup={gestures ? "dialog" : undefined}
          {...(gestures ? message.area : {})}
        >
          {body}
        </div>
      )}
      <div className="card__foot">
        {message.strip}
        {linked ? (
          <Link to={discussion} className="card__comments tap-target" {...message.area}>
            💬 {commentLabel(photo.commentCount)}
          </Link>
        ) : null}
      </div>
      {children}
      {message.overlays}
    </article>
  );
}

/** 发出去之前的照片：本机预览、上传进度，失败时在照片下方原位提示（交互稿 v2 C3）。长按只能复制配文。 */
export function PendingPhotoPost({
  entry,
  nickname,
  onImageLoad,
}: {
  entry: PhotoEntry;
  nickname: string;
  /** 本机预览没有事先知道的宽高，图出来以后页面会变高。 */
  onImageLoad?: (() => void) | undefined;
}) {
  const message = useMessageRow({
    groupId: entry.groupId,
    target: { type: "photo", id: entry.clientId },
    summary: null,
    kind: "photo",
    mine: true,
    author: { id: "", nickname },
    text: entry.caption || null,
  });
  return (
    <article className="card" data-ui="photo-card" data-state={entry.status} {...message.row}>
      <div className="card__link" {...message.area}>
        <div className="card__meta">
          <Avatar name={nickname} size="s" />
          <span className="card__author">{nickname}</span>
        </div>
        {entry.previewUrl ? (
          <PhotoImage src={entry.previewUrl} alt={entry.caption || "照片"} onLoad={onImageLoad} />
        ) : null}
        {entry.caption ? <p className="card__caption">{entry.caption}</p> : null}
      </div>
      <div className="card__foot">
        <SendState
          status={entry.status}
          error={entry.error}
          sendingText={`上传中 ${entry.progress}%`}
          onRetry={entry.retryable ? () => retrySend(entry.clientId) : undefined}
          onDiscard={() => discardSend(entry.clientId)}
        />
      </div>
      {message.overlays}
    </article>
  );
}

type MessageRowParts = ReturnType<typeof useMessageRow>;

/** 一条文字消息的一行：别人的带头像和名字。气泡是消息区，长按出操作面板、双击快速回应。 */
function Bubble({
  mine,
  author,
  state,
  itemId,
  message,
  children,
  foot,
}: {
  mine: boolean;
  author: string;
  state?: string | undefined;
  itemId?: string | undefined;
  message: MessageRowParts;
  children: ReactNode;
  foot: ReactNode;
}) {
  return (
    <div className="message" data-mine={mine || undefined} data-state={state} data-item-id={itemId} {...message.row}>
      {mine ? null : <Avatar name={author} size="s" />}
      <div className="message__stack">
        {mine ? null : <span className="message__author">{author}</span>}
        <button type="button" className="message__body" aria-haspopup="dialog" {...message.area}>
          {children}
        </button>
        {foot}
      </div>
      {message.overlays}
    </div>
  );
}

/** 一条文字消息；自己发的靠右、不显示名字。有回应时气泡下方是回应条。 */
export function TextBubble({ item, mine }: { item: TextTimelineItem; mine: boolean }) {
  const message = useMessageRow({
    groupId: item.groupId,
    target: { type: "message", id: item.id },
    summary: item.reactions,
    kind: "text",
    mine,
    author: item.author,
    text: item.text,
  });
  return (
    <Bubble mine={mine} author={item.author.nickname} itemId={item.id} message={message} foot={message.strip}>
      {item.text}
    </Bubble>
  );
}

/** 正在发或没发出去的文字消息，状态写在气泡下方。长按只能复制文字，双击没有反应（还不能回应）。 */
export function PendingTextBubble({ entry }: { entry: MessageEntry }) {
  const message = useMessageRow({
    groupId: entry.groupId,
    target: { type: "message", id: entry.clientId },
    summary: null,
    kind: "text",
    mine: true,
    author: { id: "", nickname: "" },
    text: entry.text,
  });
  return (
    <Bubble
      mine
      author=""
      state={entry.status}
      message={message}
      foot={
        <SendState
          status={entry.status}
          error={entry.error}
          onRetry={entry.retryable ? () => retrySend(entry.clientId) : undefined}
          onDiscard={() => discardSend(entry.clientId)}
        />
      }
    >
      {entry.text}
    </Bubble>
  );
}
