import type { GameRevealedAnswer, GameRoundInfo, GameSeat, GameState } from "@friends-eye/shared";
import { type ReactNode, useContext, useEffect, useState } from "react";
import { submitGameAnswer } from "../api/game.js";
import { draftKeys, useDraft } from "../state/drafts.js";
import {
  acceptSnapshot,
  answerRequestId,
  type HeldGame,
  loadGame,
  needsSubmitConfirm,
  noteSubmitConfirmed,
  secondsLeft,
  serverNow,
  useGame,
  useGameOffline,
  useTicker,
} from "../state/game.js";
import { Avatar, Button, ErrorText, FailableAction, Field, Segmented, Skeleton, TextAction } from "../ui/atoms.js";
import { reducedMotion } from "../ui/fx.js";
import { Icon } from "../ui/Icon.js";
import { List, Row } from "../ui/List.js";
import { ConfirmSheet, MenuSheet, Sheet, useSheetDismiss } from "../ui/Sheet.js";
import {
  type GameFocusTarget,
  GameScope,
  GameUiContext,
  gameFailureText,
  RecruitActions,
  startNewGame,
  useGameActions,
} from "./game.js";
import { castOf, cueAt, performanceSeconds, type RevealCue, revealClock, typedLength } from "./gameReveal.js";
import { AnswerCard, AnswerReactions, GameToastContext, HighlightCard, useGameToast } from "./gameSocial.js";
import type { StageFrame } from "./gameStage.js";
import { StageCanvas, stageActors } from "./gameStageView.js";
import {
  clockText,
  endedText,
  GAME_NAME,
  GAME_PRIVACY_ANSWER,
  GAME_PRIVACY_INVITE,
  joinedSeats,
  outcomeText,
} from "./gameText.js";

/**
 * 群活动「这关怎么过？」的面板（FEY-C-101，设计稿 W09–W22、A01–A12）：报名、作答、判定、演绎、揭晓总览、回看往轮和结算。
 * 只显示服务端快照：别人的答案揭晓前不会下发；演绎按服务端时间播放，收起再打开、断线重连都接上当前这一拍。
 * 开着时约 2 秒读一次快照（群聊页的 useGamePolling），收起就停。
 */

/** 面板里每秒刷几次（倒计时、逐字念办法）。 */
const PANEL_TICK_MS = 250;

type Tab = "live" | "total" | number;

const isLive = (game: GameState) =>
  game.phase === "answering" || game.phase === "judging" || game.phase === "revealing";

const playing = (held: HeldGame) => held.me?.role === "host" || held.me?.role === "player";

