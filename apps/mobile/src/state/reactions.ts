import type {
  CodewordMeaning,
  ReactionCount,
  ReactionSummary,
  ReactionTarget,
  SuperReactionResponse,
} from "@friends-eye/shared";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { isRetryable } from "../api/chat.js";
import type { ApiResult } from "../api/client.js";
import { react, sendSuperReaction, withdrawReaction } from "../api/reactions.js";

/**
 * 一条内容的回应条：点了就提交，界面先按点的意思变（数字、高亮），以服务器返回为准；
 * 失败时这个表情恢复到点之前，在这条回应旁原位提示，可以重试（交互稿 v2 D3、S3）。
 * 连续快点同一个表情时只按最后一次的意思提交（S3）。
 * 点了就提交，动画先播不等服务器；失败时等这个表情的动画播完再恢复（FEY-C-26 状态与保存）。
 */

/** 把“我要不要点这个表情”叠到服务器的回应条上。新点的表情排在最后。 */
export function applyIntent(
  summary: ReactionSummary,
  emoji: string,
  want: boolean,
  codeword: CodewordMeaning | null = null,
): ReactionSummary {
  const current = summary.counts.find((count) => count.emoji === emoji);
  if ((current?.mine ?? false) === want) return summary;
  if (!current) {
    return { ...summary, counts: [...summary.counts, { emoji, count: 1, mine: true, codeword, supers: [] }] };
  }
  const counts = summary.counts
    .map((count) =>
      count.emoji === emoji ? { ...count, mine: want, count: Math.max(0, count.count + (want ? 1 : -1)) } : count,
    )
    .filter((count) => count.count > 0);
  return { ...summary, counts };
}

/**
 * 回应条超过两行时折叠：只显示前 limit 个，其余收进“+N”。
 * 自己点过的表情如果落在折叠区，前移到可见部分的末尾（挤掉末尾别人的），保证自己的选择看得见（D5）。
 */
export function foldCounts(
  counts: readonly ReactionCount[],
  limit: number,
): { shown: ReactionCount[]; hidden: number } {
  if (counts.length <= limit) return { shown: [...counts], hidden: 0 };
  const head = counts.slice(0, limit);
  const late = counts.slice(limit).filter((count) => count.mine);
  let room = late.length;
  const kept: ReactionCount[] = [];
  for (let index = head.length - 1; index >= 0; index -= 1) {
    const count = head[index] as ReactionCount;
    if (room > 0 && !count.mine) {
      room -= 1;
      continue;
    }
    kept.unshift(count);
  }
  const shown = [...kept, ...late];
  return { shown, hidden: counts.length - shown.length };
}

export interface ReactionFailure {
  emoji: string;
  /** 失败的是点（true）还是撤回（false）。 */
  want: boolean;
  text: string;
  retryable: boolean;
  /** 没发出去的是超级回应：重试要重新蓄力以外的整套流程（重播动画、重提），由回应条处理。 */
  super?: { codeword: CodewordMeaning | null } | undefined;
}

/** 超级回应提交失败时的提示：服务器说用完了不给重试，重试也不会成功（设计说明第 8 节）。 */
export function superFailureText(result: Extract<ApiResult<unknown>, { ok: false }>): {
  text: string;
  retryable: boolean;
} {
  if (result.error.error === "super_reaction_limit") return { text: "今天的超级回应用完了", retryable: false };
  if (isRetryable(result)) return { text: "超级回应没发出去", retryable: true };
  return { text: `超级回应没发出去，${result.error.message}`, retryable: false };
}

