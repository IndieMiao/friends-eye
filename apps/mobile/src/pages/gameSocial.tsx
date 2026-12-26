import type {
  GameAnswerReactionEmoji,
  GameAnswerReportPart,
  GameHighlight,
  GameQuote,
  GameRevealedAnswer,
  GameRoundInfo,
  GameVerdict,
} from "@friends-eye/shared";
import { createContext, type ReactNode, type Ref, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ApiFailure } from "../api/client.js";
import { hideGameAnswer, reactToGameAnswer, reportGameAnswer } from "../api/game.js";
import { acceptSnapshot, type HeldGame, loadGame } from "../state/game.js";
import { Avatar, Chip, type ToastRequest, useToast } from "../ui/atoms.js";
import { reducedMotion } from "../ui/fx.js";
import { Icon } from "../ui/Icon.js";
import { ConfirmSheet, type MenuItem, MenuSheet } from "../ui/Sheet.js";
import { excerpt } from "./chatText.js";
import { GameUiContext } from "./game.js";
import { GAME_NAME } from "./gameText.js";

/**
 * 群活动「这关怎么过？」里围绕已揭晓答案的互动（FEY-C-105，设计稿 W18–W24、E14–E18）：
 * 答案卡底部的四个表情回应、引用到群聊、⋯ 里的举报和群创建者隐藏；被隐藏的占位；本局笑点；群聊里的引用小卡。
 * 都点了就提交，以服务端快照为准：回应先在本机改计数，没回应上就撤回本机计数并提示，可以重试。
 */

/** 定位那条的浅主色外圈停多久（毫秒），之后淡出，加粗描边留着（设计说明第 7 节）。 */
export const FOCUS_RING_MS = 1200;

type ShowToast = (request: string | ToastRequest) => void;

/** 面板里的提示条：回应失败、已举报。 */
export const GameToastContext = createContext<ShowToast>(() => {});

/** 面板用的提示条：浮在整屏最上面（面板之外），带“重试”的出错条不自动消失。 */
export function useGameToast(): [ReactNode, ShowToast] {
  const [node, show] = useToast();
  return [node ? createPortal(node, document.body) : null, show];
}

const VERDICT_WORD: Record<GameVerdict, string> = { escaped: "脱身", stuck: "被困" };

/** 对局过了回看期的引用小卡只写这句（FEY-C-111），样式和被隐藏的占位一样。 */
export const GAME_QUOTE_EXPIRED = "已过回看期";

/** 群聊里引用小卡、输入栏引用条要用的内容。 */
export function quoteOf(gameId: string, round: GameRoundInfo, answer: GameRevealedAnswer): GameQuote {
  return {
    gameId,
    roundId: round.id,
    roundNo: round.roundNo,
    answerId: answer.id,
    title: round.scenario.title,
    hidden: false,
    expired: false,
    author: answer.user,
    text: answer.text,
    verdict: answer.verdict,
    ending: answer.ending,
  };
}

/** 输入栏上方引用条的两行：“引用 · 失物招领处 · 阿森”，下面是答案和结局的开头。 */
export function quoteBar(quote: GameQuote): { label: string; text: string } {
  const verdict = quote.verdict ? `${VERDICT_WORD[quote.verdict]}。` : "";
  return {
    label: `引用 · ${quote.title} · ${quote.author?.nickname ?? ""}`,
    text: `${excerpt(quote.text ?? "", 14)} ${verdict}${excerpt(quote.ending ?? "", 14)}`.trim(),
  };
}

/** 回应失败的一句原因。 */
function reactionFailure(failure: ApiFailure): string {
  if (failure.error.error === "game_answer_hidden") return "这条内容已被隐藏";
  return "没回应上";
}

// ---------------------------------------------------------------------------------------------
// 答案卡（W18、W21、W24）和被隐藏的占位（E16）

/**
 * 一份已揭晓的答案：头像、名字、结果标签，答案、结局，底部四个表情回应、引用、⋯。
 * 自己的加主色描边；从笑点或引用点进来的那条（focused）加粗描边、浅主色外圈 1.2 秒后淡出，并滚到看得见的地方。
 */
