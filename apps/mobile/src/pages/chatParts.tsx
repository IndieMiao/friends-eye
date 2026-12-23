import type { GroupSummary, PhotoInfo, TextTimelineItem } from "@friends-eye/shared";
import { type ReactNode, useRef } from "react";
import { batchImageSrc, batchImages } from "../api/chat.js";
import { pathTo } from "../app/routes.js";
import { Link, useRouter } from "../router/Router.js";
import type { MessageEntry, PhotoEntry } from "../state/outbox.js";
import { discardSend, dropPendingImage, retrySend } from "../state/outbox.js";
import { CHAT_PHOTO_MAX_HEIGHT } from "../theme/theme.js";
import { Avatar, SendState } from "../ui/atoms.js";
import { Icon } from "../ui/Icon.js";
import { PhotoCarousel, PhotoStack } from "../ui/PhotoBatch.js";
import { commentLabel, photoLabel, postTime } from "./chatText.js";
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
  /**
   * card：通栏照片卡（照片流、照片墙、讨论页、我发过的）。
   * bubble：群聊的聊天模式，和文字消息一样的气泡，别人的在左、自己的在右（FEY-C-58）。
   */
  layout?: "card" | "bubble";
  /** 群聊里紧跟在同一个人上一条后面：不再显示头像和名字，和上一条只隔 4（规范第 5 节）。 */
  follow?: boolean;
  /** 一批照片一开始停在第几张（讨论页从点的那一张看起）。 */
  start?: number;
}

/** 讨论页地址；index 是从一批里第几张看起（第一张不带）。 */
export function discussionPath(groupId: string, photoId: string, index = 0): string {
  const path = pathTo("photo", { groupId, photoId });
  return index > 0 ? `${path}?image=${index}` : path;
}

/**
 * 聊天气泡里照片的占位宽高：按原图比例缩到 CHAT_PHOTO_MAX_HEIGHT 高。
 * 样式再按气泡宽度上限等比缩小；超长的竖图缩到最窄宽度后，高度到上限为止、上下居中裁切。
 */
export function chatPhotoBox(size: { width: number; height: number }): { width: number; height: number } {
  if (!(size.width > 0 && size.height > 0)) return { width: CHAT_PHOTO_MAX_HEIGHT, height: CHAT_PHOTO_MAX_HEIGHT };
  return { width: Math.round((CHAT_PHOTO_MAX_HEIGHT * size.width) / size.height), height: CHAT_PHOTO_MAX_HEIGHT };
}

/**
 * 时间线、照片流、讨论页里的一张照片或一批照片（FEY-C-87）：作者、时间、照片、配文、回应条和评论数。
 * 照片卡整块是消息区：长按出操作面板，双击快速回应，单击（等 0.28 秒确认不是双击）进讨论页（FEY-C-29 v1.2 第 5 节）。
 * 一批照片在聊天里叠放、标“N 张”，点了从第一张看起；在照片卡里左右滑、标“1/N”，点了从点的那一张看起。
 */
