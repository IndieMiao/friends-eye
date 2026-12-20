/**
 * 消息手势的个人设置：双击用的表情、新人长按提示（FEY-C-35，依据 FEY-C-29 设计说明 v1.2 第 4、6、8 节）。
 * 跟着账号存在服务器上，每个群各一份；换手机读到的一样。界面见 FEY-C-33。
 */

export const GESTURE_API_PATHS = {
  /** GET 我在这个群的手势设置。 */
  gestures: (groupId: string) => `/api/groups/${groupId}/gestures`,
  /** PUT `{ emoji }` 改双击用的表情；`{ emoji: null }` 回到默认。返回最新的手势设置。 */
  quickReaction: (groupId: string) => `/api/groups/${groupId}/gestures/quick-reaction`,
  /** POST `{ event }` 记一次新人长按提示的显示（shown）或“用长按回应过”（used）。返回最新的手势设置。 */
  longPressHint: (groupId: string) => `/api/groups/${groupId}/gestures/long-press-hint`,
} as const;

/** 新人长按提示“长按消息可以回应”的状态。 */
export interface LongPressHintState {
  /** 在这个群已经显示过几次；到 limit 后不再增加。 */
  shown: number;
  /** 最多显示几次（服务器配置，默认 2）。 */
  limit: number;
  /** 在这个群用长按回应过；用过之后不再提示。 */
  used: boolean;
  /** 这次进群要不要显示提示：没用过长按回应，且 shown 小于 limit。界面只看这一项决定显示与否。 */
  show: boolean;
}

export interface GestureSettings {
  /**
   * 我在这个群选的双击表情。没选过、选的暗号后来被群里删掉时为 null，
   * 界面按“本群第一个暗号，没有暗号就 ❤️”取默认。
   * 选的是本群暗号、之后暗号换了表情时，返回暗号现在的表情。
   */
  quickReaction: string | null;
  longPressHint: LongPressHintState;
}

export interface SetQuickReactionRequest {
  /** 一个系统 Emoji（本群暗号也是系统 Emoji）；null 表示回到默认。 */
  emoji: string | null;
}

/** shown：这次进群显示了一次提示；used：用长按回应过一次。 */
export type LongPressHintEvent = "shown" | "used";
export const LONG_PRESS_HINT_EVENTS: readonly LongPressHintEvent[] = ["shown", "used"];

export interface LongPressHintRequest {
  event: LongPressHintEvent;
}
