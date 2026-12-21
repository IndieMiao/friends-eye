import {
  type AccountInfoResponse,
  API_PATHS,
  type BindEmailRequest,
  type ChangePasswordRequest,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type RecoverRequest,
  type RecoverResponse,
  type RedeemTransferRequest,
  type RedeemTransferResponse,
  type RegenerateRecoveryCodeResponse,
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
import { checkNewPassword, cleanEmail, hashPassword, verifyAgainstDummy, verifyPassword } from "../domain/passwords.js";
import { clearSessionCookie, currentSession, requireSession, setSessionCookie } from "../http/session.js";
import { codeField, emailField, passwordField, type RouteContext } from "./context.js";

/** 邮箱没注册、没设密码、密码不对都是这一句，不暴露邮箱有没有注册。 */
const loginInvalid = () => new ApiFailure(401, "login_invalid", "邮箱或密码不对");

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