export function AnswerCard({
  held,
  round,
  answer,
  verdict,
  focused = false,
}: {
  held: HeldGame;
  round: GameRoundInfo;
  answer: GameRevealedAnswer;
  verdict: ReactNode;
  focused?: boolean;
}) {
  const { meId } = useContext(GameUiContext);
  const box = useRef<HTMLElement>(null);
  const [ring, setRing] = useState(focused);
  useEffect(() => {
    if (!focused) return;
    box.current?.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    setRing(true);
    const timer = window.setTimeout(() => setRing(false), FOCUS_RING_MS);
    return () => window.clearTimeout(timer);
  }, [focused]);
  const { user } = answer;
  if (answer.hidden || !user) return <HiddenAnswer ref={box} focused={focused} answerId={answer.id} />;
  const mine = user.id === meId;
  return (
    <article
      ref={box}
      className="game-answer-card"
      data-answer-id={answer.id}
      data-mine={mine || undefined}
      data-focus={focused || undefined}
      data-ring={(focused && ring) || undefined}
    >
      <div className="game-answer-card__who">
        <Avatar name={user.nickname} id={user.id} me={mine} size="card" />
        <span className="game-answer-card__name">{user.nickname}</span>
        {verdict}
      </div>
      {answer.text ? <p className="game-answer-card__text">{answer.text}</p> : null}
      {answer.ending ? (
        <p className="game-ending">
          <span className="game-ending__key">结局</span>
          {answer.ending}
        </p>
      ) : null}
      {answer.status === "submitted" ? (
        <div className="game-answer-card__foot">
          <AnswerReactions held={held} answer={answer} />
          <AnswerActions held={held} round={round} answer={answer} />
        </div>
      ) : null}
    </article>
  );
}

/** 被群创建者隐藏的答案：描边占位“这条内容已被隐藏”，不显示作者、答案和结局（E16）。 */
function HiddenAnswer({ ref, focused, answerId }: { ref: Ref<HTMLElement>; focused: boolean; answerId: string }) {
  return (
    <article ref={ref} className="game-hidden" data-answer-id={answerId} data-focus={focused || undefined}>
      <Icon name="hide" />
      这条内容已被隐藏
    </article>
  );
}

/**
 * 四个表情回应（四个常驻，没人点的只显示表情）：点了就提交，本机先改计数，提交中半透明；
 * 自己点过的浅主色底加主色描边，再点一次撤回。没回应上就撤回本机计数，顶部提示“没回应上 · 重试”。
 */
export function AnswerReactions({ held, answer }: { held: HeldGame; answer: GameRevealedAnswer }) {
  const { groupId } = useContext(GameUiContext);
  const toast = useContext(GameToastContext);
  const [pending, setPending] = useState<Partial<Record<GameAnswerReactionEmoji, boolean>>>({});
  const [failed, setFailed] = useState<GameAnswerReactionEmoji | null>(null);
  const gameId = held.game.id;

  const send = async (emoji: GameAnswerReactionEmoji, active: boolean) => {
    setFailed(null);
    setPending((now) => ({ ...now, [emoji]: active }));
    const result = await reactToGameAnswer(groupId, gameId, answer.id, { emoji, active });
    setPending((now) => {
      const { [emoji]: _done, ...rest } = now;
      return rest;
    });
    if (result.ok) {
      acceptSnapshot(groupId, result.data);
      return;
    }
    setFailed(emoji);
    const network = result.error.error === "network";
    toast({
      text: reactionFailure(result),
      tone: "error",
      onRetry: network ? () => void send(emoji, active) : undefined,
    });
    if (!network) void loadGame(groupId, gameId);
  };

  return (
    <div className="game-reactions">
      {answer.reactions.map((reaction) => {
        const want = pending[reaction.emoji];
        const mine = want ?? reaction.mine;
        const count = reaction.count + (want === undefined || want === reaction.mine ? 0 : want ? 1 : -1);
        return (
          <Chip
            key={reaction.emoji}
            selected={mine}
            busy={want !== undefined}
            failed={failed === reaction.emoji}
            label={count > 0 ? `${reaction.emoji} ${count}` : reaction.emoji}
            onClick={() => {
              if (want === undefined) void send(reaction.emoji, !mine);
            }}
          >
            <span className="game-reactions__emoji">{reaction.emoji}</span>
            {count > 0 ? <span className="game-reactions__count">{count}</span> : null}
          </Chip>
        );
      })}
    </div>
  );
}

