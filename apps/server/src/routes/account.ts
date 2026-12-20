import {
  API_PATHS,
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
  createTransferCode,
  listSessions,
  recoverWithCode,
  redeemTransferCode,
  regenerateRecoveryCode,
  revokeOtherSessions,
  revokeSession,
} from "../domain/accounts.js";
import { ApiFailure } from "../domain/errors.js";
import { clearSessionCookie, currentSession, requireSession, setSessionCookie } from "../http/session.js";
import { codeField, type RouteContext } from "./context.js";

export function registerAccountRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db, settings } = ctx;

  app.get(API_PATHS.me, async (request): Promise<MeResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return { id: user.id, nickname: user.nickname };
  });

  app.post<{ Body: RecoverRequest }>(
    API_PATHS.recover,
    {
      schema: {
        body: { type: "object", required: ["recoveryCode"], properties: { recoveryCode: codeField } },
      },
    },
    async (request, reply): Promise<RecoverResponse> => {
      const now = ctx.now();
      ctx.limiter.hit(request.ip, now.getTime());
      const result = recoverWithCode(db, request.body.recoveryCode, now, settings.sessionTtlDays);
      setSessionCookie(reply, result.token, settings);
      return { user: result.user, recoveryCode: result.recoveryCode };
    },
  );

  app.post(API_PATHS.regenerateRecoveryCode, async (request): Promise<RegenerateRecoveryCodeResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return { recoveryCode: regenerateRecoveryCode(db, user.id) };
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
