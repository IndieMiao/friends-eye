import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import {
  ACCOUNT_DEFAULTS,
  CHAT_DEFAULTS,
  type CodewordEditors,
  FRIEND_DEFAULTS,
  type PullInviters,
  REACTION_DEFAULTS,
} from "@friends-eye/shared";
import {
  DEEPSEEK_DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEEPSEEK_DEFAULT_BASE_URL,
  DEEPSEEK_DEFAULT_MODEL,
  type DeepSeekSafetyLevel,
} from "./domain/deepseek-judge.js";
import { DEFAULT_MONTHLY_BUDGET_CNY, hasModelPrice } from "./domain/model-budget.js";
import {
  DEFAULT_GENERATION_BATCH_SIZE,
  DEFAULT_GENERATION_INTERVAL_HOURS,
  DEFAULT_GENERATION_TIMEOUT_MS,
  DEFAULT_SCENARIO_REPORT_THRESHOLD,
  MAX_GENERATION_BATCH_SIZE,
} from "./domain/scenario-defaults.js";

export interface AccountSettings {
  inviteMaxUses: number;
  inviteTtlDays: number;
  inviteMaxUsesLimit: number;
  inviteTtlDaysLimit: number;
  inviteCodeMaxAttempts: number;
  sessionTtlDays: number;
  transferCodeTtlMinutes: number;
  /** 密码至少几个字符（FEY-C-59）。 */
  passwordMinLength: number;
  /** 密码 scrypt 哈希的成本 log2 N（10–20）；调高只影响之后设的密码。 */
  passwordScryptLogN: number;
  /** 会话 Cookie 带不带 Secure；只有本机用局域网 IP 走 http 调试时才关。 */
  cookieSecure: boolean;
  /** 建群要不要建群码；测试阶段可关掉，谁都能直接建群（FEY-C-52）。进群的邀请链接和内测码不受影响。 */
  groupCodeRequired: boolean;
  /** 同一 IP 在一个窗口内最多能试多少次码（内测码、建群码、恢复码、转移码、邮箱登录和改密码合计）。 */
  codeAttemptsPerWindow: number;
  codeAttemptWindowMinutes: number;
  /** 通讯录邀请一次最多生成几份，每份的可用次数和有效天数（FEY-C-31）。 */
  contactInviteBatchLimit: number;
  contactInviteMaxUses: number;
  contactInviteTtlDays: number;
  /** 拉人进群的邀请有效天数。 */
  pullInviteTtlDays: number;
  /** 被拒绝后，同一个群多少天内不再把邀请送给这个人。 */
  pullDeclineCooldownDays: number;
  /** 谁能拉人进群。 */
  pullInviters: PullInviters;
  /** 重置密码的邮箱验证码有效分钟数（FEY-C-121）。 */
  passwordResetCodeTtlMinutes: number;
  /** 同一个验证码最多输错几次，到了就作废，要重新发。 */
  passwordResetCodeMaxAttempts: number;
  /** 同一 IP 在一个发码窗口内最多发几次验证码。 */
  passwordResetSendsPerIp: number;
  /** 同一个邮箱在一个发码窗口内最多发几次验证码（注册没注册都一样算）。 */
  passwordResetSendsPerEmail: number;
  passwordResetSendWindowMinutes: number;
}

/** 照片上传和处理的上限。 */
export interface PhotoSettings {
  maxBytes: number;
  maxPixels: number;
  longEdge: number;
  thumbLongEdge: number;
}

/** 表情回应和本群暗号的上限。 */
export interface ReactionSettings {
  codewordLimit: number;
  codewordEditors: CodewordEditors;
  reactionsPerUserPerTarget: number;
  /** 超级回应限不限每天的次数；false 时不限，superReactionsPerDay 不起作用。 */
  superReactionsLimited: boolean;
  /** 限次数时每人每天能发几次超级回应。 */
  superReactionsPerDay: number;
  /** 超级回应次数按这个时区的 0 点恢复（IANA 时区名）。 */
  superReactionTimeZone: string;
  /** 每人在服务器上最多留几条“看过的超级回应”（FEY-C-37）。 */
  superSeenPerUser: number;
  /** “看过的超级回应”留多少天。 */
  superSeenDays: number;
  /** 新人长按提示在每个群最多显示几次。 */
  longPressHintLimit: number;
}

