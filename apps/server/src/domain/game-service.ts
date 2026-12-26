import { GAME_DEFAULTS, type GameAnswerReceipt, type GameSnapshot } from "@friends-eye/shared";
import type { Db } from "../db/index.js";
import { createPlaceholderJudge, type GameJudge, type JudgeResult, validJudgeResult } from "./game-judge.js";
import { type GameScenario, placeholderScenarios } from "./game-scenarios.js";
import {
  type AnswerInput,
  abortGame,
  advanceGameById,
  applyJudgement,
  cancelGame,
  createGame,
  dueGameIds,
  type GameEnv,
  type GameResult,
  getGameSnapshot,
  type JudgingWork,
  joinGame,
  leaveGame,
  needsAdvance,
  pendingJudging,
  startGameByHost,
  submitAnswer,
} from "./games.js";

/** 每份答案最多判几次（第一次加一次重试）。 */
const JUDGE_ATTEMPTS = 2;

export interface GameServiceOptions {
  db: Db;
  now: () => Date;
  env?: Partial<GameEnv>;
  judge?: GameJudge;
  /** 定时任务和判定出错时记日志。 */
  onError?: (error: unknown) => void;
}

/**
 * 对局服务（FEY-C-100）：把 games.ts 里的同步事务和事务外的异步判定串起来。
 * 每次写操作之后、每次定时任务时都检查有没有轮次在等判定，有就在本进程里开始判（同一轮不会同时判两次）。
 * 进程重启后，判定中的轮次由定时任务重新发起；判定截止时间一过整轮作废，迟到的结果写不进去。
 */
export class GameService {
  readonly env: GameEnv;
  private readonly db: Db;
  private readonly now: () => Date;
  private readonly judge: GameJudge;
  private readonly onError: (error: unknown) => void;
  private readonly inFlight = new Map<string, Promise<void>>();

  constructor(options: GameServiceOptions) {
    this.db = options.db;
    this.now = options.now;
    this.judge = options.judge ?? createPlaceholderJudge();
    this.onError = options.onError ?? (() => {});
    const { reportRetentionDays, recentGamesToAvoid, ...rules } = GAME_DEFAULTS;
    this.env = {
      rules,
      reportRetentionDays,
      recentGamesToAvoid,
      scenarios: placeholderScenarios,
      random: Math.random,
      ...options.env,
    };
  }

  private after<T extends GameResult>(result: T): T {
    this.resumeJudging();
    return result;
  }

  snapshot(groupId: string, gameId: string | null, userId: string): GameSnapshot {
    const now = this.now();
    const due = needsAdvance(this.db, groupId, gameId, now);
    if (due) {
      advanceGameById(this.db, this.env, due, now);
      this.resumeJudging();
    }
    return getGameSnapshot(this.db, groupId, gameId, userId, now);
  }

  create(groupId: string, userId: string): GameResult {
    return this.after(createGame(this.db, this.env, groupId, userId, this.now()));
  }

  join(groupId: string, gameId: string, userId: string): GameResult {
    return this.after(joinGame(this.db, this.env, groupId, gameId, userId, this.now()));
  }

  leave(groupId: string, gameId: string, userId: string): GameResult {
    return this.after(leaveGame(this.db, this.env, groupId, gameId, userId, this.now()));
  }

  start(groupId: string, gameId: string, userId: string): GameResult {
    return this.after(startGameByHost(this.db, this.env, groupId, gameId, userId, this.now()));
  }

  cancel(groupId: string, gameId: string, userId: string): GameResult {
    return this.after(cancelGame(this.db, this.env, groupId, gameId, userId, this.now()));
  }

  abort(groupId: string, gameId: string, userId: string): GameResult {
    return this.after(abortGame(this.db, this.env, groupId, gameId, userId, this.now()));
  }

  answer(
    groupId: string,
    gameId: string,
    userId: string,
    input: AnswerInput,
  ): { receipt: GameAnswerReceipt; created: boolean } {
    const result = submitAnswer(this.db, this.env, groupId, gameId, userId, input, this.now());
    this.resumeJudging();
    return result;
  }

  /** 定时任务：推进所有到点的对局，再发起等着的判定。单局出错只记日志，不影响别的局。 */
  tick(): void {
    const now = this.now();
    for (const id of dueGameIds(this.db, now)) {
      try {
        advanceGameById(this.db, this.env, id, now);
      } catch (error) {
        this.onError(error);
      }
    }
    this.resumeJudging();
  }

  /** 等本进程里正在进行的判定都写完（测试和关停时用）。 */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight.values()]);
  }

  /** 发起在等判定的轮次（本进程里已经在判的跳过）。在本服务之外改了对局（例如退群）之后调用。 */
  resumeJudging(): void {
    let work: JudgingWork[];
    try {
      work = pendingJudging(this.db, this.env);
    } catch (error) {
      this.onError(error);
      return;
    }
    for (const item of work) {
      if (this.inFlight.has(item.roundId)) continue;
      const task = this.runJudging(item)
        .catch(this.onError)
        .finally(() => this.inFlight.delete(item.roundId));
      this.inFlight.set(item.roundId, task);
    }
  }

  /**
   * 判一轮：每份答案单独判，同轮完全相同的答案只判一次；每份最多重试一次，全轮共用到判定截止时间为止的预算。
   * 有任何一份没拿到合格结果，整轮按裁判掉线作废。
   */
  private async runJudging(work: JudgingWork): Promise<void> {
    const started = this.now();
    const budgetMs = Math.max(0, work.deadlineAt.getTime() - started.getTime());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budgetMs);
    timer.unref?.();
    const timedOut = new Promise<null>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve(null), { once: true });
    });
    let results: Map<string, JudgeResult> | null = null;
    try {
      const byText = new Map<string, Promise<JudgeResult | null>>();
      for (const answer of work.answers) {
        if (!byText.has(answer.text)) {
          byText.set(answer.text, this.judgeOne(work.scenario, answer.text, controller.signal));
        }
      }
      const settled = await Promise.race([
        Promise.all(work.answers.map((a) => byText.get(a.text) as Promise<JudgeResult | null>)),
        timedOut,
      ]);
      if (settled?.every((r) => r !== null)) {
        results = new Map(work.answers.map((a, i) => [a.id, settled[i] as JudgeResult]));
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    const finished = this.now();
    applyJudgement(this.db, work.gameId, work.roundId, results, finished, finished.getTime() - started.getTime());
  }

  private async judgeOne(scenario: GameScenario, answer: string, signal: AbortSignal): Promise<JudgeResult | null> {
    for (let attempt = 0; attempt < JUDGE_ATTEMPTS && !signal.aborted; attempt++) {
      try {
        const result = validJudgeResult(await this.judge.judge({ scenario, answer, signal }));
        if (result) return result;
      } catch {
        // 判定出错按这一次失败算，还有次数就重试。
      }
    }
    return null;
  }
}

/** 每隔 intervalMs 推进一次对局；启动时先推进一次（接上重启前没走完的局）。返回停止函数。 */
export function startGameClock(service: GameService, intervalMs: number): () => void {
  service.tick();
  const timer = setInterval(() => service.tick(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
