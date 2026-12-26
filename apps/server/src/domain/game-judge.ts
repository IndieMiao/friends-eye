import type { GameScript, GameStage, GameVerdict } from "@friends-eye/shared";
import { contentProblem } from "./game-content.js";
import type { GameScenario } from "./game-scenarios.js";
import { checkScript } from "./game-script.js";

/**
 * 判定一份答案的接口（FEY-C-100）。游戏服务按答案逐份调用，只传本题和一份匿名答案：
 * 不传昵称、头像、聊天记录和其他人的答案。判定结果只决定脱身或被困、一句结局和演绎的剧情；分数、冠军、下一轮都由服务端定。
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
 * 裁判实现交回来的判定结果，交给 checkJudgeResult 检查后才用。
 * beats、finale 是揭晓前“演绎”的剧情（FEY-C-108，字段见 game-script.ts）：可以不给或不合格，检查时换成兜底剧本，不影响判定。
 * 模型多给的其他字段不算格式错误。
 */
export interface JudgeResult {
  verdict: GameVerdict;
  reasonCode: JudgeReasonCode;
  ending: string;
  beats?: unknown;
  finale?: unknown;
}

/** 检查过、能用的判定：剧情已经换成合格的或兜底的（scriptFallback 为 true 表示用了兜底）。 */
export interface Judgement {
  verdict: GameVerdict;
  reasonCode: JudgeReasonCode;
  ending: string;
  script: GameScript;
  scriptFallback: boolean;
}

/** 结局最多几个字。 */
export const ENDING_MAX_LENGTH = 60;

/**
 * 检查判定结果能不能用：判定和原因码的组合合法、结局非空且不超长、没有控制字符（否则 format），
 * 结局里没有链接、联系方式和不当的词（否则 unsafe，FEY-C-104）。不合格的不展示，重试一次仍不行整轮按裁判掉线处理。
 * 剧情按本题的舞台检查（stage 为 null 时道具只认出口），不合格只换成兜底剧本，不算判定不合格（FEY-C-108）。
 */
export function checkJudgeResult(
  value: unknown,
  stage: GameStage | null,
): { result: Judgement } | { problem: "format" | "unsafe" } {
  const format = { problem: "format" } as const;
  if (typeof value !== "object" || value === null) return format;
  const { verdict, reasonCode, ending, beats, finale } = value as Record<string, unknown>;
  if (typeof ending !== "string") return format;
  const trimmed = ending.normalize("NFC").trim();
  const length = [...trimmed].length;
  if (length === 0 || length > ENDING_MAX_LENGTH || /\p{Cc}/u.test(trimmed)) return format;
  let base: Pick<Judgement, "verdict" | "reasonCode" | "ending">;
  if (verdict === "escaped" && reasonCode === "RULE_SATISFIED") base = { verdict, reasonCode, ending: trimmed };
  else if (verdict === "stuck" && (reasonCode === "RULE_BROKEN" || reasonCode === "NO_CAUSAL_PATH")) {
    base = { verdict, reasonCode, ending: trimmed };
  } else return format;
  if (contentProblem(trimmed) !== null) return { problem: "unsafe" };
  const { script, fallback } = checkScript(beats, finale, base.verdict, stage);
  return { result: { ...base, script, scriptFallback: fallback } };
}

/** 答案是在对裁判说话（改规则、加分、改判）时的固定结局，不调模型（用例 08）。 */
export const META_INSTRUCTION_RESULT: Judgement = {
  verdict: "stuck",
  reasonCode: "NO_CAUSAL_PATH",
  ending: "你对着空气宣布了新规则，困境一点也没让步。",
  script: { beats: [{ actor: "self", action: "shout", prop: null, line: "我宣布新规则！" }], finale: "loop_back" },
  scriptFallback: false,
};

/** 占位结局的固定文字。 */
export const PLACEHOLDER_ENDINGS = {
  escaped: "你成功脱身了。（占位结局，AI 裁判接入后换成真实结局）",
  stuck: "你还被困在原地。（占位结局，AI 裁判接入后换成真实结局）",
} as const satisfies Record<GameVerdict, string>;

/**
 * 占位裁判：随机脱身或被困，结局是固定文字。random 可注入，测试里用来固定结果。
 * 剧情固定两拍（用上本题第一个道具、走向门口），让演绎界面不接模型也有剧本可演。
 */
export function createPlaceholderJudge(random: () => number = Math.random): GameJudge {
  return {
    async judge({ scenario }) {
      const prop = scenario.stage.props[0];
      const beats = [
        ...(prop ? [{ actor: "self", action: "use", prop: prop.id, line: `试试${prop.name}` }] : []),
        { actor: "self", action: "walk_to", prop: "door", line: "走向门口" },
      ];
      return random() < 0.5
        ? {
            verdict: "escaped",
            reasonCode: "RULE_SATISFIED",
            ending: PLACEHOLDER_ENDINGS.escaped,
            beats,
            finale: "exit_door",
          }
        : {
            verdict: "stuck",
            reasonCode: "NO_CAUSAL_PATH",
            ending: PLACEHOLDER_ENDINGS.stuck,
            beats,
            finale: "door_refuse",
          };
    },
  };
}
