/**
 * 群活动「这关怎么过？」的对局（FEY-C-100）：报名、开局、作答、判定、揭晓、结算全在服务端推进。
 *
 * - 同一个群同时最多一局进行中（报名中也算）：写入都在 immediate 事务里先查再写，库里还有部分唯一索引兜底。
 * - 每个阶段的截止时间存在库里，到点由定时任务（game-service.ts）或下一次请求推进，不依赖发起人在线；重启后接着走。
 * - 答案在本轮揭晓前密封：快照只给本人自己的回执，别人只看得到“交没交”。判定和结局在揭晓时一起写入。
 * - 判定在事务外异步进行（game-judge.ts），结果回来时只有本轮仍在判定中才写入，迟到的结果直接丢弃。
 * - 揭晓先演绎再总览（FEY-C-108）：写入判定时排好出场顺序和各段时长，揭晓阶段的时长按上场人数算（game-script.ts）。
 * - 结算按对局只发一次战报：战报表以对局编号为主键，阶段推进本身也带条件。
 * - 关键事件记在 game_events，不记答案原文，成员按对局去标识。
 */
import { createHash } from "node:crypto";
import {
  type AuthorRef,
  GAME_ACTIVE_PHASES,
  type GameAnswerReactionEmoji,
  type GameAnswerReceipt,
  type GameAnswerReportPart,
  type GameHighlight,
  type GameMe,
  type GameOutcome,
  type GamePhase,
  type GameReport,
  type GameRevealedAnswer,
  type GameRevealPlan,
  type GameRoundInfo,
  type GameRules,
  type GameSeat,
  type GameSnapshot,
  type GameState,
} from "@friends-eye/shared";
import { and, asc, desc, eq, inArray, isNotNull, max, ne, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import {
  type GameStandingRow,
  gameAnswerReactions,
  gameAnswerReports,
  gameAnswers,
  gameEvents,
  gameReports,
  gameRounds,
  gameSeats,
  games,
  groups,
  messages,
  users,
} from "../db/schema.js";
import type { Q } from "./accounts.js";
import { ApiFailure, invalidInput } from "./errors.js";
import { contentProblem } from "./game-content.js";
import type { Judgement } from "./game-judge.js";
import { bareStage, type GameScenario, pickScenarios, type ScenarioSource } from "./game-scenarios.js";
import { fallbackScript, hideNicknamesFromHelper, performanceSeconds, planReveal, revealRules } from "./game-script.js";
import { emptyReactions, loadAnswerReactions, pickHighlight, revealedAnswerIn } from "./game-social.js";
import { requireMember } from "./groups.js";
import { randomId } from "./secrets.js";
import { cleanLine } from "./text.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 对局用到的设置和依赖；random 可注入，测试里用来固定选题。 */
export interface GameEnv {
  /** 新开的局用这套规则（开局时存进对局）。 */
  rules: GameRules;
  reportRetentionDays: number;
  recentGamesToAvoid: number;
  scenarios: ScenarioSource;
  random: () => number;
}

type GameRow = typeof games.$inferSelect;
type RoundRow = typeof gameRounds.$inferSelect;
type EventRole = (typeof gameEvents.$inferInsert)["role"];

const ACTIVE_PHASES = GAME_ACTIVE_PHASES as readonly GameRow["phase"][];
const activePhase = inArray(games.phase, [...ACTIVE_PHASES]);

const gamePhaseError = () => new ApiFailure(409, "game_phase", "这局现在不能这样操作");
const notFound = () => new ApiFailure(404, "not_found", "找不到这局");

const at = (now: Date, seconds: number) => new Date(now.getTime() + seconds * 1000);

// ---------------------------------------------------------------------------------------------
// 读

/** 本群进行中的那一局。 */
export function activeGameOf(q: Q, groupId: string): GameRow | undefined {
  return q
    .select()
    .from(games)
    .where(and(eq(games.groupId, groupId), activePhase))
    .get();
}

/** 群里的某一局：不在这个群、或结束后过了回看期的，一律 404。 */
function gameInGroup(q: Q, groupId: string, gameId: string, now: Date): GameRow {
  const game = q
    .select()
    .from(games)
    .where(and(eq(games.id, gameId), eq(games.groupId, groupId)))
    .get();
  if (!game) throw notFound();
  if (game.expiresAt !== null && game.expiresAt.getTime() <= now.getTime()) throw notFound();
  return game;
}

/**
 * 某人看得到的某一轮（举报题目用，FEY-C-106）：要是群成员，对局在这个群、没过回看期，这一轮已经开始（下发过题目）。
 * 不是成员 403；其余找不到的一律 404，不暴露没开始的轮次的题目。
 */
export function visibleRound(q: Q, groupId: string, gameId: string, roundId: string, userId: string, now: Date) {
  requireMember(q, groupId, userId);
  const game = gameInGroup(q, groupId, gameId, now);
  const round = q
    .select()
    .from(gameRounds)
    .where(and(eq(gameRounds.id, roundId), eq(gameRounds.gameId, game.id)))
    .get();
  if (!round || round.status === "pending") throw new ApiFailure(404, "not_found", "找不到这一轮");
  return round;
}

function reload(q: Q, gameId: string): GameRow {
  const game = q.select().from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error(`对局 ${gameId} 不见了`);
  return game;
}

function roundOf(q: Q, gameId: string, roundNo: number): RoundRow {
  const round = q
    .select()
    .from(gameRounds)
    .where(and(eq(gameRounds.gameId, gameId), eq(gameRounds.roundNo, roundNo)))
    .get();
  if (!round) throw new Error(`对局 ${gameId} 没有第 ${roundNo} 轮`);
  return round;
}

function seatOf(q: Q, gameId: string, userId: string) {
  return q
    .select()
    .from(gameSeats)
    .where(and(eq(gameSeats.gameId, gameId), eq(gameSeats.userId, userId)))
    .get();
}

function joinedSeats(q: Q, gameId: string) {
  return q
    .select()
    .from(gameSeats)
    .where(and(eq(gameSeats.gameId, gameId), eq(gameSeats.status, "joined")))
    .orderBy(asc(gameSeats.seatNo))
    .all();
}

function answerOf(q: Q, roundId: string, userId: string) {
  return q
    .select()
    .from(gameAnswers)
    .where(and(eq(gameAnswers.roundId, roundId), eq(gameAnswers.userId, userId)))
    .get();
}

// ---------------------------------------------------------------------------------------------
// 写的公共部分

/** 按对局去标识的成员编号：同一局里同一个人相同，跨局对不上。 */
export function actorRef(gameId: string, userId: string): string {
  return createHash("sha256").update(`fey-game:${gameId}:${userId}`).digest("hex").slice(0, 16);
}

function roleOf(game: GameRow, userId: string, seated: boolean): EventRole {
  if (game.hostId === userId && seated) return "host";
  return seated ? "player" : "spectator";
}

function logEvent(
  tx: Q,
  game: GameRow,
  kind: string,
  now: Date,
  options: { userId?: string; role?: EventRole; code?: string; elapsedMs?: number; roundNo?: number } = {},
): void {
  tx.insert(gameEvents)
    .values({
      id: randomId(),
      gameId: game.id,
      roundNo: options.roundNo ?? (game.roundNo > 0 ? game.roundNo : null),
      kind,
      actor: options.userId ? actorRef(game.id, options.userId) : null,
      role: options.role ?? "system",
      code: options.code ?? null,
      elapsedMs: options.elapsedMs ?? null,
      createdAt: now,
    })
    .run();
}

/** 改对局并把版本号加一；只在版本号没变时改（同一事务里读过的那一版）。 */
function updateGame(tx: Q, game: GameRow, patch: Partial<typeof games.$inferInsert>): GameRow {
  const changed = tx
    .update(games)
    .set({ ...patch, revision: game.revision + 1 })
    .where(and(eq(games.id, game.id), eq(games.revision, game.revision)))
    .run().changes;
  if (changed !== 1) throw new Error(`对局 ${game.id} 在同一事务里被改过`);
  return reload(tx, game.id);
}

function endGame(tx: Q, env: GameEnv, game: GameRow, phase: "cancelled" | "expired" | "aborted", now: Date): GameRow {
  const ended = updateGame(tx, game, {
    phase,
    deadlineAt: null,
    endedAt: now,
    expiresAt: new Date(now.getTime() + env.reportRetentionDays * DAY_MS),
  });
  logEvent(tx, ended, phase, now);
  return ended;
}

function insertNotice(
  tx: Q,
  groupId: string,
  authorId: string,
  notice: "game_invite" | "game_report",
  gameId: string,
  now: Date,
) {
  const id = randomId();
  tx.insert(messages).values({ id, groupId, authorId, kind: "text", text: gameId, notice, createdAt: now }).run();
  return id;
}

// ---------------------------------------------------------------------------------------------
// 阶段推进

function startGame(tx: Q, env: GameEnv, game: GameRow, now: Date, by: "host" | "auto"): GameRow {
  const recent = tx
    .select({ scenarioId: gameRounds.scenarioId })
    .from(gameRounds)
    .where(
      inArray(
        gameRounds.gameId,
        tx
          .select({ id: games.id })
          .from(games)
          .where(and(eq(games.groupId, game.groupId), ne(games.id, game.id), isNotNull(games.startedAt)))
          .orderBy(desc(games.createdAt))
          .limit(env.recentGamesToAvoid),
      ),
    )
    .all();
  const chosen = pickScenarios(env.scenarios, game.rules.rounds, new Set(recent.map((r) => r.scenarioId)), env.random);
  chosen.forEach((scenario, index) => {
    tx.insert(gameRounds)
      .values({
        id: randomId(),
        gameId: game.id,
        roundNo: index + 1,
        scenarioId: scenario.id,
        scenarioVersion: scenario.version,
        scenarioTitle: scenario.title,
        scenarioPrompt: scenario.prompt,
        scenarioStage: scenario.stage,
        status: "pending",
      })
      .run();
  });
  const started = updateGame(tx, game, { startedAt: now });
  logEvent(tx, started, "started", now, { code: by, ...(by === "host" ? { userId: game.hostId, role: "host" } : {}) });
  return beginRound(tx, started, 1, now);
}

function beginRound(tx: Q, game: GameRow, roundNo: number, now: Date): GameRow {
  const round = roundOf(tx, game.id, roundNo);
  tx.update(gameRounds).set({ status: "answering", startedAt: now }).where(eq(gameRounds.id, round.id)).run();
  const next = updateGame(tx, game, { phase: "answering", roundNo, deadlineAt: at(now, game.rules.answerSeconds) });
  logEvent(tx, next, "round_started", now);
  return next;
}

/** 本轮还在座的人是不是都交卷或跳过了。 */
function allAnswered(tx: Q, game: GameRow, round: RoundRow): boolean {
  const pending = tx.get<{ n: number }>(sql`
    select count(*) as n from ${gameSeats}
    where ${gameSeats.gameId} = ${game.id} and ${gameSeats.status} = 'joined'
      and not exists (
        select 1 from ${gameAnswers}
        where ${gameAnswers.roundId} = ${round.id} and ${gameAnswers.userId} = ${gameSeats.userId}
          and ${gameAnswers.status} in ('submitted', 'skipped')
      )`);
  return (pending?.n ?? 0) === 0;
}

function submittedCount(tx: Q, roundId: string): number {
  return (
    tx.get<{ n: number }>(
      sql`select count(*) as n from ${gameAnswers} where ${gameAnswers.roundId} = ${roundId} and ${gameAnswers.status} = 'submitted'`,
    )?.n ?? 0
  );
}

function closeAnswering(tx: Q, game: GameRow, round: RoundRow, now: Date): GameRow {
  if (submittedCount(tx, round.id) === 0) return voidRound(tx, game, round, "no_answers", now);
  tx.update(gameRounds).set({ status: "judging", judgingStartedAt: now }).where(eq(gameRounds.id, round.id)).run();
  const next = updateGame(tx, game, { phase: "judging", deadlineAt: at(now, game.rules.judgeSeconds) });
  logEvent(tx, next, "judging_started", now);
  return next;
}

function voidRound(tx: Q, game: GameRow, round: RoundRow, reason: "no_answers" | "judge_offline", now: Date): GameRow {
  tx.update(gameRounds)
    .set({ status: "void", voidReason: reason, revealedAt: now })
    .where(eq(gameRounds.id, round.id))
    .run();
  const next = updateGame(tx, game, { phase: "revealing", deadlineAt: at(now, game.rules.revealSeconds) });
  logEvent(tx, next, "round_voided", now, { code: reason });
  return next;
}

function afterReveal(tx: Q, env: GameEnv, game: GameRow, now: Date): GameRow | null {
  if (game.roundNo >= game.rules.rounds) return settleGame(tx, env, game.id, "completed", now);
  if (joinedSeats(tx, game.id).length < game.rules.minPlayers) return settleGame(tx, env, game.id, "short_handed", now);
  const lastTwo = tx
    .select({ status: gameRounds.status })
    .from(gameRounds)
    .where(and(eq(gameRounds.gameId, game.id), inArray(gameRounds.roundNo, [game.roundNo - 1, game.roundNo])))
    .all();
  if (lastTwo.length === 2 && lastTwo.every((r) => r.status === "void")) {
    return settleGame(tx, env, game.id, "void_streak", now);
  }
  return beginRound(tx, game, game.roundNo + 1, now);
}

/** 走一步；没有到点的事就返回 null。 */
function step(tx: Q, env: GameEnv, game: GameRow, now: Date): GameRow | null {
  const due = game.deadlineAt !== null && game.deadlineAt.getTime() <= now.getTime();
  switch (game.phase) {
    case "recruiting":
      if (!due) return null;
      return joinedSeats(tx, game.id).length >= game.rules.minPlayers
        ? startGame(tx, env, game, now, "auto")
        : endGame(tx, env, game, "expired", now);
    case "answering": {
      const round = roundOf(tx, game.id, game.roundNo);
      if (!due && !allAnswered(tx, game, round)) return null;
      return closeAnswering(tx, game, round, now);
    }
    case "judging":
      if (!due) return null;
      return voidRound(tx, game, roundOf(tx, game.id, game.roundNo), "judge_offline", now);
    case "revealing":
      if (!due) return null;
      return afterReveal(tx, env, game, now);
    default:
      return null;
  }
}

/** 把对局推进到 now 该在的阶段（可能连走几步），返回最新的一行。新阶段的截止时间从 now 起算。 */
export function advanceGame(tx: Q, env: GameEnv, game: GameRow, now: Date): GameRow {
  let current = game;
  // 一局最多十几步；上限只防止配置出错时死循环。
  for (let i = 0; i < 64; i++) {
    const next = step(tx, env, current, now);
    if (!next) return current;
    current = next;
  }
  return current;
}

/** 推进一局（定时任务用）；返回推进后的阶段。 */
export function advanceGameById(db: Db, env: GameEnv, gameId: string, now: Date): GamePhase {
  return db.transaction((tx) => advanceGame(tx, env, reload(tx, gameId), now).phase, { behavior: "immediate" });
}

/** 截止时间到了、还没推进的进行中对局。 */
export function dueGameIds(db: Db, now: Date): string[] {
  return db
    .select({ id: games.id })
    .from(games)
    .where(and(activePhase, sql`${games.deadlineAt} <= ${now.getTime()}`))
    .all()
    .map((r) => r.id);
}

// ---------------------------------------------------------------------------------------------
// 判定结果

export interface JudgingWork {
  gameId: string;
  roundId: string;
  roundNo: number;
  /** 判定截止时间：过了就整轮作废。 */
  deadlineAt: Date;
  scenario: GameScenario;
  /** 本轮要判的答案（只有交卷的，不含跳过和撤回的）。 */
  answers: { id: string; text: string }[];
}

/** 正在判定中的各轮，以及要判的答案。 */
export function pendingJudging(db: Db, env: GameEnv): JudgingWork[] {
  const rows = db
    .select({ game: games, round: gameRounds })
    .from(games)
    .innerJoin(gameRounds, and(eq(gameRounds.gameId, games.id), eq(gameRounds.roundNo, games.roundNo)))
    .where(and(eq(games.phase, "judging"), eq(gameRounds.status, "judging")))
    .all();
  return rows.map(({ game, round }) => ({
    gameId: game.id,
    roundId: round.id,
    roundNo: round.roundNo,
    deadlineAt: game.deadlineAt ?? new Date(0),
    scenario: {
      ...((env.scenarios.find
        ? env.scenarios.find(round.scenarioId, round.scenarioVersion)
        : env.scenarios.list().find((s) => s.id === round.scenarioId && s.version === round.scenarioVersion)) ?? {
        id: round.scenarioId,
        version: round.scenarioVersion,
        title: round.scenarioTitle,
        prompt: round.scenarioPrompt,
        judgeNotes: "",
      }),
      // 舞台用开局时存下的那份，和下发给手机的一致；升级前开的局没存，不给道具，剧情只能指向出口。
      stage: round.scenarioStage ?? bareStage(),
    },
    answers: db
      .select({ id: gameAnswers.id, text: gameAnswers.text })
      .from(gameAnswers)
      .where(and(eq(gameAnswers.roundId, round.id), eq(gameAnswers.status, "submitted")))
      .all()
      .map((a) => ({ id: a.id, text: a.text ?? "" })),
  }));
}

/** 打乱顺序（出场顺序用）。 */
function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/**
 * 写入一轮的判定：results 为 null 表示判定失败（超时、出错、结果不合格、本月模型费用到了上限），整轮按裁判掉线作废。
 * 只有这一轮仍在判定中、截止时间没过才写入；否则（迟到、已作废、对局被中止）什么都不改，返回 false。
 * 判定有效时一起写入演绎剧本（协助者的台词里出现本局玩家昵称的换成“朋友赶来”）和演绎安排：
 * 出场顺序随机、每人时长按上场人数分档，揭晓阶段 = 演绎 + 总览，到点由服务端推进（FEY-C-108）。
 */
export function applyJudgement(
  db: Db,
  env: GameEnv,
  gameId: string,
  roundId: string,
  results: ReadonlyMap<string, Judgement> | null,
  now: Date,
  elapsedMs: number,
  /** 作废时记进事件的原因码，例如 budget（本月模型费用到了上限）。 */
  failCode?: string,
): boolean {
  return db.transaction(
    (tx) => {
      const game = tx.select().from(games).where(eq(games.id, gameId)).get();
      const round = tx.select().from(gameRounds).where(eq(gameRounds.id, roundId)).get();
      if (!game || !round || game.phase !== "judging" || round.status !== "judging") return false;
      if (round.gameId !== game.id || round.roundNo !== game.roundNo) return false;
      if (game.deadlineAt !== null && game.deadlineAt.getTime() <= now.getTime()) return false;
      // 按座位顺序取，出场顺序只由服务端的随机数决定（测试里可以固定）。
      const answers = tx
        .select({ id: gameAnswers.id })
        .from(gameAnswers)
        .innerJoin(gameSeats, and(eq(gameSeats.gameId, game.id), eq(gameSeats.userId, gameAnswers.userId)))
        .where(and(eq(gameAnswers.roundId, roundId), eq(gameAnswers.status, "submitted")))
        .orderBy(asc(gameSeats.seatNo))
        .all();
      if (answers.length === 0) {
        voidRound(tx, game, round, "no_answers", now);
        return true;
      }
      const verdicts = answers.map((a) => [a.id, results?.get(a.id)] as const);
      if (verdicts.some(([, result]) => result === undefined)) {
        const voided = voidRound(tx, game, round, "judge_offline", now);
        logEvent(tx, voided, "judge_failed", now, { elapsedMs, ...(failCode ? { code: failCode } : {}) });
        return true;
      }
      // 本局所有在座过的人（含退出、离群的）的昵称：协助者的台词里不能出现。
      const players = tx
        .select({ nickname: users.nickname })
        .from(gameSeats)
        .innerJoin(users, eq(users.id, gameSeats.userId))
        .where(eq(gameSeats.gameId, game.id))
        .all()
        .map((p) => p.nickname);
      let fallbacks = 0;
      let renamed = 0;
      for (const [id, result] of verdicts) {
        if (!result) continue;
        if (result.scriptFallback) fallbacks++;
        const { script, replaced } = hideNicknamesFromHelper(result.script, players);
        renamed += replaced;
        tx.update(gameAnswers)
          .set({
            verdict: result.verdict,
            reasonCode: result.reasonCode,
            ending: result.ending,
            script,
            score: result.verdict === "escaped" ? 1 : 0,
          })
          .where(eq(gameAnswers.id, id))
          .run();
      }
      const plan = planReveal(
        game.rules,
        shuffled(
          verdicts.map(([id]) => id),
          env.random,
        ),
      );
      tx.update(gameRounds)
        .set({ status: "revealed", revealedAt: now, revealPlan: plan })
        .where(eq(gameRounds.id, roundId))
        .run();
      const next = updateGame(tx, game, {
        phase: "revealing",
        deadlineAt: at(now, performanceSeconds(plan) + plan.overviewSeconds),
      });
      logEvent(tx, next, "judged", now, { elapsedMs, code: `${verdicts.length}` });
      // 剧情换成兜底的、协助者台词换掉昵称的份数，用来看模型给的剧情合不合格。
      if (fallbacks > 0) logEvent(tx, next, "script_fallback", now, { code: `${fallbacks}` });
      if (renamed > 0) logEvent(tx, next, "helper_line_replaced", now, { code: `${renamed}` });
      logEvent(tx, next, "revealed", now);
      return true;
    },
    { behavior: "immediate" },
  );
}

// ---------------------------------------------------------------------------------------------
// 结算

/** 每人在已揭晓各轮的得分合计。 */
function scoresOf(q: Q, gameId: string): Map<string, number> {
  const rows = q
    .select({ userId: gameAnswers.userId, score: sql<number>`sum(${gameAnswers.score})` })
    .from(gameAnswers)
    .innerJoin(gameRounds, eq(gameRounds.id, gameAnswers.roundId))
    .where(and(eq(gameRounds.gameId, gameId), eq(gameRounds.status, "revealed")))
    .groupBy(gameAnswers.userId)
    .all();
  return new Map(rows.map((r) => [r.userId, Number(r.score)]));
}

/** 按分数算结果：最高分并列都是冠军；一轮有效判定都没有就没有成绩；有效但全员 0 分是全员被困。 */
export function rankStandings(
  seats: readonly { userId: string; seatNo: number; quit: boolean }[],
  scores: ReadonlyMap<string, number>,
  validRounds: number,
  shortHanded: boolean,
): { outcome: GameOutcome; standings: GameStandingRow[]; championIds: string[] } {
  const standings = seats
    .map((s) => ({ userId: s.userId, seatNo: s.seatNo, score: scores.get(s.userId) ?? 0, quit: s.quit }))
    .sort((a, b) => b.score - a.score || a.seatNo - b.seatNo);
  if (shortHanded) return { outcome: "unfinished", standings, championIds: [] };
  if (validRounds === 0) return { outcome: "no_result", standings, championIds: [] };
  const eligible = standings.filter((s) => !s.quit);
  const top = Math.max(0, ...eligible.map((s) => s.score));
  if (top === 0) return { outcome: "all_stuck", standings, championIds: [] };
  return { outcome: "champions", standings, championIds: eligible.filter((s) => s.score === top).map((s) => s.userId) };
}

/**
 * 结算：按已落库的得分求和，写一份战报、在群里发一条战报消息。重复触发（含拿着旧数据再来一次）什么都不改：
 * 先重新读阶段，已结算就返回 null；战报表以对局编号为主键，消息只在战报第一次写入时发。
 */
export function settleGame(
  tx: Q,
  env: GameEnv,
  gameId: string,
  reason: "completed" | "short_handed" | "void_streak",
  now: Date,
): GameRow | null {
  const game = reload(tx, gameId);
  if (game.phase !== "revealing") return null;
  const seats = tx.select().from(gameSeats).where(eq(gameSeats.gameId, game.id)).all();
  const validRounds =
    tx.get<{ n: number }>(
      sql`select count(*) as n from ${gameRounds} where ${gameRounds.gameId} = ${game.id} and ${gameRounds.status} = 'revealed'`,
    )?.n ?? 0;
  const ranked = rankStandings(
    seats.map((s) => ({ userId: s.userId, seatNo: s.seatNo, quit: s.status !== "joined" })),
    scoresOf(tx, game.id),
    validRounds,
    reason === "short_handed",
  );
  // 本局笑点（FEY-C-105）在结算这一刻定下来，之后再有回应也不重排已发布的战报。
  const highlight = pickHighlight(tx, game.id);
  const inserted = tx
    .insert(gameReports)
    .values({
      gameId: game.id,
      outcome: ranked.outcome,
      standings: ranked.standings,
      championIds: ranked.championIds,
      createdAt: now,
      highlightAnswerId: highlight?.answerId ?? null,
      highlightReactors: highlight?.reactors ?? null,
    })
    .onConflictDoNothing()
    .run().changes;
  const reportMessageId =
    inserted === 1 ? insertNotice(tx, game.groupId, game.hostId, "game_report", game.id, now) : game.reportMessageId;
  const settled = updateGame(tx, game, {
    phase: "settled",
    deadlineAt: null,
    endedAt: now,
    expiresAt: new Date(now.getTime() + env.reportRetentionDays * DAY_MS),
    reportMessageId,
  });
  logEvent(tx, settled, "settled", now, { code: `${ranked.outcome}:${reason}` });
  return settled;
}

// ---------------------------------------------------------------------------------------------
// 玩家动作

export interface GameResult {
  gameId: string;
  /** create：新发起的为 true，群里已有进行中的为 false。 */
  created: boolean;
}

function inGameTx<T>(db: Db, groupId: string, userId: string, fn: (tx: Q) => T): T {
  return db.transaction(
    (tx) => {
      requireMember(tx, groupId, userId);
      return fn(tx);
    },
    { behavior: "immediate" },
  );
}

/** 发起一局并自动报名；群里已有进行中的（到点的先推进）就返回那一局，不再发邀请。 */
export function createGame(db: Db, env: GameEnv, groupId: string, userId: string, now: Date): GameResult {
  return inGameTx(db, groupId, userId, (tx) => {
    const existing = activeGameOf(tx, groupId);
    if (existing && ACTIVE_PHASES.includes(advanceGame(tx, env, existing, now).phase)) {
      return { gameId: existing.id, created: false };
    }
    const gameId = randomId();
    const inviteMessageId = insertNotice(tx, groupId, userId, "game_invite", gameId, now);
    tx.insert(games)
      .values({
        id: gameId,
        groupId,
        hostId: userId,
        phase: "recruiting",
        deadlineAt: at(now, env.rules.recruitSeconds),
        rules: env.rules,
        inviteMessageId,
        createdAt: now,
      })
      .run();
    tx.insert(gameSeats).values({ gameId, userId, seatNo: 1, status: "joined", joinedAt: now }).run();
    const game = reload(tx, gameId);
    logEvent(tx, game, "invite_published", now, { userId, role: "host" });
    logEvent(tx, game, "joined", now, { userId, role: "host" });
    return { gameId, created: true };
  });
}

/** 取到点推进后的对局，阶段必须在 phases 里。 */
function liveGame(tx: Q, env: GameEnv, groupId: string, gameId: string, now: Date, phases: readonly GamePhase[]) {
  const game = advanceGame(tx, env, gameInGroup(tx, groupId, gameId, now), now);
  if (!phases.includes(game.phase)) throw gamePhaseError();
  return game;
}

/** 报名：只在报名中；已经报了名再点不算错。名额满了返回 game_full，可以继续围观。 */
export function joinGame(db: Db, env: GameEnv, groupId: string, gameId: string, userId: string, now: Date): GameResult {
  return inGameTx(db, groupId, userId, (tx) => {
    const game = liveGame(tx, env, groupId, gameId, now, ["recruiting"]);
    if (seatOf(tx, game.id, userId)) return { gameId, created: false };
    if (joinedSeats(tx, game.id).length >= game.rules.maxPlayers) {
      throw new ApiFailure(409, "game_full", "人满了，可以先围观");
    }
    const last = tx
      .select({ seatNo: max(gameSeats.seatNo) })
      .from(gameSeats)
      .where(eq(gameSeats.gameId, game.id))
      .get();
    tx.insert(gameSeats)
      .values({ gameId, userId, seatNo: (last?.seatNo ?? 0) + 1, status: "joined", joinedAt: now })
      .run();
    const next = updateGame(tx, game, {});
    logEvent(tx, next, "joined", now, { userId, role: "player" });
    return { gameId, created: false };
  });
}

/** 报名期去掉一个人；是发起人就按报名顺序移交给下一位，没人了就取消。 */
function dropRecruit(tx: Q, env: GameEnv, game: GameRow, userId: string, now: Date, kind: string): GameRow {
  tx.delete(gameSeats)
    .where(and(eq(gameSeats.gameId, game.id), eq(gameSeats.userId, userId)))
    .run();
  const wasHost = game.hostId === userId;
  let next = updateGame(tx, game, {});
  logEvent(tx, next, kind, now, { userId, role: wasHost ? "host" : "player" });
  if (!wasHost) return next;
  const heir = joinedSeats(tx, game.id)[0];
  if (!heir) return endGame(tx, env, next, "cancelled", now);
  next = updateGame(tx, next, { hostId: heir.userId });
  logEvent(tx, next, "host_transferred", now, { userId: heir.userId, role: "host" });
  return next;
}

/**
 * 退出：报名期是退出报名（发起人退出就移交）；开局后是退出本局，本轮没交卷的按跳过，
 * 以后只旁观，已得的分数保留，不参与冠军评选。
 */
export function leaveGame(
  db: Db,
  env: GameEnv,
  groupId: string,
  gameId: string,
  userId: string,
  now: Date,
): GameResult {
  return inGameTx(db, groupId, userId, (tx) => {
    const game = liveGame(tx, env, groupId, gameId, now, ACTIVE_PHASES);
    const seat = seatOf(tx, game.id, userId);
    if (seat?.status !== "joined") throw new ApiFailure(403, "game_not_player", "你没有参加这局");
    if (game.phase === "recruiting") {
      dropRecruit(tx, env, game, userId, now, "left");
      return { gameId, created: false };
    }
    const role = roleOf(game, userId, true);
    tx.update(gameSeats)
      .set({ status: "quit", leftAt: now })
      .where(and(eq(gameSeats.gameId, game.id), eq(gameSeats.userId, userId)))
      .run();
    if (game.phase === "answering") {
      const round = roundOf(tx, game.id, game.roundNo);
      if (!answerOf(tx, round.id, userId)) {
        tx.insert(gameAnswers)
          .values({ id: randomId(), roundId: round.id, userId, requestId: "quit", status: "skipped", createdAt: now })
          .run();
      }
    }
    const next = updateGame(tx, game, {});
    logEvent(tx, next, "quit", now, { userId, role });
    advanceGame(tx, env, next, now);
    return { gameId, created: false };
  });
}

/** 发起人提前开局：满 minPlayers 人才行。 */
export function startGameByHost(
  db: Db,
  env: GameEnv,
  groupId: string,
  gameId: string,
  userId: string,
  now: Date,
): GameResult {
  return inGameTx(db, groupId, userId, (tx) => {
    const game = liveGame(tx, env, groupId, gameId, now, ["recruiting"]);
    if (game.hostId !== userId) throw new ApiFailure(403, "game_not_host", "只有发起人能开始");
    if (joinedSeats(tx, game.id).length < game.rules.minPlayers) {
      throw new ApiFailure(409, "game_not_enough_players", `至少 ${game.rules.minPlayers} 人才能开始`);
    }
    startGame(tx, env, game, now, "host");
    return { gameId, created: false };
  });
}

/** 发起人在报名期取消。 */
export function cancelGame(
  db: Db,
  env: GameEnv,
  groupId: string,
  gameId: string,
  userId: string,
  now: Date,
): GameResult {
  return inGameTx(db, groupId, userId, (tx) => {
    const game = liveGame(tx, env, groupId, gameId, now, ["recruiting"]);
    if (game.hostId !== userId) throw new ApiFailure(403, "game_not_host", "只有发起人能取消");
    const cancelled = endGame(tx, env, game, "cancelled", now);
    logEvent(tx, cancelled, "cancelled_by_host", now, { userId, role: "host" });
    return { gameId, created: false };
  });
}

/** 群创建者中止进行中的对局（违规场次）；不能看没揭晓的答案，也不改判。 */
export function abortGame(
  db: Db,
  env: GameEnv,
  groupId: string,
  gameId: string,
  userId: string,
  now: Date,
): GameResult {
  return inGameTx(db, groupId, userId, (tx) => {
    const group = tx.select({ createdBy: groups.createdBy }).from(groups).where(eq(groups.id, groupId)).get();
    const game = liveGame(tx, env, groupId, gameId, now, ACTIVE_PHASES);
    if (group?.createdBy !== userId) throw new ApiFailure(403, "game_not_host", "只有群创建者能中止");
    const aborted = endGame(tx, env, game, "aborted", now);
    logEvent(tx, aborted, "aborted_by_creator", now, { userId, role: "creator" });
    return { gameId, created: false };
  });
}

// ---------------------------------------------------------------------------------------------
// 已揭晓答案上的互动（FEY-C-105）：表情回应、隐藏、举报。都不影响计分。

/**
 * 贴表情（active=true）或撤回（false）：只对已揭晓、交了卷、没被隐藏的答案；群成员都可以（含旁观者和作者本人）。
 * 已经是要的状态时什么都不改；改了就把对局版本号加一，手机端按版本号收快照，不会被晚到的旧快照盖回去。
 */
export function setAnswerReaction(
  db: Db,
  groupId: string,
  gameId: string,
  answerId: string,
  userId: string,
  input: { emoji: GameAnswerReactionEmoji; active: boolean },
  now: Date,
): void {
  inGameTx(db, groupId, userId, (tx) => {
    const { answer, game } = revealedAnswerIn(tx, groupId, gameId, answerId, now);
    if (answer.hiddenAt !== null) throw new ApiFailure(409, "game_answer_hidden", "这条内容已被隐藏");
    const changed = input.active
      ? tx
          .insert(gameAnswerReactions)
          .values({ answerId, userId, emoji: input.emoji, createdAt: now })
          .onConflictDoNothing()
          .run().changes
      : tx
          .delete(gameAnswerReactions)
          .where(
            and(
              eq(gameAnswerReactions.answerId, answerId),
              eq(gameAnswerReactions.userId, userId),
              eq(gameAnswerReactions.emoji, input.emoji),
            ),
          )
          .run().changes;
    if (changed > 0) updateGame(tx, game, {});
  });
}

/**
 * 群创建者隐藏一份已揭晓的答案（连同 AI 结局和剧本）：面板、引用、战报都只显示占位，判定和得分不动。
 * 已经隐藏的再点不算错。
 */
export function hideAnswer(db: Db, groupId: string, gameId: string, answerId: string, userId: string, now: Date): void {
  inGameTx(db, groupId, userId, (tx) => {
    const group = tx.select({ createdBy: groups.createdBy }).from(groups).where(eq(groups.id, groupId)).get();
    const { answer, game } = revealedAnswerIn(tx, groupId, gameId, answerId, now);
    if (group?.createdBy !== userId) throw new ApiFailure(403, "game_not_moderator", "只有群创建者能隐藏");
    if (answer.hiddenAt !== null) return;
    tx.update(gameAnswers).set({ hiddenAt: now, hiddenBy: userId }).where(eq(gameAnswers.id, answerId)).run();
    const next = updateGame(tx, game, {});
    logEvent(tx, next, "answer_hidden", now, { userId, role: "creator" });
  });
}

/**
 * 举报一份已揭晓的答案（answer）或它的 AI 结局（ending）。同一人对同一处只记一次，再来返回 created=false。
 * 不能举报自己的答案；自己的结局是 AI 写的，可以举报。记下举报时的原文，运营者用 admin reports export 导出。
 */
export function reportAnswer(
  db: Db,
  groupId: string,
  gameId: string,
  answerId: string,
  userId: string,
  part: GameAnswerReportPart,
  now: Date,
): { created: boolean } {
  return inGameTx(db, groupId, userId, (tx) => {
    const { answer } = revealedAnswerIn(tx, groupId, gameId, answerId, now);
    if (part === "answer" && answer.userId === userId) throw invalidInput("不能举报自己");
    const snapshot = part === "answer" ? answer.text : answer.ending;
    if (snapshot === null) throw invalidInput("这份答案没有结局");
    const created = tx
      .insert(gameAnswerReports)
      .values({
        id: randomId(),
        answerId,
        part,
        reporterId: userId,
        groupId,
        reportedUserId: part === "answer" ? answer.userId : null,
        snapshot,
        createdAt: now,
      })
      .onConflictDoNothing()
      .run().changes;
    return { created: created === 1 };
  });
}

export interface AnswerInput {
  roundId: string;
  requestId: string;
  text?: string | undefined;
  skip?: boolean | undefined;
}

function toReceipt(answer: typeof gameAnswers.$inferSelect): GameAnswerReceipt {
  return {
    roundId: answer.roundId,
    status: answer.status === "skipped" ? "skipped" : "submitted",
    text: answer.text,
    submittedAt: answer.createdAt.toISOString(),
  };
}

/**
 * 交卷或跳过。每轮每人只认第一份：同一个 requestId 重发（含截止后重发）返回原回执，不覆盖、不重复计分；
 * 换了 requestId 再交返回 game_already_answered。截止时刻（服务端时间）起不收新的。
 * 本轮在座的人都交了就立即进入判定。
 */
export function submitAnswer(
  db: Db,
  env: GameEnv,
  groupId: string,
  gameId: string,
  userId: string,
  input: AnswerInput,
  now: Date,
): { receipt: GameAnswerReceipt; created: boolean } {
  const skip = input.skip === true;
  if (skip === (input.text !== undefined)) throw invalidInput("交卷带答案，跳过带 skip，二选一");
  return inGameTx(db, groupId, userId, (tx) => {
    const game = advanceGame(tx, env, gameInGroup(tx, groupId, gameId, now), now);
    const round = tx
      .select()
      .from(gameRounds)
      .where(and(eq(gameRounds.id, input.roundId), eq(gameRounds.gameId, game.id)))
      .get();
    if (!round) throw invalidInput("这一轮不在这局里");
    const existing = answerOf(tx, round.id, userId);
    if (existing && existing.status !== "withdrawn") {
      if (existing.requestId === input.requestId) return { receipt: toReceipt(existing), created: false };
      throw new ApiFailure(409, "game_already_answered", "这一轮已经交过了");
    }
    if (game.phase !== "answering" || round.status !== "answering" || round.roundNo !== game.roundNo) {
      throw new ApiFailure(409, "game_round_closed", "这一轮已经截止了");
    }
    const seat = seatOf(tx, game.id, userId);
    if (seat?.status !== "joined") throw new ApiFailure(403, "game_not_player", "你没有参加这局");
    const text = skip ? null : cleanLine(input.text ?? "", "答案", game.rules.answerMaxLength);
    // 交卷前的基本内容检查（FEY-C-104）：带链接、联系方式或明显不当的词不收，截止前可以改了再交。
    // 只回给本人，不记事件，不告诉别人。
    if (text !== null && contentProblem(text) !== null) {
      throw new ApiFailure(422, "game_answer_rejected", "换个说法再试试");
    }
    const id = randomId();
    tx.insert(gameAnswers)
      .values({
        id,
        roundId: round.id,
        userId,
        requestId: input.requestId,
        status: skip ? "skipped" : "submitted",
        text,
        createdAt: now,
      })
      .run();
    const next = updateGame(tx, game, {});
    logEvent(tx, next, skip ? "skipped" : "submitted", now, { userId, role: roleOf(game, userId, true) });
    advanceGame(tx, env, next, now);
    const saved = tx.select().from(gameAnswers).where(eq(gameAnswers.id, id)).get();
    if (!saved) throw new Error("刚交的答案不见了");
    return { receipt: toReceipt(saved), created: true };
  });
}

/**
 * 有人离群（FEY-C-23 的退群）时调用，在同一个事务里：报名期直接去掉报名（发起人就移交）；
 * 开局后标成离群、不再参赛，本轮还没揭晓的答案撤回（原文清空，不判定、不公开）。已揭晓的按群历史处理，不动。
 */
export function handleMemberLeftGroup(tx: Q, env: GameEnv, groupId: string, userId: string, now: Date): void {
  const game = activeGameOf(tx, groupId);
  if (!game) return;
  const seat = seatOf(tx, game.id, userId);
  if (seat?.status !== "joined") return;
  if (game.phase === "recruiting") {
    dropRecruit(tx, env, game, userId, now, "left_group");
    return;
  }
  const role = roleOf(game, userId, true);
  tx.update(gameSeats)
    .set({ status: "left_group", leftAt: now })
    .where(and(eq(gameSeats.gameId, game.id), eq(gameSeats.userId, userId)))
    .run();
  const round = roundOf(tx, game.id, game.roundNo);
  if (round.status === "answering" || round.status === "judging") {
    tx.update(gameAnswers)
      .set({ status: "withdrawn", text: null })
      .where(and(eq(gameAnswers.roundId, round.id), eq(gameAnswers.userId, userId)))
      .run();
  }
  const next = updateGame(tx, game, {});
  logEvent(tx, next, "left_group", now, { userId, role });
  // 剩下的人都交了就不用等到截止。
  advanceGame(tx, env, next, now);
}

// ---------------------------------------------------------------------------------------------
// 快照

/** 进行中的对局到点了没有（快照前用来决定要不要先推进）。 */
export function needsAdvance(db: Db, groupId: string, gameId: string | null, now: Date): string | null {
  const game = gameId
    ? db
        .select({ id: games.id, phase: games.phase, deadlineAt: games.deadlineAt })
        .from(games)
        .where(and(eq(games.id, gameId), eq(games.groupId, groupId)))
        .get()
    : activeGameOf(db, groupId);
  if (!game || !ACTIVE_PHASES.includes(game.phase)) return null;
  return game.deadlineAt !== null && game.deadlineAt.getTime() <= now.getTime() ? game.id : null;
}

function nicknames(q: Q, ids: readonly string[]): Map<string, AuthorRef> {
  if (ids.length === 0) return new Map();
  const rows = q
    .select({ id: users.id, nickname: users.nickname })
    .from(users)
    .where(inArray(users.id, [...new Set(ids)]))
    .all();
  return new Map(rows.map((r) => [r.id, r]));
}

const iso = (value: Date | null) => (value ? value.toISOString() : null);

type AnswerRow = typeof gameAnswers.$inferSelect;

const isHiddenAnswer = (a: AnswerRow) => a.status === "submitted" && a.hiddenAt !== null;

/**
 * 一轮已揭晓答案的排列：没被隐藏的按座位；被隐藏的不带作者（FEY-C-111），排在后面并按答案编号排，
 * 免得按座位顺序就能对出是谁的。
 */
function revealedOrder(seatNo: ReadonlyMap<string, number>) {
  return (a: AnswerRow, b: AnswerRow) => {
    const hiddenA = isHiddenAnswer(a);
    const hiddenB = isHiddenAnswer(b);
    if (hiddenA !== hiddenB) return hiddenA ? 1 : -1;
    if (hiddenA) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    return (seatNo.get(a.userId) ?? 0) - (seatNo.get(b.userId) ?? 0);
  };
}

/**
 * 某个人看到的对局快照（gameId 为 null 时取本群进行中的那一局，没有就是 game=null）。
 * 只下发已经开始的轮次；答案、判定、结局、演绎剧本和出场顺序只在本轮揭晓后下发；揭晓前本人只拿得到自己的回执，别人只看到交没交。
 */
export function getGameSnapshot(
  db: Db,
  groupId: string,
  gameId: string | null,
  userId: string,
  now: Date,
): GameSnapshot {
  requireMember(db, groupId, userId);
  const serverTime = now.toISOString();
  const game = gameId ? gameInGroup(db, groupId, gameId, now) : activeGameOf(db, groupId);
  if (!game) return { serverTime, game: null, me: null };

  const seats = db.select().from(gameSeats).where(eq(gameSeats.gameId, game.id)).orderBy(asc(gameSeats.seatNo)).all();
  const rounds = db
    .select()
    .from(gameRounds)
    .where(and(eq(gameRounds.gameId, game.id), ne(gameRounds.status, "pending")))
    .orderBy(asc(gameRounds.roundNo))
    .all();
  const answers = rounds.length
    ? db
        .select()
        .from(gameAnswers)
        .where(
          inArray(
            gameAnswers.roundId,
            rounds.map((r) => r.id),
          ),
        )
        .all()
    : [];
  const report = db.select().from(gameReports).where(eq(gameReports.gameId, game.id)).get();
  const revealedRounds = new Set(rounds.filter((r) => r.status === "revealed").map((r) => r.id));
  // 回应只给已揭晓、交了卷、没被隐藏的答案（FEY-C-105）。
  const reactable = answers.filter((a) => revealedRounds.has(a.roundId) && a.status === "submitted" && !a.hiddenAt);
  const reactionsOf = loadAnswerReactions(
    db,
    reactable.map((a) => a.id),
    userId,
  );
  const people = nicknames(db, [
    game.hostId,
    ...seats.map((s) => s.userId),
    ...answers.map((a) => a.userId),
    ...(report?.standings.map((s) => s.userId) ?? []),
  ]);
  const ref = (id: string): AuthorRef => people.get(id) ?? { id, nickname: "" };

  const current = rounds.find((r) => r.roundNo === game.roundNo);
  const collecting = (game.phase === "answering" || game.phase === "judging") && current !== undefined;
  const answeredNow = new Set(
    collecting ? answers.filter((a) => a.roundId === current.id && a.status !== "withdrawn").map((a) => a.userId) : [],
  );
  const scores = new Map<string, number>();
  for (const a of answers) {
    if (revealedRounds.has(a.roundId)) scores.set(a.userId, (scores.get(a.userId) ?? 0) + a.score);
  }
  const seatNo = new Map(seats.map((s) => [s.userId, s.seatNo]));

  const seatList: GameSeat[] = seats.map((s) => ({
    user: ref(s.userId),
    seatNo: s.seatNo,
    status: s.status,
    score: scores.get(s.userId) ?? 0,
    answered: answeredNow.has(s.userId),
  }));

  const roundList: GameRoundInfo[] = rounds.map((r) => {
    const mine = answers.filter((a) => a.roundId === r.id && a.status !== "withdrawn");
    const revealed: GameRevealedAnswer[] | null =
      r.status === "revealed"
        ? mine.sort(revealedOrder(seatNo)).map((a) => {
            const skipped = a.status === "skipped";
            // 被群创建者隐藏的（FEY-C-105）：作者（FEY-C-111）、答案、结局、剧本都不下发，判定和得分照旧。
            const hidden = isHiddenAnswer(a);
            const shown = !skipped && !hidden;
            return {
              id: a.id,
              user: hidden ? null : ref(a.userId),
              status: skipped ? "skipped" : "submitted",
              text: shown ? a.text : null,
              verdict: skipped ? null : a.verdict,
              ending: shown ? a.ending : null,
              // 升级前揭晓的答案没有剧本，按判定给兜底的。
              script: !shown || !a.verdict ? null : (a.script ?? fallbackScript(a.verdict)),
              score: a.score,
              hidden,
              reactions: shown ? (reactionsOf.get(a.id) ?? emptyReactions()) : [],
            };
          })
        : null;
    const plan = r.status === "revealed" ? r.revealPlan : null;
    const reveal: GameRevealPlan | null =
      plan && r.revealedAt
        ? {
            startAt: r.revealedAt.toISOString(),
            openingSeconds: plan.openingSeconds,
            order: plan.order,
            turnSeconds: plan.turnSeconds,
            maxBeats: plan.maxBeats,
            closingSeconds: plan.closingSeconds,
            overviewAt: at(r.revealedAt, performanceSeconds(plan)).toISOString(),
          }
        : null;
    return {
      id: r.id,
      roundNo: r.roundNo,
      scenario: {
        id: r.scenarioId,
        version: r.scenarioVersion,
        title: r.scenarioTitle,
        prompt: r.scenarioPrompt,
        stage: r.scenarioStage,
      },
      status: r.status === "pending" ? "answering" : r.status,
      voidReason: r.voidReason,
      startedAt: iso(r.startedAt) ?? serverTime,
      revealedAt: iso(r.revealedAt),
      answeredCount: mine.length,
      answers: revealed,
      reveal,
    };
  });

  // 本局笑点：原答案被隐藏后不再给出（战报移除笑点区）。
  const highlightAnswer = report?.highlightAnswerId
    ? answers.find((a) => a.id === report.highlightAnswerId && a.hiddenAt === null && a.text !== null)
    : undefined;
  const highlightRound = highlightAnswer ? rounds.find((r) => r.id === highlightAnswer.roundId) : undefined;
  const highlight: GameHighlight | null =
    highlightAnswer && highlightRound
      ? {
          answerId: highlightAnswer.id,
          roundId: highlightRound.id,
          roundNo: highlightRound.roundNo,
          user: ref(highlightAnswer.userId),
          text: highlightAnswer.text ?? "",
          verdict: highlightAnswer.verdict,
          reactors: report?.highlightReactors ?? 0,
        }
      : null;
  const reportInfo: GameReport | null = report
    ? {
        outcome: report.outcome,
        champions: report.championIds.map(ref),
        standings: report.standings.map((s) => ({
          user: ref(s.userId),
          seatNo: s.seatNo,
          score: s.score,
          quit: s.quit,
        })),
        createdAt: report.createdAt.toISOString(),
        highlight,
      }
    : null;

  const state: GameState = {
    id: game.id,
    groupId: game.groupId,
    host: ref(game.hostId),
    phase: game.phase,
    roundNo: game.roundNo,
    // 升级前开的局存的规则里没有演绎的几项，按默认值补上。
    rules: { ...game.rules, ...revealRules(game.rules) },
    deadlineAt: iso(game.deadlineAt),
    revision: game.revision,
    createdAt: game.createdAt.toISOString(),
    startedAt: iso(game.startedAt),
    endedAt: iso(game.endedAt),
    seats: seatList,
    rounds: roundList,
    report: reportInfo,
  };

  const mySeat = seats.find((s) => s.userId === userId);
  const myAnswer =
    collecting && current
      ? answers.find((a) => a.roundId === current.id && a.userId === userId && a.status !== "withdrawn")
      : undefined;
  const group = db.select({ createdBy: groups.createdBy }).from(groups).where(eq(groups.id, groupId)).get();
  const me: GameMe = {
    role: mySeat?.status === "joined" ? (game.hostId === userId ? "host" : "player") : "spectator",
    seatStatus: mySeat?.status ?? null,
    currentAnswer: myAnswer ? toReceipt(myAnswer) : null,
    moderator: group?.createdBy === userId,
  };
  return { serverTime, game: state, me };
}
