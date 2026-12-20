import { type ApiResult, api } from "./client.js";

/**
 * 每个人在每个群的手势设置，跟着账号存在服务器上（FEY-C-29 交互补稿 v1.2 第 4、6 节）：
 * 双击用的表情、“长按消息可以回应”的新人提示。接口由 FEY-C-35 提供（docs/plans/C-35.md）。
 */
export interface GestureSettings {
  /** 我选的双击表情；没选过、或选的暗号后来被删了为 null，界面按本群第一个暗号、没有就 ❤️。 */
  quickReaction: string | null;
  longPressHint: {
    /** 显示过几次，不超过 limit。 */
    shown: number;
    /** 最多显示几次（服务器配置）。 */
    limit: number;
    /** 用长按回应过，以后不再提示。 */
    used: boolean;
    /** 这次进群要不要显示提示；界面只看这一项。 */
    show: boolean;
  };
}

export const GESTURE_API_PATHS = {
  /** GET 我在这个群的手势设置。 */
  gestures: (groupId: string) => `/api/groups/${groupId}/gestures`,
  /** PUT `{ emoji }` 改双击用的表情；`{ emoji: null }` 回到默认。 */
  quickReaction: (groupId: string) => `/api/groups/${groupId}/gestures/quick-reaction`,
  /** POST `{ event }`：shown 新人提示显示了一次；used 用长按回应过。 */
  longPressHint: (groupId: string) => `/api/groups/${groupId}/gestures/long-press-hint`,
} as const;

export const fetchGestures = (groupId: string): Promise<ApiResult<GestureSettings>> =>
  api(GESTURE_API_PATHS.gestures(groupId));

export const saveQuickReaction = (groupId: string, emoji: string): Promise<ApiResult<GestureSettings>> =>
  api(GESTURE_API_PATHS.quickReaction(groupId), { method: "PUT", body: { emoji } });

export const noteLongPressHint = (groupId: string, event: "shown" | "used"): Promise<ApiResult<GestureSettings>> =>
  api(GESTURE_API_PATHS.longPressHint(groupId), { body: { event } });
