import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type TouchEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/**
 * 消息区手势的判定时长和距离（FEY-C-29 交互补稿 v1.2 第 5.2 节、第 10 节的默认值）。
 * 改这里就改全部消息和照片的判定。
 */
export const GESTURE = {
  /** 按住多久算长按（毫秒）。 */
  longPressMs: 450,
  /** 按住多久开始给“缩一下”的反馈。 */
  pressFeedbackMs: 150,
  /** 长按、单击过程中手指移动超过这么多（像素）就取消。 */
  moveTolerancePx: 10,
  /** 一下按住不超过这么久才算点（双击里的每一下、单击照片）。 */
  tapMaxMs: 200,
  /** 两次抬起间隔不超过这么久算双击；单击照片也要等这么久确认没有第二下。 */
  doubleTapGapMs: 280,
  /** 双击两下落点相距不超过这么多（像素）。 */
  doubleTapDistancePx: 24,
  /** 长按成立时轻震多久（支持的手机）。 */
  vibrateMs: 10,
  /** 长按松手后多久内的那一次 click 吞掉：触屏松手时浏览器补发的 click 会落到刚弹出的面板上。 */
  swallowClickMs: 400,
  /** 点了立即换页的链接（照片墙的评论缩略）：换页后这么久里的点按都不响应，双击的第二下不落到新页面上。 */
  afterNavigateMs: 500,
} as const;

/**
 * 跟手的拖动（规范第 7 节：右滑返回、下滑关面板、下拉刷新）。拖动的动效时长和曲线在 styles.css，用设计变量。
 */
export const DRAG = {
  /** 手指移动超过这么多（像素）才认定方向：横着多就是横滑，竖着多就是上下拖。 */
  slopPx: 10,
  /** 右滑返回只从屏幕左边缘这么宽（像素）里起手。 */
  edgePx: 20,
  /** 松手时拖过了宽或高的这么多就算数（返回、关面板）。 */
  commitRatio: 1 / 3,
  /** 松手时手指速度超过这么快（像素/毫秒）也算数。 */
  flingPxPerMs: 0.5,
  /** 面板高度量不到时（还没排版）至少下滑这么多（像素）才关。 */
  sheetMinClosePx: 64,
  /** 下拉刷新：页面只跟着手指走一半。 */
  pullDamping: 0.5,
  /** 下拉刷新：页面拉下来这么多（像素）出转圈，松手就刷新。 */
  pullThresholdPx: 64,
  /** 下拉刷新过阈值时轻震多久（支持的手机）。 */
  pullVibrateMs: 10,
} as const;

/** 松手时的速度：取最后两次移动之间的速度（像素/毫秒），没有移动时为 0。 */
export class DragVelocity {
  private samples: { at: number; value: number }[] = [];

  add(at: number, value: number): void {
    this.samples.push({ at, value });
    if (this.samples.length > 2) this.samples.shift();
  }

  /** 沿正方向的速度。 */
  get(): number {
    const [from, to] = this.samples;
    if (!from || !to || to.at <= from.at) return 0;
    return (to.value - from.value) / (to.at - from.at);
  }
}

const TAP_EVENTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu"] as const;

/**
 * 接下来 ms 毫秒里的点按在捕获阶段全部拦下：点了马上换页的地方，手指的第二下会落到新页面上
 * （讨论页的“回复”、照片）。只拦点按，不拦滚动。
 */
export function ignoreTaps(ms: number): void {
  const block = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  for (const type of TAP_EVENTS) window.addEventListener(type, block, true);
  window.setTimeout(() => {
    for (const type of TAP_EVENTS) window.removeEventListener(type, block, true);
  }, ms);
}

/**
 * 长按成立后松手，浏览器会在手指位置补发一次 mousedown/mouseup/click。面板是按着的时候弹出来的，
 * 这次 click 会落在面板的遮罩或操作项上，把面板关掉或者执行操作项。松手后一小段时间里的第一次 click 在捕获阶段吞掉。
 * 反过来也一样：面板里长按发出超级回应时面板先关掉，补发的 click 会落到面板后面的时间线上。
 */
