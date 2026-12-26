/**
 * 外部大模型的价格、每次调用的记账和每月费用上限（FEY-C-104，按 Q-99：每月默认最多 100 元，可配置，到上限自动停用）。
 *
 * - 每次调用记一行 ai_model_calls，费用在记账时按官方价目算好存下（百万分之一元）。
 * - 发请求前先按“单次最多花多少”预留额度：本月已花 + 正在进行的预留 + 这一次 ≤ 上限才发，所以不会超支。
 *   预留只在本进程的内存里，请求结束记账后就放掉。
 * - 本月按北京时间算（DeepSeek 按北京时间计费、分高峰低谷）。AI 动态出题（FEY-C-106）也用这里记账，计入同一个上限；
 *   预留只在本进程内存里，所以出题必须在后端进程里、和 AI 裁判共用同一个 ModelBudget 实例（index.ts），不能另起进程跑。
 */
import { gte, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { aiModelCalls, type MODEL_CALL_OUTCOMES } from "../db/schema.js";
import type { JudgeUsage } from "./game-judge.js";
import { randomId } from "./secrets.js";

export const BUDGET_TIME_ZONE = "Asia/Shanghai";
export const DEFAULT_MONTHLY_BUDGET_CNY = 100;

/**
 * 每 100 万 token 的价格（元，高峰价）。来源：DeepSeek 官方文档「模型 & 价格」（中文版，2026-12-27 核对）。
 * 空闲时段半价：北京时间周一到周五 9:00–12:00、14:00–18:00 是高峰，其余（含周末）是空闲。
 * 不认中国法定节假日（节假日按高峰算），所以只会多算。价格调整后改这里。
 */
export const MODEL_PRICES_CNY_PER_MILLION: Readonly<
  Record<string, { cacheHit: number; cacheMiss: number; output: number }>
> = {
  "deepseek-flash": { cacheHit: 0.04, cacheMiss: 2, output: 8 },
  // 旧名字仍然可用，由同一个模型提供，按 Flash 的价格计费。
  "deepseek-v4-flash": { cacheHit: 0.04, cacheMiss: 2, output: 8 },
  "deepseek-v4-pro": { cacheHit: 0.3, cacheMiss: 9, output: 27 },
};

export function hasModelPrice(model: string): boolean {
  return Object.hasOwn(MODEL_PRICES_CNY_PER_MILLION, model);
}

function priceOf(model: string) {
  const price = MODEL_PRICES_CNY_PER_MILLION[model];
  if (!price) throw new Error(`没有模型 ${model} 的价格，无法按上限控制费用`);
  return price;
}

/** 北京时间的年、月、日、星期、小时。 */
function beijingParts(at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUDGET_TIME_ZONE,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    weekday: get("weekday"),
    hour: Number(get("hour")),
  };
}

/** 这个时刻是不是 DeepSeek 的高峰时段（北京时间工作日 9–12、14–18 点，不认节假日）。 */
export function isDeepSeekPeak(at: Date): boolean {
  const { weekday, hour } = beijingParts(at);
  if (weekday === "Sat" || weekday === "Sun") return false;
  return (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18);
}

/** 这次调用花了多少（百万分之一元，向上取整）。 */
export function usageCostMicroCny(model: string, usage: Omit<JudgeUsage, "httpStatus">, at: Date): number {
  const price = priceOf(model);
  const hit = Math.min(usage.cacheHitTokens, usage.promptTokens);
  const miss = Math.max(0, usage.promptTokens - hit);
  const factor = isDeepSeekPeak(at) ? 1 : 0.5;
  // 价格是“元 / 百万 token”，token 数 × 价格正好是百万分之一元。
  return Math.ceil((hit * price.cacheHit + miss * price.cacheMiss + usage.completionTokens * price.output) * factor);
}

/** 单次调用最多花多少：输入全按未命中、输出按上限、都按高峰价。 */
export function maxCallCostMicroCny(model: string, maxInputTokens: number, maxOutputTokens: number): number {
  const price = priceOf(model);
  return Math.ceil(maxInputTokens * price.cacheMiss + maxOutputTokens * price.output);
}

/** 北京时间本月 1 日 0 点（UTC 时刻）。北京时间没有夏令时，固定 UTC+8。 */
export function budgetMonthStart(now: Date): Date {
  const { year, month } = beijingParts(now);
  return new Date(Date.UTC(year, month - 1, 1) - 8 * 60 * 60 * 1000);
}

export interface ModelCallRecord {
  purpose: string;
  gameId?: string | null;
  roundNo?: number | null;
  /** AI 动态出题的批次（FEY-C-106）。 */
  batchId?: string | null;
  attempt: number;
  model: string;
  outcome: (typeof MODEL_CALL_OUTCOMES)[number];
  httpStatus: number | null;
  /** 接口没回用量（超时、没连上）时为空，按预留的单次上限记费用。 */
  usage: JudgeUsage | null;
  elapsedMs: number;
}

export interface BudgetReservation {
  readonly microCny: number;
}

export class ModelBudget {
  private reserved = 0;
  private readonly capMicroCny: number;

  constructor(
    private readonly db: Db,
    monthlyCapCny: number,
    private readonly now: () => Date,
  ) {
    this.capMicroCny = Math.round(monthlyCapCny * 1_000_000);
  }

  /** 本月（北京时间）已经记账的费用，百万分之一元。 */
  spentThisMonth(): number {
    const row = this.db
      .select({ total: sql<number>`coalesce(sum(${aiModelCalls.costMicroCny}), 0)` })
      .from(aiModelCalls)
      .where(gte(aiModelCalls.createdAt, budgetMonthStart(this.now())))
      .get();
    return Number(row?.total ?? 0);
  }

  /** 还能不能再花 microCny（算上正在进行的预留）。 */
  hasRoom(microCny: number): boolean {
    return this.spentThisMonth() + this.reserved + microCny <= this.capMicroCny;
  }

  /** 预留一次调用的额度；超上限返回 null，这次就不要发请求。 */
  reserve(microCny: number): BudgetReservation | null {
    if (!this.hasRoom(microCny)) return null;
    this.reserved += microCny;
    return { microCny };
  }

  /** 记账并放掉预留：有用量按用量算，没有就按预留的额度算。 */
  settle(reservation: BudgetReservation, record: ModelCallRecord): void {
    const at = this.now();
    const cost = record.usage ? usageCostMicroCny(record.model, record.usage, at) : reservation.microCny;
    try {
      this.db
        .insert(aiModelCalls)
        .values({
          id: randomId(),
          purpose: record.purpose,
          gameId: record.gameId ?? null,
          roundNo: record.roundNo ?? null,
          batchId: record.batchId ?? null,
          attempt: record.attempt,
          model: record.model,
          outcome: record.outcome,
          httpStatus: record.httpStatus,
          promptTokens: record.usage?.promptTokens ?? null,
          cacheHitTokens: record.usage?.cacheHitTokens ?? null,
          completionTokens: record.usage?.completionTokens ?? null,
          costMicroCny: cost,
          elapsedMs: Math.max(0, Math.round(record.elapsedMs)),
          createdAt: at,
        })
        .run();
    } finally {
      this.reserved = Math.max(0, this.reserved - reservation.microCny);
    }
  }
}