export function GamePanel({
  groupId,
  gameId,
  focus = null,
  onClose,
}: {
  groupId: string;
  gameId: string;
  /** 从笑点、引用点进来的（FEY-C-105）：直接到那一轮，定位那一条。 */
  focus?: GameFocusTarget | null;
  onClose: () => void;
}) {
  const held = useGame(gameId);
  const offline = useGameOffline(groupId);
  const { meId } = useContext(GameUiContext);
  useTicker(PANEL_TICK_MS);
  const [tab, setTab] = useState<Tab>(focus ? focus.roundNo : "live");
  /** 要定位的那一条（引用、笑点点进来的）。 */
  const [focused, setFocused] = useState<string | null>(focus?.answerId ?? null);
  const [toast, showToast] = useGameToast();
  /** 自己点了“看全部结果”的轮次：只对自己生效，直接进总览。 */
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  /** 总览里点了“重看演绎”：按本机时间从头播一遍。 */
  const [replay, setReplay] = useState<{ roundId: string; at: number } | null>(null);
  const [menu, setMenu] = useState<"menu" | "rules" | "quit" | null>(null);

  // 结算后默认看总分；之后自己切到哪轮就看哪轮。从引用、笑点点进来的停在那一轮。
  const settled = held?.game.phase === "settled";
  const focusedAtOpen = focus !== null;
  useEffect(() => {
    if (settled && !focusedAtOpen) setTab("total");
  }, [settled, focusedAtOpen]);
  const openAnswer = (target: GameFocusTarget) => {
    setReplay(null);
    setTab(target.roundNo);
    setFocused(target.answerId);
  };

  if (!held) {
    return (
      <Sheet label={GAME_NAME} ui="game-panel" size="full" onClose={onClose}>
        <Skeleton variant="cards" rows={2} />
      </Sheet>
    );
  }
  const { game } = held;
  const now = serverNow(held);
  const current = game.rounds.find((round) => round.roundNo === game.roundNo) ?? null;
  const selected = typeof tab === "number" ? (game.rounds.find((round) => round.roundNo === tab) ?? null) : null;
  // 选中正在进行的那一轮就是看现场
  const viewingLive = isLive(game) && (tab === "live" || selected?.id === current?.id);

  let subtitle = "";
  let right: ReactNode = null;
  let body: ReactNode = null;
  let foot: ReactNode = null;
  /** 演绎中只看舞台：轮次切换条到总览再出现（设计稿 W17A–W17I）。 */
  let performing = false;
  const left = secondsLeft(held, now);
  const countdown = left !== null ? <Countdown seconds={left} /> : null;
  const roundLabel = `第 ${game.roundNo}/${game.rules.rounds} 轮`;

  if (game.phase === "recruiting") {
    subtitle = `报名中 · 已加入 ${joinedSeats(game).length}/${game.rules.maxPlayers} 人`;
    right = countdown;
    body = <RecruitBody held={held} />;
    foot = <RecruitFoot held={held} />;
  } else if (!isLive(game) && game.phase !== "settled") {
    subtitle = endedText(game) ?? "";
    body = <p className="game-panel__fact">{endedText(game)}</p>;
  } else if (viewingLive && current) {
    const replaying = replay?.roundId === current.id ? replay : null;
    if (game.phase === "answering") {
      const mine = held.me?.currentAnswer;
      subtitle = `${roundLabel} · ${mine ? "等其他人" : playing(held) ? "作答中" : "围观中"}`;
      right = countdown;
      body = <AnswerBody held={held} round={current} />;
      foot =
        playing(held) && !mine ? <AnswerFoot key={current.id} groupId={groupId} held={held} round={current} /> : null;
    } else if (game.phase === "judging") {
      subtitle = `${roundLabel} · 判定中`;
      right = <CastRow seats={joinedSeats(game)} meId={meId} current={null} />;
      body = <JudgingBody held={held} round={current} />;
    } else {
      const clock = replaying ? (Date.now() - replaying.at) / 1000 : revealClock(current, now);
      const live =
        clock !== null &&
        current.reveal !== null &&
        clock < performanceSeconds(current.reveal) &&
        (replaying !== null || !skipped.includes(current.id));
      if (live && clock !== null) {
        performing = true;
        const cue = cueAt(current, clock);
        subtitle = `${roundLabel} · ${cueLabel(cue, castOf(current).length)}`;
        right = (
          <CastRow
            seats={castSeats(current)}
            meId={meId}
            current={cue.part === "turn" ? (cue.answer.user?.id ?? null) : null}
          />
        );
        body = <PerformanceBody held={held} round={current} clock={clock} cue={cue} />;
        foot = (
          <div className="game-panel__links">
            <TextAction
              onClick={() => {
                setReplay(null);
                setSkipped((list) => [...list, current.id]);
              }}
            >
              看全部结果
            </TextAction>
          </div>
        );
      } else {
        subtitle = `${roundLabel} · 揭晓`;
        right = countdown;
        body = (
          <RoundOverview
            held={held}
            round={current}
            focused={focused}
            onReplay={current.reveal ? () => setReplay({ roundId: current.id, at: Date.now() }) : null}
          />
        );
      }
    }
  } else if (game.phase === "settled" && tab === "total") {
    subtitle = "已结算 · 7 天内可回看";
    body = <TotalBody held={held} onOpen={openAnswer} />;
    foot = <RematchFoot groupId={groupId} />;
  } else {
    const round = selected ?? current;
    subtitle = game.phase === "settled" ? "已结算 · 7 天内可回看" : `${roundLabel} · 回看第 ${round?.roundNo ?? ""} 轮`;
    const replaying = round && replay?.roundId === round.id ? replay : null;
    const clock = replaying ? (Date.now() - replaying.at) / 1000 : null;
    if (round && replaying && round.reveal && clock !== null && clock < performanceSeconds(round.reveal)) {
      const cue = cueAt(round, clock);
      performing = true;
      body = <PerformanceBody held={held} round={round} clock={clock} cue={cue} />;
      foot = (
        <div className="game-panel__links">
          <TextAction onClick={() => setReplay(null)}>看全部结果</TextAction>
        </div>
      );
    } else if (round) {
      body = (
        <>
          {isLive(game) ? (
            <button type="button" className="game-back" onClick={() => setTab("live")}>
              <span>
                {liveLabel(game)}
                {left !== null && game.phase !== "judging" ? ` · ${clockText(left)}` : ""}
              </span>
              <span className="game-back__action">
                回到{game.phase === "answering" ? "作答" : "现场"}
                <Icon name="chevron" />
              </span>
            </button>
          ) : null}
          <RoundOverview
            held={held}
            round={round}
            focused={focused}
            onReplay={round.reveal ? () => setReplay({ roundId: round.id, at: Date.now() }) : null}
          />
        </>
      );
    }
    if (game.phase === "settled") foot = <RematchFoot groupId={groupId} />;
  }

  const tabs = performing ? null : roundTabs(game, tab, current);
  const menuItems = [
    { key: "rules", label: "规则", onClick: () => setMenu("rules") },
    ...(game.phase === "recruiting" && playing(held)
      ? [{ key: "leave", label: "退出报名", tone: "danger" as const, onClick: () => setMenu("quit") }]
      : []),
    ...(isLive(game) && playing(held)
      ? [{ key: "quit", label: "退出本局", tone: "danger" as const, onClick: () => setMenu("quit") }]
      : []),
  ];

  return (
    <GameToastContext value={showToast}>
      <Sheet label={GAME_NAME} ui="game-panel" size={game.phase === "recruiting" ? "tall" : "full"} onClose={onClose}>
        <div className="game-panel" data-phase={game.phase}>
          <PanelHead subtitle={subtitle} right={right} onMenu={() => setMenu("menu")} />
          {offline ? (
            <p className="game-offline" role="status">
              <Icon name="offline" />
              网络连不上，正在重连
            </p>
          ) : null}
          {tabs ? (
            <Segmented
              label="轮次"
              options={tabs.options}
              value={tabs.value}
              onChange={(value) => {
                setReplay(null);
                setFocused(null);
                setTab(value === "live" || value === "total" ? value : Number(value));
              }}
            />
          ) : null}
          <div className="game-panel__body">{body}</div>
          {foot ? <div className="game-panel__foot">{foot}</div> : null}
        </div>
        {menu === "menu" ? <MenuSheet label="更多" items={menuItems} onClose={() => setMenu(null)} /> : null}
        {menu === "rules" ? <RulesSheet game={game} onClose={() => setMenu(null)} /> : null}
        {menu === "quit" ? <QuitSheet groupId={groupId} held={held} onClose={() => setMenu(null)} /> : null}
      </Sheet>
      {toast}
    </GameToastContext>
  );
}

