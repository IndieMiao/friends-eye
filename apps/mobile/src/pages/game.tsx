import {
  type AuthorRef,
  GAME_DEFAULTS,
  type GameQuote,
  type GameRules,
  type GameSnapshot,
  type GameState,
  type GameTimelineItem,
} from "@friends-eye/shared";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import type { ApiFailure } from "../api/client.js";
import { createGame, type GameAction, gameAction } from "../api/game.js";
import {
  acceptSnapshot,
  type HeldGame,
  loadGame,
  secondsLeft,
  serverNow,
  useActiveGame,
  useGame,
  useGameLoaded,
  useGameMissing,
  useTicker,
} from "../state/game.js";
import { Avatar, Button, FailableAction } from "../ui/atoms.js";
import { Icon } from "../ui/Icon.js";
import { List, Row } from "../ui/List.js";
import { ConfirmSheet, Sheet, useSheetDismiss } from "../ui/Sheet.js";
import { excerpt } from "./chatText.js";
import {
  clockText,
  durationRangeText,
  endedText,
  GAME_NAME,
  GAME_PRIVACY_INVITE,
  GAME_PRIVACY_PREVIEW,
  GAME_SAMPLE,
  GAME_TAGLINE,
  joinedSeats,
  outcomeText,
  phaseChip,
  playersRangeText,
} from "./gameText.js";
import { nudgeTimeline } from "./timelineData.js";

/**
 * 群聊里的群活动「这关怎么过？」（FEY-C-101，按 FEY-C-99 设计稿第 3 版）：输入栏“＋”→ 群活动 → 预览 → 发到群里；
 * 群里的报名卡和战报（每局最多这两条系统消息，状态原位更新）；进行中时切换条下方的活动条。
 */

/** 从笑点、引用点进面板时要定位的那一份答案（FEY-C-105）。 */
export interface GameFocusTarget {
  roundNo: number;
  answerId: string;
}

interface GameUi {
  groupId: string;
  meId: string | null;
  /** 打开某一局的面板；带 focus 时直接到那一轮、定位那一条。 */
  openPanel: (gameId: string, focus?: GameFocusTarget) => void;
  /** 引用到群聊（FEY-C-105）：收起面板，群聊输入栏上方出现引用条，不自动发送。 */
  quote: (quote: GameQuote) => void;
}

export const GameUiContext = createContext<GameUi>({
  groupId: "",
  meId: null,
  openPanel: () => {},
  quote: () => {},
});

/** 游戏图标：浅主色圆角方块里主色线条的“出门”（不用 emoji）。 */
export function GameIcon({ size = "m", muted = false }: { size?: "s" | "m" | "l"; muted?: boolean }) {
  return (
    <span className="game-icon" data-size={size} data-muted={muted || undefined} aria-hidden="true">
      <Icon name="game" />
    </span>
  );
}

/** 叠放的小头像（报名卡、战报）。 */
export function SeatStack({ users, meId }: { users: readonly AuthorRef[]; meId: string | null }) {
  return (
    <span className="game-stack" aria-hidden="true">
      {users.slice(0, 8).map((user) => (
        <span key={user.id} className="game-stack__item">
          <Avatar name={user.nickname} id={user.id} me={user.id === meId} size="xs" />
        </span>
      ))}
    </span>
  );
}

/** 状态标签：报名中、第 n/3 轮用浅主色，结束了用浅灰。 */
export function GameChip({ children, tone }: { children: ReactNode; tone: "accent" | "plain" }) {
  return (
    <span className="game-chip" data-tone={tone}>
      {children}
    </span>
  );
}

/** 可见范围一行（privacy 色 + 眼睛图标）。 */
export function GameScope({ children }: { children: ReactNode }) {
  return (
    <p className="scope game-scope">
      <Icon name="eye" />
      {children}
    </p>
  );
}

const ACTION_BUSY: Record<GameAction, string> = {
  join: "正在加入…",
  leave: "正在退出…",
  start: "正在开始…",
  cancel: "正在取消…",
};