/**
 * 信任哪些反向代理转来的 X-Forwarded-For：false 不信任（直接对外时），列表是代理的地址或网段（CIDR）。
 * 只有信任了，按 IP 限次数才认得出真实的客户端。不支持按跳数信任：Fastify 对跳数一律不信任（无法核对直连的对端）。
 */
export type TrustProxy = false | string[];

/**
 * 群活动「这关怎么过？」用哪个裁判（FEY-C-104）。默认 placeholder：占位结局，不调模型、不花钱。
 * 设成 deepseek 才接 DeepSeek，这时钥匙必须在服务器的环境变量里（不进仓库）。
 */
export type GameJudgeConfig = { kind: "placeholder" } | ({ kind: "deepseek" } & DeepSeekConfig);

/** 连 DeepSeek 的设置（AI 裁判和 AI 动态出题共用同一把钥匙和同一个模型）。 */
export interface DeepSeekConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  safetyCheck: DeepSeekSafetyLevel;
  /** AI 裁判单次请求最多等多久。 */
  attemptTimeoutMs: number;
}

/**
 * AI 动态出题（FEY-C-106）。默认 off：不生成，题库只有人写的题和以前生成的新题。
 * 设成 deepseek 才在后端进程里定时生成，钥匙和 AI 裁判共用；生成和检查的费用计入同一个每月上限。
 */
export type ScenarioGenerationConfig =
  | { kind: "off" }
  | {
      kind: "deepseek";
      deepseek: DeepSeekConfig;
      /** 每隔多少小时生成一批。 */
      intervalHours: number;
      /** 每批生成几道候选题。 */
      batchSize: number;
      /** 一次生成请求最多等多久。 */
      timeoutMs: number;
    };

/**
 * 发信（FEY-C-121，目前只用来发重置密码的验证码）。默认 off：没配 FEY_SMTP_HOST 时不发信，
 * 用邮箱验证码重置密码的功能关着，前端不显示入口。
 * security：tls 一连上就走 TLS（一般是 465 端口），starttls 先明文连上再升级、升级不了就不发（一般是 587），
 * none 不加密，只许连本机（本机调试用的假 SMTP）。
 */
export type MailConfig =
  | { kind: "off" }
  | {
      kind: "smtp";
      host: string;
      port: number;
      security: SmtpSecurity;
      /** 登录 SMTP 的账号和授权码；不需要登录的中继两个都不设。 */
      auth: { user: string; password: string } | null;
      /** 发件地址（FEY_SMTP_FROM）和收件人看到的发件人名字（FEY_SMTP_FROM_NAME）。 */
      from: { address: string; name: string };
      /** 连接、握手和每一步最多等多久。 */
      timeoutMs: number;
    };

export type SmtpSecurity = "tls" | "starttls" | "none";

export interface ServerConfig {
  host: string;
  port: number;
  databasePath: string;
  /** 照片文件的存放目录（相对后端的工作目录）。 */
  photoDir: string;
  /** 手机端构建产物的目录；不设时用打包里的 public/（有的话）。 */
  staticDir: string | undefined;
  trustProxy: TrustProxy;
  account: AccountSettings;
  photos: PhotoSettings;
  reactions: ReactionSettings;
  gameJudge: GameJudgeConfig;
  scenarioGeneration: ScenarioGenerationConfig;
  /** 新题被几个不同的人举报就下架（FEY-C-106）。 */
  scenarioReportThreshold: number;
  mail: MailConfig;
  /** 外部大模型每月最多花多少元（北京时间按月算，FEY-C-104 按 Q-99）。到上限就停用 AI 裁判和 AI 动态出题，两者都计入。 */
  modelMonthlyBudgetCny: number;
}