function liveLabel(game: GameState): string {
  const round = `第 ${game.roundNo} 轮`;
  if (game.phase === "answering") return `${round}作答中`;
  if (game.phase === "judging") return `${round}判定中`;
  return `${round}揭晓中`;
}

function cueLabel(cue: RevealCue, count: number): string {
  if (cue.part === "opening") return "演绎";
  if (cue.part === "turn") return `演绎 ${cue.index + 1}/${count}`;
  if (cue.part === "closing") return "谢幕";
  return "揭晓";
}

/** 轮次切换：从第 1 轮揭晓起出现；结算后多一段“总分”。 */
function roundTabs(game: GameState, tab: Tab, current: GameRoundInfo | null) {
  const shown = game.rounds.some((round) => round.status === "revealed" || round.status === "void");
  if (!shown || game.phase === "recruiting") return null;
  const value =
    tab === "total" ? "total" : typeof tab === "number" ? String(tab) : current ? String(current.roundNo) : "total";
  const rounds = Array.from({ length: game.rules.rounds }, (_, index) => {
    const roundNo = index + 1;
    const round = game.rounds.find((candidate) => candidate.roundNo === roundNo);
    return {
      value: String(roundNo),
      label: `第 ${roundNo} 轮`,
      disabled: !round,
      mark: isLive(game) && round?.id === current?.id,
    };
  });
  const options = game.phase === "settled" ? [{ value: "total", label: "总分" }, ...rounds] : rounds;
  return { options, value };
}

function PanelHead({ subtitle, right, onMenu }: { subtitle: string; right: ReactNode; onMenu: () => void }) {
  const dismiss = useSheetDismiss();
  return (
    <div className="game-panel__head">
      <div className="game-panel__titles">
        <h2 className="game-panel__title">{GAME_NAME}</h2>
        <p className="game-panel__subtitle">{subtitle}</p>
      </div>
      {right}
      <button type="button" className="icon-button" aria-label="更多" aria-haspopup="dialog" onClick={onMenu}>
        <Icon name="more" />
      </button>
      <button type="button" className="icon-button" aria-label="收起" onClick={() => dismiss()}>
        <Icon name="down" />
      </button>
    </div>
  );
}

