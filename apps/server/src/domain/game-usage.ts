/**
 * AI 裁判的调用次数、用量和费用（FEY-C-104）。每次模型调用一行（game_judge_calls），按局汇总；
 * 运营者用 `admin games usage` 导出每局的次数、token 和估算费用（见 README「运营命令」）。
 */
import { asc, eq, gte } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { gameJudgeCalls, type JUDGE_CALL_OUTCOMES } from "../db/schema.js";
import type { JudgeUsage } from "./game-judge.js";
import { randomId } from "./secrets.js";

export interface JudgeCallRecord {
  attempt: number;
  model: string;
  outcome: (typeof JUDGE_CALL_OUTCOMES)[number];
  httpStatus: number | null;
  /** 接口没回用量（超时、没连上）时为空。 */
  usage: JudgeUsage | null;
  elapsedMs: number;
}

export function recordJudgeCalls(
  db: Db,
  gameId: string,
  roundNo: number,
  calls: readonly JudgeCallRecord[],
  now: Date,
): void {
  if (calls.length === 0) return;
  db.insert(gameJudgeCalls)
    .values(
      calls.map((call) => ({
        id: randomId(),
        gameId,
        roundNo,
        attempt: call.attempt,
        model: call.model,
        outcome: call.outcome,
        httpStatus: call.httpStatus,
        promptTokens: call.usage?.promptTokens ?? null,
        cacheHitTokens: call.usage?.cacheHitTokens ?? null,
        completionTokens: call.usage?.completionTokens ?? null,
        elapsedMs: Math.max(0, Math.round(call.elapsedMs)),
        createdAt: now,
      })),
    )
    .run();
}

/**
 * 每 100 万 token 的美元价（高峰价）。来源：DeepSeek 官方文档「Models & Pricing」，2026-12-27 核对。
 * 低谷时段半价：高峰是周一到周五 UTC 01:00–04:00 和 06:00–10:00（不含中国法定节假日），其余都是低谷。
 * 估算时不认节假日，节假日按高峰算，所以只会偏高。价格调整后改这里。
 */
export const MODEL_PRICES_USD_PER_MILLION: Readonly<
  Record<string, { cacheHit: number; cacheMiss: number; output: number }>
> = {
  "deepseek-flash": { cacheHit: 0.006, cacheMiss: 0.3, output: 1.2 },
  // 旧名字仍然可用，按 Flash 的价格计费。
  "deepseek-v4-flash": { cacheHit: 0.006, cacheMiss: 0.3, output: 1.2 },
};

/** 这个时刻是不是 DeepSeek 的高峰时段（不认节假日）。 */
export function isDeepSeekPeak(at: Date): boolean {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return false;
  const hour = at.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

export interface GameJudgeUsage {
  gameId: string;
  /** 模型调用次数（含重试、失败和超时）。 */
  calls: number;
  /** 拿到合格结果的次数。 */
  okCalls: number;
  promptTokens: number;
  cacheHitTokens: number;
  completionTokens: number;
  /** 估算费用（美元）；有不认识价格的模型时为 null。 */
  costUsd: number | null;
  firstCallAt: string;
}

type CallRow = typeof gameJudgeCalls.$inferSelect;

/** 一次调用的费用（美元）；不认识这个模型的价格时返回 null。 */
export function callCostUsd(
  row: Pick<CallRow, "model" | "promptTokens" | "cacheHitTokens" | "completionTokens" | "createdAt">,
): number | null {
  const price = MODEL_PRICES_USD_PER_MILLION[row.model];
  if (!price) return null;
  const factor = isDeepSeekPeak(row.createdAt) ? 1 : 0.5;
  const hit = row.cacheHitTokens ?? 0;
  const miss = Math.max(0, (row.promptTokens ?? 0) - hit);
  const output = row.completionTokens ?? 0;
  return ((hit * price.cacheHit + miss * price.cacheMiss + output * price.output) * factor) / 1_000_000;
}

function summarize(gameId: string, rows: readonly CallRow[]): GameJudgeUsage {
  let cost: number | null = 0;
  for (const row of rows) {
    const one = callCostUsd(row);
    cost = cost === null || one === null ? null : cost + one;
  }
  return {
    gameId,
    calls: rows.length,
    okCalls: rows.filter((r) => r.outcome === "ok").length,
    promptTokens: rows.reduce((sum, r) => sum + (r.promptTokens ?? 0), 0),
    cacheHitTokens: rows.reduce((sum, r) => sum + (r.cacheHitTokens ?? 0), 0),
    completionTokens: rows.reduce((sum, r) => sum + (r.completionTokens ?? 0), 0),
    costUsd: cost,
    firstCallAt: (rows[0]?.createdAt ?? new Date(0)).toISOString(),
  };
}

/** 一局的调用次数、用量和估算费用；没调过模型的返回 calls=0。 */
export function gameJudgeUsage(db: Db, gameId: string): GameJudgeUsage {
  const rows = db
    .select()
    .from(gameJudgeCalls)
    .where(eq(gameJudgeCalls.gameId, gameId))
    .orderBy(asc(gameJudgeCalls.createdAt))
    .all();
  return summarize(gameId, rows);
}

/** 按局汇总（只含调过模型的局），按第一次调用的时间从早到晚；since 只算这个时间（含）之后的调用。 */
export function listGameJudgeUsage(db: Db, options: { since?: Date | undefined } = {}): GameJudgeUsage[] {
  const rows = db
    .select()
    .from(gameJudgeCalls)
    .where(options.since ? gte(gameJudgeCalls.createdAt, options.since) : undefined)
    .orderBy(asc(gameJudgeCalls.createdAt))
    .all();
  const byGame = new Map<string, CallRow[]>();
  for (const row of rows) {
    const list = byGame.get(row.gameId) ?? [];
    list.push(row);
    byGame.set(row.gameId, list);
  }
  return [...byGame].map(([gameId, list]) => summarize(gameId, list));
}
