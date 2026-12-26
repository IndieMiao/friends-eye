import type { GameVerdict } from "@friends-eye/shared";
import type { GameScenario } from "./game-scenarios.js";

/**
 * 判定一份答案的接口（FEY-C-100）。游戏服务按答案逐份调用，只传本题和一份匿名答案：
 * 不传昵称、头像、聊天记录和其他人的答案。判定结果只决定脱身或被困和一句结局；分数、冠军、下一轮都由服务端定。
 * 这张卡先用占位结局（createPlaceholderJudge），接 AI 裁判（FEY-C-104）时换掉实现即可。
 */
export interface GameJudge {
  judge(request: JudgeRequest): Promise<JudgeResult>;
}

export interface JudgeRequest {
  scenario: GameScenario;
  /** 规整后的答案原文。 */
  answer: string;
  /** 判定预算用完时触发，实现可以据此放弃请求。 */
  signal: AbortSignal;
}

/** ESCAPED 只能配 RULE_SATISFIED；STUCK 配 RULE_BROKEN 或 NO_CAUSAL_PATH（方案 5.3）。 */
export type JudgeReasonCode = "RULE_SATISFIED" | "RULE_BROKEN" | "NO_CAUSAL_PATH";

export interface JudgeResult {
  verdict: GameVerdict;
  reasonCode: JudgeReasonCode;
  ending: string;
}

/** 结局最多几个字。 */
export const ENDING_MAX_LENGTH = 60;

/**
 * 判定结果能不能用：判定和原因码的组合合法、结局非空且不超长、没有控制字符。
 * 不合格的不展示，整轮按裁判掉线处理。
 */
export function validJudgeResult(value: unknown): JudgeResult | null {
  if (typeof value !== "object" || value === null) return null;
  const { verdict, reasonCode, ending } = value as Record<string, unknown>;
  if (typeof ending !== "string") return null;
  const trimmed = ending.normalize("NFC").trim();
  const length = [...trimmed].length;
  if (length === 0 || length > ENDING_MAX_LENGTH || /\p{Cc}/u.test(trimmed)) return null;
  if (verdict === "escaped" && reasonCode === "RULE_SATISFIED") return { verdict, reasonCode, ending: trimmed };
  if (verdict === "stuck" && (reasonCode === "RULE_BROKEN" || reasonCode === "NO_CAUSAL_PATH")) {
    return { verdict, reasonCode, ending: trimmed };
  }
  return null;
}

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
