import type { AuthorRef, PhotoInfo, ReactionSummary, ReactionTarget, TimelineItem } from "@friends-eye/shared";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { batchImageSrc, batchImages } from "../api/chat.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import type { ReplyTarget } from "../state/drafts.js";
import { quickReactionOf, useGroupReactions } from "../state/groupReactions.js";
import { meaningOf, useReactionScope } from "../state/reactions.js";
import { noteEmojiUsed } from "../state/recentEmojis.js";
import { Toast } from "../ui/atoms.js";
import { usePressGestures } from "../ui/gestures.js";
import { contributeSearch } from "./contributeSource.js";
import { type MessageAction, ReactionSheet } from "./reactionSheet.js";
import { ReactionCaption, ReactionStrip } from "./reactions.js";
import { reportPath } from "./reportTarget.js";
import { SuperStickers } from "./superStickers.js";
import { WithdrawSheet } from "./withdraw.js";

/** 复制、保存图片后的轻提示停留多久（毫秒）。 */
export const TOAST_MS = 2000;

/**
 * 长按面板里点“回复”：文字消息定向回复这条，照片是给照片写评论（FEY-C-29 v1.2 第 2.3 节）；
 * 照片墙缩略里长按评论点“回复”是给这张照片写评论、回复那一条（v2 F1）。
 */
export type ReplyRequest =
  | { kind: "text"; groupId: string; messageId: string; author: AuthorRef; text: string }
  | { kind: "photo"; photo: PhotoInfo }
  | { kind: "comment"; photo: PhotoInfo; target: ReplyTarget };

interface MessageActions {
  /** 页面接管“回复”：群聊页带到底部输入条，照片墙弹出评论输入条，讨论页聚焦评论框。不接管时照片进讨论页。 */
  reply?: ((request: ReplyRequest) => void) | undefined;
  /**
   * 撤回成功以后页面怎么显示：群聊时间线换成服务器给的占位，照片流、我发过的去掉这张，讨论页回到群聊。
   * id 是消息编号或照片编号。
   */
  withdrawn?: ((target: { kind: "text" | "photo"; id: string }, item: TimelineItem) => void) | undefined;
}

const MessageActionsContext = createContext<MessageActions>({});

/** 照片墙卡片上的“写评论…”和长按面板里的“回复”走同一个入口。 */
export function useMessageActions(): MessageActions {
  return useContext(MessageActionsContext);
}

/** 页面告诉里面的消息和照片“回复”“撤回”后怎么做；没传的沿用外层页面给的。 */
export function MessageActionsProvider({ value, children }: { value: MessageActions; children: ReactNode }) {
  const outer = useContext(MessageActionsContext);
  return <MessageActionsContext value={{ ...outer, ...value }}>{children}</MessageActionsContext>;
}

const EMPTY_SUMMARY: ReactionSummary = { closed: false, counts: [] };

interface MessageOptions {
  groupId: string;
  target: ReactionTarget;
  /** 服务器上这条的回应；发送中、没发出去的为 null（还不能回应）。 */
  summary: ReactionSummary | null;
  kind: "text" | "photo";
  mine: boolean;
  author: AuthorRef;
  /** 文字消息的原文、照片的配文；可以“复制文字”。 */
  text: string | null;
  /** 照片：保存图片、回复（写评论）要用。 */
  photo?: PhotoInfo | undefined;
  /** 单击照片：等 0.28 秒确认不是双击再进讨论页。文字气泡单击没有动作。 */
  onTap?: (() => void) | undefined;
}

/** 复制到剪贴板；浏览器不让写（没有权限、不是安全来源）时返回 false。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 保存原图，一批照片整批保存（FEY-C-87）：能调系统分享的手机走分享（存到相册），否则逐张下载。
 * 用户取消分享不算失败。
 */
async function saveImages(photo: PhotoInfo): Promise<"saved" | "cancelled" | "failed"> {
  try {
    const files: File[] = [];
    for (const image of batchImages(photo)) {
      const response = await fetch(batchImageSrc(photo, image, "full"), { credentials: "same-origin" });
      if (!response.ok) return "failed";
      const blob = await response.blob();
      files.push(new File([blob], `${image.id}.jpg`, { type: blob.type || "image/jpeg" }));
    }
    if (navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files });
        return "saved";
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      }
    }
    for (const file of files) {
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), TOAST_MS);
    }
    return "saved";
  } catch {
    return "failed";
  }
}

/**
 * 群聊和照片讨论里一条文字消息或一张照片的手势和回应（FEY-C-29 交互补稿 v1.2）：
 * 长按消息区弹出操作面板，双击用“双击用的表情”快速回应（只加不撤），单击照片进讨论页；
 * 回应条末尾的“添加”打开全部表情面板。返回要挂到整行、消息区上的属性，回应条和浮层。
 */