/** 操作失败的一句原因。 */
export function gameFailureText(failure: ApiFailure, rules: Pick<GameRules, "minPlayers"> = GAME_DEFAULTS): string {
  if (failure.error.error === "network") return "网络连不上";
  switch (failure.error.error) {
    case "game_full":
      return "满员了，已帮你切到围观";
    case "game_not_enough_players":
      return `至少 ${rules.minPlayers} 人才能开始`;
    case "game_round_closed":
      return "时间到，这轮没交上";
    case "game_answer_rejected":
      return "换个说法再试试";
    case "game_phase":
      return "这局已经变了";
    default:
      return failure.error.message || "没成功";
  }
}

/** 报名、退出、开始、取消：点了就提交，提交中按钮写“正在…”，失败在按钮上方原位提示，以服务端为准重读。 */
export function useGameActions(groupId: string, gameId: string) {
  const [busy, setBusy] = useState<GameAction | null>(null);
  const [error, setError] = useState<{ action: GameAction; text: string } | null>(null);
  const run = async (action: GameAction) => {
    if (busy) return;
    setBusy(action);
    setError(null);
    const result = await gameAction(groupId, gameId, action);
    setBusy(null);
    if (result.ok) {
      acceptSnapshot(groupId, result.data);
      return true;
    }
    setError({ action, text: gameFailureText(result) });
    void loadGame(groupId, gameId);
    return false;
  };
  return {
    busy,
    run,
    errorFor: (action: GameAction) => (error?.action === action ? error.text : null),
    label: (action: GameAction, idle: string) => (busy === action ? ACTION_BUSY[action] : idle),
  };
}

/** 发起一局（或回到群里已有的那一局）。 */
export async function startNewGame(
  groupId: string,
): Promise<{ ok: true; snapshot: GameSnapshot } | { ok: false; text: string }> {
  const result = await createGame(groupId);
  if (!result.ok) return { ok: false, text: gameFailureText(result) };
  acceptSnapshot(groupId, result.data);
  nudgeTimeline(groupId, { reveal: true });
  return { ok: true, snapshot: result.data };
}

// ---------------------------------------------------------------------------------------------
// 报名卡、战报（时间线上的系统消息）

/** 按当前用户的身份给报名卡、报名面板的两个按钮（设计说明第 3 节身份表）。 */
export function RecruitActions({ held, onWatch }: { held: HeldGame; onWatch: () => void }) {
  const { groupId } = useContext(GameUiContext);
  const { game, me } = held;
  const actions = useGameActions(groupId, game.id);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const joined = joinedSeats(game).length;
  const full = joined >= game.rules.maxPlayers;
  if (me?.role === "host") {
    return (
      <div className="actions actions--row">
        <FailableAction error={actions.errorFor("cancel")}>
          <Button variant="secondary" busy={actions.busy === "cancel"} onClick={() => setConfirmCancel(true)}>
            {actions.label("cancel", "取消")}
          </Button>
        </FailableAction>
        <FailableAction error={actions.errorFor("start")}>
          <Button
            busy={actions.busy === "start"}
            disabled={joined < game.rules.minPlayers}
            onClick={() => void actions.run("start")}
          >
            {actions.label("start", "开始")}
          </Button>
        </FailableAction>
        {confirmCancel ? (
          <ConfirmSheet
            title="取消这局？"
            confirm="取消这局"
            busyText="正在取消…"
            busy={actions.busy === "cancel"}
            error={actions.errorFor("cancel")}
            onConfirm={() => void actions.run("cancel").then((ok) => ok && setConfirmCancel(false))}
            onClose={() => setConfirmCancel(false)}
          />
        ) : null}
      </div>
    );
  }
  if (me?.role === "player") {
    return (
      <div className="actions actions--row">
        <FailableAction error={actions.errorFor("leave")}>
          <Button variant="secondary" busy={actions.busy === "leave"} onClick={() => void actions.run("leave")}>
            {actions.label("leave", "退出报名")}
          </Button>
        </FailableAction>
        <Button disabled>等待开始</Button>
      </div>
    );
  }
  return (
    <div className="actions actions--row">
      <Button variant="secondary" onClick={onWatch}>
        {full ? "围观" : "先围观"}
      </Button>
      <FailableAction error={actions.errorFor("join")}>
        <Button busy={actions.busy === "join"} disabled={full} onClick={() => void actions.run("join")}>
          {full ? "已满员" : actions.label("join", "加入游戏")}
        </Button>
      </FailableAction>
    </div>
  );
}

