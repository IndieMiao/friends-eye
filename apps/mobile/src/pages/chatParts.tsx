import type { GroupSummary, PhotoInfo, TextTimelineItem } from "@friends-eye/shared";
import type { ReactNode } from "react";
import { photoSrc } from "../api/chat.js";
import { pathTo } from "../app/routes.js";
import { Link } from "../router/Router.js";
import type { MessageEntry, PhotoEntry } from "../state/outbox.js";
import { discardSend, retrySend } from "../state/outbox.js";
import { Avatar, PhotoImage, SendState } from "../ui/atoms.js";
import { commentLabel, postTime } from "./chatText.js";
import { ReactionBar } from "./reactions.js";

interface PhotoPostProps {
  photo: PhotoInfo;
  /** 照片流里在左上显示群名标签；群聊里不重复显示。 */
  group?: GroupSummary | undefined;
  /** 列表里整张卡片可点进讨论页；讨论页里本身不再链接，显示原图。 */
  linked?: boolean;
}

/** 时间线、照片流、讨论页里的一张照片：作者、时间、照片、配文、回应条和评论数。 */
export function PhotoPost({ photo, group, linked = true }: PhotoPostProps) {
  const discussion = pathTo("photo", { groupId: photo.groupId, photoId: photo.id });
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
    <article className="card" data-ui="photo-card">
      {linked ? (
        <Link to={discussion} className="card__link">
          {body}
        </Link>
      ) : (
        body
      )}
      <div className="card__foot">
        <ReactionBar groupId={photo.groupId} target={{ type: "photo", id: photo.id }} summary={photo.reactions} />
        {linked ? (
          <Link to={discussion} className="card__comments tap-target">
            💬 {commentLabel(photo.commentCount)}
          </Link>
        ) : null}
      </div>
    </article>
  );
}

/** 发出去之前的照片：本机预览、上传进度，失败时在照片下方原位提示（交互稿 v2 C3）。 */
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
  return (
    <article className="card" data-ui="photo-card" data-state={entry.status}>
      <div className="card__meta">
        <Avatar name={nickname} size="s" />
        <span className="card__author">{nickname}</span>
      </div>
      {entry.previewUrl ? (
        <PhotoImage src={entry.previewUrl} alt={entry.caption || "照片"} onLoad={onImageLoad} />
      ) : null}
      {entry.caption ? <p className="card__caption">{entry.caption}</p> : null}
      <div className="card__foot">
        <SendState
          status={entry.status}
          error={entry.error}
          sendingText={`上传中 ${entry.progress}%`}
          onRetry={entry.retryable ? () => retrySend(entry.clientId) : undefined}
          onDiscard={() => discardSend(entry.clientId)}
        />
      </div>
    </article>
  );
}

function Bubble({
  mine,
  author,
  state,
  children,
  foot,
}: {
  mine: boolean;
  author: string;
  state?: string | undefined;
  children: ReactNode;
  foot: ReactNode;
}) {
  return (
    <div className="message" data-mine={mine || undefined} data-state={state}>
      {mine ? null : <Avatar name={author} size="s" />}
      <div className="message__stack">
        {mine ? null : <span className="message__author">{author}</span>}
        <p className="message__body">{children}</p>
        {foot}
      </div>
    </div>
  );
}

/** 一条文字消息；自己发的靠右、不显示名字。有回应时气泡下方是回应条。 */
export function TextBubble({ item, mine }: { item: TextTimelineItem; mine: boolean }) {
  return (
    <Bubble
      mine={mine}
      author={item.author.nickname}
      foot={<ReactionBar groupId={item.groupId} target={{ type: "message", id: item.id }} summary={item.reactions} />}
    >
      {item.text}
    </Bubble>
  );
}

/** 正在发或没发出去的文字消息，状态写在气泡下方。 */
export function PendingTextBubble({ entry }: { entry: MessageEntry }) {
  return (
    <Bubble
      mine
      author=""
      state={entry.status}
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