/** 默认只监听本机回环地址；要让局域网里的手机访问时再显式设置 HOST。 */
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 3000;
/** 相对后端的工作目录；data/ 已写进 .gitignore。 */
export const DEFAULT_DATABASE_PATH = "data/friends-eye.db";
/** 照片目录和数据库在同一个 data/ 下，不进仓库。 */
export const DEFAULT_PHOTO_DIR = "data/photos";

export const DEFAULT_PHOTO_SETTINGS: PhotoSettings = {
  maxBytes: CHAT_DEFAULTS.photoMaxBytes,
  maxPixels: CHAT_DEFAULTS.photoMaxPixels,
  longEdge: CHAT_DEFAULTS.photoLongEdge,
  thumbLongEdge: CHAT_DEFAULTS.thumbLongEdge,
};

export const DEFAULT_REACTION_SETTINGS: ReactionSettings = {
  codewordLimit: REACTION_DEFAULTS.codewordLimit,
  codewordEditors: REACTION_DEFAULTS.codewordEditors,
  reactionsPerUserPerTarget: REACTION_DEFAULTS.reactionsPerUserPerTarget,
  superReactionsLimited: REACTION_DEFAULTS.superReactionsLimited,
  superReactionsPerDay: REACTION_DEFAULTS.superReactionsPerDay,
  superReactionTimeZone: REACTION_DEFAULTS.superReactionTimeZone,
  superSeenPerUser: REACTION_DEFAULTS.superSeenPerUser,
  superSeenDays: REACTION_DEFAULTS.superSeenDays,
  longPressHintLimit: REACTION_DEFAULTS.longPressHintLimit,
};

export const DEFAULT_ACCOUNT_SETTINGS: AccountSettings = {
  inviteMaxUses: ACCOUNT_DEFAULTS.inviteMaxUses,
  inviteTtlDays: ACCOUNT_DEFAULTS.inviteTtlDays,
  inviteMaxUsesLimit: ACCOUNT_DEFAULTS.inviteMaxUsesLimit,
  inviteTtlDaysLimit: ACCOUNT_DEFAULTS.inviteTtlDaysLimit,
  inviteCodeMaxAttempts: ACCOUNT_DEFAULTS.inviteCodeMaxAttempts,
  sessionTtlDays: ACCOUNT_DEFAULTS.sessionTtlDays,
  transferCodeTtlMinutes: ACCOUNT_DEFAULTS.transferCodeTtlMinutes,
  passwordMinLength: ACCOUNT_DEFAULTS.passwordMinLength,
  passwordScryptLogN: 15,
  cookieSecure: true,
  groupCodeRequired: true,
  codeAttemptsPerWindow: 30,
  codeAttemptWindowMinutes: 10,
  contactInviteBatchLimit: FRIEND_DEFAULTS.contactInviteBatchLimit,
  contactInviteMaxUses: FRIEND_DEFAULTS.contactInviteMaxUses,
  contactInviteTtlDays: FRIEND_DEFAULTS.contactInviteTtlDays,
  pullInviteTtlDays: FRIEND_DEFAULTS.pullInviteTtlDays,
  pullDeclineCooldownDays: FRIEND_DEFAULTS.pullDeclineCooldownDays,
  pullInviters: FRIEND_DEFAULTS.pullInviters,
  passwordResetCodeTtlMinutes: ACCOUNT_DEFAULTS.passwordResetCodeTtlMinutes,
  passwordResetCodeMaxAttempts: 5,
  passwordResetSendsPerIp: 10,
  passwordResetSendsPerEmail: 3,
  passwordResetSendWindowMinutes: 60,
};

/** 环境变量名和对应的整数配置项。 */
const ACCOUNT_INT_ENV: ReadonlyArray<
  [string, Exclude<keyof AccountSettings, "cookieSecure" | "groupCodeRequired" | "pullInviters">]