/** 一条内容的回应条状态。summary 是页面从服务器读到的那份；页面重读后换成新的。 */
export function useReactions(groupId: string, target: ReactionTarget, summary: ReactionSummary) {
  const [server, setServer] = useState(summary);
  const [seen, setSeen] = useState(summary);
  const [failure, setFailure] = useState<ReactionFailure | null>(null);
  const [, redraw] = useReducer((value: number) => value + 1, 0);
  const intents = useRef(new Map<string, boolean>());
  const codewords = useRef(new Map<string, CodewordMeaning | null>());
  const inflight = useRef(new Set<string>());
  /** 正在提交的超级回应：先按“点上了”显示。 */
  const supering = useRef(new Map<string, CodewordMeaning | null>());
  /** 每个表情正在播的动画：失败时等它播完再恢复。 */
  const animations = useRef(new Map<string, Promise<unknown>>());
  const latest = useRef(server);
  latest.current = server;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // 页面重读了这条内容（补拉、重进）：没有正在提交的点击时以新读到的为准。
  if (summary !== seen) {
    setSeen(summary);
    if (inflight.current.size === 0) setServer(summary);
  }

  let shown = server;
  for (const [emoji, want] of intents.current) shown = applyIntent(shown, emoji, want, codewords.current.get(emoji));
  for (const [emoji, codeword] of supering.current) shown = applyIntent(shown, emoji, true, codeword);

  const submit = useCallback(
    async (emoji: string) => {
      inflight.current.add(emoji);
      for (;;) {
        const want = intents.current.get(emoji);
        const mine = latest.current.counts.find((count) => count.emoji === emoji)?.mine ?? false;
        if (want === undefined || want === mine) {
          intents.current.delete(emoji);
          break;
        }
        const result = want ? await react(groupId, target, emoji) : await withdrawReaction(groupId, target, emoji);
        if (!live.current) return;
        if (result.ok) {
          latest.current = result.data.reactions;
          setServer(result.data.reactions);
          continue;
        }
        // 提交期间又点回去了：服务器没变，就是最后的意思，不算失败。
        if (intents.current.get(emoji) !== want) continue;
        // 动画播完再恢复原状。
        await animations.current.get(emoji);
        if (!live.current) return;
        if (intents.current.get(emoji) !== want) continue;
        intents.current.delete(emoji);
        // 网络、服务器忙可以重试；关了回应、表情被移除等重试也没用，写明原因。
        const retryable = isRetryable(result);
        const text = want ? "没点上" : "没撤回";
        setFailure({ emoji, want, retryable, text: retryable ? text : `${text}，${result.error.message}` });
        break;
      }
      inflight.current.delete(emoji);
      redraw();
    },
    [groupId, target],
  );

  const set = useCallback(
    (emoji: string, want: boolean, codeword: CodewordMeaning | null = null) => {
      intents.current.set(emoji, want);
      if (!codewords.current.has(emoji)) codewords.current.set(emoji, codeword);
      setFailure(null);
      redraw();
      if (!inflight.current.has(emoji)) void submit(emoji);
    },
    [submit],
  );

  /** 点一个表情：没点过就点上，点过就撤回。 */
  const toggle = (emoji: string, codeword: CodewordMeaning | null = null) => {
    const mine = shown.counts.find((count) => count.emoji === emoji)?.mine ?? false;
    set(emoji, !mine, codeword);
  };

  const retry = () => {
    if (failure && !failure.super) set(failure.emoji, failure.want);
  };

  /** 记下这个表情正在播的动画。 */
  const noteAnimation = useCallback((emoji: string, done: Promise<unknown>) => {
    animations.current.set(emoji, done);
    void done.finally(() => {
      if (animations.current.get(emoji) === done) animations.current.delete(emoji);
    });
  }, []);

  /**
   * 发超级回应：先按点上了显示，提交；成功以服务器返回的回应条为准，失败等动画播完恢复并原位提示。
   * 返回服务器的结果，回应条据此更新次数。
   */
  const sendSuper = useCallback(
    async (emoji: string, codeword: CodewordMeaning | null): Promise<ApiResult<SuperReactionResponse>> => {
      const key = `super:${emoji}`;
      supering.current.set(emoji, codeword);
      inflight.current.add(key);
      setFailure(null);
      redraw();
      const result = await sendSuperReaction(groupId, target, emoji);
      if (!live.current) return result;
      if (result.ok) {
        latest.current = result.data.reactions;
        setServer(result.data.reactions);
      } else {
        await animations.current.get(emoji);
        if (!live.current) return result;
        const { text, retryable } = superFailureText(result);
        setFailure({ emoji, want: true, text, retryable, super: { codeword } });
      }
      supering.current.delete(emoji);
      inflight.current.delete(key);
      redraw();
      return result;
    },
    [groupId, target],
  );

  return { reactions: shown, failure, toggle, retry, sendSuper, noteAnimation };
}
