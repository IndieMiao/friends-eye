import { createHash } from "node:crypto";
import {
  GAME_DEFAULTS,
  type GameAnswerReactionEmoji,
  type GameAnswerReceipt,
  type GameAnswerReportPart,
  type GameSnapshot,
} from "@friends-eye/shared";
import type { Db } from "../db/index.js";
import { isMetaInstruction } from "./game-content.js";
import {
  checkJudgeResult,
  createPlaceholderJudge,
  type GameJudge,
  JudgeFailure,
  type Judgement,
  type JudgeUsage,
  META_INSTRUCTION_RESULT,
} from "./game-judge.js";
import { type GameScenario, placeholderScenarios } from "./game-scenarios.js";
import { GAME_JUDGE_PURPOSE } from "./game-usage.js";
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
  hideAnswer,
  type JudgingWork,
  joinGame,
  leaveGame,
  needsAdvance,
  pendingJudging,
  reportAnswer,
  setAnswerReaction,
  startGameByHost,
  submitAnswer,
} from "./games.js";
import {
  type BudgetReservation,
  DEFAULT_MONTHLY_BUDGET_CNY,
  ModelBudget,
  type ModelCallRecord,
  maxCallCostMicroCny,
} from "./model-budget.js";
import { DEFAULT_SCENARIO_REPORT_THRESHOLD, reportScenario, type ScenarioReportResult } from "./scenario-bank.js";

/** 一份答案的判定结果；overBudget 表示因为本月费用到了上限没调模型。 */
interface JudgeOutcome {
  result: Judgement | null;
  overBudget?: boolean;
}

/** 每份答案最多判几次（第一次加一次重试）。 */
const JUDGE_ATTEMPTS = 2;
/** 判定缓存最多留多少条（只在内存里，重启清空）。 */
const VERDICT_CACHE_SIZE = 5000;

/**
 * 按题目（含版本和舞台）和答案原文缓存合格的判定（FEY-C-104）：同一题、同一份答案再判时直接用上次的结果，
 * 不再调模型，保证结果一致，也省钱。键是哈希，不留答案原文；超出容量时丢掉最久没用的。
 */
export class VerdictCache {
  private readonly entries = new Map<string, Judgement>();
  constructor(private readonly capacity = VERDICT_CACHE_SIZE) {}

  private key(scenario: GameScenario, answer: string): string {
    return (
      createHash("sha256")
        // 舞台也算进键里：剧本按舞台上的道具检查，舞台不同（例如升级前开的局没有舞台）的不能共用。
        .update(JSON.stringify([scenario.id, scenario.version, scenario.stage, answer]))
        .digest("hex")
    );
  }