export function useMessageRow(options: MessageOptions) {
  const { groupId, target, summary, kind, mine, author, text, photo, onTap } = options;
  const sent = summary !== null;
  const scope = useReactionScope(groupId, target, summary ?? EMPTY_SUMMARY);
  const group = useGroupReactions(sent ? groupId : "");
  const { navigate } = useRouter();
  const { reply, withdrawn } = useContext(MessageActionsContext);
  const [sheet, setSheet] = useState<"actions" | "emoji" | "withdraw" | null>(null);
  // 出错的（没复制成功、没保存成功）用出错样式，规范第 6.12 节。
  const [toast, setToast] = useState<{ text: string; tone: "default" | "error" } | null>(null);
  const row = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const actions = messageActions();
  const open = (view: "actions" | "emoji") => {
    if (view === "actions" && !sent && actions.every((list) => list.length === 0)) return;
    setSheet(view);
  };

  const gestures = usePressGestures({
    onLongPress: () => open("actions"),
    onDoubleTap: sent
      ? (point) => {
          const emoji = quickReactionOf(group);
          const codeword = group.codewords.find((candidate) => candidate.emoji === emoji);
          const meaning = codeword ? meaningOf(codeword) : null;
          if (scope.fx.current) scope.fx.current.quick(emoji, meaning, point);
          else scope.quick(emoji, meaning);
          noteEmojiUsed(emoji);
        }
      : undefined,
    onTap,
    // 读屏的“激活”、键盘回车：照片进讨论页，文字打开操作面板。
    onActivate: onTap ?? (() => open("actions")),
  });

  function messageActions(): MessageAction[][] {
    const run = (action: () => void) => () => {
      setSheet(null);
      action();
    };
    const copy: MessageAction | null = text
      ? {
          key: "copy",
          icon: "copy",
          label: "复制文字",
          run: run(
            () =>
              void copyText(text).then((ok) =>
                setToast(ok ? { text: "已复制", tone: "default" } : { text: "没复制成功", tone: "error" }),
              ),
          ),
        }
      : null;
    if (!sent) return [copy ? [copy] : []];
    const replyAction: MessageAction = {
      key: "reply",
      icon: "reply",
      label: "回复",
      run: run(() => {
        if (kind === "photo" && photo) {
          if (reply) reply({ kind: "photo", photo });
          else navigate(pathTo("photo", { groupId, photoId: photo.id }));
        } else if (text !== null) {
          reply?.({ kind: "text", groupId, messageId: target.id, author, text });
        }
      }),
    };
    const contribute: MessageAction = {
      key: "contribute",
      icon: "home",
      label: "写进朋友主页",
      run: run(() =>
        navigate(
          `${pathTo("contribute", { groupId })}${contributeSearch(
            kind === "photo" ? { kind: "photo", photoId: target.id } : { kind: "message", messageId: target.id },
          )}`,
        ),
      ),
    };
    const save: MessageAction | null =
      kind === "photo" && photo
        ? {
            key: "save",
            icon: "download",
            label: batchImages(photo).length > 1 ? "保存这批照片" : "保存图片",
            run: run(
              () =>
                void saveImages(photo).then((result) => {
                  if (result !== "cancelled")
                    setToast(
                      result === "saved"
                        ? { text: "已保存到相册", tone: "default" }
                        : { text: "没保存成功", tone: "error" },
                    );
                }),
            ),
          }
        : null;
    const manage: MessageAction = {
      key: "manage",
      icon: "settings",
      label: "管理回应",
      run: run(() => navigate(pathTo("reactions", { groupId, targetType: target.type, targetId: target.id }))),
    };
    const withdraw: MessageAction = {
      key: "withdraw",
      icon: "withdraw",
      label: "撤回",
      tone: "danger",
      // 操作面板直接换成撤回确认（交互稿 v2 I3），这一条保持高亮。
      run: () => setSheet("withdraw"),
    };
    const report: MessageAction = {
      key: "report",
      icon: "flag",
      label: "举报",
      tone: "danger",
      // 举报对象预选为这条（FEY-C-29 v1.2 第 2.3 节）。
      run: run(() => navigate(reportPath(groupId, { kind: kind === "photo" ? "photo" : "message", id: target.id }))),
    };
    const first = [replyAction, ...(mine ? [contribute] : []), ...(copy ? [copy] : [])];
    if (mine) return [first, [...(save ? [save] : []), manage], [withdraw]];
    return [first, save ? [save] : [], [report]];
  }

  const focused = sheet !== null;
  return {
    /** 挂到整行上：长按卡片开着时这一行浮在白纱上面。 */
    row: { ref: row, "data-focused": focused || undefined },
    /** 挂到消息区（气泡、照片卡）上：长按、双击、单击判定。 */
    area: { ...gestures.props, "data-pressing": gestures.pressing || undefined },
    /** 打开和长按同一个操作面板（照片墙卡头的 ⋯）。 */
    openActions: () => open("actions"),
    /** 回应条；没有回应时什么都不显示。 */
    strip: sent ? <ReactionStrip scope={scope} onAdd={() => open("emoji")} /> : null,
    /** 照片右上角的超级回应贴纸（相纸里的照片上，FEY-C-94）；没有超级回应、回应关了时什么都不显示。 */
    stickers:
      sent && kind === "photo" && !scope.reactions.closed ? <SuperStickers counts={scope.reactions.counts} /> : null,
    /** 面板和字幕，放在这一行里任意位置（面板挂到 body 上）。 */
    overlays: (
      <>
        <ReactionCaption scope={scope} />
        {toast ? <Toast tone={toast.tone}>{toast.text}</Toast> : null}
        {sheet === "withdraw" ? (
          <WithdrawSheet
            target={
              kind === "photo" ? { kind: "photo", groupId, id: target.id } : { kind: "message", groupId, id: target.id }
            }
            onClose={() => setSheet(null)}
            onDone={(result) => {
              setSheet(null);
              if (result.kind === "timeline") withdrawn?.({ kind, id: target.id }, result.item);
            }}
          />
        ) : sheet ? (
          <ReactionSheet
            scope={scope}
            start={sheet}
            actions={sheet === "actions" ? actions : []}
            canReact={sent}
            anchor={row}
            onClose={() => setSheet(null)}
          />
        ) : null}
      </>
    ),
  };
}
