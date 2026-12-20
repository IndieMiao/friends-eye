import {
  GESTURE_API_PATHS,
  type GestureSettings,
  LONG_PRESS_HINT_EVENTS,
  type LongPressHintRequest,
  type SetQuickReactionRequest,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { getGestures, recordLongPressHint, setQuickReaction } from "../domain/gestures.js";
import { requireSession } from "../http/session.js";
import type { RouteContext } from "./context.js";

type GroupParams = { Params: { groupId: string } };

/**
 * 表情：最长的组合表情（如带肤色的多人组合）也在 64 个 UTF-16 单位以内。null 表示回到默认。
 * 不用 anyOf：Fastify 默认会把空字符串强转成 null，空字符串就成了“回到默认”。
 */
const quickReactionBody = {
  type: "object",
  required: ["emoji"],
  properties: { emoji: { type: ["string", "null"], minLength: 1, maxLength: 64 } },
} as const;
const longPressHintBody = {
  type: "object",
  required: ["event"],
  properties: { event: { type: "string", enum: [...LONG_PRESS_HINT_EVENTS] } },
} as const;

/** 消息手势的个人设置（FEY-C-35）：双击用的表情、新人长按提示。都要求登录、是该群成员。 */
export function registerGestureRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db } = ctx;

  app.get<GroupParams>(GESTURE_API_PATHS.gestures(":groupId"), async (request): Promise<GestureSettings> => {
    const { user } = requireSession(db, request, ctx.now());
    return getGestures(db, request.params.groupId, user.id, ctx.reactionSettings);
  });

  app.put<GroupParams & { Body: SetQuickReactionRequest }>(
    GESTURE_API_PATHS.quickReaction(":groupId"),
    { schema: { body: quickReactionBody } },
    async (request): Promise<GestureSettings> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return setQuickReaction(db, request.params.groupId, user.id, request.body.emoji, ctx.reactionSettings, now);
    },
  );

  app.post<GroupParams & { Body: LongPressHintRequest }>(
    GESTURE_API_PATHS.longPressHint(":groupId"),
    { schema: { body: longPressHintBody } },
    async (request): Promise<GestureSettings> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return recordLongPressHint(db, request.params.groupId, user.id, request.body.event, ctx.reactionSettings, now);
    },
  );
}
