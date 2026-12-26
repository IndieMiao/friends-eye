/**
 * AI 裁判按局的调用次数、用量和费用（FEY-C-104）。每次调用记在 ai_model_calls（model-budget.ts 记账），这里按局汇总；
 * 运营者用 `admin games usage` 导出（见 README「运营命令」）。
 */
import { and, asc, eq, gte } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { aiModelCalls } from "../db/schema.js";

/** AI 裁判调用的用途标记。 */
export const GAME_JUDGE_PURPOSE = "game_judge";

export interface GameJudgeUsage {
  gameId: string;
  /** 模型调用次数（含重试、失败和超时）。 */
  calls: number;
  /** 拿到合格结果的次数。 */
  okCalls: number;
  promptTokens: number;
  cacheHitTokens: number;
  completionTokens: number;
  /** 估算费用（元）。 */
  costCny: number;
  firstCallAt: string;
}

type CallRow = typeof aiModelCalls.$inferSelect;

function summarize(gameId: string, rows: readonly CallRow[]): GameJudgeUsage {
  const sum = (pick: (r: CallRow) => number | null) => rows.reduce((total, r) => total + (pick(r) ?? 0), 0);
  return {
    gameId,
    calls: rows.length,
    okCalls: rows.filter((r) => r.outcome === "ok").length,
    promptTokens: sum((r) => r.promptTokens),
    cacheHitTokens: sum((r) => r.cacheHitTokens),
    completionTokens: sum((r) => r.completionTokens),
    costCny: sum((r) => r.costMicroCny) / 1_000_000,
    firstCallAt: (rows[0]?.createdAt ?? new Date(0)).toISOString(),
  };
}

/** 一局的调用次数、用量和估算费用；没调过模型的返回 calls=0。 */
export function gameJudgeUsage(db: Db, gameId: string): GameJudgeUsage {
  const rows = db
    .select()
    .from(aiModelCalls)
    .where(and(eq(aiModelCalls.purpose, GAME_JUDGE_PURPOSE), eq(aiModelCalls.gameId, gameId)))
    .orderBy(asc(aiModelCalls.createdAt))
    .all();
  return summarize(gameId, rows);
}

/** 按局汇总（只含调过模型的局），按第一次调用的时间从早到晚；since 只算这个时间（含）之后的调用。 */
export function listGameJudgeUsage(db: Db, options: { since?: Date | undefined } = {}): GameJudgeUsage[] {
  const rows = db
    .select()
    .from(aiModelCalls)
    .where(
      and(
        eq(aiModelCalls.purpose, GAME_JUDGE_PURPOSE),
        options.since ? gte(aiModelCalls.createdAt, options.since) : undefined,
      ),
    )
    .orderBy(asc(aiModelCalls.createdAt))
    .all();
  const byGame = new Map<string, CallRow[]>();
  for (const row of rows) {
    if (row.gameId === null) continue;
    const list = byGame.get(row.gameId) ?? [];
    list.push(row);
    byGame.set(row.gameId, list);
  }
  return [...byGame].map(([gameId, list]) => summarize(gameId, list));
}
