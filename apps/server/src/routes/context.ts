import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH } from "@friends-eye/shared";
import type { AccountSettings, PhotoSettings, ReactionSettings } from "../config.js";
import type { Db } from "../db/index.js";
import type { GameService } from "../domain/game-service.js";
import type { SuperReactionAllowance } from "../domain/super-reactions.js";
import type { AttemptLimiter } from "../http/rate-limit.js";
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
}

/** 码一类的请求体字段：限制长度，防止超大输入。 */
export const codeField = { type: "string", minLength: 1, maxLength: 64 } as const;
export const textField = (maxLength: number) => ({ type: "string", maxLength: maxLength * 4 }) as const;
/** 邮箱和密码：长度按字符的细查在 domain/passwords.ts，这里只挡超大输入。 */
export const emailField = textField(EMAIL_MAX_LENGTH);
export const passwordField = textField(PASSWORD_MAX_LENGTH);