/** 倒计时胶囊：浅主色底、时钟图标、等宽数字。 */
function Countdown({ seconds }: { seconds: number }) {
  return (
    <span className="game-clock" role="timer">
      <Icon name="clock" />
      {clockText(seconds)}
    </span>
  );
}

/** 判定、演绎时右上角的出场头像：轮到谁谁带主色外圈。 */
function CastRow({
  seats,
  meId,
  current,
}: {
  seats: readonly GameSeat[];
  meId: string | null;
  current: string | null;
}) {
  return (
    <span className="game-cast" aria-hidden="true">
      {seats.slice(0, 4).map((seat) => (
        <span key={seat.user.id} className="game-cast__item" data-current={seat.user.id === current || undefined}>
          <Avatar name={seat.user.nickname} id={seat.user.id} me={seat.user.id === meId} size="xs" />
        </span>
      ))}
    </span>
  );
}

/** 右上角的出场名单；被隐藏的不带作者（FEY-C-111），不列出来。 */
function castSeats(round: GameRoundInfo): GameSeat[] {
  return castOf(round).flatMap((answer, index) =>
    answer.user ? [{ user: answer.user, seatNo: index + 1, status: "joined" as const, score: 0, answered: true }] : [],
  );
}

// ---------------------------------------------------------------------------------------------
// 报名中（W09、R01、R02）

function RecruitBody({ held }: { held: HeldGame }) {
  const { meId } = useContext(GameUiContext);
  const { game } = held;
  const seats = joinedSeats(game);
  const empty = Math.max(0, game.rules.maxPlayers - seats.length);
  return (
    <>
      <ul className="game-seats" aria-label="已加入">
        {seats.map((seat) => (
          <li key={seat.user.id} className="game-seats__item" data-host={seat.user.id === game.host.id || undefined}>
            <Avatar name={seat.user.nickname} id={seat.user.id} me={seat.user.id === meId} />
            <span className="game-seats__name">
              {seat.user.nickname}
              {seat.user.id === game.host.id ? " · 主持" : ""}
            </span>
          </li>
        ))}
        {Array.from({ length: empty }, (_, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 空位没有身份，只按位置排。
          <li key={`empty-${index}`} className="game-seats__item" data-empty>
            <span className="game-seats__slot" />
          </li>
        ))}
      </ul>
      <dl className="game-facts">
        <div>
          <dt>轮</dt>
          <dd>{game.rules.rounds}</dd>
        </div>
        <div>
          <dt>每轮作答</dt>
          <dd>{game.rules.answerSeconds} 秒</dd>
        </div>
        <div>
          <dt>每次脱身</dt>
          <dd>1 分</dd>
        </div>
      </dl>
      <GameScope>{GAME_PRIVACY_INVITE}</GameScope>
    </>
  );
}

function RecruitFoot({ held }: { held: HeldGame }) {
  const dismiss = useSheetDismiss();
  return <RecruitActions held={held} onWatch={() => dismiss()} />;
}

/** 规则（⋯ 里的第一项）。 */
function RulesSheet({ game, onClose }: { game: GameState; onClose: () => void }) {
  const { rules } = game;
  return (
    <Sheet title="规则" ui="game-rules" onClose={onClose}>
      <List>
        <Row title="人数" trailing={`${rules.minPlayers}–${rules.maxPlayers} 人`} />
        <Row title="轮数" trailing={`${rules.rounds} 轮`} />
        <Row title="每轮作答" trailing={`${rules.answerSeconds} 秒`} />
        <Row title="答案" trailing={`${rules.answerMaxLength} 字以内`} />
        <Row title="计分" trailing="脱身 1 分" />
      </List>
      <GameScope>{GAME_PRIVACY_INVITE}</GameScope>
    </Sheet>
  );
}

