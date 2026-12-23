import type {
  Codeword,
  CodewordMeaning,
  ReactionCount,
  ReactionSummary,
  ReactionTarget,
  SuperReactionResponse,
} from "@friends-eye/shared";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { isRetryable } from "../api/chat.js";
import type { ApiResult } from "../api/client.js";
import { react, sendSuperReaction, withdrawReaction } from "../api/reactions.js";
import { TAGLINE_MS } from "../ui/fx.js";
import type { PressProps } from "../ui/press.js";
import { onSessionChange } from "./session.js";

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

/** 最多记住多少条内容的回应条（够来回十几页）。 */
const SETTLED_LIMIT = 200;

/**
 * 每条内容最近一次从服务器拿到的回应条（点、撤回、超级回应、面板里重读），记下当时页面给的是哪一份（from）。
 * 回到读过的页面时（FEY-C-79 先显示上次读到的），页面给的还是离开前那同一份：先用这里更新的，后台重读到了再以它为准；
 * 页面重新读过（不是同一份）就以页面的为准。
 */
const settled = new Map<string, { from: ReactionSummary; to: ReactionSummary }>();

onSessionChange(() => settled.clear());

const settledKey = (groupId: string, target: ReactionTarget) => `${groupId}/${target.type}/${target.id}`;

function settledFor(key: string, summary: ReactionSummary): ReactionSummary {
  const found = settled.get(key);
  return found && found.from === summary ? found.to : summary;
}

function settle(key: string, from: ReactionSummary, to: ReactionSummary): void {
  settled.delete(key);
  settled.set(key, { from, to });
  while (settled.size > SETTLED_LIMIT) {
    const oldest = settled.keys().next().value;
    if (oldest === undefined) break;
    settled.delete(oldest);
  }
}

/** 一条内容的回应条状态。summary 是页面从服务器读到的那份；页面重读后换成新的。 */
export function useReactions(groupId: string, target: ReactionTarget, summary: ReactionSummary) {
  const key = settledKey(groupId, target);
  const [server, setServer] = useState(() => settledFor(key, summary));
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
  /** 页面给的那份：记下服务器新给的回应条替换的是它（见 settled）。 */
  const given = useRef(summary);
  given.current = summary;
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

  /** 服务器给的这条内容的回应条：以它为准，也记下来，回到这页时先用它（见 settled）。 */
  const accept = useCallback(
    (next: ReactionSummary) => {
      latest.current = next;
      setServer(next);
      settle(key, given.current, next);
    },
    [key],
  );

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
          accept(result.data.reactions);
          // 提交期间没再点：以服务器这次返回的为准，不管它有没有按点的意思变，都不再重发。
          if (intents.current.get(emoji) === want) {
            intents.current.delete(emoji);
            break;
          }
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
    [groupId, target, accept],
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

  /** 只加不撤（双击快速回应）：已经点过就什么都不提交。 */
  const add = (emoji: string, codeword: CodewordMeaning | null = null) => {
    const mine = shown.counts.find((count) => count.emoji === emoji)?.mine ?? false;
    if (!mine) set(emoji, true, codeword);
  };

  const retry = () => {
    if (failure && !failure.super) set(failure.emoji, failure.want);
  };

  /** 打开面板时重新读到了这条的回应：没有正在提交的点击时以它为准。 */
  const refresh = useCallback(
    (next: ReactionSummary) => {
      if (inflight.current.size > 0) return;
      accept(next);
    },
    [accept],
  );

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
        accept(result.data.reactions);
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
    [groupId, target, accept],
  );

  return { reactions: shown, failure, toggle, add, retry, refresh, sendSuper, noteAnimation };
}

/** 点暗号表情后含义字幕停留多久（毫秒）：和回应条右侧弹出的字幕一起收起（FEY-C-38）。 */
export const CAPTION_MS = TAGLINE_MS;

/**
 * 回应条登记的“带动画”的点法：长按面板、全部表情面板和双击都走它，和点回应条上的表情一样弹跳、蓄力。
 * 回应条还没挂上时为 null，直接用 scope 的 pick、quick。
 */
export interface ReactionFx {
  pick: (emoji: string, codeword: CodewordMeaning | null) => void;
  /** from：双击的落点（视口坐标），大表情从这里弹出、落进回应条。 */
  quick: (emoji: string, codeword: CodewordMeaning | null, from?: { x: number; y: number }) => void;
  /** 面板里的表情长按蓄力发超级回应；panelSend 在发出前关面板。 */
  press: (emoji: string, codeword: CodewordMeaning | null, panelSend?: () => void) => PressProps;
}

/** 双击快速回应时在回应条那个表情上弹一下；n 每次加一，重新播放。 */
export interface ReactionPop {
  emoji: string;
  n: number;
}

/** 本群暗号当前这一版的含义，点表情时一起记下。 */
export function meaningOf(codeword: Codeword): CodewordMeaning {
  return {
    codewordId: codeword.id,
    versionId: codeword.versionId,
    meaning: codeword.meaning,
    description: codeword.description,
  };
}

/**
 * 一条内容的回应：回应条状态，加上点上暗号时弹出的含义字幕、双击时表情弹一下。
 * 回应条、长按面板、全部表情面板和双击都通过它点表情，同一条内容只有一份状态。
 */
export function useReactionScope(groupId: string, target: ReactionTarget, summary: ReactionSummary) {
  const stable = useMemo(() => ({ type: target.type, id: target.id }), [target.type, target.id]);
  const state = useReactions(groupId, stable, summary);
  const [caption, setCaption] = useState<{ emoji: string; codeword: CodewordMeaning } | null>(null);
  const [pop, setPop] = useState<ReactionPop | null>(null);
  const fx = useRef<ReactionFx | null>(null);

  useEffect(() => {
    if (!caption) return;
    const timer = window.setTimeout(() => setCaption(null), CAPTION_MS);
    return () => window.clearTimeout(timer);
  }, [caption]);

  // 没点上时不留含义字幕，免得和“没点上”的提示说法相反。
  useEffect(() => {
    if (state.failure) setCaption(null);
  }, [state.failure]);

  const current = (emoji: string) => state.reactions.counts.find((count) => count.emoji === emoji);

  /** 点一个表情：没点过就点上，点过就撤回。点上暗号时弹含义字幕，撤回时不弹。 */
  const pick = (emoji: string, codeword: CodewordMeaning | null) => {
    const count = current(emoji);
    const meaning = codeword ?? count?.codeword ?? null;
    state.toggle(emoji, meaning);
    setCaption(meaning && !count?.mine ? { emoji, codeword: meaning } : null);
  };

  /** 双击快速回应：只加不撤；已经点过只弹一下。 */
  const quick = (emoji: string, codeword: CodewordMeaning | null) => {
    const count = current(emoji);
    const meaning = codeword ?? count?.codeword ?? null;
    state.add(emoji, meaning);
    setPop((previous) => ({ emoji, n: (previous?.n ?? 0) + 1 }));
    if (!count?.mine) setCaption(meaning ? { emoji, codeword: meaning } : null);
  };

  // 没点上的那一刻起就不显示字幕（上面的副作用随后把它清掉）。
  return { groupId, target: stable, ...state, pick, quick, caption: state.failure ? null : caption, pop, fx };
}

export type ReactionScope = ReturnType<typeof useReactionScope>;
