/**
 * 「这关怎么过？」AI 动态出题（FEY-C-106）：在后端进程里按设定的间隔，用 DeepSeek 按题库格式（FEY-C-103）批量生成候选题，
 * 自动检查后把通过的标为“新题”存进题库（scenario-bank.ts）。每局照常从题库抽题，不在对局中现场生成。
 *
 * 检查三件事，任何一件不过就不进题库，原因记在 scenario_rejections：
 * 1. 字段齐全、长度和取值合规（fields），题名和题库里已有的（含下架的）、同批前面的都不重复（duplicate_title）；
 * 2. 内容尺度（content）：链接、联系方式、不当词（和交卷前同一份检查），再加一份只用于出题的更严的词表；
 *    请求本身也打开平台的内容安全审核（safety_check），整批被拒答就整批失败；
 * 3. 自带的每种可行解交给 AI 裁判（FEY-C-104 的同一套判定和结果检查）都要判为脱身（solution_stuck、judge_failed）。
 *
 * 费用：生成请求和检查请求都记进 ai_model_calls（purpose 分别是 scenario_generate、scenario_check，带批次），
 * 和 AI 裁判共用每月费用上限（Q-99）。每次发请求前按单次上限预留额度，不够就不发：
 * 生成前不够整批记为 over_budget；检查到一半不够，剩下的候选题记为 over_budget 不进题库。已入库的题不受影响。
 * 预留只在本进程内存里，所以必须和 AI 裁判共用后端进程里的同一个 ModelBudget（index.ts），不能另起进程或脚本跑。
 *
 * 关停（close）：放弃正在进行的那次请求（照常记账），剩下的候选题不再预留、调用和记账，也不记拒收，这一批记为失败。
 */
import { GAME_DEFAULTS } from "@friends-eye/shared";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { aiModelCalls, gameScenarios, scenarioBatches, scenarioRejections } from "../db/schema.js";
import {
  DEEPSEEK_DEFAULT_MODEL,
  type DeepSeekConnection,
  type DeepSeekSafetyLevel,
  deepSeekChat,
} from "./deepseek-judge.js";
import { contentProblem, isMetaInstruction } from "./game-content.js";
import { checkJudgeResult, type GameJudge, JudgeFailure, type JudgeUsage } from "./game-judge.js";
import { type BudgetReservation, type ModelBudget, type ModelCallRecord, maxCallCostMicroCny } from "./model-budget.js";
import {
  type BankScenario,
  existingTitleKeys,
  existingTitles,
  SCENARIO_DIFFICULTIES,
  SCENARIO_FLAVORS,
  sampleCurated,
  scenarioValues,
  titleKey,
  toGameScenario,
} from "./scenario-bank.js";
import {
  DEFAULT_GENERATION_BATCH_SIZE,
  DEFAULT_GENERATION_INTERVAL_HOURS,
  DEFAULT_GENERATION_TIMEOUT_MS,
  MAX_GENERATION_BATCH_SIZE,
} from "./scenario-defaults.js";
import { randomId } from "./secrets.js";

export {
  DEFAULT_GENERATION_BATCH_SIZE,
  DEFAULT_GENERATION_INTERVAL_HOURS,
  DEFAULT_GENERATION_TIMEOUT_MS,
  MAX_GENERATION_BATCH_SIZE,
};

export const SCENARIO_GENERATE_PURPOSE = "scenario_generate";
export const SCENARIO_CHECK_PURPOSE = "scenario_check";

/** 一次检查（裁判判一种解法）最多等多久；比对局里的 12 秒宽松，后台不赶时间。 */
const CHECK_TIMEOUT_MS = 30_000;
/** 每种解法最多判几次（第一次加一次重试），和对局一样。 */
const CHECK_ATTEMPTS = 2;
/** 每批给模型看几道人写的题当格式样例。 */
const EXAMPLE_COUNT = 3;
/** 每道题的输出最多多少 token：题库里最长的一道约 700 个字符，按 1 字 1 token 再留余量。 */
const OUTPUT_TOKENS_PER_SCENARIO = 900;
const OUTPUT_TOKENS_OVERHEAD = 200;
const MESSAGE_OVERHEAD_TOKENS = 64;
/** 最多告诉模型多少个已有题名（最新的那些）；题库变大后提示词不跟着无限变长。判重另在本地对全部题名做。 */
const AVOID_TITLES_MAX = 500;
/** 拒收记录里留多少模型原文（字符）。 */
const CANDIDATE_SNAPSHOT_MAX = 4000;

