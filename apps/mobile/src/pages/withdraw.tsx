import type {
  PhotoComment,
  PhotoDiscussionResponse,
  ProfileEntrySource,
  ProfileSourceKind,
  SentProfileEntry,
  TimelineItem,
} from "@friends-eye/shared";
import { useState } from "react";
import { fetchDiscussion } from "../api/chat.js";
import type { ApiResult } from "../api/client.js";
import { privacyFailureText, withdrawComment, withdrawMessage, withdrawPhoto } from "../api/privacy.js";
import { fetchSentEntries } from "../api/profile.js";
import { useLoad } from "../api/useLoad.js";
import { ConfirmSheet } from "../ui/Sheet.js";
import { excerpt } from "./chatText.js";

/** 要撤回的自己的内容：群里的文字消息、照片，照片下的评论或回复。 */
export type WithdrawTarget =
  | { kind: "message"; groupId: string; id: string }
  | { kind: "photo"; groupId: string; id: string }
  | { kind: "comment"; groupId: string; photoId: string; id: string };

/** 撤回成功后服务器给的占位：消息、照片是时间线上的一行，评论是讨论里的一条。 */
export type WithdrawResult = { kind: "timeline"; item: TimelineItem } | { kind: "comment"; comment: PhotoComment };

const TITLES: Record<WithdrawTarget["kind"], string> = {
  message: "撤回这条消息？",
  photo: "撤回这张照片？",
  comment: "撤回这条评论？",
};

const SOURCE_KIND: Record<WithdrawTarget["kind"], ProfileSourceKind> = {
  message: "message",
  photo: "photo",
  comment: "comment",
};

/**
 * 由它送到朋友主页、对方已收下的条目会一起下架（交互稿 v2 I3）：
 * “小满主页上由它而来的 “🍜 人形美食地图” 会一起下架。”没有这样的条目时不写。
 * sources 是会一起下架的来源：这样东西本身，照片还有照片下的评论和回复，评论还有它下面的回复（FEY-C-23 撤回一节）。
 */
export function linkedEntriesText(
  entries: readonly SentProfileEntry[],
  sources: readonly ProfileEntrySource[],
): string | null {
  const keys = new Set(sources.map((source) => `${source.kind}:${source.id}`));
  const linked = entries.filter(
    (entry) => entry.status === "shown" && entry.source && keys.has(`${entry.source.kind}:${entry.source.id}`),
  );
  if (!linked.length) return null;
  const names = [...new Set(linked.map((entry) => entry.recipient.nickname))].join("、");
  const labels = linked.map((entry) => `“${entry.tag ?? excerpt(entry.text ?? "照片")}”`).join("、");
  return `${names}主页上由它而来的 ${labels} 会一起下架。`;
}

/** 讨论里跟着一起撤掉的评论：撤照片是全部评论和回复，撤评论是它下面的回复（含回复的回复）。 */
function commentsGoingWith(data: PhotoDiscussionResponse, target: WithdrawTarget): string[] {
  const all = data.threads.flatMap((thread) => [thread, ...thread.replies]);
  if (target.kind === "photo") return all.map((comment) => comment.id);
  const gone = new Set([target.id]);
  // 回复按时间排在被回复的后面，一遍就能把整棵子树找全。
  for (const comment of all) if (comment.parentId && gone.has(comment.parentId)) gone.add(comment.id);
  gone.delete(target.id);
  return [...gone];
}

/** 读我送出的条目，算出确认里要写的连带影响；照片、评论还要读讨论找出跟着撤掉的评论。 */
async function loadLinkedText(target: WithdrawTarget): Promise<ApiResult<string | null>> {
  const sent = await fetchSentEntries();
  if (!sent.ok) return sent;
  const sources: ProfileEntrySource[] = [{ kind: SOURCE_KIND[target.kind], id: target.id }];
  const fromComments = sent.data.entries.some((entry) => entry.status === "shown" && entry.source?.kind === "comment");
  if (target.kind !== "message" && fromComments) {
    const discussion = await fetchDiscussion(target.groupId, target.kind === "photo" ? target.id : target.photoId);
    if (discussion.ok)
      sources.push(...commentsGoingWith(discussion.data, target).map((id) => ({ kind: "comment" as const, id })));
  }
  return { ok: true, data: linkedEntriesText(sent.data.entries, sources) };
}

/**
 * I3 撤回自己的内容：长按面板（消息、照片）或评论旁的“撤回”打开，确认后才提交。
 * 失败在“撤回”上方原位提示，面板不关，再点就是重试（重试原样返回占位，不会出错）。
 */
export function WithdrawSheet({
  target,
  onDone,
  onClose,
}: {
  target: WithdrawTarget;
  onDone: (result: WithdrawResult) => void;
  onClose: () => void;
}) {
  const [linked] = useLoad(() => loadLinkedText(target), `withdraw/${target.kind}/${target.id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let result: WithdrawResult | string;
    if (target.kind === "comment") {
      const response = await withdrawComment(target.groupId, target.photoId, target.id);
      result = response.ok ? { kind: "comment", comment: response.data } : privacyFailureText(response, "撤回");
    } else {
      const response =
        target.kind === "message"
          ? await withdrawMessage(target.groupId, target.id)
          : await withdrawPhoto(target.groupId, target.id);
      result = response.ok ? { kind: "timeline", item: response.data } : privacyFailureText(response, "撤回");
    }
    setBusy(false);
    if (typeof result === "string") setError(result);
    else onDone(result);
  };

  return (
    <ConfirmSheet
      title={TITLES[target.kind]}
      detail={linked.state === "ok" ? linked.data : null}
      confirm="撤回"
      busyText="正在撤回"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    />
  );
}
