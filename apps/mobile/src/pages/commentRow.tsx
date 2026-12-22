import type { PhotoComment } from "@friends-eye/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { useReactionScope } from "../state/reactions.js";
import { Toast } from "../ui/atoms.js";
import { usePressGestures } from "../ui/gestures.js";
import { contributeSearch } from "./contributeSource.js";
import { copyText, TOAST_MS } from "./messageRow.js";
import { type MessageAction, ReactionSheet } from "./reactionSheet.js";
import { ReactionCaption, ReactionStrip } from "./reactions.js";
import { reportPath } from "./reportTarget.js";
import { WithdrawSheet } from "./withdraw.js";

interface CommentOptions {
  groupId: string;
  photoId: string;
  comment: PhotoComment;
  mine: boolean;
  /**
   * 讨论页：评论下有回应条，长按面板顶上放快捷表情和“全部表情”，和回应条用同一份回应。
   * 照片墙的评论缩略没有回应条，面板里只有操作项。
   */
  react: boolean;
  /** 单击：照片墙缩略里进讨论页；讨论页里单击评论没有动作。 */
  onTap?: (() => void) | undefined;
  /** 面板里点“回复”：讨论页带到评论框，照片墙弹出评论输入条，都带上“回复 某人”。 */
  onReply: () => void;
  /** 撤回成功：服务器给的占位（讨论页换成“某人撤回了一条评论”，照片墙缩略里去掉这条）。 */
  onWithdrawn: (comment: PhotoComment) => void;
}

/**
 * 照片下一条评论或回复的长按菜单（交互稿 v2 F1，FEY-C-29 v1.2 写明评论长按沿用 F1）：
 * 自己的是“写进朋友主页 / 回复 / 复制”和“撤回这条评论”，别人的只有“回复”和“举报”。
 * 长按判定、整行高亮、点外面或返回关闭都和消息的长按面板一样（FEY-C-33）；评论不响应双击。
 * 返回要挂到整行、长按区上的属性，回应条和浮层；withdraw 让页面上的“撤回”文字按钮走同一个确认。
 */
export function useCommentRow(options: CommentOptions) {
  const { groupId, photoId, comment, mine, react, onTap } = options;
  const scope = useReactionScope(groupId, { type: "comment", id: comment.id }, comment.reactions);
  const { navigate } = useRouter();
  const [sheet, setSheet] = useState<"actions" | "emoji" | "withdraw" | null>(null);
  // 出错的（没复制成功、没保存成功）用出错样式，规范第 6.12 节。
  const [toast, setToast] = useState<{ text: string; tone: "default" | "error" } | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const open = () => setSheet("actions");
  const gestures = usePressGestures({
    onLongPress: open,
    onTap,
    // 读屏的“激活”、键盘回车：照片墙进讨论页，讨论页打开菜单。
    onActivate: onTap ?? open,
  });

  const actions = useMemo((): MessageAction[][] => {
    const run = (action: () => void) => () => {
      setSheet(null);
      action();
    };
    const text = comment.text ?? "";
    const reply: MessageAction = {
      key: "reply",
      icon: "reply",
      label: "回复",
      run: run(() => latest.current.onReply()),
    };
    if (!mine) {
      return [
        [reply],
        [
          {
            key: "report",
            icon: "flag",
            label: "举报",
            tone: "danger",
            run: run(() => navigate(reportPath(groupId, { kind: "comment", id: comment.id }))),
          },
        ],
      ];
    }
    const contribute: MessageAction = {
      key: "contribute",
      icon: "home",
      label: "写进朋友主页",
      run: run(() =>
        navigate(
          `${pathTo("contribute", { groupId })}${contributeSearch({ kind: "comment", photoId, commentId: comment.id })}`,
        ),
      ),
    };
    const copy: MessageAction = {
      key: "copy",
      icon: "copy",
      label: "复制",
      run: run(
        () =>
          void copyText(text).then((ok) =>
            setToast(ok ? { text: "已复制", tone: "default" } : { text: "没复制成功", tone: "error" }),
          ),
      ),
    };
    const withdraw: MessageAction = {
      key: "withdraw",
      icon: "withdraw",
      label: "撤回这条评论",
      tone: "danger",
      // 面板直接换成撤回确认（交互稿 v2 I3），这一条保持高亮。
      run: () => setSheet("withdraw"),
    };
    return [[contribute, reply, ...(text ? [copy] : [])], [withdraw]];
  }, [comment.id, comment.text, groupId, mine, navigate, photoId]);

  const focused = sheet === "actions" || sheet === "withdraw";
  return {
    /** 挂到整行上：菜单开着时这一行高亮，其余调淡。 */
    row: { ref: row, "data-focused": focused || undefined },
    /** 挂到长按区（讨论页的评论气泡、照片墙缩略里的一行）上。 */
    area: { ...gestures.props, "data-pressing": gestures.pressing || undefined },
    /** 讨论页评论下的回应条；没有回应时什么都不显示。 */
    strip: react ? <ReactionStrip scope={scope} onAdd={() => setSheet("emoji")} /> : null,
    /** 页面上“撤回”文字按钮：和菜单里的“撤回这条评论”是同一个确认。 */
    withdraw: () => setSheet("withdraw"),
    overlays: (
      <>
        {react ? <ReactionCaption scope={scope} /> : null}
        {toast ? <Toast tone={toast.tone}>{toast.text}</Toast> : null}
        {sheet === "withdraw" ? (
          <WithdrawSheet
            target={{ kind: "comment", groupId, photoId, id: comment.id }}
            onClose={() => setSheet(null)}
            onDone={(result) => {
              setSheet(null);
              if (result.kind === "comment") latest.current.onWithdrawn(result.comment);
            }}
          />
        ) : sheet ? (
          <ReactionSheet
            scope={scope}
            start={sheet}
            actions={sheet === "actions" ? actions : []}
            canReact={react}
            doubleTap={false}
            anchor={sheet === "actions" ? row : undefined}
            onClose={() => setSheet(null)}
          />
        ) : null}
      </>
    ),
  };
}
