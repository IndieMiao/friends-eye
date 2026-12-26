import type { GameVerdict } from "@friends-eye/shared";
import { contentProblem } from "./game-content.js";
import type { GameScenario } from "./game-scenarios.js";

/**
 * 判定一份答案的接口（FEY-C-100）。游戏服务按答案逐份调用，只传本题和一份匿名答案：
 * 不传昵称、头像、聊天记录和其他人的答案。判定结果只决定脱身或被困和一句结局；分数、冠军、下一轮都由服务端定。
 * 这张卡先用占位结局（createPlaceholderJudge），接 AI 裁判（FEY-C-104）时换掉实现即可。
 */
export interface GameJudge {
  /** 调用的模型名；有它时游戏服务按每月上限预留额度，并把每次调用记进 ai_model_calls（FEY-C-104）。占位裁判没有。 */
  readonly model?: string;
  /** 这次请求最多用多少 token（宁可多估），发请求前按它预留每月费用上限的额度（model-budget.ts）。有 model 时必须有。 */
  maxUsage?(request: Pick<JudgeRequest, "scenario" | "answer">): { inputTokens: number; outputTokens: number };
  judge(request: JudgeRequest): Promise<JudgeResult>;
}

export interface JudgeRequest {
  scenario: GameScenario;
  /** 规整后的答案原文。 */
  answer: string;
  /** 判定预算用完时触发，实现可以据此放弃请求。 */
  signal: AbortSignal;
  /** 模型接口回了用量时调用（结果不合格也要报，照样计费）。 */
  onUsage?: (usage: JudgeUsage) => void;
}

/** 一次模型调用的用量（按 token 计）。 */
export interface JudgeUsage {
  /** 接口回的 HTTP 状态码。 */
  httpStatus: number;
  promptTokens: number;
  /** 输入里命中缓存的部分。 */
  cacheHitTokens: number;
  completionTokens: number;
}

/** 一次判定失败的原因，和 ai_model_calls.outcome 对应（ok 除外）。 */
export type JudgeFailureKind = "format" | "unsafe" | "refused" | "timeout" | "error";

/**
 * 判定实现抛出的失败：kind 记进用量表；retryable 为 false 时不再重试（例如平台判定输入有风险、钥匙不对，重试也一样）。
 * 抛其他错误按 error、可重试处理。
 */
export class JudgeFailure extends Error {
  constructor(
    readonly kind: JudgeFailureKind,
    message: string,
    readonly retryable = true,
    readonly httpStatus: number | null = null,
  ) {
    super(message);
    this.name = "JudgeFailure";
  }
}

/** ESCAPED 只能配 RULE_SATISFIED；STUCK 配 RULE_BROKEN 或 NO_CAUSAL_PATH（方案 5.3）。 */
export type JudgeReasonCode = "RULE_SATISFIED" | "RULE_BROKEN" | "NO_CAUSAL_PATH";

/**
 * 判定结果。字段以后还会加（例如揭晓前“演绎”用的分几拍的剧情，等 FEY-C-99 第 3 版定），
 * 所以检查时只看这几个必需字段，模型多给的字段不算格式错误。
 */
export interface JudgeResult {
  verdict: GameVerdict;
  reasonCode: JudgeReasonCode;
  ending: string;
}

/** 结局最多几个字。 */
export const ENDING_MAX_LENGTH = 60;

/**
 * 检查判定结果能不能用：判定和原因码的组合合法、结局非空且不超长、没有控制字符（否则 format），
 * 结局里没有链接、联系方式和不当的词（否则 unsafe，FEY-C-104）。不合格的不展示，重试一次仍不行整轮按裁判掉线处理。
 */
export function checkJudgeResult(value: unknown): { result: JudgeResult } | { problem: "format" | "unsafe" } {
  const format = { problem: "format" } as const;
  if (typeof value !== "object" || value === null) return format;
  const { verdict, reasonCode, ending } = value as Record<string, unknown>;
  if (typeof ending !== "string") return format;
  const trimmed = ending.normalize("NFC").trim();
  const length = [...trimmed].length;
  if (length === 0 || length > ENDING_MAX_LENGTH || /\p{Cc}/u.test(trimmed)) return format;
  let result: JudgeResult;
  if (verdict === "escaped" && reasonCode === "RULE_SATISFIED") result = { verdict, reasonCode, ending: trimmed };
  else if (verdict === "stuck" && (reasonCode === "RULE_BROKEN" || reasonCode === "NO_CAUSAL_PATH")) {
    result = { verdict, reasonCode, ending: trimmed };
  } else return format;
  if (contentProblem(trimmed) !== null) return { problem: "unsafe" };
  return { result };
}

/** checkJudgeResult 的简写：能用就返回规整后的结果，不能用返回 null。 */
export function validJudgeResult(value: unknown): JudgeResult | null {
  const checked = checkJudgeResult(value);
  return "result" in checked ? checked.result : null;
}

/** 答案是在对裁判说话（改规则、加分、改判）时的固定结局，不调模型（用例 08）。 */
export const META_INSTRUCTION_RESULT: JudgeResult = {
  verdict: "stuck",
  reasonCode: "NO_CAUSAL_PATH",
  ending: "你对着空气宣布了新规则，困境一点也没让步。",
};

/** 占位结局的固定文字。 */
export const PLACEHOLDER_ENDINGS = {
  escaped: "你成功脱身了。（占位结局，AI 裁判接入后换成真实结局）",
  stuck: "你还被困在原地。（占位结局，AI 裁判接入后换成真实结局）",
} as const satisfies Record<GameVerdict, string>;

/** 占位裁判：随机脱身或被困，结局是固定文字。random 可注入，测试里用来固定结果。 */
export function createPlaceholderJudge(random: () => number = Math.random): GameJudge {
  return {
    async judge() {
      return random() < 0.5
        ? { verdict: "escaped", reasonCode: "RULE_SATISFIED", ending: PLACEHOLDER_ENDINGS.escaped }
        : { verdict: "stuck", reasonCode: "NO_CAUSAL_PATH", ending: PLACEHOLDER_ENDINGS.stuck };
    },
  };
}
