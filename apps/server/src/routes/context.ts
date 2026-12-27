import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH } from "@friends-eye/shared";
import type { AccountSettings, PhotoSettings, ReactionSettings } from "../config.js";
import type { Db } from "../db/index.js";
import type { GameService } from "../domain/game-service.js";
import type { SuperReactionAllowance } from "../domain/super-reactions.js";
import type { AttemptLimiter } from "../http/rate-limit.js";
import type { Mailer } from "../mail/mailer.js";
import type { PhotoStore } from "../storage/photo-store.js";

/** 业务路由共用的依赖。now 可注入，测试里用来拨时间。 */
export interface RouteContext {
  db: Db;
  settings: AccountSettings;
  now: () => Date;
  limiter: AttemptLimiter;
  photoStore: PhotoStore;
  photoSettings: PhotoSettings;
  reactionSettings: ReactionSettings;
  superReactionAllowance: SuperReactionAllowance;
  /** 群活动「这关怎么过？」（FEY-C-100）。 */
  games: GameService;
  /** 用邮箱验证码重置密码（FEY-C-121）；没配发信时为 null，功能关着。 */
  passwordReset: PasswordResetContext | null;
}

export interface PasswordResetContext {
  mailer: Mailer;
  /** 发码按 IP 限次数。 */
  sendLimiter: AttemptLimiter;
  /** 发码按邮箱限次数（键是邮箱的哈希），注册没注册都一样算。 */
  emailLimiter: AttemptLimiter;
  /** 在后台发信，不让响应快慢暴露邮箱有没有注册；关服务时等它们发完。 */
  sendInBackground(task: Promise<void>): void;
}

/** 码一类的请求体字段：限制长度，防止超大输入。 */
export const codeField = { type: "string", minLength: 1, maxLength: 64 } as const;
export const textField = (maxLength: number) => ({ type: "string", maxLength: maxLength * 4 }) as const;
/** 邮箱和密码：长度按字符的细查在 domain/passwords.ts，这里只挡超大输入。 */
export const emailField = textField(EMAIL_MAX_LENGTH);
export const passwordField = textField(PASSWORD_MAX_LENGTH);