export function PhotoPost({
  photo,
  group,
  linked = true,
  mine = false,
  children,
  gestures = true,
  itemId,
  layout = "card",
  follow = false,
  start = 0,
}: PhotoPostProps) {
  const { navigate } = useRouter();
  const images = batchImages(photo);
  // 一批里手指按在、或者滑到了第几张：单击从这一张看起。
  const shown = useRef(start);
  const discussion = discussionPath(photo.groupId, photo.id);
  const message = useMessageRow({
    groupId: photo.groupId,
    target: { type: "photo", id: photo.id },
    summary: photo.reactions,
    kind: "photo",
    mine,
    author: photo.author,
    text: photo.caption,
    photo,
    onTap: linked ? () => navigate(discussionPath(photo.groupId, photo.id, shown.current)) : undefined,
  });
  const variant = linked ? "thumb" : "full";
  const label = photoLabel(photo, images.length);
  const comments = linked ? (
    <Link to={discussion} className="card__comments tap-target" {...message.area}>
      💬 {commentLabel(photo.commentCount)}
    </Link>
  ) : null;
  if (layout === "bubble") {
    const [first] = images;
    const box = chatPhotoBox(linked ? photo.thumb : photo.full);
    return (
      <Bubble
        mine={mine}
        author={photo.author.nickname}
        authorId={photo.author.id}
        follow={follow}
        itemId={itemId}
        message={message}
        photo
        to={linked ? discussion : undefined}
        foot={
          <>
            <div className="card__foot">
              {message.strip}
              {comments}
            </div>
            {children}
          </>
        }
      >
        {first ? (
          <PhotoStack
            src={batchImageSrc(photo, first, variant)}
            width={box.width}
            height={box.height}
            alt={label}
            count={images.length}
          />
        ) : null}
        {photo.caption ? <PhotoCaption text={photo.caption} /> : null}
      </Bubble>
    );
  }
  const slides = images.map((image) => ({
    key: image.id,
    src: batchImageSrc(photo, image, variant),
    width: image[variant].width,
    height: image[variant].height,
  }));
  const meta = (
    <div className="card__meta">
      {group ? <span className="card__group">{group.name}</span> : null}
      <Avatar name={photo.author.nickname} id={photo.author.id} size="s" />
      <span className="card__author">{photo.author.nickname}</span>
      <span className="card__time">{postTime(photo.createdAt)}</span>
    </div>
  );
  const caption = photo.caption ? <p className="card__caption">{photo.caption}</p> : null;
  const onIndex = (index: number) => {
    shown.current = index;
  };
  return (
    <article className="card" data-ui="photo-card" data-item-id={itemId} {...message.row}>
      {linked ? (
        <>
          <Link to={discussion} className="card__link" aria-haspopup="dialog" {...message.area}>
            {meta}
          </Link>
          <PhotoCarousel
            slides={slides}
            label={label}
            onIndex={onIndex}
            wrap={(content, index) => (
              <Link
                to={discussionPath(photo.groupId, photo.id, index)}
                className="card__link"
                aria-haspopup="dialog"
                {...message.area}
              >
                {content}
              </Link>
            )}
          />
          {caption ? (
            <Link to={discussion} className="card__link" aria-haspopup="dialog" {...message.area}>
              {caption}
            </Link>
          ) : null}
        </>
      ) : (
        <div
          className="card__link"
          // 讨论页的照片本身不是链接：能聚焦，键盘的菜单键、Shift+F10 打开操作面板。
          tabIndex={gestures ? 0 : undefined}
          aria-haspopup={gestures ? "dialog" : undefined}
          {...(gestures ? message.area : {})}
        >
          {meta}
          <PhotoCarousel slides={slides} label={label} start={start} fit="contain" />
          {caption}
        </div>
      )}
      <div className="card__foot">
        {message.strip}
        {comments}
      </div>
      {children}
      {message.overlays}
    </article>
  );
}

/**
 * 发出去之前的照片或一批照片：本机预览、上传进度，失败时在照片下方原位提示（交互稿 v2 C3）。长按只能复制配文。
 * 一批里有几张没传上时，下面一排小图标出是哪几张（FEY-C-87），内容本身不对的那张可以 ✕ 去掉再重试。
 */
