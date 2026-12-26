import type { GroupSummary, PhotoInfo, TextTimelineItem } from "@friends-eye/shared";
import { type ReactNode, useRef, useState } from "react";
import { batchImageSrc, batchImages, photoSrc } from "../api/chat.js";
import { pathTo } from "../app/routes.js";
import { Link, useRouter } from "../router/Router.js";
import type { MessageEntry, PhotoEntry } from "../state/outbox.js";
import { discardSend, dropPendingImage, retrySend, useOutbox } from "../state/outbox.js";
import { Avatar, PhotoImage, SendState } from "../ui/atoms.js";
import { Icon } from "../ui/Icon.js";
import { BatchCount, type BatchSlide, PhotoCarousel, stackLayers } from "../ui/PhotoBatch.js";
import { commentLabel, photoLabel, postTime } from "./chatText.js";
import { GameQuoteCard } from "./gameSocial.js";
import { useMessageRow } from "./messageRow.js";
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

export { chatPhotoBox } from "./photoPaper.js";

const NO_WITHDRAWN: ReadonlySet<string> = new Set();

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
   * card：通栏照片卡（照片流、讨论页）。
   * paper：群聊的聊天模式，一张白色相纸（照片、配文、回应条、评论行），别人的在左、自己的在右（FEY-C-93）。
   */
  layout?: "card" | "paper";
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
 * 时间线、照片流、讨论页里的一张照片或一批照片（FEY-C-87）：作者、时间、照片、配文、回应条和评论数。
 * 照片卡整块是消息区：长按出操作面板，双击快速回应，单击（等 0.28 秒确认不是双击）进讨论页（FEY-C-29 v1.2 第 5 节）。
 * 一批照片在聊天里相纸叠放、标“N 张”，点了从第一张看起；在照片卡里左右滑、标“1/N”，点了从点的那一张看起。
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
  const size = photo[variant];
  const label = photoLabel(photo, images.length);
  if (layout === "paper")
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
            {message.strip}
            {linked ? <ChatComments photo={photo} to={discussion} /> : null}
          </>
        }
        after={children}
        stack={images.length}
      >
        <PaperPhoto src={photoSrc(photo.groupId, photo.id, variant)} size={size} alt={label} fit="chat">
          <BatchCount count={images.length} />
          {message.stickers}
        </PaperPhoto>
        {photo.caption ? <PhotoCaption text={photo.caption} /> : null}
      </Bubble>
    );
  const comments = linked ? (
    <Link to={discussion} className="card__count tap-target" {...message.area}>
      <Icon name="comment" />
      {commentLabel(photo.commentCount)}
    </Link>
  ) : null;
  const meta = (
    <div className="card__meta">
      {group ? <span className="card__group">{group.name}</span> : null}
      <Avatar name={photo.author.nickname} id={photo.author.id} size="s" />
      <span className="card__author">{photo.author.nickname}</span>
      <span className="card__time">{postTime(photo.createdAt)}</span>
    </div>
  );
  const caption = photo.caption ? <p className="card__caption">{photo.caption}</p> : null;
  const slides: BatchSlide[] = images.map((image) => ({
    key: image.id,
    src: batchImageSrc(photo, image, variant),
    width: image[variant].width,
    height: image[variant].height,
  }));
  const onIndex = (index: number) => {
    shown.current = index;
  };
  const body = (
    <>
      {meta}
      {images.length > 1 ? (
        <PhotoCarousel slides={slides} label={label} start={start} fit="contain" />
      ) : (
        <PhotoImage
          src={photoSrc(photo.groupId, photo.id, variant)}
          width={size.width}
          height={size.height}
          alt={label}
          fit={linked ? "fill" : "full"}
        />
      )}
      {caption}
    </>
  );
  return (
    <article className="card" data-ui="photo-card" data-item-id={itemId} {...message.row}>
      {linked && images.length > 1 ? (
        // 照片流里的一批：每一张各自链到讨论页、从这一张看起；卡头和配文链到第一张。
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
      ) : linked ? (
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
        {comments}
      </div>
      {children}
      {message.overlays}
    </article>
  );
}

/**
 * 发出去之前的照片或一批照片：本机预览、上传进度，失败时原位提示（交互稿 v2 C3）；聊天和照片墙里都是相纸（FEY-C-93）。
 * 长按只能复制配文。一批里有几张没传上时，下面一排小图标出是哪几张（FEY-C-87），内容本身不对的那张可以 ✕ 去掉再重试。
 */
export function PendingPhotoPost({
  entry,
  nickname,
  onImageLoad,
  layout,
  follow = false,
}: {
  entry: PhotoEntry;
  nickname: string;
  /** 本机预览没有事先知道的宽高，图出来以后页面会变高。 */
  onImageLoad?: (() => void) | undefined;
  /** paper：群聊的聊天模式，靠右的相纸；wall：照片墙里的一张相纸，卡头在相纸外（FEY-C-93）。 */
  layout: "paper" | "wall";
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
  // 本机预览的宽高要等图出来才知道：先按 4:3 占位，出来以后按原图比例重排（页面会变高）。
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const count = entry.images.length;
  const label = photoLabel({ author: { nickname }, caption: entry.caption || null }, count);
  const [first] = entry.images;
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
  const progress =
    entry.status === "sending" ? (
      <progress className="message__progress" value={entry.progress} max={100} aria-hidden="true" />
    ) : null;
  if (layout === "paper")
    return (
      <Bubble
        mine
        author={nickname}
        follow={follow}
        state={entry.status}
        message={message}
        photo
        foot={null}
        after={state}
        stack={count}
      >
        {first?.previewUrl ? (
          <PaperPhoto
            src={first.previewUrl}
            size={size}
            alt={label}
            fit="chat"
            onLoad={(loaded) => {
              setSize(loaded);
              onImageLoad?.();
            }}
          >
            <BatchCount count={count} />
            {progress}
          </PaperPhoto>
        ) : null}
        {entry.caption ? <PhotoCaption text={entry.caption} /> : null}
      </Bubble>
    );
  // 照片墙：和发出去的那张同样的结构（卡头在相纸外，相纸里照片通栏、配文），上传进度和失败重试在相纸底部（FEY-C-93）。
  return (
    <article className="card" data-ui="wall-post" data-state={entry.status} {...message.row}>
      <div className="card__meta">
        <Avatar name={nickname} size="card" me />
        <span className="card__author">{`${nickname}（我）`}</span>
      </div>
      <div className="paper">
        <div className="card__link" {...message.area}>
          {count > 1 ? (
            <PhotoCarousel
              slides={entry.images.map((image) => ({ key: image.key, src: image.previewUrl }))}
              label={label}
            />
          ) : first?.previewUrl ? (
            <PaperPhoto
              src={first.previewUrl}
              size={size}
              alt={label}
              fit="wall"
              onLoad={(loaded) => {
                setSize(loaded);
                onImageLoad?.();
              }}
            >
              {progress}
            </PaperPhoto>
          ) : null}
          {entry.caption ? <p className="paper__caption">{entry.caption}</p> : null}
        </div>
        <div className="paper__state">{state}</div>
      </div>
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

/** 一批照片的相纸后面再叠 1～2 张白相纸（FEY-C-87）；只有一张时原样不包。 */
function PaperStack({ layers, children }: { layers: 1 | 2 | undefined; children: ReactNode }) {
  if (!layers) return children;
  return (
    <div className="paper-stack" data-layers={layers}>
      {children}
    </div>
  );
}

type MessageRowParts = ReturnType<typeof useMessageRow>;

/** 相纸里的配文：照片下面的正文，不是气泡；跟着照片的宽度折行，不撑宽相纸（规范第 6.13 节）。 */
function PhotoCaption({ text }: { text: string }) {
  return <span className="paper__caption">{text}</span>;
}

/**
 * 聊天里照片相纸底部的评论行：评论图标 + 最新一条 + 条数，整行点了进讨论页（FEY-C-93）。
 * 最新一条要读这张照片的讨论：滚到附近、有评论时才读，评论数变了再读一次。
 */
function ChatComments({ photo, to }: { photo: PhotoInfo; to: string }) {
  const [watch, near] = useNearViewport<HTMLSpanElement>();
  const [discussion] = useDiscussion(photo.groupId, photo.id, near && photo.commentCount > 0, photo.commentCount);
  const outbox = useOutbox();
  const preview = previewOf(discussion, outbox, photo, NO_WITHDRAWN);
  // 没读到讨论时用照片上的数（群聊页已加上刚回复出去的）；读到以后以讨论为准。
  const count = discussion ? preview.count : photo.commentCount;
  const latest = preview.latest ? latestOf(preview.latest) : null;
  return (
    <span className="paper__comments" ref={watch}>
      <CommentRow
        to={to}
        count={count}
        latest={latest ? <LatestText comment={latest} /> : null}
        label={commentRowLabel(count, latest)}
      />
    </span>
  );
}

/**
 * 聊天里的一条消息：别人的头像在左、带名字；自己的靠右，头像在右（avatar-me 底色），不写名字（规范第 6.4 节）。气泡是消息区，长按出操作面板、双击快速回应。
 * 照片（photo）是一张相纸：照片和配文是消息区，传 to 时单击进讨论页；foot（回应条、评论行）也在相纸里，
 * after（回复这张照片的评论正在发、照片没发出去）在相纸下面（FEY-C-93）。文字消息的 foot 在气泡下面。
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
  after,
  lead,
  photo = false,
  to,
  stack,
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
  after?: ReactNode;
  /** 气泡上方贴着的东西（引用到群聊的游戏答案小卡，FEY-C-105），气泡本身不变。 */
  lead?: ReactNode;
  photo?: boolean;
  to?: string | undefined;
  /** 一批照片有几张：两张以上时相纸后面叠 1～2 张（FEY-C-87）。 */
  stack?: number | undefined;
}) {
  const Row = photo ? "article" : "div";
  const className = photo ? "message__body message__photo" : "message__body";
  const body = to ? (
    <Link to={to} className={className} aria-haspopup="dialog" {...message.area}>
      {children}
    </Link>
  ) : (
    <button type="button" className={className} aria-haspopup="dialog" {...message.area}>
      {children}
    </button>
  );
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
        {lead}
        {photo ? (
          <PaperStack layers={stackLayers(stack)}>
            <div className="paper">
              {body}
              {foot ? <div className="paper__foot">{foot}</div> : null}
            </div>
          </PaperStack>
        ) : (
          <>
            {body}
            {foot}
          </>
        )}
        {after}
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
      lead={item.gameQuote ? <GameQuoteCard quote={item.gameQuote} /> : null}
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
      lead={entry.gameQuote ? <GameQuoteCard quote={entry.gameQuote} /> : null}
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