function CardHead({ title, by, chip, muted }: { title: string; by: string; chip: ReactNode; muted: boolean }) {
  return (
    <div className="game-card__head">
      <GameIcon muted={muted} />
      <div className="game-card__titles">
        <p className="game-card__title">{title}</p>
        <p className="game-card__by">{by}</p>
      </div>
      {chip}
    </div>
  );
}

/** 报名卡（W04–W08、W16、W23）：发起时的那条系统消息，之后所有变化都在这张卡上原位更新。 */
function InviteCard({ item, held }: { item: GameTimelineItem; held: HeldGame | null }) {
  const { meId, openPanel } = useContext(GameUiContext);
  const missing = useGameMissing(item.gameId);
  const recruiting = held?.game.phase === "recruiting";
  useTicker(1000, recruiting);
  const by = `${(held?.game.host ?? item.author).nickname}发起`;
  if (!held) {
    return (
      <section className="game-card" data-item-id={item.id} data-ui="game-card" aria-label={GAME_NAME}>
        <CardHead title={GAME_NAME} by={by} chip={missing ? <GameChip tone="plain">已结束</GameChip> : null} muted />
      </section>
    );
  }
  const { game, me } = held;
  const chip = phaseChip(game);
  const ended = !(
    game.phase === "recruiting" ||
    game.phase === "answering" ||
    game.phase === "judging" ||
    game.phase === "revealing"
  );
  const seats = joinedSeats(game);
  const open = () => openPanel(game.id);
  let body: ReactNode;
  if (game.phase === "recruiting") {
    const left = secondsLeft(held, serverNow(held)) ?? 0;
    const missingPlayers = Math.max(0, game.rules.minPlayers - seats.length);
    const full = seats.length >= game.rules.maxPlayers;
    body = (
      <>
        <p className="game-card__lead">{GAME_TAGLINE}</p>
        <p className="game-card__people">
          <SeatStack users={seats.map((seat) => seat.user)} meId={meId} />
          <span>
            已加入 {seats.length}/{game.rules.maxPlayers} 人
            {full ? " · 满员" : missingPlayers > 0 ? ` · 还差 ${missingPlayers} 人` : ""}
          </span>
        </p>
        <p className="game-card__meta">
          {durationRangeText(game.rules, seats.length)} · {clockText(left)} 后截止报名
        </p>
        <GameScope>{GAME_PRIVACY_INVITE}</GameScope>
        <RecruitActions held={held} onWatch={open} />
      </>
    );
  } else if (!ended) {
    const playing = me?.role === "host" || me?.role === "player";
    body = (
      <>
        <p className="game-card__lead">{GAME_TAGLINE}</p>
        <p className="game-card__people">
          <SeatStack users={game.seats.map((seat) => seat.user)} meId={meId} />
          <span>{game.seats.length} 人参赛</span>
        </p>
        <div className="actions">
          <Button onClick={open}>{playing ? "回到游戏" : "围观"}</Button>
        </div>
      </>
    );
  } else {
    const fact = endedText(game) ?? outcomeText(game);
    const played = game.phase === "settled";
    body = (
      <>
        <p className="game-card__lead" data-muted>
          {fact}
        </p>
        {played ? (
          <p className="game-card__people">
            <SeatStack users={game.seats.map((seat) => seat.user)} meId={meId} />
            <span>
              {game.seats.length} 人参赛 · {game.rounds.length} 轮
            </span>
          </p>
        ) : null}
      </>
    );
  }
  return (
    <section className="game-card" data-item-id={item.id} data-ui="game-card" aria-label={GAME_NAME}>
      <button type="button" className="game-card__open" aria-label={`打开${GAME_NAME}`} onClick={open} />
      <CardHead title={GAME_NAME} by={by} chip={<GameChip tone={chip.tone}>{chip.text}</GameChip>} muted={ended} />
      {body}
    </section>
  );
}