/** 报名中退出报名、开局后退出本局（E10）。 */
function QuitSheet({ groupId, held, onClose }: { groupId: string; held: HeldGame; onClose: () => void }) {
  const actions = useGameActions(groupId, held.game.id);
  const recruiting = held.game.phase === "recruiting";
  return (
    <ConfirmSheet
      title={recruiting ? "退出报名？" : "退出本局？"}
      detail={
        recruiting
          ? held.me?.role === "host"
            ? "按报名顺序交给下一位主持；没人了这局就取消。"
            : undefined
          : "这轮没交的算跳过，之后只能围观。已得的分保留，不参加评冠军。"
      }
      confirm="退出"
      busyText="正在退出…"
      busy={actions.busy === "leave"}
      error={actions.errorFor("leave")}
      onConfirm={() => void actions.run("leave").then((ok) => ok && onClose())}
      onClose={onClose}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// 作答（W10–W15）

/** 题目卡：主色小标题“第 1/3 轮 · 失物招领处”、题面；作答时顶部一张场景小图（能看到道具）。 */
function QuestionCard({
  game,
  round,
  scene = false,
  clamp = false,
}: {
  game: GameState;
  round: GameRoundInfo;
  scene?: boolean;
  clamp?: boolean;
}) {
  const props = round.scenario.stage?.props ?? [];
  const frame = (): StageFrame => ({ props, actors: [], opening: 0, turn: 1, closing: 0, t: "scene", reduced: true });
  return (
    <div className="game-question" data-scene={scene || undefined}>
      {scene ? <StageCanvas frame={frame} animate={false} strip label={`${round.scenario.title}的场景`} /> : null}
      <p className="game-question__label">
        第 {round.roundNo}/{game.rules.rounds} 轮 · {round.scenario.title}
      </p>
      <p className="game-question__prompt" data-clamp={clamp || undefined}>
        {round.scenario.prompt}
      </p>
    </div>
  );
}

/** 交卷进度：头像打勾，只显示谁交了，不显示内容。 */
function Progress({ game, center = false }: { game: GameState; center?: boolean }) {
  const { meId } = useContext(GameUiContext);
  const seats = joinedSeats(game);
  const done = seats.filter((seat) => seat.answered).length;
  const waiting = seats.filter((seat) => !seat.answered).map((seat) => seat.user.nickname);
  return (
    <div className="game-progress" data-center={center || undefined}>
      <span className="game-progress__people">
        {seats.map((seat) => (
          <span key={seat.user.id} className="game-progress__seat" data-done={seat.answered || undefined}>
            <Avatar name={seat.user.nickname} id={seat.user.id} me={seat.user.id === meId} size="s" />
            {seat.answered ? (
              <span className="game-progress__check">
                <Icon name="check" />
              </span>
            ) : null}
          </span>
        ))}
      </span>
      <span className="game-progress__text">
        {done === seats.length || done === 0 ? `${done}/${seats.length} 人已交卷` : `还差${waiting.join("、")}`}
      </span>
    </div>
  );
}

function AnswerBody({ held, round }: { held: HeldGame; round: GameRoundInfo }) {
  const { game, me } = held;
  const mine = me?.currentAnswer;
  if (mine) {
    const seats = joinedSeats(game);
    const done = seats.filter((seat) => seat.answered).length;
    return (
      <>
        <QuestionCard game={game} round={round} clamp />
        <div className="game-mine">
          <p className="game-mine__label">
            <Icon name="lock" />
            我的答案 · 揭晓前只有我能看到
          </p>
          <p className="game-mine__text">{mine.status === "skipped" ? "跳过了本轮" : mine.text}</p>
        </div>
        <div className="game-done">
          <span className="game-done__mark">
            <Icon name="check" />
          </span>
          <p className="game-done__title">{mine.status === "skipped" ? "已跳过本轮" : "已交卷"}</p>
          <p className="game-done__detail">
            {done}/{seats.length} 人已交卷
          </p>
        </div>
        <Progress game={game} />
      </>
    );
  }
  return (
    <>
      <QuestionCard game={game} round={round} scene />
      <Progress game={game} />
      {playing(held) ? null : <p className="game-panel__fact">围观中</p>}
    </>
  );
}

/** 输入区：可见范围一行、答案框（16 号字、x/80）、“跳过本轮 / 交卷”。本局第一次交卷先确认（W12）。 */
function AnswerFoot({ groupId, held, round }: { groupId: string; held: HeldGame; round: GameRoundInfo }) {
  const { game } = held;
  const [draft, setDraft] = useDraft<string>(draftKeys.game(game.id, round.id), "", (text) => text.trim() === "");
  const [state, setState] = useState<{ busy: "text" | "skip" | null; error: string | null; retry: boolean }>({
    busy: null,
    error: null,
    retry: false,
  });
  const [confirming, setConfirming] = useState(false);
  const text = draft.trim();

  const send = async (skip: boolean) => {
    if (state.busy) return;
    setState({ busy: skip ? "skip" : "text", error: null, retry: false });
    const requestId = answerRequestId(round.id, skip ? null : text);
    const result = await submitGameAnswer(
      groupId,
      game.id,
      skip ? { roundId: round.id, requestId, skip: true } : { roundId: round.id, requestId, text },
    );
    if (result.ok) {
      noteSubmitConfirmed(game.id);
      setDraft("");
      acceptSnapshot(groupId, result.data.snapshot);
      setConfirming(false);
      return;
    }
    const network = result.error.error === "network";
    setState({
      busy: null,
      error: network ? (skip ? "没跳过，网络断了" : "没交上，网络断了") : gameFailureText(result, game.rules),
      retry: network && !skip,
    });
    setConfirming(false);
    if (!network) void loadGame(groupId, game.id);
  };

  return (
    <div className="game-answer">
      <GameScope>{GAME_PRIVACY_ANSWER}</GameScope>
      <Field
        label="写下你的办法"
        hideLabel
        multiline
        counter
        placeholder="写下你的办法"
        maxLength={game.rules.answerMaxLength}
        value={draft}
        onChange={(value) => setDraft(value.replace(/[\r\n]+/g, ""))}
        error={state.error && !state.retry ? state.error : null}
        disabled={state.busy !== null}
      />
      <div className="actions actions--row">
        <Button variant="secondary" busy={state.busy === "skip"} onClick={() => void send(true)}>
          {state.busy === "skip" ? "正在跳过…" : "跳过本轮"}
        </Button>
        <FailableAction error={state.retry ? state.error : null}>
          <Button
            busy={state.busy === "text"}
            disabled={!text}
            onClick={() => (needsSubmitConfirm(game.id) ? setConfirming(true) : void send(false))}
          >
            {state.busy === "text" ? "正在交卷…" : state.retry ? "重新交卷" : "交卷"}
          </Button>
        </FailableAction>
      </div>
      {confirming ? (
        <Sheet
          title="交卷后不能修改"
          detail="揭晓时，群成员会看到你的昵称、答案和 AI 结局。"
          ui="confirm"
          onClose={() => setConfirming(false)}
        >
          <div className="actions actions--row">
            <ConfirmCancel disabled={state.busy !== null} />
            <Button
              busy={state.busy === "text"}
              onClick={() => {
                noteSubmitConfirmed(game.id);
                void send(false);
              }}
            >
              {state.busy === "text" ? "正在交卷…" : "交卷"}
            </Button>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}

function ConfirmCancel({ disabled }: { disabled: boolean }) {
  const dismiss = useSheetDismiss();
  return (
    <Button variant="secondary" disabled={disabled} onClick={() => dismiss()}>
      取消
    </Button>
  );
}

// ---------------------------------------------------------------------------------------------
// 判定（W17 / A01）：幕布合着，只显示交卷人数

function JudgingBody({ held, round }: { held: HeldGame; round: GameRoundInfo }) {
  const { game, me } = held;
  const seats = joinedSeats(game);
  const done = seats.filter((seat) => seat.answered).length;
  const frame = (): StageFrame => ({
    props: round.scenario.stage?.props ?? [],
    actors: [],
    opening: 0,
    turn: 1,
    closing: 0,
    t: null,
    reduced: true,
  });
  return (
    <>
      <StageCanvas frame={frame} animate={false} label="幕布合着" />
      <div className="game-wait">
        <span className="spinner" aria-hidden="true" />
        <p className="game-wait__title">裁判在写结局</p>
        <p className="game-wait__detail">
          {done}/{seats.length} 人已交卷
        </p>
        {playing(held) && !me?.currentAnswer ? <ErrorText>时间到，这轮没交上</ErrorText> : null}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// 演绎（W17A–W17I / A02–A12）

function PerformanceBody({
  held,
  round,
  clock,
  cue,
}: {
  held: HeldGame;
  round: GameRoundInfo;
  clock: number;
  cue: RevealCue;
}) {
  const { meId } = useContext(GameUiContext);
  const plan = round.reveal;
  const reduced = reducedMotion();
  const actors = stageActors(round, held.game.seats, meId);
  const startedAt = Date.now() - clock * 1000;
  const frame = (): StageFrame => ({
    props: round.scenario.stage?.props ?? [],
    actors,
    opening: plan?.openingSeconds ?? 0,
    turn: plan?.turnSeconds ?? 1,
    closing: plan?.closingSeconds ?? 0,
    t: (Date.now() - startedAt) / 1000,
    reduced,
  });
  let caption: ReactNode = null;
  if (cue.part === "opening") {
    caption = (
      <div className="game-question">
        <p className="game-question__label">{round.scenario.title}</p>
        <p className="game-question__prompt">{round.scenario.prompt}</p>
      </div>
    );
  } else if (cue.part === "turn" && plan) {
    const { answer } = cue;
    const finale = cue.local >= plan.turnSeconds * 0.73;
    // 被隐藏的（FEY-C-105）只念占位，不显示原文。
    const text = answer.hidden ? "这条内容已被隐藏" : (answer.text ?? "");
    const shown = reduced
      ? text
      : Array.from(text)
          .slice(0, typedLength(text, cue.local, plan.turnSeconds))
          .join("");
    caption = (
      <div className="game-turn">
        <div className="game-turn__who">
          {answer.user ? (
            <>
              <Avatar name={answer.user.nickname} id={answer.user.id} me={answer.user.id === meId} size="s" />
              <span className="game-turn__name">{answer.user.nickname}</span>
            </>
          ) : null}
          {finale || reduced ? <VerdictChip answer={answer} /> : null}
        </div>
        {/* 念办法：逐字出现，底色和总览里的答案卡一样，不带光标（FEY-C-99#71 b 条） */}
        <p className="game-turn__answer">
          <span aria-hidden="true">{shown}</span>
          <span className="visually-hidden">{text}</span>
        </p>
        {(finale || reduced) && answer.ending ? (
          <p className="game-ending">
            <span className="game-ending__key">结局</span>
            {answer.ending}
          </p>
        ) : null}
        {/* 演绎中也能回应（设计说明第 Y 节）：给正在演的这一位贴表情，计数和总览里同步 */}
        {answer.hidden ? null : <AnswerReactions held={held} answer={answer} />}
      </div>
    );
  } else if (cue.part === "closing") {
    caption = (
      <ul className="game-results">
        {castOf(round).map((answer) => (
          <li key={answer.id} className="game-results__row">
            {answer.user ? (
              <>
                <Avatar name={answer.user.nickname} id={answer.user.id} me={answer.user.id === meId} size="s" />
                <span className="game-results__name">{answer.user.nickname}</span>
              </>
            ) : (
              <span className="game-results__name">这条内容已被隐藏</span>
            )}
            <VerdictChip answer={answer} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      <StageCanvas frame={frame} animate={!reduced} label={`第 ${round.roundNo} 轮演绎`} />
      {caption}
    </>
  );
}

/** 结果标签：脱身 +1 主色底白字；被困白底灰字描边；跳过、超时、已退出无底灰字描边。被困不用红色。 */
function VerdictChip({ answer }: { answer: Pick<GameRevealedAnswer, "status" | "verdict" | "score"> | null }) {
  if (!answer)
    return (
      <span className="game-verdict" data-tone="none">
        超时
      </span>
    );
  if (answer.status === "skipped")
    return (
      <span className="game-verdict" data-tone="none">
        跳过
      </span>
    );
  if (answer.verdict === "escaped")
    return (
      <span className="game-verdict" data-tone="escaped">
        脱身 +{answer.score}
      </span>
    );
  return (
    <span className="game-verdict" data-tone="stuck">
      被困
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// 揭晓总览、回看往轮（W18、W21）

function RoundOverview({
  held,
  round,
  focused = null,
  onReplay,
}: {
  held: HeldGame;
  round: GameRoundInfo;
  /** 要定位的那一条（FEY-C-105）。 */
  focused?: string | null;
  onReplay: (() => void) | null;
}) {
  const { meId } = useContext(GameUiContext);
  const { game } = held;
  if (round.status === "answering" || round.status === "judging") {
    return (
      <>
        <QuestionCard game={game} round={round} clamp />
        <Progress game={game} />
      </>
    );
  }
  const answers = round.answers ?? [];
  const answered = new Set(answers.flatMap((answer) => (answer.user ? [answer.user.id] : [])));
  // 截止时没交的（不在答案里）标“超时”，退出的标“已退出”。
  // 有被隐藏的答案时不带作者（FEY-C-111），分不出谁没交、谁是被隐藏的那位，这一轮就不列。
  const anyHidden = answers.some((answer) => answer.user === null);
  const missingSeats =
    round.status === "revealed" && !anyHidden ? game.seats.filter((seat) => !answered.has(seat.user.id)) : [];
  return (
    <>
      {onReplay ? (
        <button type="button" className="game-replay" onClick={onReplay}>
          <Icon name="refresh" />
          <span className="game-replay__text">重看演绎</span>
          <Icon name="chevron" />
        </button>
      ) : null}
      <QuestionCard game={game} round={round} clamp />
      {round.status === "void" ? (
        <div className="game-void">
          <p className="game-void__title">
            {round.voidReason === "judge_offline" ? "裁判掉线" : "大家都没交出有效答案"}
          </p>
          <p className="game-void__detail">
            {round.voidReason === "judge_offline" ? "本轮不计分，答案不公开" : "本轮不计分"}
          </p>
        </div>
      ) : (
        <div className="game-answers">
          {answers.map((answer) => (
            <AnswerCard
              key={answer.id}
              held={held}
              round={round}
              answer={answer}
              verdict={<VerdictChip answer={answer} />}
              focused={answer.id === focused}
            />
          ))}
          {missingSeats.map((seat) => (
            <article key={seat.user.id} className="game-answer-card">
              <div className="game-answer-card__who">
                <Avatar name={seat.user.nickname} id={seat.user.id} me={seat.user.id === meId} size="card" />
                <span className="game-answer-card__name">{seat.user.nickname}</span>
                {seat.status === "joined" ? (
                  <VerdictChip answer={null} />
                ) : (
                  <span className="game-verdict" data-tone="none">
                    已退出
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// 结算（W22、E06–E08）

/** 每轮的小圆点：✓ 脱身、✗ 被困、– 没参加（跳过、超时、作废的轮次）。 */
function roundMarks(game: GameState, userId: string): ("escaped" | "stuck" | "none")[] {
  return Array.from({ length: game.rules.rounds }, (_, index) => {
    const round = game.rounds.find((candidate) => candidate.roundNo === index + 1);
    const answer = round?.answers?.find((candidate) => candidate.user?.id === userId);
    if (!answer || answer.status === "skipped" || !answer.verdict) return "none";
    return answer.verdict;
  });
}

function TotalBody({ held, onOpen }: { held: HeldGame; onOpen: (target: GameFocusTarget) => void }) {
  const { meId } = useContext(GameUiContext);
  const { game } = held;
  const report = game.report;
  const standings = report?.standings ?? [];
  let rank = 0;
  let lastScore: number | null = null;
  const ranks = standings.map((standing, index) => {
    if (standing.score !== lastScore) rank = index + 1;
    lastScore = standing.score;
    return rank;
  });
  return (
    <>
      <div className="game-outcome">
        <p className="game-outcome__label">本局结束</p>
        <p className="game-outcome__title">{outcomeText(game)}</p>
      </div>
      <ol className="list game-standings" aria-label="排名">
        {standings.map((standing, index) => (
          <li key={standing.user.id} className="game-standings__row" data-quit={standing.quit || undefined}>
            <span className="game-standings__rank" data-top={ranks[index] === 1 || undefined}>
              {standing.quit ? "–" : ranks[index]}
            </span>
            <Avatar name={standing.user.nickname} id={standing.user.id} me={standing.user.id === meId} size="s" />
            <span className="game-standings__name">
              {standing.user.nickname}
              {standing.quit ? <span className="game-standings__quit"> · 已退出</span> : null}
            </span>
            <span className="game-standings__marks" aria-hidden="true">
              {roundMarks(game, standing.user.id).map((mark, round) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 每轮一格，顺序固定。
                <span key={round} className="game-mark" data-mark={mark}>
                  {mark === "escaped" ? <Icon name="check" /> : mark === "stuck" ? <Icon name="close" /> : "–"}
                </span>
              ))}
            </span>
            <span className="game-standings__score">{standing.score} 分</span>
          </li>
        ))}
      </ol>
      {report?.highlight ? (
        <HighlightCard
          highlight={report.highlight}
          onOpen={() =>
            report.highlight && onOpen({ roundNo: report.highlight.roundNo, answerId: report.highlight.answerId })
          }
        />
      ) : null}
    </>
  );
}

function RematchFoot({ groupId }: { groupId: string }) {
  const { openPanel } = useContext(GameUiContext);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const again = async () => {
    setState({ busy: true, error: null });
    const result = await startNewGame(groupId);
    setState({ busy: false, error: result.ok ? null : result.text });
    if (result.ok && result.snapshot.game) openPanel(result.snapshot.game.id);
  };
  return (
    <div className="actions">
      <FailableAction error={state.error}>
        <Button busy={state.busy} onClick={() => void again()}>
          {state.busy ? "正在发起…" : "再来一局"}
        </Button>
      </FailableAction>
    </div>
  );
}