export function PendingPhotoPost({
  entry,
  nickname,
  onImageLoad,
  layout = "card",
  follow = false,
}: {
  entry: PhotoEntry;
  nickname: string;
  /** 本机预览没有事先知道的宽高，图出来以后页面会变高。 */
  onImageLoad?: (() => void) | undefined;
  /** bubble：群聊的聊天模式，靠右的气泡（FEY-C-58）；照片墙仍是照片卡。 */
  layout?: "card" | "bubble";
  /** 紧跟在我自己的上一条后面。 */
  follow?: boolean;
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
  const count = entry.images.length;
  const label = photoLabel({ author: { nickname }, caption: entry.caption || null }, count);
  const state = (
    <>
      <PendingImages entry={entry} />
      <SendState
        status={entry.status}
        error={entry.error}
        sendingText={`上传中 ${entry.progress}%`}
        onRetry={entry.retryable ? () => retrySend(entry.clientId) : undefined}
        onDiscard={() => discardSend(entry.clientId)}
      />
    </>
  );
  const [first] = entry.images;
  if (layout === "bubble")
    return (
      <Bubble mine author={nickname} follow={follow} state={entry.status} message={message} photo foot={state}>
        {first?.previewUrl ? (
          <PhotoStack src={first.previewUrl} alt={label} count={count} onLoad={onImageLoad}>
            {entry.status === "sending" ? (
              <progress className="message__progress" value={entry.progress} max={100} aria-hidden="true" />
            ) : null}
          </PhotoStack>
        ) : null}
        {entry.caption ? <PhotoCaption text={entry.caption} /> : null}
      </Bubble>
    );
  const slides = entry.images.flatMap((image) => (image.previewUrl ? [{ key: image.key, src: image.previewUrl }] : []));
  return (
    <article className="card" data-ui="photo-card" data-state={entry.status} {...message.row}>
      <div className="card__link" {...message.area}>
        <div className="card__meta">
          <Avatar name={nickname} size="s" />
          <span className="card__author">{nickname}</span>
        </div>
        {slides.length ? <PhotoCarousel slides={slides} label={label} /> : null}
        {entry.caption ? <p className="card__caption">{entry.caption}</p> : null}
      </div>
      <div className="card__foot">{state}</div>
      {message.overlays}
    </article>
  );
}

/** 一批里有几张没传上：一排小图，没传上的那几张描红；还剩两张以上时可以 ✕ 去掉没传上的那张。 */
function PendingImages({ entry }: { entry: PhotoEntry }) {
  const { images } = entry;
  if (entry.status !== "failed" || images.length < 2 || !images.some((image) => image.failure)) return null;
  return (
    <ol className="pending-images" aria-label="这批照片">
      {images.map((image, index) => (
        <li key={image.key} className="pending-images__item" data-failed={image.failure ? true : undefined}>
          <img
            className="photo"
            src={image.previewUrl}
            alt={image.failure ? `第 ${index + 1} 张，没传上` : `第 ${index + 1} 张`}
          />
          {image.failure ? (
            <span className="pending-images__mark" aria-hidden="true">
              <Icon name="alert" />
            </span>
          ) : null}
          {image.failure ? (
            <button
              type="button"
              className="pending-images__remove tap-target"
              aria-label={`去掉第 ${index + 1} 张`}
              onClick={() => dropPendingImage(entry.clientId, image.key)}
            >
              <Icon name="close" />
            </button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

type MessageRowParts = ReturnType<typeof useMessageRow>;

/** 照片下面的配文：一个紧贴照片（隔 4）的文字气泡，按字数收窄，最宽和照片一样宽、跟着折行（规范第 6.4 节）。 */
function PhotoCaption({ text }: { text: string }) {
  return (
    <span className="message__caption">
      <span className="message__caption-text">{text}</span>
    </span>
  );
}

/**
 * 聊天里的一条消息：别人的头像在左、带名字；自己的靠右，头像在右（avatar-me 底色），不写名字（规范第 6.4 节）。气泡是消息区，长按出操作面板、双击快速回应。
 * 照片气泡（photo）里是照片和配文，传 to 时单击进讨论页（FEY-C-58）。
 */
function Bubble({
  mine,
  author,
  authorId,
  follow = false,
  state,
  itemId,
  message,
  children,
  foot,
  photo = false,
  to,
}: {
  mine: boolean;
  /** 作者昵称：名字和头像首字（自己的也用它，头像首字和关于我页一致）。 */
  author: string;
  /** 作者编号：头像按它取色。 */
  authorId?: string | undefined;
  /** 紧跟在同一个人上一条后面：头像留位不显示，不写名字。 */
  follow?: boolean;
  state?: string | undefined;
  itemId?: string | undefined;
  message: MessageRowParts;
  children: ReactNode;
  foot: ReactNode;
  photo?: boolean;
  to?: string | undefined;
}) {
  const Row = photo ? "article" : "div";
  const className = photo ? "message__body message__photo" : "message__body";
  return (
    <Row
      className="message"
      data-ui={photo ? "photo-bubble" : undefined}
      data-mine={mine || undefined}
      data-follow={follow || undefined}
      data-state={state}
      data-item-id={itemId}
      {...message.row}
    >
      {mine ? null : <Avatar name={author} id={authorId} size="s" />}
      <div className="message__stack">
        {mine || follow ? null : <span className="message__author">{author}</span>}
        {to ? (
          <Link to={to} className={className} aria-haspopup="dialog" {...message.area}>
            {children}
          </Link>
        ) : (
          <button type="button" className={className} aria-haspopup="dialog" {...message.area}>
            {children}
          </button>
        )}
        {foot}
      </div>
      {mine ? <Avatar name={author} size="s" me /> : null}
      {message.overlays}
    </Row>
  );
}

/** 一条文字消息；自己发的靠右、头像在右、不显示名字。有回应时气泡下方是回应条。 */
export function TextBubble({
  item,
  mine,
  follow = false,
}: {
  item: TextTimelineItem;
  mine: boolean;
  /** 紧跟在同一个人上一条后面。 */
  follow?: boolean;
}) {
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
    <Bubble
      mine={mine}
      author={item.author.nickname}
      authorId={item.author.id}
      follow={follow}
      itemId={item.id}
      message={message}
      foot={message.strip}
    >
      {item.text}
    </Bubble>
  );
}

/** 正在发或没发出去的文字消息，状态写在气泡下方。长按只能复制文字，双击没有反应（还不能回应）。 */
export function PendingTextBubble({
  entry,
  nickname,
  follow = false,
}: {
  entry: MessageEntry;
  /** 我的昵称：头像首字。 */
  nickname: string;
  follow?: boolean;
}) {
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
      author={nickname}
      follow={follow}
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

/** 聊天里居中的一行时间，插在消息之间（规范第 6.14 节；哪几条上面插见 chatText 的 timeMarks）。 */
export function TimeRow({ at }: { at: string }) {
  return (
    <p className="chat-time">
      <time dateTime={at}>{postTime(at)}</time>
    </p>
  );
}