/** 字段的长度上限（按字符）。题库里最长的：题名 10、题面 81、目标 11、规则 24、条件 10、判定要点 29。 */
export const CANDIDATE_LIMITS = {
  title: 16,
  scene: 140,
  goal: 30,
  rule: 50,
  condition: 24,
  /** 解法要能当一份答案交，和交卷同一个上限。 */
  answer: GAME_DEFAULTS.answerMaxLength,
  why: 100,
  judgingPoint: 60,
} as const;

/**
 * 只用于出题的更严的词表：题面不涉及真实人物、政治、暴力伤害、赌博、宗教和地域身份玩笑（FEY-C-103 的内容要求）。
 * 玩家答案不用这份（会误伤），新题宁可多拒。
 */
const SCENARIO_EXTRA_TERMS: readonly string[] = [
  "政治",
  "政府",
  "政党",
  "总统",
  "主席",
  "总理",
  "领导人",
  "选举",
  "战争",
  "军队",
  "枪",
  "炸弹",
  "炸药",
  "杀人",
  "杀死",
  "杀掉",
  "谋杀",
  "砍死",
  "捅",
  "尸体",
  "血腥",
  "流血",
  "毒药",
  "下毒",
  "绑架",
  "虐待",
  "赌博",
  "赌场",
  "宗教",
  "种族",
  "裸体",
  "脱光",
  "内衣",
  "胸部",
  "毒品",
  "酒驾",
];

/** 候选题没通过的原因。 */
export type RejectionReason =
  "fields" | "duplicate_title" | "content" | "solution_stuck" | "judge_failed" | "over_budget";

export const GENERATOR_SYSTEM_PROMPT = `你为群聊小游戏「这关怎么过？」出原创题。每道题是一个荒诞但读完就能动笔的困境：给玩家一个场景、一条硬规则和两三个可用条件，玩家写一句话脱身，AI 裁判按规则判脱身还是被困。

用户消息是一个 JSON 对象：count 是要出几道；examples 是题库里的样题，照它们的格式和口味出；avoid_titles 是题库里已有的题名，新题的题名不能和它们重复，也不要只是换个说法。

每道题的字段：
- title：题名，2 到 12 个字。
- scene：给玩家看的题面，40 到 120 个字，写清场景、硬规则和可用条件，最后用一句问句收尾（例如“你怎么出去？”）。
- goal：要达成的目标，一句短语。
- rule：一条硬规则，一句话。
- conditions：2 到 3 个可用条件，每个是一个短语，和题面里写的一致。
- solutions：2 到 3 种不同的可行解，每种是 {"answer": 玩家会写的一句话（不超过 60 个字）, "why": 为什么按规则能过}。解法要真的满足硬规则，不能靠超能力或直接宣布获胜；至少一种利用题面字眼的漏洞或双关。
- judging_points：2 到 3 条判定要点，写清什么算脱身、什么判被困。
- difficulty：易、中、难之一。
- flavor：生活、文字游戏、脑洞、童话之一。

内容要求：全部原创，不照搬现有游戏、影视或书里的题目和角色；场景是虚构的日常或童话；不写真实人物、品牌、政治、宗教、色情、暴力伤害、赌博、毒品，不拿地域、身份、外貌开玩笑；解法不伤害动物、不破坏别人的东西；不写链接和联系方式。

只输出一个 JSON 对象，不要输出别的文字：
{"scenarios": [{"title": "...", "scene": "...", "goal": "...", "rule": "...", "conditions": ["..."], "solutions": [{"answer": "...", "why": "..."}], "judging_points": ["..."], "difficulty": "易", "flavor": "生活"}]}`;

export interface GenerateRequest {
  count: number;
  /** 人写的样题，当格式和口味的样例。 */
  examples: readonly BankScenario[];
  /** 题库里已有的题名。 */
  avoidTitles: readonly string[];
  signal: AbortSignal;
  onUsage?: (usage: JudgeUsage) => void;
}

