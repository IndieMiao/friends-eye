import {
  GESTURE_API_PATHS,
  type GestureSettings,
  type LongPressHintEvent,
  type LongPressHintRequest,
  type SetQuickReactionRequest,
} from "@friends-eye/shared";
import { type ApiResult, api } from "./client.js";

/**
 * 每个人在每个群的手势设置，跟着账号存在服务器上（FEY-C-29 交互补稿 v1.2 第 4、6 节）：
 * 双击用的表情、“长按消息可以回应”的新人提示。接口见 docs/plans/C-35.md。
 */
export const fetchGestures = (groupId: string): Promise<ApiResult<GestureSettings>> =>
  api(GESTURE_API_PATHS.gestures(groupId));

export const saveQuickReaction = (groupId: string, emoji: string | null): Promise<ApiResult<GestureSettings>> =>
  api(GESTURE_API_PATHS.quickReaction(groupId), { method: "PUT", body: { emoji } satisfies SetQuickReactionRequest });

export const noteLongPressHint = (groupId: string, event: LongPressHintEvent): Promise<ApiResult<GestureSettings>> =>
  api(GESTURE_API_PATHS.longPressHint(groupId), { body: { event } satisfies LongPressHintRequest });
