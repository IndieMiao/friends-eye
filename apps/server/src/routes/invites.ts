import {
  API_PATHS,
  type InviteAcceptRequest,
  type InviteAcceptResponse,
  type InvitePreviewRequest,
  type InvitePreviewResponse,
  NICKNAME_MAX_LENGTH,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { acceptInvite, previewInvite } from "../domain/invites.js";
import { readNewCredentials } from "../domain/passwords.js";
import { currentSession, setSessionCookie } from "../http/session.js";
import { codeField, emailField, passwordField, type RouteContext, textField } from "./context.js";

const tokenField = { type: "string", minLength: 1, maxLength: 100 } as const;

/** 被邀请人用的接口：令牌放在请求体里，不出现在网址和访问日志里。 */
export function registerInviteRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db, settings } = ctx;

  app.post<{ Body: InvitePreviewRequest }>(
    API_PATHS.invitePreview,
    { schema: { body: { type: "object", required: ["token"], properties: { token: tokenField } } } },
    async (request): Promise<InvitePreviewResponse> => previewInvite(db, request.body.token, ctx.now()),
  );

  app.post<{ Body: InviteAcceptRequest }>(
    API_PATHS.inviteAccept,
    {
      schema: {
        body: {
          type: "object",
          required: ["token", "code"],
          properties: {
            token: tokenField,
            code: codeField,
            nickname: textField(NICKNAME_MAX_LENGTH),
            email: emailField,
            password: passwordField,
          },
        },
      },
    },
    async (request, reply): Promise<InviteAcceptResponse> => {
      const now = ctx.now();
      ctx.limiter.hit(request.ip, now.getTime());
      const session = currentSession(db, request, now);
      const credentials = session ? null : await readNewCredentials(request.body, settings);
      const result = acceptInvite(
        db,
        {
          token: request.body.token,
          code: request.body.code,
          nickname: request.body.nickname,
          currentUser: session?.user ?? null,
          credentials,
        },
        settings,
        now,
      );
      if (result.sessionToken) setSessionCookie(reply, result.sessionToken, settings);
      return result.response;
    },
  );
}
