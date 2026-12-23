import type { PhotoComment, PhotoDiscussionResponse, PhotoInfo } from "@friends-eye/shared";
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { fetchDiscussion } from "../api/chat.js";
import { useReloadOnVisible } from "../api/useLoad.js";
import { Link } from "../router/Router.js";
import type { CommentEntry, OutboxEntry } from "../state/outbox.js";
import { CHAT_PHOTO } from "../theme/theme.js";
import { PhotoImage } from "../ui/atoms.js";
import { GESTURE, ignoreTaps } from "../ui/gestures.js";
import { Icon } from "../ui/Icon.js";
import { commentLabel } from "./chatText.js";
import type { useCommentRow } from "./commentRow.js";
import { mergeItems } from "./timelineData.js";

/**
 * 照片相纸（FEY-C-93，规范第 6.13 节，所有者在 FEY-C-86 选定方案 B）：聊天和照片墙里一张照片是一张白色相纸，
 * 照片、配文、回应条和一行评论都在相纸里。这里放两处共用的尺寸规则、照片、评论行和读评论。
 */

/** 照片区宽：相纸宽减去两边内边距。 */
export const CHAT_PHOTO_WIDTH = CHAT_PHOTO.cardWidth - 2 * CHAT_PHOTO.padding;

/** 高宽比超过这个算长图（缩到最高 240 后不足 160 宽）：从顶部显示，左下角写“长图”。 */
export const LONG_PHOTO_RATIO = CHAT_PHOTO.maxHeight / CHAT_PHOTO.longWidth;

/** 原图是不是长图（9:16 竖图、手机长截图）。 */
export function isLongPhoto(size: { width: number; height: number }): boolean {
  return size.width > 0 && size.height / size.width > LONG_PHOTO_RATIO;
}

/**
 * 聊天里一张照片显示多大（规范第 6.13 节）：先取照片区宽（260），高按原图比例；
 * 比 96 还矮（全景）用 96 高、左右居中裁；比 240 还高时先缩窄让高 = 240、不裁；
 * 缩窄后不到 160 宽（长图）用 160 × 240，从顶部显示、底部裁掉。不知道原图宽高时先按 4:3 占位。
 */
export function chatPhotoBox(size: { width: number; height: number }): {
  width: number;
  height: number;
  long: boolean;
} {
  const width = CHAT_PHOTO_WIDTH;
  if (!(size.width > 0 && size.height > 0)) return { width, height: Math.round((width * 3) / 4), long: false };
  const ratio = size.height / size.width;
  const height = width * ratio;
  if (height < CHAT_PHOTO.minHeight) return { width, height: CHAT_PHOTO.minHeight, long: false };
  if (height <= CHAT_PHOTO.maxHeight) return { width, height: Math.round(height), long: false };
  if (ratio > LONG_PHOTO_RATIO) return { width: CHAT_PHOTO.longWidth, height: CHAT_PHOTO.maxHeight, long: true };
  return { width: Math.round(CHAT_PHOTO.maxHeight / ratio), height: CHAT_PHOTO.maxHeight, long: false };
}

/**
 * 相纸里的照片：长图从顶部显示，左下角“长图”标签。children 放在照片上面一层（上传进度条）。
 * chat：聊天里，按 chatPhotoBox 定宽高；wall：照片墙里通栏，最高 --photo-max-height。
 */