> = [
  ["FEY_INVITE_MAX_USES", "inviteMaxUses"],
  ["FEY_INVITE_TTL_DAYS", "inviteTtlDays"],
  ["FEY_INVITE_MAX_USES_LIMIT", "inviteMaxUsesLimit"],
  ["FEY_INVITE_TTL_DAYS_LIMIT", "inviteTtlDaysLimit"],
  ["FEY_INVITE_CODE_MAX_ATTEMPTS", "inviteCodeMaxAttempts"],
  ["FEY_SESSION_TTL_DAYS", "sessionTtlDays"],
  ["FEY_TRANSFER_CODE_TTL_MINUTES", "transferCodeTtlMinutes"],
  ["FEY_PASSWORD_MIN_LENGTH", "passwordMinLength"],
  ["FEY_PASSWORD_SCRYPT_LOG_N", "passwordScryptLogN"],
  ["FEY_CODE_ATTEMPTS_PER_WINDOW", "codeAttemptsPerWindow"],
  ["FEY_CODE_ATTEMPT_WINDOW_MINUTES", "codeAttemptWindowMinutes"],
  ["FEY_CONTACT_INVITE_BATCH_LIMIT", "contactInviteBatchLimit"],
  ["FEY_CONTACT_INVITE_MAX_USES", "contactInviteMaxUses"],
  ["FEY_CONTACT_INVITE_TTL_DAYS", "contactInviteTtlDays"],
  ["FEY_PULL_INVITE_TTL_DAYS", "pullInviteTtlDays"],
  ["FEY_PULL_DECLINE_COOLDOWN_DAYS", "pullDeclineCooldownDays"],
  ["FEY_PASSWORD_RESET_CODE_TTL_MINUTES", "passwordResetCodeTtlMinutes"],
  ["FEY_PASSWORD_RESET_CODE_MAX_ATTEMPTS", "passwordResetCodeMaxAttempts"],
  ["FEY_PASSWORD_RESET_SENDS_PER_IP", "passwordResetSendsPerIp"],
  ["FEY_PASSWORD_RESET_SENDS_PER_EMAIL", "passwordResetSendsPerEmail"],
  ["FEY_PASSWORD_RESET_SEND_WINDOW_MINUTES", "passwordResetSendWindowMinutes"],
];

function readPositiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} 必须是正整数，当前是 ${raw}`);
  return value;
}

function readBoolean(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (raw !== "true" && raw !== "false") throw new Error(`${name} 只能是 true 或 false，当前是 ${raw}`);
  return raw === "true";
}

export function readAccountSettings(env: NodeJS.ProcessEnv = process.env): AccountSettings {
  const settings: AccountSettings = { ...DEFAULT_ACCOUNT_SETTINGS };
  for (const [name, key] of ACCOUNT_INT_ENV) settings[key] = readPositiveInt(env, name, settings[key]);
  if (settings.inviteMaxUses > settings.inviteMaxUsesLimit) {
    throw new Error("FEY_INVITE_MAX_USES 不能大于 FEY_INVITE_MAX_USES_LIMIT");
  }
  if (settings.inviteTtlDays > settings.inviteTtlDaysLimit) {
    throw new Error("FEY_INVITE_TTL_DAYS 不能大于 FEY_INVITE_TTL_DAYS_LIMIT");
  }
  if (settings.passwordScryptLogN < 10 || settings.passwordScryptLogN > 20) {
    throw new Error("FEY_PASSWORD_SCRYPT_LOG_N 要在 10 到 20 之间");
  }
  settings.cookieSecure = readBoolean(env, "FEY_COOKIE_SECURE", settings.cookieSecure);
  settings.groupCodeRequired = readBoolean(env, "FEY_GROUP_CODE_REQUIRED", settings.groupCodeRequired);
  const pullInviters = env.FEY_PULL_INVITERS;
  if (pullInviters !== undefined && pullInviters !== "") {
    if (pullInviters !== "member" && pullInviters !== "creator")
      throw new Error(`FEY_PULL_INVITERS 只能是 member 或 creator，当前是 ${pullInviters}`);
    settings.pullInviters = pullInviters;
  }
  return settings;
}

export function readPhotoSettings(env: NodeJS.ProcessEnv = process.env): PhotoSettings {
  return {
    ...DEFAULT_PHOTO_SETTINGS,
    maxBytes: readPositiveInt(env, "FEY_PHOTO_MAX_BYTES", DEFAULT_PHOTO_SETTINGS.maxBytes),
  };
}

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

export function readReactionSettings(env: NodeJS.ProcessEnv = process.env): ReactionSettings {
  const settings: ReactionSettings = {
    ...DEFAULT_REACTION_SETTINGS,
    codewordLimit: readPositiveInt(env, "FEY_CODEWORD_LIMIT", DEFAULT_REACTION_SETTINGS.codewordLimit),
    reactionsPerUserPerTarget: readPositiveInt(
      env,
      "FEY_REACTIONS_PER_USER_PER_TARGET",
      DEFAULT_REACTION_SETTINGS.reactionsPerUserPerTarget,
    ),
    superReactionsLimited: readBoolean(
      env,
      "FEY_SUPER_REACTIONS_LIMITED",
      DEFAULT_REACTION_SETTINGS.superReactionsLimited,
    ),
    superReactionsPerDay: readPositiveInt(
      env,
      "FEY_SUPER_REACTIONS_PER_DAY",
      DEFAULT_REACTION_SETTINGS.superReactionsPerDay,
    ),
    superSeenPerUser: readPositiveInt(env, "FEY_SUPER_SEEN_PER_USER", DEFAULT_REACTION_SETTINGS.superSeenPerUser),
    superSeenDays: readPositiveInt(env, "FEY_SUPER_SEEN_DAYS", DEFAULT_REACTION_SETTINGS.superSeenDays),
    longPressHintLimit: readPositiveInt(env, "FEY_LONG_PRESS_HINT_LIMIT", DEFAULT_REACTION_SETTINGS.longPressHintLimit),
  };
  const editors = env.FEY_CODEWORD_EDITORS;
  if (editors !== undefined && editors !== "") {
    if (editors !== "member" && editors !== "creator")
      throw new Error(`FEY_CODEWORD_EDITORS 只能是 member 或 creator，当前是 ${editors}`);
    settings.codewordEditors = editors;
  }
  const timeZone = env.FEY_SUPER_REACTION_TIME_ZONE;
  if (timeZone !== undefined && timeZone !== "") {
    if (!isTimeZone(timeZone)) throw new Error(`FEY_SUPER_REACTION_TIME_ZONE 不是有效的时区名，当前是 ${timeZone}`);
    settings.superReactionTimeZone = timeZone;
  }
  return settings;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * 从文件或环境变量读一项凭据：fileVar 指向的文件（推荐，文件只给后端的用户读），或者直接写在 directVar 里。
 * 两个只能设一个，都没设返回空串。文件里只放一行，首尾空白和换行会去掉。报错信息里不带凭据。
 */
function readSecret(
  env: NodeJS.ProcessEnv,
  readFile: (path: string) => string,
  fileVar: string,
  directVar: string,
): string {
  const file = env[fileVar]?.trim() ?? "";
  const direct = env[directVar]?.trim() ?? "";
  if (file !== "" && direct !== "") throw new Error(`${fileVar} 和 ${directVar} 只能设一个`);
  if (file === "") return direct;
  let value: string;
  try {
    value = readFile(file).trim();
  } catch (error) {
    throw new Error(`读不了 ${fileVar} 指向的文件 ${file}（${(error as NodeJS.ErrnoException).code ?? "出错"}）`);
  }
  if (value === "") throw new Error(`${fileVar} 指向的文件 ${file} 是空的`);
  return value;
}

/**
 * DeepSeek 的钥匙：FEY_DEEPSEEK_API_KEY_FILE 指向的文件（推荐，文件只给后端的用户读），或者直接写在 FEY_DEEPSEEK_API_KEY 里。
 * 两个只能设一个。文件里只放钥匙一行，首尾空白和换行会去掉。报错信息里不带钥匙。
 */
function readDeepSeekApiKey(env: NodeJS.ProcessEnv, readFile: (path: string) => string, enabledBy: string): string {
  const apiKey = readSecret(env, readFile, "FEY_DEEPSEEK_API_KEY_FILE", "FEY_DEEPSEEK_API_KEY");
  if (apiKey === "") {
    throw new Error(`${enabledBy} 时要设 FEY_DEEPSEEK_API_KEY_FILE（钥匙文件）或 FEY_DEEPSEEK_API_KEY`);
  }
  if (/\s/.test(apiKey)) throw new Error("DeepSeek 的钥匙里不能有空白（钥匙文件里只放钥匙一行）");
  return apiKey;
}

/**
 * 连 DeepSeek 的设置：钥匙（见 readDeepSeekApiKey，必填）、FEY_DEEPSEEK_BASE_URL、FEY_DEEPSEEK_MODEL、
 * FEY_DEEPSEEK_SAFETY_CHECK（high 或 low）、FEY_DEEPSEEK_ATTEMPT_TIMEOUT_MS。enabledBy 是打开它的那个设置，写进报错。
 * 报错信息里不带钥匙。
 */
function readDeepSeekConfig(
  env: NodeJS.ProcessEnv,
  readFile: (path: string) => string,
  enabledBy: string,
): DeepSeekConfig {
  const apiKey = readDeepSeekApiKey(env, readFile, enabledBy);
  const baseUrl = env.FEY_DEEPSEEK_BASE_URL?.trim() || DEEPSEEK_DEFAULT_BASE_URL;
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error(`FEY_DEEPSEEK_BASE_URL 不是有效的网址，当前是 ${baseUrl}`);
  }
  // 钥匙放在请求头里，只许走 HTTPS；本机调试（模拟接口）才允许 http。
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.host.replace(/:\d+$/, "")))
  ) {
    throw new Error(`FEY_DEEPSEEK_BASE_URL 要用 https（本机调试才可以用 http），当前是 ${baseUrl}`);
  }
  const safetyCheck = env.FEY_DEEPSEEK_SAFETY_CHECK?.trim() || "high";
  if (safetyCheck !== "high" && safetyCheck !== "low") {
    throw new Error(`FEY_DEEPSEEK_SAFETY_CHECK 只能是 high 或 low，当前是 ${safetyCheck}`);
  }
  const model = env.FEY_DEEPSEEK_MODEL?.trim() || DEEPSEEK_DEFAULT_MODEL;
  // 不知道价格就没法按每月上限控制费用，不许启动。
  if (!hasModelPrice(model)) {
    throw new Error(`FEY_DEEPSEEK_MODEL=${model} 没有登记价格（domain/model-budget.ts），无法按每月上限控制费用`);
  }
  return {
    apiKey,
    baseUrl,
    model,
    safetyCheck,
    attemptTimeoutMs: readPositiveInt(env, "FEY_DEEPSEEK_ATTEMPT_TIMEOUT_MS", DEEPSEEK_DEFAULT_ATTEMPT_TIMEOUT_MS),
  };
}

/** FEY_GAME_JUDGE：placeholder（默认）或 deepseek（读 readDeepSeekConfig 的设置）。readFile 可注入，测试里用。 */
export function readGameJudgeConfig(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): GameJudgeConfig {
  const kind = env.FEY_GAME_JUDGE?.trim() || "placeholder";
  if (kind === "placeholder") return { kind };
  if (kind !== "deepseek") throw new Error(`FEY_GAME_JUDGE 只能是 placeholder 或 deepseek，当前是 ${kind}`);
  return { kind, ...readDeepSeekConfig(env, readFile, "FEY_GAME_JUDGE=deepseek") };
}

/**
 * FEY_SCENARIO_GENERATION：off（默认）或 deepseek。deepseek 时读 readDeepSeekConfig 的设置（和 AI 裁判同一把钥匙），
 * 另有 FEY_SCENARIO_GENERATION_INTERVAL_HOURS（默认 24）、FEY_SCENARIO_GENERATION_BATCH_SIZE（默认 5，最多 10）、
 * FEY_SCENARIO_GENERATION_TIMEOUT_MS（默认 180000）。
 */
export function readScenarioGenerationConfig(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): ScenarioGenerationConfig {
  const kind = env.FEY_SCENARIO_GENERATION?.trim() || "off";
  if (kind === "off") return { kind };
  if (kind !== "deepseek") throw new Error(`FEY_SCENARIO_GENERATION 只能是 off 或 deepseek，当前是 ${kind}`);
  const batchSize = readPositiveInt(env, "FEY_SCENARIO_GENERATION_BATCH_SIZE", DEFAULT_GENERATION_BATCH_SIZE);
  if (batchSize > MAX_GENERATION_BATCH_SIZE) {
    throw new Error(`FEY_SCENARIO_GENERATION_BATCH_SIZE 最多 ${MAX_GENERATION_BATCH_SIZE}，当前是 ${batchSize}`);
  }
  return {
    kind,
    deepseek: readDeepSeekConfig(env, readFile, "FEY_SCENARIO_GENERATION=deepseek"),
    intervalHours: readPositiveInt(env, "FEY_SCENARIO_GENERATION_INTERVAL_HOURS", DEFAULT_GENERATION_INTERVAL_HOURS),
    batchSize,
    timeoutMs: readPositiveInt(env, "FEY_SCENARIO_GENERATION_TIMEOUT_MS", DEFAULT_GENERATION_TIMEOUT_MS),
  };
}

/** FEY_AI_MONTHLY_BUDGET_CNY：外部大模型每月费用上限（元），正数，可以带小数；默认 100。 */
export function readModelMonthlyBudget(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.FEY_AI_MONTHLY_BUDGET_CNY?.trim();
  if (raw === undefined || raw === "") return DEFAULT_MONTHLY_BUDGET_CNY;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`FEY_AI_MONTHLY_BUDGET_CNY 必须是大于 0 的数（元），当前是 ${raw}`);
  }
  return value;
}

const DEFAULT_SMTP_PORTS: Record<SmtpSecurity, number> = { tls: 465, starttls: 587, none: 25 };
export const DEFAULT_SMTP_TIMEOUT_MS = 10_000;
/** 发件地址只查大致格式；名字里不能有尖括号、引号和控制字符。 */
const SMTP_ADDRESS_PATTERN = /^[^\s<>@"]+@[^\s<>@".]+(\.[^\s<>@".]+)+$/u;
const SMTP_NAME_FORBIDDEN = /[<>"\p{Cc}]/u;
export const DEFAULT_SMTP_FROM_NAME = "朋友眼里的我";

/**
 * 发信设置（见 MailConfig）：FEY_SMTP_HOST（不设就关）、FEY_SMTP_PORT、FEY_SMTP_SECURITY（tls、starttls 或 none）、
 * FEY_SMTP_USER、授权码 FEY_SMTP_PASSWORD_FILE（推荐）或 FEY_SMTP_PASSWORD、发件地址 FEY_SMTP_FROM、
 * 发件人名字 FEY_SMTP_FROM_NAME（默认“朋友眼里的我”）、FEY_SMTP_TIMEOUT_MS。
 * 报错信息里不带授权码。readFile 可注入，测试里用。
 */
export function readMailConfig(
  env: NodeJS.ProcessEnv = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): MailConfig {
  const host = env.FEY_SMTP_HOST?.trim() ?? "";
  if (host === "") return { kind: "off" };
  if (/[\s/]/.test(host)) throw new Error(`FEY_SMTP_HOST 只写主机名或 IP，当前是 ${host}`);
  const security = env.FEY_SMTP_SECURITY?.trim() || "tls";
  if (security !== "tls" && security !== "starttls" && security !== "none") {
    throw new Error(`FEY_SMTP_SECURITY 只能是 tls、starttls 或 none，当前是 ${security}`);
  }
  // 授权码要经过 SMTP 连接，不加密只许连本机。
  if (security === "none" && !LOOPBACK_HOSTS.has(host) && host !== "::1") {
    throw new Error(`FEY_SMTP_SECURITY=none 只许连本机（本机调试用），当前 FEY_SMTP_HOST 是 ${host}`);
  }
  const port = readPositiveInt(env, "FEY_SMTP_PORT", DEFAULT_SMTP_PORTS[security]);
  if (port > 65535) throw new Error(`FEY_SMTP_PORT 必须是 1 到 65535 之间的整数，当前是 ${port}`);
  const user = env.FEY_SMTP_USER?.trim() ?? "";
  const password = readSecret(env, readFile, "FEY_SMTP_PASSWORD_FILE", "FEY_SMTP_PASSWORD");
  if (user === "" && password !== "") throw new Error("设了 SMTP 授权码就要设 FEY_SMTP_USER");
  if (user !== "" && password === "") {
    throw new Error("设了 FEY_SMTP_USER 就要设 FEY_SMTP_PASSWORD_FILE（授权码文件）或 FEY_SMTP_PASSWORD");
  }
  const address = env.FEY_SMTP_FROM?.trim() ?? "";
  if (address === "") throw new Error("设了 FEY_SMTP_HOST 就要设 FEY_SMTP_FROM（发件地址，比如 noreply@example.com）");
  if (!SMTP_ADDRESS_PATTERN.test(address)) {
    throw new Error(`FEY_SMTP_FROM 只写发件地址（名字写在 FEY_SMTP_FROM_NAME），当前是 ${address}`);
  }
  const name = env.FEY_SMTP_FROM_NAME?.trim() || DEFAULT_SMTP_FROM_NAME;
  if (SMTP_NAME_FORBIDDEN.test(name) || [...name].length > 64) {
    throw new Error(`FEY_SMTP_FROM_NAME 最多 64 个字，不能有尖括号、双引号和换行，当前是 ${name}`);
  }
  return {
    kind: "smtp",
    host,
    port,
    security,
    auth: user === "" ? null : { user, password },
    from: { address, name },
    timeoutMs: readPositiveInt(env, "FEY_SMTP_TIMEOUT_MS", DEFAULT_SMTP_TIMEOUT_MS),
  };
}

const CIDR_SUFFIX = /^\/\d{1,3}$/;

/** FEY_TRUST_PROXY：空或 false 不信任；否则是逗号分隔的代理地址或网段，比如 127.0.0.1,10.0.0.0/8。 */
export function readTrustProxy(env: NodeJS.ProcessEnv = process.env): TrustProxy {
  const raw = env.FEY_TRUST_PROXY?.trim();
  if (raw === undefined || raw === "" || raw === "false") return false;
  const entries = raw.split(",").map((part) => part.trim());
  for (const entry of entries) {
    const slash = entry.indexOf("/");
    const address = slash === -1 ? entry : entry.slice(0, slash);
    const suffix = slash === -1 ? "" : entry.slice(slash);
    const family = isIP(address);
    const maxBits = family === 4 ? 32 : 128;
    const validSuffix = suffix === "" || (CIDR_SUFFIX.test(suffix) && Number(suffix.slice(1)) <= maxBits);
    if (family === 0 || !validSuffix) {
      throw new Error(`FEY_TRUST_PROXY 要写反向代理的地址或网段（逗号分隔，比如 127.0.0.1），当前是 ${raw}`);
    }
  }
  return entries;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = env.PORT === undefined || env.PORT === "" ? DEFAULT_PORT : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT 必须是 0 到 65535 之间的整数，当前是 ${env.PORT}`);
  }
  return {
    host: env.HOST || DEFAULT_HOST,
    port,
    databasePath: env.DATABASE_PATH || DEFAULT_DATABASE_PATH,
    photoDir: env.FEY_PHOTO_DIR || DEFAULT_PHOTO_DIR,
    staticDir: env.FEY_STATIC_DIR || undefined,
    trustProxy: readTrustProxy(env),
    account: readAccountSettings(env),
    photos: readPhotoSettings(env),
    reactions: readReactionSettings(env),
    gameJudge: readGameJudgeConfig(env),
    scenarioGeneration: readScenarioGenerationConfig(env),
    scenarioReportThreshold: readPositiveInt(env, "FEY_SCENARIO_REPORT_THRESHOLD", DEFAULT_SCENARIO_REPORT_THRESHOLD),
    modelMonthlyBudgetCny: readModelMonthlyBudget(env),
    mail: readMailConfig(env),
  };
}
