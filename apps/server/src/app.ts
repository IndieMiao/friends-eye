import multipart from "@fastify/multipart";
import type { ApiError } from "@friends-eye/shared";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import {
  type AccountSettings,
  DEFAULT_ACCOUNT_SETTINGS,
  DEFAULT_PHOTO_DIR,
  DEFAULT_PHOTO_SETTINGS,
  DEFAULT_REACTION_SETTINGS,
  type PhotoSettings,
  type ReactionSettings,
} from "./config.js";
import type { Db } from "./db/index.js";
import { ApiFailure } from "./domain/errors.js";
import { GameService } from "./domain/game-service.js";
import { configuredAllowance, type SuperReactionAllowance } from "./domain/super-reactions.js";
import { AttemptLimiter } from "./http/rate-limit.js";
import { registerStaticFiles } from "./http/static.js";
import type { Mailer } from "./mail/mailer.js";
import { registerAccountRoutes } from "./routes/account.js";
import { registerChatRoutes } from "./routes/chat.js";
import type { PasswordResetContext, RouteContext } from "./routes/context.js";
import { registerFriendRoutes } from "./routes/friends.js";
import { registerGameRoutes } from "./routes/games.js";
import { registerGestureRoutes } from "./routes/gestures.js";
import { registerGroupRoutes } from "./routes/groups.js";
import { registerHealthRoute } from "./routes/health.js";
import { registerInviteRoutes } from "./routes/invites.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import { registerPrivacyRoutes } from "./routes/privacy.js";
import { registerProfileRoutes } from "./routes/profile.js";
import { registerReactionRoutes } from "./routes/reactions.js";
import { LocalDiskPhotoStore, type PhotoStore } from "./storage/photo-store.js";

export interface AppDeps {
  db: Db;
  settings?: AccountSettings;
  /** 照片文件存放处；不传就用本机默认目录 data/photos。 */
  photoStore?: PhotoStore;
  photoSettings?: PhotoSettings;
  reactionSettings?: ReactionSettings;
  /** 超级回应每天的次数从哪来；不传就按配置：关了限制不限，打开时人人每天 reactionSettings.superReactionsPerDay 次。 */
  superReactionAllowance?: SuperReactionAllowance;
  /** 当前时间；测试里注入以模拟过期。 */
  now?: () => Date;
  /** 群活动「这关怎么过？」的对局服务；不传就按默认规则、占位结局建一个（不带定时任务，到点靠请求推进）。 */
  games?: GameService;
  /** 手机端构建产物的目录（含 index.html）；传了就一并提供静态文件，前端路由回退到 index.html。 */
  staticDir?: string | undefined;
  /** 发信器（FEY-C-121）；不传就是没配 SMTP，用邮箱验证码重置密码的功能关着。 */
  mailer?: Mailer | null;
}

function passwordResetContext(mailer: Mailer, settings: AccountSettings, app: FastifyInstance): PasswordResetContext {
  const windowMs = settings.passwordResetSendWindowMinutes * 60 * 1000;
  const pending = new Set<Promise<void>>();
  app.addHook("onClose", async () => {
    await Promise.allSettled([...pending]);
    mailer.close();
  });
  return {
    mailer,
    sendLimiter: new AttemptLimiter(settings.passwordResetSendsPerIp, windowMs),
    emailLimiter: new AttemptLimiter(settings.passwordResetSendsPerEmail, windowMs),
    sendInBackground(task) {
      // 出错由调用方记日志；这里只管等它结束。
      const tracked: Promise<void> = task
        .catch(() => undefined)
        .then(() => {
          pending.delete(tracked);
        });
      pending.add(tracked);
    },
  };
}

export function buildApp(deps: AppDeps, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);
  const settings = deps.settings ?? DEFAULT_ACCOUNT_SETTINGS;
  const reactionSettings = deps.reactionSettings ?? DEFAULT_REACTION_SETTINGS;
  const now = deps.now ?? (() => new Date());
  const ctx: RouteContext = {
    db: deps.db,
    settings,
    now,
    limiter: new AttemptLimiter(settings.codeAttemptsPerWindow, settings.codeAttemptWindowMinutes * 60 * 1000),
    photoStore: deps.photoStore ?? new LocalDiskPhotoStore(DEFAULT_PHOTO_DIR),
    photoSettings: deps.photoSettings ?? DEFAULT_PHOTO_SETTINGS,
    reactionSettings,
    superReactionAllowance: deps.superReactionAllowance ?? configuredAllowance(reactionSettings),
    games: deps.games ?? new GameService({ db: deps.db, now }),
    passwordReset: deps.mailer ? passwordResetContext(deps.mailer, settings, app) : null,
  };

  // 接口返回里有会话、恢复码、邀请码等，一律不让浏览器和中间代理缓存。
  // 照片文件自己设了只许本机私有缓存（routes/chat.ts 的 PHOTO_CACHE_CONTROL），这里不覆盖。
  app.addHook("onSend", async (_request, reply, payload) => {
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiFailure) {
      const body: ApiError = { error: error.code, message: error.message, ...error.extra };
      return reply.code(error.statusCode).send(body);
    }
    const status = (error as { statusCode?: number }).statusCode;
    if ((error as { validation?: unknown }).validation || (status !== undefined && status >= 400 && status < 500)) {
      const body: ApiError = { error: "invalid_input", message: "请求格式不对" };
      return reply.code(status && status !== 500 ? status : 400).send(body);
    }
    request.log.error(error);
    return reply.code(500).send({ error: "internal", message: "服务器出错了" });
  });

  registerHealthRoute(app, deps.db);
  registerAccountRoutes(app, ctx);
  registerGroupRoutes(app, ctx);
  registerInviteRoutes(app, ctx);
  registerProfileRoutes(app, ctx);
  // 只有发照片用 multipart；大小上限在读取时按 photoSettings 再设一次。
  app.register(multipart, { limits: { fileSize: ctx.photoSettings.maxBytes, files: 1 } });
  app.register(async (scoped) => registerChatRoutes(scoped, ctx));
  registerReactionRoutes(app, ctx);
  registerNotificationRoutes(app, ctx);
  registerPrivacyRoutes(app, ctx);
  registerFriendRoutes(app, ctx);
  registerGestureRoutes(app, ctx);
  registerGameRoutes(app, ctx);
  if (deps.staticDir !== undefined) registerStaticFiles(app, deps.staticDir);
  return app;
}