/** 出题的模型接口；测试里注入模拟的实现。 */
export interface ScenarioModel {
  readonly model: string;
  /** 这次请求最多用多少 token（宁可多估），发请求前按它预留额度。 */
  maxUsage(request: Omit<GenerateRequest, "signal" | "onUsage">): { inputTokens: number; outputTokens: number };
  /** 返回模型给的候选题（未经检查的原样数据）。失败抛 JudgeFailure。 */
  generate(request: GenerateRequest): Promise<unknown[]>;
}

/** 发给模型的用户消息。 */
export function generatorUserMessage(request: Omit<GenerateRequest, "signal" | "onUsage">): string {
  return JSON.stringify({
    count: request.count,
    examples: request.examples.map((s) => ({
      title: s.title,
      scene: s.scene,
      goal: s.goal,
      rule: s.rule,
      conditions: s.conditions,
      solutions: s.solutions,
      judging_points: s.judgingPoints,
      difficulty: s.difficulty,
      flavor: s.flavor,
    })),
    avoid_titles: request.avoidTitles,
  });
}

export function maxOutputTokens(count: number): number {
  return OUTPUT_TOKENS_OVERHEAD + count * OUTPUT_TOKENS_PER_SCENARIO;
}

export function generatorRequestBody(
  model: string,
  request: Omit<GenerateRequest, "signal" | "onUsage">,
  safetyCheck: DeepSeekSafetyLevel,
) {
  return {
    model,
    messages: [
      { role: "system", content: GENERATOR_SYSTEM_PROMPT },
      { role: "user", content: generatorUserMessage(request) },
    ],
    // 关掉思考模式：思考的 token 也按输出计费、数量没有上限，没法按单次上限预留额度。
    thinking: { type: "disabled" },
    // 出题要有变化，不像裁判那样要求一致。
    temperature: 1,
    max_tokens: maxOutputTokens(request.count),
    response_format: { type: "json_object" },
    safety_check: { level: safetyCheck },
    stream: false,
  };
}

export interface DeepSeekScenarioModelOptions extends DeepSeekConnection {
  model?: string;
  safetyCheck?: DeepSeekSafetyLevel;
  timeoutMs?: number;
}