export function swallowNextClick(): void {
  const until = performance.now() + GESTURE.swallowClickMs;
  const stop = () => {
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("pointerdown", stop, true);
    window.clearTimeout(timer);
  };
  const onClick = (event: Event) => {
    stop();
    if (performance.now() > until) return;
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", onClick, true);
  // 补发的鼠标事件不带 pointerdown：又按下了就是用户新的一下，不再吞。
  window.addEventListener("pointerdown", stop, true);
  const timer = window.setTimeout(stop, GESTURE.swallowClickMs);
}

export interface PressHandlers {
  /** 长按成立；键盘上的菜单键、Shift+F10 和鼠标右键也走这里。 */
  onLongPress?: (() => void) | undefined;
  /** 双击（每下都是短按、间隔和距离都够近）；point 是第二下按下的位置（视口坐标）。 */
  onDoubleTap?: ((point: { x: number; y: number }) => void) | undefined;
  /** 单击；有 onDoubleTap 时要等 doubleTapGapMs 确认没有第二下。 */
  onTap?: (() => void) | undefined;
  /** 没有经过手指或鼠标的激活：键盘回车、空格，读屏的“激活”。 */
  onActivate?: (() => void) | undefined;
}

interface Press {
  id: number;
  x: number;
  y: number;
  at: number;
  /** 移动过头、滚动等，这一下作废。 */
  cancelled: boolean;
  /** 长按已经触发。 */
  fired: boolean;
  /** 手指（或笔）按的，松手后浏览器会补发鼠标事件和 click。 */
  touch: boolean;
}

/**
 * 消息区的长按、双击、单击判定（交互补稿第 5 节）：按下的位置决定一切，只在挂了这些处理的元素上判定；
 * 按住 0.2–0.45 秒松手什么都不做；移动、滚动、切后台都算取消。系统长按菜单由样式关掉（user-select、touch-callout）。
 * 返回要展开到元素上的事件处理，以及“按住中”（给缩一下的反馈）。
 */
export function usePressGestures(handlers: PressHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  const press = useRef<Press | null>(null);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);
  const timers = useRef<{ feedback?: number; long?: number; tap?: number }>({});
  /** 刚走完一次手指或鼠标操作：紧跟着的 click 不再当作激活。 */
  const pointerUntil = useRef(0);
  /** 这一下手指长按已经出了面板：松手的 touchend 要拦下浏览器补发的鼠标事件和 click。 */
  const firedTouch = useRef(false);
  const [pressing, setPressing] = useState(false);

  const clearPress = useCallback(() => {
    window.clearTimeout(timers.current.feedback);
    window.clearTimeout(timers.current.long);
    setPressing(false);
  }, []);

  const cancel = useCallback(() => {
    if (press.current) press.current.cancelled = true;
    clearPress();
  }, [clearPress]);

  useEffect(() => {
    const onScroll = () => {
      if (press.current && !press.current.fired) cancel();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") cancel();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("visibilitychange", onHidden);
      window.clearTimeout(timers.current.feedback);
      window.clearTimeout(timers.current.long);
      window.clearTimeout(timers.current.tap);
    };
  }, [cancel]);

  const props = useMemo(
    () => ({
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        const now = performance.now();
        press.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          at: now,
          cancelled: false,
          fired: false,
          touch: event.pointerType !== "mouse",
        };
        pointerUntil.current = Number.POSITIVE_INFINITY;
        firedTouch.current = false;
        // 手指或鼠标拖出这个元素也照样收到抬起和移动，长按状态不会悬着。
        try {
          event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
          // 不是浏览器正在跟踪的指针（脚本派发的事件）时没法捕获，照常判定。
        }
        clearPress();
        timers.current.feedback = window.setTimeout(() => setPressing(true), GESTURE.pressFeedbackMs);
        if (latest.current.onLongPress) {
          timers.current.long = window.setTimeout(() => {
            const current = press.current;
            if (!current || current.cancelled) return;
            current.fired = true;
            firedTouch.current = current.touch;
            setPressing(false);
            lastTap.current = null;
            window.clearTimeout(timers.current.tap);
            navigator.vibrate?.(GESTURE.vibrateMs);
            latest.current.onLongPress?.();
          }, GESTURE.longPressMs);
        }
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const current = press.current;
        if (!current || current.cancelled || current.fired || current.id !== event.pointerId) return;
        if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > GESTURE.moveTolerancePx) cancel();
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        const current = press.current;
        press.current = null;
        clearPress();
        pointerUntil.current = performance.now() + GESTURE.doubleTapGapMs * 2;
        if (current?.fired) swallowNextClick();
        if (!current || current.id !== event.pointerId || current.cancelled || current.fired) return;
        const now = performance.now();
        if (now - current.at > GESTURE.tapMaxMs) return;
        const { onDoubleTap, onTap } = latest.current;
        const previous = lastTap.current;
        if (
          onDoubleTap &&
          previous &&
          now - previous.at <= GESTURE.doubleTapGapMs &&
          Math.hypot(current.x - previous.x, current.y - previous.y) <= GESTURE.doubleTapDistancePx
        ) {
          lastTap.current = null;
          window.clearTimeout(timers.current.tap);
          onDoubleTap({ x: current.x, y: current.y });
          return;
        }
        lastTap.current = { x: current.x, y: current.y, at: now };
        if (!onTap) return;
        if (!onDoubleTap) {
          onTap();
          return;
        }
        window.clearTimeout(timers.current.tap);
        timers.current.tap = window.setTimeout(() => {
          lastTap.current = null;
          latest.current.onTap?.();
        }, GESTURE.doubleTapGapMs);
      },
      onTouchEnd(event: TouchEvent<HTMLElement>) {
        // 长按出了面板：不让浏览器在松手处补发鼠标事件和 click（click 另有 swallowNextClick 兜底）。
        if (!firedTouch.current) return;
        firedTouch.current = false;
        if (event.cancelable) event.preventDefault();
      },
      onPointerCancel() {
        press.current = null;
        clearPress();
        pointerUntil.current = performance.now() + GESTURE.doubleTapGapMs * 2;
      },
      onClick(event: MouseEvent<HTMLElement>) {
        // 手指和鼠标的点由上面判定（包括链接的跳转），这里只接键盘和读屏的激活。
        event.preventDefault();
        if (performance.now() < pointerUntil.current) return;
        latest.current.onActivate?.();
      },
      onContextMenu(event: MouseEvent<HTMLElement>) {
        event.preventDefault();
        // 触屏长按时系统也会发 contextmenu，交给计时判定；鼠标右键直接打开。
        if (press.current) return;
        latest.current.onLongPress?.();
      },
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          latest.current.onLongPress?.();
        } else if (event.target === event.currentTarget && !["A", "BUTTON"].includes(event.currentTarget.tagName)) {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            latest.current.onActivate?.();
          }
        }
      },
    }),
    [cancel, clearPress],
  );

  return { props, pressing };
}
