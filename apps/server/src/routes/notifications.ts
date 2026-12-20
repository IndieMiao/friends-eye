import {
  type MarkNotificationsReadRequest,
  type MarkNotificationsReadResponse,
  type NotificationListResponse,
  type NotificationQuery,
  REACTION_API_PATHS,
  REACTION_DEFAULTS,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { listNotifications, markNotificationsRead } from "../domain/notifications.js";
import { requireSession } from "../http/session.js";
import type { RouteContext } from "./context.js";

const idField = { type: "string", minLength: 1, maxLength: 64 } as const;

/** 我的通知：只给本人看，按群成员身份过滤。 */
export function registerNotificationRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db } = ctx;

  app.get<{ Querystring: NotificationQuery }>(
    REACTION_API_PATHS.notifications,
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            before: { type: "string", pattern: "^[0-9]{1,15}\\.[0-9]{1,15}$" },
            limit: { type: "integer", minimum: 1, maximum: REACTION_DEFAULTS.notificationPageSizeLimit },
          },
          additionalProperties: false,
        },
      },
    },
    async (request): Promise<NotificationListResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      const { before, limit = REACTION_DEFAULTS.notificationPageSize } = request.query;
      return listNotifications(db, user.id, { before, limit });
    },
  );

  app.post<{ Body: MarkNotificationsReadRequest | undefined }>(
    REACTION_API_PATHS.notificationsRead,
    {
      schema: {
        body: {
          type: "object",
          properties: {
            ids: { type: "array", items: idField, maxItems: REACTION_DEFAULTS.notificationPageSizeLimit },
          },
        },
      },
    },
    async (request): Promise<MarkNotificationsReadResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return { unreadCount: markNotificationsRead(db, user.id, request.body?.ids, now) };
    },
  );
}
