import {
  type AccountInfoResponse,
  API_PATHS,
  type BindEmailRequest,
  type ChangePasswordRequest,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type PasswordResetOptionsResponse,
  type RecoverRequest,
  type RecoverResponse,
  type RedeemTransferRequest,
  type RedeemTransferResponse,
  type RegenerateRecoveryCodeResponse,
  type ResetPasswordRequest,
  type ResetPasswordResponse,
  type SendPasswordResetCodeRequest,
  type SendPasswordResetCodeResponse,
  type SessionListResponse,
  type TransferCodeResponse,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import {
  bindEmail,
  createSession,
  createTransferCode,
  findPasswordAccount,
  getAccountInfo,
  getPasswordHash,
  listSessions,
  recoverWithCode,
  redeemTransferCode,
  regenerateRecoveryCode,
  revokeOtherSessions,
  revokeSession,
  setPassword,
} from "../domain/accounts.js";
import { ApiFailure } from "../domain/errors.js";
import { issueResetCode, resetCodeEmail, resetCodeInvalid, resetPasswordWithCode } from "../domain/password-reset.js";
import { checkNewPassword, cleanEmail, hashPassword, verifyAgainstDummy, verifyPassword } from "../domain/passwords.js";
import { sha256Hex } from "../domain/secrets.js";
import { clearSessionCookie, currentSession, requireSession, setSessionCookie } from "../http/session.js";
import { describeMailError } from "../mail/mailer.js";
import { codeField, emailField, type PasswordResetContext, passwordField, type RouteContext } from "./context.js";

/** 邮箱没注册、没设密码、密码不对都是这一句，不暴露邮箱有没有注册。 */
const loginInvalid = () => new ApiFailure(401, "login_invalid", "邮箱或密码不对");

const passwordResetDisabled = () => new ApiFailure(404, "password_reset_disabled", "暂时不能用邮箱重置密码");

export function registerAccountRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db, settings } = ctx;

  app.get(API_PATHS.me, async (request): Promise<MeResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return { id: user.id, nickname: user.nickname };
  });

  app.get(API_PATHS.account, async (request): Promise<AccountInfoResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return getAccountInfo(db, user.id);
  });

  app.post<{ Body: LoginRequest }>(
    API_PATHS.login,
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          properties: { email: emailField, password: passwordField },
        },
      },
    },
    async (request, reply): Promise<LoginResponse> => {
      const now = ctx.now();
      ctx.limiter.hit(request.ip, now.getTime());
      let email: string | null = null;
      try {
        email = cleanEmail(request.body.email);
      } catch {
        // 格式不对也照样报“邮箱或密码不对”。
      }
      const account = email === null ? null : findPasswordAccount(db, email);
      const ok = account
        ? await verifyPassword(request.body.password, account.passwordHash)
        : await verifyAgainstDummy(request.body.password, settings.passwordScryptLogN);
      if (!account || !ok) throw loginInvalid();
      const { token } = createSession(db, account.user.id, ctx.now(), settings.sessionTtlDays);
      setSessionCookie(reply, token, settings);
      return { user: account.user };
    },
  );

  app.post<{ Body: BindEmailRequest }>(
    API_PATHS.bindEmail,
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "password"],
          properties: { email: emailField, password: passwordField },
        },
      },
    },
    async (request): Promise<AccountInfoResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      // 能看出邮箱有没有被占用，和试码一样限次数。
      ctx.limiter.hit(request.ip, now.getTime());
      if (getAccountInfo(db, user.id).email !== null) {
        throw new ApiFailure(409, "email_already_set", "已经绑定过邮箱了");
      }
      const email = cleanEmail(request.body.email);
      const password = checkNewPassword(request.body.password, settings.passwordMinLength);
      const passwordHash = await hashPassword(password, settings.passwordScryptLogN);
      return bindEmail(db, user.id, { email, passwordHash });
    },
  );

  app.post<{ Body: ChangePasswordRequest }>(
    API_PATHS.changePassword,
    {
      schema: {
        body: {
          type: "object",
          required: ["currentPassword", "newPassword"],
          properties: { currentPassword: passwordField, newPassword: passwordField },
        },
      },
    },
    async (request) => {
      const now = ctx.now();
      const session = requireSession(db, request, now);
      ctx.limiter.hit(request.ip, now.getTime());
      const currentHash = getPasswordHash(db, session.user.id);
      if (currentHash === null) throw new ApiFailure(409, "email_not_set", "还没绑定邮箱和密码");
      const newPassword = checkNewPassword(request.body.newPassword, settings.passwordMinLength);
      if (!(await verifyPassword(request.body.currentPassword, currentHash))) {
        throw new ApiFailure(401, "password_wrong", "当前密码不对");
      }
      const passwordHash = await hashPassword(newPassword, settings.passwordScryptLogN);
      setPassword(db, session.user.id, passwordHash, session.sessionId, ctx.now());
      return { ok: true };
    },
  );

  app.post<{ Body: RecoverRequest }>(
    API_PATHS.recover,
    {
      schema: {
        body: {
          type: "object",
          required: ["recoveryCode"],
          properties: { recoveryCode: codeField, newPassword: passwordField },
        },
      },
    },
    async (request, reply): Promise<RecoverResponse> => {
      const now = ctx.now();
      ctx.limiter.hit(request.ip, now.getTime());
      const { newPassword } = request.body;
      const newPasswordHash =
        newPassword === undefined
          ? null
          : await hashPassword(checkNewPassword(newPassword, settings.passwordMinLength), settings.passwordScryptLogN);
      const result = recoverWithCode(
        db,
        request.body.recoveryCode,
        ctx.now(),
        settings.sessionTtlDays,
        newPasswordHash,
      );
      setSessionCookie(reply, result.token, settings);
      return { user: result.user, recoveryCode: result.recoveryCode };
    },
  );

  // 用邮箱验证码重置密码（FEY-C-121）。没配发信时 GET 返回 false，两个 POST 都报 404。
  app.get(
    API_PATHS.passwordReset,
    async (): Promise<PasswordResetOptionsResponse> => ({ emailCode: ctx.passwordReset !== null }),
  );

  const requirePasswordReset = (): PasswordResetContext => {
    if (ctx.passwordReset === null) throw passwordResetDisabled();
    return ctx.passwordReset;
  };

  app.post<{ Body: SendPasswordResetCodeRequest }>(
    API_PATHS.passwordResetCode,
    { schema: { body: { type: "object", required: ["email"], properties: { email: emailField } } } },
    async (request): Promise<SendPasswordResetCodeResponse> => {
      const reset = requirePasswordReset();
      const now = ctx.now();
      reset.sendLimiter.hit(request.ip, now.getTime());
      const email = cleanEmail(request.body.email);
      // 同一个邮箱也限次数，防止拿别人的邮箱刷信；注册没注册都一样算，429 不暴露谁注册过。
      reset.emailLimiter.hit(sha256Hex(`password-reset-email:${email}`), now.getTime());
      const ttlMinutes = settings.passwordResetCodeTtlMinutes;
      const code = issueResetCode(db, email, now, ttlMinutes);
      if (code !== null) {
        // 后台发信：响应不等发完，注册过和没注册的邮箱响应一样快。日志里不写验证码、邮箱和错误原文。
        const message = resetCodeEmail(code, ttlMinutes);
        reset.sendInBackground(
          reset.mailer.send({ to: email, ...message }).catch((error: unknown) => {
            request.log.error({ mailError: describeMailError(error) }, "重置密码的验证码邮件没发出去");
          }),
        );
      }
      return { expiresInMinutes: ttlMinutes };
    },
  );

  app.post<{ Body: ResetPasswordRequest }>(
    API_PATHS.passwordReset,
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "code", "newPassword"],
          properties: { email: emailField, code: codeField, newPassword: passwordField },
        },
      },
    },
    async (request, reply): Promise<ResetPasswordResponse> => {
      requirePasswordReset();
      const now = ctx.now();
      // 试码和恢复码、登录等共用按 IP 的额度。
      ctx.limiter.hit(request.ip, now.getTime());
      const newPassword = checkNewPassword(request.body.newPassword, settings.passwordMinLength);
      // 先算哈希再查邮箱：邮箱没注册时花的时间也一样。
      const newPasswordHash = await hashPassword(newPassword, settings.passwordScryptLogN);
      let email: string;
      try {
        email = cleanEmail(request.body.email);
      } catch {
        throw resetCodeInvalid();
      }
      const result = resetPasswordWithCode(db, { email, code: request.body.code, newPasswordHash }, ctx.now(), {
        maxAttempts: settings.passwordResetCodeMaxAttempts,
        sessionTtlDays: settings.sessionTtlDays,
      });
      setSessionCookie(reply, result.token, settings);
      return { user: result.user };
    },
  );

  app.post(API_PATHS.regenerateRecoveryCode, async (request): Promise<RegenerateRecoveryCodeResponse> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return { recoveryCode: regenerateRecoveryCode(db, user.id, now) };
  });

  app.post(API_PATHS.createTransferCode, async (request): Promise<TransferCodeResponse> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return createTransferCode(db, user.id, now, settings.transferCodeTtlMinutes);
  });

  app.post<{ Body: RedeemTransferRequest }>(
    API_PATHS.redeemTransferCode,
    { schema: { body: { type: "object", required: ["code"], properties: { code: codeField } } } },
    async (request, reply): Promise<RedeemTransferResponse> => {
      const now = ctx.now();
      ctx.limiter.hit(request.ip, now.getTime());
      const result = redeemTransferCode(db, request.body.code, now, settings.sessionTtlDays);
      setSessionCookie(reply, result.token, settings);
      return { user: result.user };
    },
  );

  app.post(API_PATHS.logout, async (request, reply) => {
    const now = ctx.now();
    const session = currentSession(db, request, now);
    if (session) revokeSession(db, session.user.id, session.sessionId, now);
    clearSessionCookie(reply, settings);
    return { ok: true };
  });

  app.get(API_PATHS.sessions, async (request): Promise<SessionListResponse> => {
    const now = ctx.now();
    const session = requireSession(db, request, now);
    return { sessions: listSessions(db, session.user.id, session.sessionId, now) };
  });

  app.post<{ Params: { sessionId: string } }>(API_PATHS.revokeSession(":sessionId"), async (request, reply) => {
    const now = ctx.now();
    const session = requireSession(db, request, now);
    if (!revokeSession(db, session.user.id, request.params.sessionId, now)) {
      throw new ApiFailure(404, "not_found", "没有这个登录设备");
    }
    if (request.params.sessionId === session.sessionId) clearSessionCookie(reply, settings);
    return { ok: true };
  });

  app.post(API_PATHS.revokeOtherSessions, async (request) => {
    const now = ctx.now();
    const session = requireSession(db, request, now);
    return { revoked: revokeOtherSessions(db, session.user.id, now, session.sessionId) };
  });
}