  get(scenario: GameScenario, answer: string): Judgement | undefined {
    const key = this.key(scenario, answer);
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
    }
    return hit;
  }

  set(scenario: GameScenario, answer: string, result: Judgement): void {
    const key = this.key(scenario, answer);
    this.entries.delete(key);
    this.entries.set(key, result);
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

export interface GameServiceOptions {
  db: Db;
  now: () => Date;
  env?: Partial<GameEnv>;
  judge?: GameJudge;
  /** 判定缓存；不传就新建一个（同一个服务里共用）。 */
  verdictCache?: VerdictCache;
  /** 模型费用的每月上限；不传就按 monthlyBudgetCny（默认 100 元）建一个（FEY-C-104，Q-99）。 */
  budget?: ModelBudget;
  monthlyBudgetCny?: number;
  /** 新题被几个不同的人举报就下架（FEY-C-106），默认 1。 */
  scenarioReportThreshold?: number;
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
  private readonly verdictCache: VerdictCache;
  private readonly budget: ModelBudget;
  private readonly onError: (error: unknown) => void;
  private readonly scenarioReportThreshold: number;
  private readonly inFlight = new Map<string, Promise<void>>();

  constructor(options: GameServiceOptions) {
    this.db = options.db;
    this.now = options.now;
    this.judge = options.judge ?? createPlaceholderJudge();
    this.verdictCache = options.verdictCache ?? new VerdictCache();
    this.budget =
      options.budget ??
      new ModelBudget(options.db, options.monthlyBudgetCny ?? DEFAULT_MONTHLY_BUDGET_CNY, options.now);
    this.onError = options.onError ?? (() => {});
    this.scenarioReportThreshold = options.scenarioReportThreshold ?? DEFAULT_SCENARIO_REPORT_THRESHOLD;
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

  /** 举报某一轮的题目（FEY-C-106）：新题被举报到门槛就下架，之后的对局不会再抽到。 */
  reportScenario(groupId: string, gameId: string, userId: string, roundId: string): ScenarioReportResult {
    return reportScenario(this.db, { groupId, gameId, roundId, userId }, this.scenarioReportThreshold, this.now());
  }

  /** 给已揭晓的答案贴表情或撤回（FEY-C-105）。 */
  react(
    groupId: string,
    gameId: string,
    answerId: string,
    userId: string,
    input: { emoji: GameAnswerReactionEmoji; active: boolean },
  ): void {
    setAnswerReaction(this.db, groupId, gameId, answerId, userId, input, this.now());
  }

  /** 群创建者隐藏一份已揭晓的答案（FEY-C-105）。 */
  hide(groupId: string, gameId: string, answerId: string, userId: string): void {
    hideAnswer(this.db, groupId, gameId, answerId, userId, this.now());
  }

  /** 举报一份已揭晓的答案或它的 AI 结局（FEY-C-105）。 */
  reportAnswer(
    groupId: string,
    gameId: string,
    answerId: string,
    userId: string,
    part: GameAnswerReportPart,
  ): { created: boolean } {
    return reportAnswer(this.db, groupId, gameId, answerId, userId, part, this.now());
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
   * 对裁判说话的答案（改规则、加分、改判）直接判被困，不调模型；判过的同题同答案直接用缓存。
   * 有任何一份没拿到合格结果，整轮按裁判掉线作废。到点没判完的请求一律放弃，迟到的结果写不进去。
   * 接模型的裁判：本月费用已到上限时这一轮一律不调模型、按裁判掉线作废（Q-99）；每次调用前预留额度，调用后立即记账。
   */
  private async runJudging(work: JudgingWork): Promise<void> {
    const started = this.now();
    if (this.overBudget(work)) {
      applyJudgement(this.db, this.env, work.gameId, work.roundId, null, started, 0, "budget");
      return;
    }
    const budgetMs = Math.max(0, work.deadlineAt.getTime() - started.getTime());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budgetMs);
    timer.unref?.();
    const timedOut = new Promise<null>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve(null), { once: true });
    });
    const byText = new Map<string, Promise<JudgeOutcome>>();
    let results: Map<string, Judgement> | null = null;
    let failCode: string | undefined;
    try {
      for (const answer of work.answers) {
        if (!byText.has(answer.text)) {
          byText.set(answer.text, this.judgeOne(work, answer.text, controller.signal));
        }
      }
      const settled = await Promise.race([
        Promise.all(work.answers.map((a) => byText.get(a.text) as Promise<JudgeOutcome>)),
        timedOut,
      ]);
      if (settled?.every((r) => r.result !== null)) {
        results = new Map(work.answers.map((a, i) => [a.id, settled[i]?.result as Judgement]));
      } else if (settled?.some((r) => r.overBudget)) {
        failCode = "budget";
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    const finished = this.now();
    applyJudgement(
      this.db,
      this.env,
      work.gameId,
      work.roundId,
      results,
      finished,
      finished.getTime() - started.getTime(),
      failCode,
    );
    // 等还没收尾的请求（已经放弃）记完账再结束，idle() 之后用量表就是全的。
    await Promise.allSettled(byText.values());
  }

  /** 单次调用最多花多少（百万分之一元）；不接模型的裁判为 0。 */
  private maxCallCost(scenario: GameScenario, answer: string): number {
    const model = this.judge.model;
    if (model === undefined) return 0;
    const usage = this.judge.maxUsage?.({ scenario, answer });
    if (!usage) throw new Error(`裁判 ${model} 没有给出单次用量上限，无法按每月上限控制费用`);
    return maxCallCostMicroCny(model, usage.inputTokens, usage.outputTokens);
  }

  /** 接模型的裁判在本月费用已经不够再调一次时，整轮不调模型。 */
  private overBudget(work: JudgingWork): boolean {
    if (this.judge.model === undefined || work.answers.length === 0) return false;
    const first = work.answers[0]?.text ?? "";
    return !this.budget.hasRoom(this.maxCallCost(work.scenario, first));
  }

  private async judgeOne(work: JudgingWork, answer: string, signal: AbortSignal): Promise<JudgeOutcome> {
    const { scenario } = work;
    if (isMetaInstruction(answer)) return { result: META_INSTRUCTION_RESULT };
    const cached = this.verdictCache.get(scenario, answer);
    if (cached) return { result: cached };
    const model = this.judge.model;
    for (let attempt = 1; attempt <= JUDGE_ATTEMPTS && !signal.aborted; attempt++) {
      let reservation: BudgetReservation | null = null;
      if (model !== undefined) {
        reservation = this.budget.reserve(this.maxCallCost(scenario, answer));
        if (!reservation) return { result: null, overBudget: true };
      }
      const startedAt = Date.now();
      let usage: JudgeUsage | null = null;
      let settled = false;
      const record = (outcome: ModelCallRecord["outcome"], httpStatus: number | null = null) => {
        if (model === undefined || !reservation || settled) return;
        settled = true;
        this.budget.settle(reservation, {
          purpose: GAME_JUDGE_PURPOSE,
          gameId: work.gameId,
          roundNo: work.roundNo,
          attempt,
          model,
          outcome,
          httpStatus: usage?.httpStatus ?? httpStatus,
          usage,
          elapsedMs: Date.now() - startedAt,
        });
      };
      try {
        const checked = checkJudgeResult(
          await this.judge.judge({
            scenario,
            answer,
            signal,
            onUsage: (u) => {
              usage = u;
            },
          }),
          scenario.stage,
        );
        if ("result" in checked) {
          record("ok");
          // 只有本轮还没到点时才算数；到点后才回来的不进缓存，免得下次直接用上迟到的结果。
          if (signal.aborted) return { result: null };
          this.verdictCache.set(scenario, answer, checked.result);
          return { result: checked.result };
        }
        record(checked.problem);
      } catch (error) {
        if (error instanceof JudgeFailure) {
          record(signal.aborted ? "timeout" : error.kind, error.httpStatus);
          if (!error.retryable) return { result: null };
        } else {
          // 判定出错按这一次失败算，还有次数就重试。
          record(signal.aborted ? "timeout" : "error");
        }
      } finally {
        // 上面没记过账（意外出错）时补记一次，预留的额度也随之放掉。
        record("error");
      }
    }
    return { result: null };
  }
}

/** 每隔 intervalMs 推进一次对局；启动时先推进一次（接上重启前没走完的局）。返回停止函数。 */
export function startGameClock(service: GameService, intervalMs: number): () => void {
  service.tick();
  const timer = setInterval(() => service.tick(), intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