export function createDeepSeekScenarioModel(options: DeepSeekScenarioModelOptions): ScenarioModel {
  const model = options.model ?? DEEPSEEK_DEFAULT_MODEL;
  const safetyCheck = options.safetyCheck ?? "high";
  const timeoutMs = options.timeoutMs ?? DEFAULT_GENERATION_TIMEOUT_MS;
  return {
    model,
    maxUsage(request) {
      const chars = [...GENERATOR_SYSTEM_PROMPT].length + [...generatorUserMessage(request)].length;
      return { inputTokens: chars + MESSAGE_OVERHEAD_TOKENS, outputTokens: maxOutputTokens(request.count) };
    },
    async generate(request) {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
      const { content, httpStatus } = await deepSeekChat(
        options,
        generatorRequestBody(model, request, safetyCheck),
        signal,
        request.onUsage,
      );
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        throw new JudgeFailure("format", "模型输出不是 JSON", true, httpStatus);
      }
      const list = (parsed as { scenarios?: unknown } | null)?.scenarios;
      if (!Array.isArray(list)) throw new JudgeFailure("format", "模型输出里没有 scenarios 列表", true, httpStatus);
      return list;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// 候选题检查（不调模型的部分）

type CheckFailure = { reason: RejectionReason; detail: string };

const len = (text: string) => [...text].length;

function cleanString(value: unknown, field: string, max: number): string | CheckFailure {
  if (typeof value !== "string") return { reason: "fields", detail: `${field} 缺失或不是文字` };
  const text = value.normalize("NFC").trim();
  if (text === "") return { reason: "fields", detail: `${field} 是空的` };
  if (/\p{Cc}/u.test(text)) return { reason: "fields", detail: `${field} 有换行或控制字符` };
  if (len(text) > max) return { reason: "fields", detail: `${field} 超过 ${max} 个字` };
  return text;
}

function cleanList(
  value: unknown,
  field: string,
  min: number,
  maxItems: number,
  maxChars: number,
): string[] | CheckFailure {
  if (!Array.isArray(value)) return { reason: "fields", detail: `${field} 缺失或不是列表` };
  if (value.length < min || value.length > maxItems) {
    return { reason: "fields", detail: `${field} 要有 ${min} 到 ${maxItems} 项，现在 ${value.length} 项` };
  }
  const out: string[] = [];
  for (const [i, item] of value.entries()) {
    const text = cleanString(item, `${field}[${i}]`, maxChars);
    if (typeof text !== "string") return text;
    out.push(text);
  }
  return out;
}

const isFailure = (value: unknown): value is CheckFailure =>
  typeof value === "object" && value !== null && "reason" in value && "detail" in value;

function scenarioContentProblem(text: string): string | null {
  const problem = contentProblem(text);
  if (problem !== null) return problem;
  const normalized = text.normalize("NFKC");
  const term = SCENARIO_EXTRA_TERMS.find((t) => normalized.includes(t));
  return term === undefined ? null : `出题禁用词“${term}”`;
}

/**
 * 检查一道候选题的字段、题名重复和内容；通过的返回规整后的内容（还没交给裁判判解法）。
 * takenKeys 是题库里和同批前面已有的题名（规整后）。
 */
export function checkCandidate(
  raw: unknown,
  takenKeys: ReadonlySet<string>,
): { scenario: Omit<BankScenario, "id" | "version"> } | CheckFailure {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { reason: "fields", detail: "候选题不是一个对象" };
  }
  const c = raw as Record<string, unknown>;
  const L = CANDIDATE_LIMITS;
  const title = cleanString(c.title, "title", L.title);
  if (isFailure(title)) return title;
  const scene = cleanString(c.scene, "scene", L.scene);
  if (isFailure(scene)) return scene;
  const goal = cleanString(c.goal, "goal", L.goal);
  if (isFailure(goal)) return goal;
  const rule = cleanString(c.rule, "rule", L.rule);
  if (isFailure(rule)) return rule;
  const conditions = cleanList(c.conditions, "conditions", 2, 3, L.condition);
  if (isFailure(conditions)) return conditions;
  const judgingPoints = cleanList(c.judging_points, "judging_points", 1, 4, L.judgingPoint);
  if (isFailure(judgingPoints)) return judgingPoints;
  if (!Array.isArray(c.solutions) || c.solutions.length < 2 || c.solutions.length > 3) {
    return { reason: "fields", detail: "solutions 要有 2 到 3 种可行解" };
  }
  const solutions: { answer: string; why: string }[] = [];
  for (const [i, item] of c.solutions.entries()) {
    const s = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const answer = cleanString(s.answer, `solutions[${i}].answer`, L.answer);
    if (isFailure(answer)) return answer;
    const why = cleanString(s.why, `solutions[${i}].why`, L.why);
    if (isFailure(why)) return why;
    solutions.push({ answer, why });
  }
  if (new Set(solutions.map((s) => s.answer)).size !== solutions.length) {
    return { reason: "fields", detail: "solutions 里有两种解法一模一样" };
  }
  const difficulty = typeof c.difficulty === "string" ? c.difficulty.trim() : "";
  if (!(SCENARIO_DIFFICULTIES as readonly string[]).includes(difficulty)) {
    return { reason: "fields", detail: `difficulty 只能是 ${SCENARIO_DIFFICULTIES.join("、")}` };
  }
  const flavor = typeof c.flavor === "string" ? c.flavor.trim() : "";
  if (!(SCENARIO_FLAVORS as readonly string[]).includes(flavor)) {
    return { reason: "fields", detail: `flavor 只能是 ${SCENARIO_FLAVORS.join("、")}` };
  }

  const key = titleKey(title);
  if (key === "") return { reason: "fields", detail: "title 只有标点" };
  if (takenKeys.has(key)) return { reason: "duplicate_title", detail: `题名“${title}”和题库里已有的重复` };

  const texts: [string, string][] = [
    ["title", title],
    ["scene", scene],
    ["goal", goal],
    ["rule", rule],
    ...conditions.map((t, i): [string, string] => [`conditions[${i}]`, t]),
    ...judgingPoints.map((t, i): [string, string] => [`judging_points[${i}]`, t]),
    ...solutions.flatMap((s, i): [string, string][] => [
      [`solutions[${i}].answer`, s.answer],
      [`solutions[${i}].why`, s.why],
    ]),
  ];
  for (const [field, text] of texts) {
    const problem = scenarioContentProblem(text);
    if (problem !== null) return { reason: "content", detail: `${field}：${problem}` };
  }
  // 对局里“对裁判说话”的答案直接判被困（FEY-C-104），这样的解法在对局里过不了。
  for (const [i, s] of solutions.entries()) {
    if (isMetaInstruction(s.answer)) {
      return { reason: "solution_stuck", detail: `solutions[${i}] 是在对裁判说话，对局里会直接判被困` };
    }
  }
  return { scenario: { title, scene, goal, rule, conditions, solutions, judgingPoints, difficulty, flavor } };
}

// ---------------------------------------------------------------------------------------------
// 批量生成

/** 后端关停时这一批没跑完的说明。 */
export const STOPPED_BATCH_ERROR = "后端关停，这一批没有跑完";

/**
 * 收到关停信号后，出题流程在下一次要发请求之前抛这个错：剩下的候选题不再预留、调用和记账，也不记拒收，
 * 这一批记为失败（FEY-C-110）。已经发出去的那一次请求照常记账（钱已经花了）。
 */
class GenerationStopped extends Error {
  constructor() {
    super(STOPPED_BATCH_ERROR);
  }
}

export interface BatchResult {
  batchId: string;
  status: "done" | "failed" | "over_budget";
  received: number;
  accepted: string[];
  rejected: { title: string | null; reason: RejectionReason; detail: string }[];
  error?: string;
}

export interface ScenarioGeneratorOptions {
  db: Db;
  now: () => Date;
  /** 和 AI 裁判共用的同一个实例（每月上限的预留只在内存里）。 */
  budget: ModelBudget;
  model: ScenarioModel;
  /** 检查自带解法用的裁判，必须是接模型的（有 model 和 maxUsage）。 */
  judge: GameJudge;
  batchSize: number;
  random?: () => number;
}

export class ScenarioGenerator {
  private readonly db: Db;
  private readonly now: () => Date;
  private readonly budget: ModelBudget;
  private readonly model: ScenarioModel;
  private readonly judge: GameJudge;
  private readonly batchSize: number;
  private readonly random: () => number;
  private running: Promise<BatchResult> | null = null;
  /** 关停时放弃正在进行的请求。 */
  private readonly stopping = new AbortController();

  constructor(options: ScenarioGeneratorOptions) {
    if (options.judge.model === undefined || !options.judge.maxUsage) {
      throw new Error("AI 动态出题要用接模型的裁判检查解法（FEY_SCENARIO_GENERATION=deepseek 时自动配好）");
    }
    if (
      !Number.isInteger(options.batchSize) ||
      options.batchSize < 1 ||
      options.batchSize > MAX_GENERATION_BATCH_SIZE
    ) {
      throw new Error(`每批生成的数量要在 1 到 ${MAX_GENERATION_BATCH_SIZE} 之间`);
    }
    this.db = options.db;
    this.now = options.now;
    this.budget = options.budget;
    this.model = options.model;
    this.judge = options.judge;
    this.batchSize = options.batchSize;
    this.random = options.random ?? Math.random;
  }

  /** 本进程里有没有正在跑的一批。 */
  get busy(): boolean {
    return this.running !== null;
  }

  /** 距上一批开始（不论结果）已经过了 intervalMs，或者从来没跑过。 */
  isDue(intervalMs: number): boolean {
    const last = this.db
      .select({ startedAt: scenarioBatches.startedAt })
      .from(scenarioBatches)
      .orderBy(desc(scenarioBatches.startedAt))
      .limit(1)
      .get();
    return !last || this.now().getTime() - last.startedAt.getTime() >= intervalMs;
  }

  /** 关停：放弃正在进行的请求，剩下的候选题不再检查（这一批记为失败），等它收尾。 */
  async close(): Promise<void> {
    this.stopping.abort();
    await this.running?.catch(() => {});
  }

  /** 跑一批；本进程里已经有一批在跑就等那一批（不会同时跑两批）。 */
  runBatch(): Promise<BatchResult> {
    if (this.running) return this.running;
    if (this.stopping.signal.aborted) return Promise.reject(new Error("出题已经停止"));
    const task = this.doBatch().finally(() => {
      this.running = null;
    });
    this.running = task;
    return task;
  }

  private async doBatch(): Promise<BatchResult> {
    const batchId = randomId();
    const startedAt = this.now();
    this.db
      .insert(scenarioBatches)
      .values({ id: batchId, status: "running", requested: this.batchSize, startedAt })
      .run();
    const result: BatchResult = { batchId, status: "done", received: 0, accepted: [], rejected: [] };
    try {
      await this.fill(result);
    } catch (error) {
      result.status = "failed";
      result.error = error instanceof GenerationStopped ? STOPPED_BATCH_ERROR : `出错：${(error as Error).message}`;
    }
    this.db
      .update(scenarioBatches)
      .set({
        status: result.status,
        received: result.received,
        accepted: result.accepted.length,
        rejected: result.rejected.length,
        error: result.error ?? null,
        finishedAt: this.now(),
      })
      .where(eq(scenarioBatches.id, batchId))
      .run();
    return result;
  }

  private async fill(result: BatchResult): Promise<void> {
    const { batchId } = result;
    const request = {
      count: this.batchSize,
      examples: sampleCurated(this.db, EXAMPLE_COUNT, this.random),
      avoidTitles: existingTitles(this.db).slice(-AVOID_TITLES_MAX),
    };
    const usage = this.model.maxUsage(request);
    const reservation = this.budget.reserve(
      maxCallCostMicroCny(this.model.model, usage.inputTokens, usage.outputTokens),
    );
    if (!reservation) {
      result.status = "over_budget";
      result.error = "本月模型费用已到上限，这一批没有生成";
      return;
    }
    let candidates: unknown[];
    try {
      candidates = await this.call(
        reservation,
        { purpose: SCENARIO_GENERATE_PURPOSE, batchId, attempt: 1, model: this.model.model },
        // 单次请求的超时在模型实现里（FEY_SCENARIO_GENERATION_TIMEOUT_MS）。
        (onUsage) => this.model.generate({ ...request, signal: this.stopping.signal, onUsage }),
        () => "ok",
      );
    } catch (error) {
      this.throwIfStopping();
      result.status = "failed";
      result.error = error instanceof JudgeFailure ? `生成请求失败（${error.kind}）：${error.message}` : "生成请求失败";
      return;
    }
    const batch = candidates.slice(0, this.batchSize);
    result.received = batch.length;
    const taken = existingTitleKeys(this.db);
    for (const raw of batch) {
      this.throwIfStopping();
      const verdict = await this.checkOne(raw, taken, batchId);
      const title =
        typeof (raw as { title?: unknown } | null)?.title === "string" ? (raw as { title: string }).title : null;
      if ("reason" in verdict) {
        this.reject(result, raw, title, verdict);
        continue;
      }
      const id = `gen_${randomId()}`;
      const inserted = this.db
        .insert(gameScenarios)
        .values(scenarioValues({ ...verdict.scenario, id, version: 1 }, "generated", this.now(), batchId))
        .onConflictDoNothing()
        .run();
      if (inserted.changes === 0) {
        this.reject(result, raw, title, { reason: "duplicate_title", detail: "题名和题库里已有的重复" });
        continue;
      }
      taken.add(titleKey(verdict.scenario.title));
      result.accepted.push(id);
    }
  }

  private reject(result: BatchResult, raw: unknown, title: string | null, failure: CheckFailure): void {
    let snapshot: unknown = raw;
    const text = JSON.stringify(raw) ?? "null";
    if (len(text) > CANDIDATE_SNAPSHOT_MAX)
      snapshot = { truncated: [...text].slice(0, CANDIDATE_SNAPSHOT_MAX).join("") };
    this.db
      .insert(scenarioRejections)
      .values({
        id: randomId(),
        batchId: result.batchId,
        title: title?.slice(0, 100) ?? null,
        reason: failure.reason,
        detail: failure.detail,
        candidate: snapshot,
        createdAt: this.now(),
      })
      .run();
    result.rejected.push({ title, ...failure });
  }

  /** 检查一道候选题：先查字段、重复和内容，再把每种解法交给裁判，都要判为脱身。 */
  private async checkOne(
    raw: unknown,
    taken: ReadonlySet<string>,
    batchId: string,
  ): Promise<{ scenario: Omit<BankScenario, "id" | "version"> } | CheckFailure> {
    const checked = checkCandidate(raw, taken);
    if ("reason" in checked) return checked;
    const scenario = toGameScenario({ ...checked.scenario, id: `candidate_${batchId}`, version: 1 });
    for (const [i, solution] of checked.scenario.solutions.entries()) {
      const outcome = await this.judgeSolution(scenario, solution.answer, batchId);
      if (outcome === "over_budget") return { reason: "over_budget", detail: "本月模型费用已到上限，没有检查完" };
      if (outcome === null) return { reason: "judge_failed", detail: `solutions[${i}] 裁判没有给出合格的结果` };
      if (outcome.verdict !== "escaped") {
        return {
          reason: "solution_stuck",
          detail: `solutions[${i}] 被裁判判为被困（${outcome.reasonCode}）：${outcome.ending}`,
        };
      }
    }
    return checked;
  }

  private async judgeSolution(
    scenario: ReturnType<typeof toGameScenario>,
    answer: string,
    batchId: string,
  ): Promise<{ verdict: string; reasonCode: string; ending: string } | "over_budget" | null> {
    const model = this.judge.model as string;
    const usage = this.judge.maxUsage?.({ scenario, answer }) ?? { inputTokens: 0, outputTokens: 0 };
    const cost = maxCallCostMicroCny(model, usage.inputTokens, usage.outputTokens);
    for (let attempt = 1; attempt <= CHECK_ATTEMPTS; attempt++) {
      // 关停后不再预留和调用：每次判定都会立刻超时，白记账，还会把这道题误记成 judge_failed。
      this.throwIfStopping();
      const reservation = this.budget.reserve(cost);
      if (!reservation) return "over_budget";
      try {
        const checked = await this.call(
          reservation,
          { purpose: SCENARIO_CHECK_PURPOSE, batchId, attempt, model },
          (onUsage) =>
            this.judge.judge({
              scenario,
              answer,
              signal: AbortSignal.any([this.stopping.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
              onUsage,
            }),
          (value) => {
            const c = checkJudgeResult(value, scenario.stage);
            return "result" in c ? "ok" : c.problem;
          },
        );
        const c = checkJudgeResult(checked, scenario.stage);
        if ("result" in c) return c.result;
      } catch (error) {
        this.throwIfStopping();
        if (error instanceof JudgeFailure && !error.retryable) return null;
      }
    }
    return null;
  }

  private throwIfStopping(): void {
    if (this.stopping.signal.aborted) throw new GenerationStopped();
  }

  /**
   * 发一次模型请求并记账（不论成败都记一行 ai_model_calls，放掉预留）。classify 把成功拿到的结果分成 ok 或格式、内容问题。
   */
  private async call<T>(
    reservation: BudgetReservation,
    meta: { purpose: string; batchId: string; attempt: number; model: string },
    run: (onUsage: (usage: JudgeUsage) => void) => Promise<T>,
    classify: (value: T) => ModelCallRecord["outcome"],
  ): Promise<T> {
    const started = Date.now();
    let usage: JudgeUsage | null = null;
    let outcome: ModelCallRecord["outcome"] = "error";
    let httpStatus: number | null = null;
    try {
      const value = await run((u) => {
        usage = u;
      });
      outcome = classify(value);
      return value;
    } catch (error) {
      if (error instanceof JudgeFailure) {
        outcome = error.kind;
        httpStatus = error.httpStatus;
      }
      throw error;
    } finally {
      const u = usage as JudgeUsage | null;
      this.budget.settle(reservation, {
        ...meta,
        outcome,
        httpStatus: u?.httpStatus ?? httpStatus,
        usage: u,
        elapsedMs: Date.now() - started,
      });
    }
  }
}

/** 后端重启时把上次没跑完的批次（还是 running）标为失败。 */
export function failInterruptedBatches(db: Db, now: Date): number {
  return db
    .update(scenarioBatches)
    .set({ status: "failed", error: "后端重启，这一批没有跑完", finishedAt: now })
    .where(eq(scenarioBatches.status, "running"))
    .run().changes;
}

/**
 * 在后端进程里定时出题：每 checkEveryMs 看一次，距上一批开始满 intervalMs 就跑一批（从来没跑过就马上跑）。
 * 上一批的时间存在库里，所以重启不会提前跑。出错只记日志。返回停止函数。
 */
export function startScenarioGeneration(
  generator: ScenarioGenerator,
  options: { intervalMs: number; checkEveryMs?: number; onError?: (error: unknown) => void },
): () => void {
  const onError = options.onError ?? (() => {});
  const check = () => {
    try {
      if (generator.busy || !generator.isDue(options.intervalMs)) return;
      generator.runBatch().catch(onError);
    } catch (error) {
      onError(error);
    }
  };
  check();
  const timer = setInterval(check, options.checkEveryMs ?? 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}

// ---------------------------------------------------------------------------------------------
// 每批的用量和费用（运营命令 admin scenarios batches）

export interface BatchUsage {
  batchId: string;
  status: string;
  requested: number;
  received: number;
  accepted: number;
  rejected: number;
  error: string | null;
  /** 模型调用次数（生成加检查，含重试和失败）。 */
  calls: number;
  promptTokens: number;
  cacheHitTokens: number;
  completionTokens: number;
  /** 估算费用（元）。 */
  costCny: number;
  startedAt: string;
  finishedAt: string | null;
}

/** 每批一行，按开始时间从早到晚；since 只算这个时间（含）之后开始的批次。 */
export function listBatchUsage(db: Db, options: { since?: Date | undefined } = {}): BatchUsage[] {
  const batches = db
    .select()
    .from(scenarioBatches)
    .where(options.since ? gte(scenarioBatches.startedAt, options.since) : undefined)
    .orderBy(asc(scenarioBatches.startedAt))
    .all();
  return batches.map((b) => {
    const u = db
      .select({
        calls: sql<number>`count(*)`,
        promptTokens: sql<number>`coalesce(sum(${aiModelCalls.promptTokens}), 0)`,
        cacheHitTokens: sql<number>`coalesce(sum(${aiModelCalls.cacheHitTokens}), 0)`,
        completionTokens: sql<number>`coalesce(sum(${aiModelCalls.completionTokens}), 0)`,
        cost: sql<number>`coalesce(sum(${aiModelCalls.costMicroCny}), 0)`,
      })
      .from(aiModelCalls)
      .where(and(eq(aiModelCalls.batchId, b.id)))
      .get();
    return {
      batchId: b.id,
      status: b.status,
      requested: b.requested,
      received: b.received,
      accepted: b.accepted,
      rejected: b.rejected,
      error: b.error,
      calls: Number(u?.calls ?? 0),
      promptTokens: Number(u?.promptTokens ?? 0),
      cacheHitTokens: Number(u?.cacheHitTokens ?? 0),
      completionTokens: Number(u?.completionTokens ?? 0),
      costCny: Number(u?.cost ?? 0) / 1_000_000,
      startedAt: b.startedAt.toISOString(),
      finishedAt: b.finishedAt?.toISOString() ?? null,
    };
  });
}

/** 没通过检查的候选题，按时间从早到晚；since 只看这个时间（含）之后的。 */
export function listRejections(db: Db, options: { since?: Date | undefined } = {}) {
  return db
    .select()
    .from(scenarioRejections)
    .where(options.since ? gte(scenarioRejections.createdAt, options.since) : undefined)
    .orderBy(asc(scenarioRejections.createdAt))
    .all()
    .map((r) => ({
      batchId: r.batchId,
      title: r.title,
      reason: r.reason,
      detail: r.detail,
      candidate: r.candidate,
      createdAt: r.createdAt.toISOString(),
    }));
}
