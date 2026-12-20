import { ACCOUNT_DEFAULTS } from "@friends-eye/shared";

export interface AccountSettings {
  inviteMaxUses: number;
  inviteTtlDays: number;
  inviteMaxUsesLimit: number;
  inviteTtlDaysLimit: number;
  inviteCodeMaxAttempts: number;
  sessionTtlDays: number;
  transferCodeTtlMinutes: number;
  /** 会话 Cookie 带不带 Secure；只有本机用局域网 IP 走 http 调试时才关。 */
  cookieSecure: boolean;
  /** 同一 IP 在一个窗口内最多能试多少次码（内测码、建群码、恢复码、转移码合计）。 */
  codeAttemptsPerWindow: number;
  codeAttemptWindowMinutes: number;
}

export interface ServerConfig {
  host: string;
  port: number;
  databasePath: string;
  account: AccountSettings;
}

/** 默认只监听本机回环地址；要让局域网里的手机访问时再显式设置 HOST。 */
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 3000;
/** 相对后端的工作目录；data/ 已写进 .gitignore。 */
export const DEFAULT_DATABASE_PATH = "data/friends-eye.db";

export const DEFAULT_ACCOUNT_SETTINGS: AccountSettings = {
  inviteMaxUses: ACCOUNT_DEFAULTS.inviteMaxUses,
  inviteTtlDays: ACCOUNT_DEFAULTS.inviteTtlDays,
  inviteMaxUsesLimit: ACCOUNT_DEFAULTS.inviteMaxUsesLimit,
  inviteTtlDaysLimit: ACCOUNT_DEFAULTS.inviteTtlDaysLimit,
  inviteCodeMaxAttempts: ACCOUNT_DEFAULTS.inviteCodeMaxAttempts,
  sessionTtlDays: ACCOUNT_DEFAULTS.sessionTtlDays,
  transferCodeTtlMinutes: ACCOUNT_DEFAULTS.transferCodeTtlMinutes,
  cookieSecure: true,
  codeAttemptsPerWindow: 30,
  codeAttemptWindowMinutes: 10,
};

/** 环境变量名和对应的整数配置项。 */
const ACCOUNT_INT_ENV: ReadonlyArray<[string, Exclude<keyof AccountSettings, "cookieSecure">]> = [
  ["FEY_INVITE_MAX_USES", "inviteMaxUses"],
  ["FEY_INVITE_TTL_DAYS", "inviteTtlDays"],
  ["FEY_INVITE_MAX_USES_LIMIT", "inviteMaxUsesLimit"],
  ["FEY_INVITE_TTL_DAYS_LIMIT", "inviteTtlDaysLimit"],
  ["FEY_INVITE_CODE_MAX_ATTEMPTS", "inviteCodeMaxAttempts"],
  ["FEY_SESSION_TTL_DAYS", "sessionTtlDays"],
  ["FEY_TRANSFER_CODE_TTL_MINUTES", "transferCodeTtlMinutes"],
  ["FEY_CODE_ATTEMPTS_PER_WINDOW", "codeAttemptsPerWindow"],
  ["FEY_CODE_ATTEMPT_WINDOW_MINUTES", "codeAttemptWindowMinutes"],
];

function readPositiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} 必须是正整数，当前是 ${raw}`);
  return value;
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
  const secure = env.FEY_COOKIE_SECURE;
  if (secure !== undefined && secure !== "") {
    if (secure !== "true" && secure !== "false")
      throw new Error(`FEY_COOKIE_SECURE 只能是 true 或 false，当前是 ${secure}`);
    settings.cookieSecure = secure === "true";
  }
  return settings;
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
    account: readAccountSettings(env),
  };
}
