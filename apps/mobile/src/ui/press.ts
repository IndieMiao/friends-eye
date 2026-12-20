import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";

/**
 * 回应表情的按压手势（FEY-C-16 设计说明 v2 第 3 节）：
 * 按住不超过 TAP_MAX_MS 松手是点按，交给按钮自己的 onClick（跟上或撤回）；
 * 按住超过 TAP_MAX_MS 开始蓄力，再按 CHARGE_MS 蓄满，蓄满后松手发超级回应。
 * 没蓄满就松手、手指移出按钮超过 SLIDE_CANCEL_PX、页面滚动、系统打断（来电、切到后台、失去焦点）都算取消，不提交。
 * 按住多久按事件自带的时间戳算，主线程卡顿时也不会把点按误判成长按。
 */

export const TAP_MAX_MS = 220;
export const CHARGE_MS = 650;
export const SLIDE_CANCEL_PX = 24;

export interface PressHandlers {
  /** 手指按下：可以先去读次数。 */
  onDown?: () => void;
  /** 按住超过点按时长：开始蓄力。返回 false 表示不能蓄力（今天用完了），之后松手什么也不做。 */
  onChargeStart: (element: HTMLElement) => boolean;
  /** 蓄满。 */
  onChargeFull: () => void;
  /** 蓄力结束：sent 为 true 是蓄满后松手，接着会调 onSend；false 是取消。 */
  onChargeEnd: (sent: boolean) => void;
  onSend: (element: HTMLElement) => void;
}

/** 摊到按钮上的属性。 */
export interface PressProps {
  "data-press": "super";
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void;
}

type Phase = "press" | "charging" | "full" | "out";

interface Press {
  element: HTMLElement;
  pointerId: number;
  startedAt: number;
  phase: Phase;
  timers: number[];
  handlers: PressHandlers;
}

let active: Press | null = null;
/** 长按以后浏览器补发的那次 click 不能再算成点按。 */
const swallow = new WeakSet<HTMLElement>();

function stopListening(): void {
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", onUp);
  window.removeEventListener("pointercancel", onInterrupt);
  window.removeEventListener("scroll", onInterrupt, true);
  window.removeEventListener("blur", onInterrupt);
  document.removeEventListener("visibilitychange", onHidden);
}

function listen(): void {
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onInterrupt);
  window.addEventListener("scroll", onInterrupt, { capture: true, passive: true });
  window.addEventListener("blur", onInterrupt);
  document.addEventListener("visibilitychange", onHidden);
}

function settle(press: Press): void {
  for (const timer of press.timers) window.clearTimeout(timer);
  if (active === press) active = null;
  stopListening();
}

function swallowClick(element: HTMLElement): void {
  swallow.add(element);
  // 有的浏览器长按以后不补发 click：过一会儿就不再拦，免得吞掉下一次真正的点按。
  window.setTimeout(() => swallow.delete(element), 600);
}

function begin(press: Press): void {
  if (active !== press) return;
  if (!press.element.isConnected) {
    cancel();
    return;
  }
  if (!press.handlers.onChargeStart(press.element)) {
    press.phase = "out";
    return;
  }
  press.phase = "charging";
  press.timers.push(
    window.setTimeout(() => {
      if (active !== press || press.phase !== "charging") return;
      press.phase = "full";
      press.handlers.onChargeFull();
    }, CHARGE_MS),
  );
}

/** 取消当前的按压：回到原样，不提交。 */
export function cancel(): void {
  const press = active;
  if (!press) return;
  settle(press);
  if (press.phase !== "press") swallowClick(press.element);
  if (press.phase === "charging" || press.phase === "full") press.handlers.onChargeEnd(false);
}

function onInterrupt(): void {
  cancel();
}

function onHidden(): void {
  if (document.hidden) cancel();
}

function onMove(event: PointerEvent): void {
  const press = active;
  if (!press || event.pointerId !== press.pointerId) return;
  const box = press.element.getBoundingClientRect();
  const outside = Math.max(
    box.left - event.clientX,
    event.clientX - box.right,
    box.top - event.clientY,
    event.clientY - box.bottom,
  );
  if (outside > SLIDE_CANCEL_PX) cancel();
}

function onUp(event: PointerEvent): void {
  const press = active;
  if (!press || event.pointerId !== press.pointerId) return;
  settle(press);
  const held = event.timeStamp - press.startedAt;
  const charged = held >= TAP_MAX_MS + CHARGE_MS;
  const { element, handlers } = press;
  switch (press.phase) {
    case "press":
      // 计时器还没来得及跑（主线程卡顿）：按时间戳判断。
      if (held <= TAP_MAX_MS) return;
      swallowClick(element);
      if (charged && handlers.onChargeStart(element)) {
        handlers.onChargeEnd(true);
        handlers.onSend(element);
      }
      return;
    case "out":
      swallowClick(element);
      return;
    case "charging":
    case "full": {
      swallowClick(element);
      const sent = press.phase === "full" || charged;
      handlers.onChargeEnd(sent);
      if (sent) handlers.onSend(element);
      return;
    }
  }
}

/** 给一个表情按钮绑上按压手势；点按仍然走按钮自己的 onClick。 */
export function pressProps(handlers: PressHandlers): PressProps {
  return {
    "data-press": "super",
    onPointerDown: (event) => {
      if (event.button > 0 || active) return;
      const element = event.currentTarget;
      handlers.onDown?.();
      const press: Press = {
        element,
        pointerId: event.pointerId,
        startedAt: event.timeStamp,
        phase: "press",
        timers: [],
        handlers,
      };
      active = press;
      listen();
      press.timers.push(window.setTimeout(() => begin(press), TAP_MAX_MS));
    },
    // 长按不弹系统菜单（安卓 Chrome 的“复制、分享”，iPhone 的放大镜由样式关掉）。
    onContextMenu: (event) => event.preventDefault(),
    onClickCapture: (event) => {
      if (!swallow.has(event.currentTarget)) return;
      swallow.delete(event.currentTarget);
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