/** 战报（W23）：打完后发在最新位置的第二条系统消息；有本局笑点时多一行，点了直达原答案（FEY-C-105）。 */
function ReportCard({ item, held }: { item: GameTimelineItem; held: HeldGame | null }) {
  const { groupId, openPanel } = useContext(GameUiContext);
  const [again, setAgain] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const head = (
    <CardHead
      title="本局结束"
      by={`${GAME_NAME} · 战报`}
      chip={<GameChip tone="plain">{held ? `${GAME_DEFAULTS.reportRetentionDays} 天内可回看` : "已结束"}</GameChip>}
      muted={false}
    />
  );
  if (!held?.game.report) {
    return (
      <section className="game-card" data-item-id={item.id} data-ui="game-report" aria-label="战报">
        {head}
      </section>
    );
  }
  const { game } = held;
  const { report } = held.game;
  const rematch = async () => {
    setAgain({ busy: true, error: null });
    const result = await startNewGame(groupId);
    setAgain({ busy: false, error: result.ok ? null : result.text });
    if (result.ok && result.snapshot.game) openPanel(result.snapshot.game.id);
  };
  return (
    <section className="game-card" data-item-id={item.id} data-ui="game-report" aria-label="战报">
      <button type="button" className="game-card__open" aria-label="打开战报" onClick={() => openPanel(game.id)} />
      {head}
      <p className="game-card__headline">{outcomeText(game)}</p>
      <p className="game-card__scores">
        {report?.standings.map((standing) => (
          <span key={standing.user.id}>
            {standing.user.nickname} {standing.score} 分
          </span>
        ))}
      </p>
      {report.highlight ? (
        <button
          type="button"
          className="game-card__highlight"
          onClick={() =>
            report.highlight &&
            openPanel(game.id, { roundNo: report.highlight.roundNo, answerId: report.highlight.answerId })
          }
        >
          <span className="game-card__highlight-text">
            <span className="game-card__highlight-title">
              本局笑点 · {report.highlight.user.nickname}「{excerpt(report.highlight.text, 12)}」
            </span>
            <span className="game-card__highlight-count">{report.highlight.reactors} 人回应</span>
          </span>
          <Icon name="chevron" />
        </button>
      ) : null}
      <div className="actions actions--row">
        <Button variant="secondary" onClick={() => openPanel(game.id)}>
          看完整战报
        </Button>
        <FailableAction error={again.error}>
          <Button busy={again.busy} onClick={() => void rematch()}>
            {again.busy ? "正在发起…" : "再来一局"}
          </Button>
        </FailableAction>
      </div>
    </section>
  );
}