/** 答案卡右下：引用到群聊、⋯（举报这条答案、举报 AI 结局；群创建者多一项隐藏）。 */
function AnswerActions({ held, round, answer }: { held: HeldGame; round: GameRoundInfo; answer: GameRevealedAnswer }) {
  const { groupId, meId, quote } = useContext(GameUiContext);
  const toast = useContext(GameToastContext);
  const [menu, setMenu] = useState<"menu" | "hide" | null>(null);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const gameId = held.game.id;

  const report = async (part: GameAnswerReportPart) => {
    setState({ busy: true, error: null });
    const result = await reportGameAnswer(groupId, gameId, answer.id, part);
    if (!result.ok) {
      setState({ busy: false, error: result.error.error === "network" ? "网络连不上" : result.error.message });
      return;
    }
    setState({ busy: false, error: null });
    setMenu(null);
    toast("已举报");
  };

  const hide = async () => {
    setState({ busy: true, error: null });
    const result = await hideGameAnswer(groupId, gameId, answer.id);
    if (!result.ok) {
      setState({ busy: false, error: result.error.error === "network" ? "网络连不上" : result.error.message });
      return;
    }
    acceptSnapshot(groupId, result.data);
    setState({ busy: false, error: null });
    setMenu(null);
  };

  const items: MenuItem[] = [
    ...(answer.user && answer.user.id !== meId
      ? [
          {
            key: "answer",
            label: "举报这条答案",
            tone: "danger" as const,
            icon: "flag" as const,
            onClick: () => void report("answer"),
          },
        ]
      : []),
    ...(answer.ending
      ? [
          {
            key: "ending",
            label: "举报 AI 结局",
            tone: "danger" as const,
            icon: "flag" as const,
            onClick: () => void report("ending"),
          },
        ]
      : []),
    ...(held.me?.moderator
      ? [
          {
            key: "hide",
            label: "隐藏这条",
            tone: "danger" as const,
            icon: "hide" as const,
            onClick: () => {
              setState({ busy: false, error: null });
              setMenu("hide");
            },
          },
        ]
      : []),
  ];

  return (
    <span className="game-answer-card__actions">
      <button
        type="button"
        className="icon-button"
        aria-label="引用到群聊"
        onClick={() => quote(quoteOf(gameId, round, answer))}
      >
        <Icon name="quote" />
      </button>
      {items.length ? (
        <button
          type="button"
          className="icon-button"
          aria-label="更多"
          aria-haspopup="dialog"
          onClick={() => {
            setState({ busy: false, error: null });
            setMenu("menu");
          }}
        >
          <Icon name="more" />
        </button>
      ) : null}
      {menu === "menu" ? (
        <MenuSheet label="更多" items={items} busy={state.busy} error={state.error} onClose={() => setMenu(null)} />
      ) : null}
      {menu === "hide" ? (
        <ConfirmSheet
          title="隐藏这条？"
          detail="答案和结局都只显示“这条内容已被隐藏”，分数不变。"
          confirm="隐藏"
          busyText="正在隐藏…"
          busy={state.busy}
          error={state.error}
          onConfirm={() => void hide()}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// 本局笑点（W22）

/** 结算页的本局笑点卡：“本局笑点 · 4 人回应 ›”、答案、“阿森 · 第 1 轮 · 被困”，点了到那一轮那一条。 */
export function HighlightCard({ highlight, onOpen }: { highlight: GameHighlight; onOpen: () => void }) {
  const { meId } = useContext(GameUiContext);
  const verdict = highlight.verdict ? ` · ${VERDICT_WORD[highlight.verdict]}` : "";
  return (
    <button type="button" className="game-highlight" onClick={onOpen}>
      <span className="game-highlight__head">
        <span className="game-highlight__label">本局笑点</span>
        <span className="game-highlight__count">
          {highlight.reactors} 人回应
          <span className="game-highlight__chevron">
            <Icon name="chevron" />
          </span>
        </span>
      </span>
      <span className="game-highlight__text">{highlight.text}</span>
      <span className="game-highlight__by">
        <Avatar name={highlight.user.nickname} id={highlight.user.id} me={highlight.user.id === meId} size="xs" />
        {highlight.user.nickname} · 第 {highlight.roundNo} 轮{verdict}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// 群聊里的引用小卡（W20、E15）

/**
 * 气泡上方贴着的引用小卡：左边 3 的主色竖线、“这关怎么过？ · 失物招领处”、“阿森：答案”、结局；点了打开面板定位到那一轮那一条。
 * 原答案被隐藏后变灰竖线和“这条内容已被隐藏”，不再显示副本。
 * 对局过了回看期（FEY-C-111）也是灰竖线和“已过回看期”，面板已经打不开，所以点不了。
 */
export function GameQuoteCard({ quote }: { quote: GameQuote }) {
  const { openPanel } = useContext(GameUiContext);
  const verdict = quote.verdict ? `${VERDICT_WORD[quote.verdict]}。` : "";
  if (quote.expired)
    return (
      <div className="game-quote" data-hidden data-expired>
        <span className="game-quote__label">
          <GameQuoteMark />
          {GAME_NAME} · {quote.title}
        </span>
        <span className="game-quote__text">{GAME_QUOTE_EXPIRED}</span>
      </div>
    );
  return (
    <button
      type="button"
      className="game-quote"
      data-hidden={quote.hidden || undefined}
      onClick={() => openPanel(quote.gameId, { roundNo: quote.roundNo, answerId: quote.answerId })}
    >
      <span className="game-quote__label">
        <GameQuoteMark />
        {GAME_NAME} · {quote.title}
      </span>
      {quote.hidden ? (
        <span className="game-quote__text">这条内容已被隐藏</span>
      ) : (
        <>
          <span className="game-quote__text">
            <span className="game-quote__author">{quote.author?.nickname}：</span>
            {quote.text}
          </span>
          {quote.ending || verdict ? (
            <span className="game-quote__ending">
              {verdict}
              {quote.ending}
            </span>
          ) : null}
        </>
      )}
    </button>
  );
}

/** 引用小卡标题前的小“出门”图标（不用 emoji）。 */
function GameQuoteMark() {
  return (
    <span className="game-quote__icon">
      <Icon name="game" />
    </span>
  );
}