export function PaperPhoto({
  src,
  size,
  alt,
  fit,
  onLoad,
  onError,
  children,
}: {
  src: string;
  /** 原图宽高；本机预览没下来之前不知道，传 null。 */
  size: { width: number; height: number } | null;
  alt: string;
  fit: "chat" | "wall";
  onLoad?: ((size: { width: number; height: number }) => void) | undefined;
  onError?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const box = fit === "chat" ? chatPhotoBox(size ?? { width: 0, height: 0 }) : null;
  const long = box ? box.long : size !== null && isLongPhoto(size);
  return (
    <span className="paper__frame">
      <PhotoImage
        src={src}
        width={box ? box.width : size?.width}
        height={box ? box.height : size?.height}
        alt={alt}
        fit={fit === "chat" ? "chat" : "fill"}
        top={long}
        onLoad={onLoad}
        onError={onError}
      />
      {long ? (
        <span className="photo-tag" aria-hidden="true">
          长图
        </span>
      ) : null}
      {children}
    </span>
  );
}

/** 评论行里显示的最新一条：谁说的（回复时写明回谁）、原话。 */
export interface LatestComment {
  author: string;
  replyTo?: string | undefined;
  text: string;
}

/** 评论行里的那一条：“七七 我也要去”，回复写“小鹿 回复 阿哲：原话”。press 是长按菜单要挂的属性。 */
export function LatestText({
  comment,
  press,
}: {
  comment: LatestComment;
  press?: (ReturnType<typeof useCommentRow>["area"] & ReturnType<typeof useCommentRow>["row"]) | undefined;
}) {
  return (
    <span className="wall-comments__text" {...press}>
      <span className="card__comments-who">{comment.author}</span>
      {comment.replyTo ? (
        <>
          {" 回复 "}
          <span className="card__comments-who">{comment.replyTo}</span>：
        </>
      ) : (
        " "
      )}
      {comment.text}
    </span>
  );
}

/**
 * 相纸底部的评论行：评论图标 + 最新一条 + 条数，整行点了进讨论页（规范第 6.13 节）。
 * 没有评论时只写“评论”；最新一条还没读到时先写“评论”，条数照写。
 * 点了立即进讨论页：之后一小会儿的点按不响应，双击的第二下不落到讨论页里。
 * latest 由页面给（照片墙里最新一条能长按出评论菜单，那时它自己拦下点按的默认动作）。
 */
export function CommentRow({
  to,
  count,
  latest,
  label,
}: {
  to: string;
  count: number;
  latest: ReactNode;
  /** 读屏念的整行：条数加最新一条。 */
  label: string;
}) {
  return (
    <Link
      to={to}
      className="card__comments"
      aria-label={label}
      onClick={(event) => {
        if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
        ignoreTaps(GESTURE.afterNavigateMs);
      }}
    >
      <Icon name="comment" />
      <span className="card__comments-latest">{latest ?? <span className="card__comments-who">评论</span>}</span>
      {count > 0 ? <span className="card__comments-count">{count}</span> : null}
    </Link>
  );
}

/** 评论行的读屏名称：“2 条评论，最新 七七：我也要去”。 */
export function commentRowLabel(count: number, latest: LatestComment | null): string {
  return latest ? `${commentLabel(count)}，最新 ${latest.author}：${latest.text}` : commentLabel(count);
}

/** 进到页面里（或者快要滚到）才为真；不支持 IntersectionObserver 的环境一开始就为真。 */
export function useNearViewport<T extends HTMLElement>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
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

/**
 * 这张照片的讨论（评论行要用）：enabled 时才读，回到前台时、round 变了时重读；重读期间和读不到时留着上一次的，
 * 一次都没读到时为 null（评论数用照片上的）。另给一个立即重读（评论行里撤回了评论）。
 */
export function useDiscussion(
  groupId: string,
  photoId: string,
  enabled: boolean,
  round = 0,
): [PhotoDiscussionResponse | null, () => void] {
  const [data, setData] = useState<PhotoDiscussionResponse | null>(null);
  const [local, setLocal] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: round、local 用来重读。
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void fetchDiscussion(groupId, photoId).then((result) => {
      if (live && result.ok) setData(result.data);
    });
    return () => {
      live = false;
    };
  }, [groupId, photoId, enabled, round, local]);
  const reload = useCallback(() => setLocal((value) => value + 1), []);
  useReloadOnVisible(reload);
  return [data, reload];
}

/** 评论行下面的一行：正在发、没发出去的评论。 */
export type PendingLine = CommentEntry;

/**
 * 这张照片的评论行：讨论里没撤回的评论和回复按时间排，取最新一条；本机刚发出、服务器那份还没重读的也算上。
 * 总数以服务器为准，加上刚发出去的；没读到讨论时用照片上的评论数。正在发、没发出去的另列（pending）。
 */
export function previewOf(
  discussion: PhotoDiscussionResponse | null,
  outbox: readonly OutboxEntry[],
  photo: PhotoInfo,
  withdrawn: ReadonlySet<string>,
): { latest: PhotoComment | null; pending: PendingLine[]; count: number } {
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
  const added = extra.filter((comment) => !withdrawn.has(comment.id)).length;
  const base = discussion ? comments.length - added : Math.max(0, photo.commentCount - withdrawn.size);
  return {
    latest: comments.at(-1) ?? null,
    pending: entries.filter((entry) => entry.status !== "sent"),
    count: base + added,
  };
}

/** 服务器上的一条评论换成评论行要显示的样子。 */
export function latestOf(comment: PhotoComment): LatestComment {
  return { author: comment.author.nickname, replyTo: comment.replyTo?.author.nickname, text: comment.text ?? "" };
}