/** 时间线上的一条群活动消息：报名卡或战报。手上没有这一局时读一次。 */
export function GameTimelineCard({ item, onResize }: { item: GameTimelineItem; onResize?: () => void }) {
  const { groupId } = useContext(GameUiContext);
  useGameLoaded(groupId, item.gameId);
  const held = useGame(item.gameId);
  const box = useRef<HTMLDivElement>(null);
  const resized = useRef(onResize);
  resized.current = onResize;
  // 卡片读到快照、换了阶段时会变高（V-187）：告诉群聊页，原来停在最下面的就再滚到底。
  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => resized.current?.());
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="game-card-slot" ref={box}>
      {item.notice === "game_report" ? <ReportCard item={item} held={held} /> : <InviteCard item={item} held={held} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// 群内活动条（W16、R04–R06）

/** 活动条上的状态标签：未交卷、已交卷、围观、判定中、揭晓中。 */
function barStatus(held: HeldGame): { text: string; tone: "accent" | "plain" } {
  const { game, me } = held;
  const playing = me?.role === "host" || me?.role === "player";
  if (game.phase === "revealing") return { text: "揭晓中", tone: "accent" };
  if (!playing) return { text: "围观", tone: "plain" };
  if (game.phase === "judging") return { text: "判定中", tone: "accent" };
  return me?.currentAnswer ? { text: "已交卷", tone: "accent" } : { text: "未交卷", tone: "plain" };
}

/**
 * 有进行中的对局（报名中不算，报名卡本身就是入口）时，固定在“聊天 / 照片墙”切换条下方：
 * 点了回到面板当前阶段；✕ 收起成右上角的小胶囊，本局内不再展开。
 */
export function GameBar({ groupId }: { groupId: string }) {
  const { openPanel } = useContext(GameUiContext);
  const held = useActiveGame(groupId);
  const [collapsedFor, setCollapsedFor] = useState<string | null>(null);
  const showing = Boolean(held && held.game.phase !== "recruiting");
  useTicker(1000, showing);
  if (!held || !showing) return null;
  const { game } = held;
  const left = secondsLeft(held);
  const clock = left !== null && game.phase !== "judging" ? clockText(left) : null;
  const open = () => openPanel(game.id);
  if (collapsedFor === game.id) {
    return (
      <div className="game-bar" data-collapsed>
        <button type="button" className="game-bar__pill" aria-label={`回到${GAME_NAME}`} onClick={open}>
          <Icon name="game" />
          {clock ? <span className="game-bar__clock">{clock}</span> : null}
        </button>
      </div>
    );
  }
  const status = barStatus(held);
  return (
    <div className="game-bar">
      <button type="button" className="game-bar__pill" onClick={open}>
        <Icon name="game" />
        <span className="game-bar__text">
          {GAME_NAME} · 第 {game.roundNo}/{game.rules.rounds} 轮
          {clock ? (
            <>
              {" · "}
              <span className="game-bar__clock">{clock}</span>
            </>
          ) : null}
        </span>
        <GameChip tone={status.tone}>{status.text}</GameChip>
      </button>
      <button
        type="button"
        className="icon-button game-bar__close"
        aria-label="收起提醒"
        onClick={() => setCollapsedFor(game.id)}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// 输入栏“＋”→ 群活动面板（W02、E21）→ 预览（W03）

/** 群活动面板里那一行的说明：群里已有对局时写当前状态，点了回到这局（E21）。 */
function activeDetail(game: GameState): string {
  if (game.phase === "recruiting") return `报名中 · 已加入 ${joinedSeats(game).length}/${game.rules.maxPlayers} 人`;
  return `第 ${game.roundNo}/${game.rules.rounds} 轮进行中`;
}

export function GameEntrySheet({
  groupId,
  onClose,
  onPreview,
}: {
  groupId: string;
  onClose: () => void;
  onPreview: () => void;
}) {
  const { openPanel } = useContext(GameUiContext);
  const held = useActiveGame(groupId);
  return (
    <Sheet title="群活动" ui="game-entry" onClose={onClose}>
      <List>
        {held ? (
          <Row
            leading={<GameIcon />}
            title={GAME_NAME}
            detail={activeDetail(held.game)}
            trailing={<span className="game-entry__back">回到这局</span>}
            onClick={() => {
              onClose();
              openPanel(held.game.id);
            }}
          />
        ) : (
          <Row
            leading={<GameIcon />}
            title={GAME_NAME}
            detail={`${playersRangeText()} · ${durationRangeText()}`}
            onClick={onPreview}
          />
        )}
      </List>
      <div className="actions">
        <EntryCancel />
      </div>
    </Sheet>
  );
}

function EntryCancel() {
  const dismiss = useSheetDismiss();
  return (
    <Button variant="secondary" onClick={() => dismiss()}>
      取消
    </Button>
  );
}

/** 预览页（W03）：玩法、人数、时长、计分、示例题、可见范围，主按钮“发到群里”。发出后面板收起，发起人自动报名。 */
export function GamePreviewSheet({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const send = async () => {
    setState({ busy: true, error: null });
    const result = await startNewGame(groupId);
    if (!result.ok) {
      setState({ busy: false, error: result.text });
      return;
    }
    onClose();
  };
  return (
    <Sheet label={GAME_NAME} ui="game-preview" onClose={onClose}>
      <div className="game-preview">
        <GameIcon size="l" />
        <h2 className="game-preview__title">{GAME_NAME}</h2>
        <p className="game-preview__lead">{GAME_TAGLINE}</p>
      </div>
      <List>
        <Row title="人数" trailing={<span className="game-preview__value">{playersRangeText()}</span>} />
        <Row title="时长" trailing={<span className="game-preview__value">{durationRangeText()}</span>} />
        <Row title="计分" trailing={<span className="game-preview__value">脱身 1 分</span>} />
      </List>
      <div className="game-question">
        <p className="game-question__label">示例题 · {GAME_SAMPLE.title}</p>
        <p className="game-question__prompt">{GAME_SAMPLE.prompt}</p>
      </div>
      <GameScope>{GAME_PRIVACY_PREVIEW}</GameScope>
      <div className="actions">
        <FailableAction error={state.error}>
          <Button busy={state.busy} onClick={() => void send()}>
            {state.busy ? "正在发出…" : "发到群里"}
          </Button>
        </FailableAction>
      </div>
    </Sheet>
  );
}
