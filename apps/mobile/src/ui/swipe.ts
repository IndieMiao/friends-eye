import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { skipPageTransition } from "../router/Router.js";
import { reducedMotion } from "./fx.js";
import { DRAG, DragVelocity } from "./gestures.js";

/**
 * 跟手的页面手势（规范第 7 节）：子页从左边缘右滑返回、群聊在聊天和照片墙之间左右滑切换、列表页在顶部下拉刷新。
 * 只认触摸；起手处在面板里、能蓄力的表情上、横着滚的胶囊行里时不接，免得和长按、超级回应、横滑抢。
 * 跟手的距离写进 CSS 变量，动画时长和曲线在 styles.css。
 */

/** 右滑返回松手后等多久还没换页，就把页面放回来（毫秒）。 */
const LEAVE_FALLBACK_MS = 1000;

/** 不接页面手势的地方。 */
const OWN_GESTURES =
  ".sheet, .press-card, [data-press], .chip-strip, .photo-carousel__track, .photo-picks, input, textarea, select";

function ownsGesture(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWN_GESTURES) !== null;
}

/** 底部面板或长按卡片开着。 */
function sheetOpen(): boolean {
  return document.querySelector(".sheet, .press-veil") !== null;
}

/** 等元素上的过渡或动画走完；没有（减少动态效果、测试环境）就马上。最多等 fallbackMs。 */
function settle(element: Element, fallbackMs = 1000): Promise<void> {
  const running = element.getAnimations?.() ?? [];
  if (running.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, fallbackMs);
    void Promise.allSettled(running.map((animation) => animation.finished)).then(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

// ---------- 上一页的样子 ----------

/** 最多记住几页。 */
const SNAPSHOT_LIMIT = 5;

/** 每一页离开时（新开一页之前）的样子，按历史记录序号存：右滑返回时垫在当前页下面。 */
const snapshots = new Map<number, { node: Element; scrollY: number }>();

/** 新开一页之前记下旧页的样子；同一序号之后的（被新页顶掉的前进记录）一起丢掉。 */
export function rememberPage(idx: number): void {
  const shell = document.querySelector("[data-shell='main']")?.closest(".shell");
  if (!shell) return;
  for (const key of [...snapshots.keys()]) if (key >= idx) snapshots.delete(key);
  snapshots.set(idx, { node: shell.cloneNode(true) as Element, scrollY: window.scrollY });
  while (snapshots.size > SNAPSHOT_LIMIT) {
    const oldest = snapshots.keys().next().value;
    if (oldest === undefined) break;
    snapshots.delete(oldest);
  }
}

/** 历史记录里上一页的样子，没有（直接打开的深链接、刷新过）时为 null。 */
function previousPage(): { node: Element; scrollY: number } | null {
  const state: unknown = window.history.state;
  const idx = state && typeof state === "object" && "idx" in state && typeof state.idx === "number" ? state.idx : 0;
  return snapshots.get(idx - 1) ?? null;
}

/** 把上一页的样子垫在当前页下面：只看不能点，读屏不读。 */
function mountUnderlay(): HTMLElement {
  const under = document.createElement("div");
  under.className = "swipe-under";
  under.setAttribute("aria-hidden", "true");
  under.inert = true;
  const page = previousPage();
  if (page) {
    const copy = page.node.cloneNode(true) as Element;
    // 只是一张样子：别让找当前页的代码找到它。
    for (const marked of copy.querySelectorAll("[data-shell]")) marked.removeAttribute("data-shell");
    under.append(copy);
  }
  document.body.prepend(under);
  if (page) under.scrollTop = page.scrollY;
  return under;
}

// ---------- 右滑返回 ----------

interface Swipe {
  x: number;
  y: number;
  width: number;
  /** 已经认定是右滑，页面跟着手指走。 */
  following: boolean;
  offset: number;
  velocity: DragVelocity;
  under: HTMLElement | null;
}

/**
 * 子页右滑返回：从屏幕左边缘 20px 内起手往右，页面跟手，下面垫着上一页（左移 30%、压暗 8%，跟着拉回原位）。
 * 松手时拖过 1/3 宽或速度够快就返回（当前页右移出），否则弹回；减少动态效果时松手直接到位。
 * 松手要返回时先 mayLeave（有没保存的修改时问一句，不同意就弹回），页面移出后 leave 真正退回上一页。
 * back 为 null 时不接（入口首页、确认前不能离开的一步）。
 */
export function useSwipeBack(back: { mayLeave: () => boolean; leave: () => void } | null): void {
  const latest = useRef(back);
  latest.current = back;
  const enabled = back !== null;

  // 换页时（本页卸掉）和新页挂上在同一次提交里收掉垫着的上一页，不闪一下。
  useLayoutEffect(() => {
    if (!enabled) return;
    const main = document.querySelector<HTMLElement>("[data-shell='main']");
    const shell = main?.closest<HTMLElement>(".shell");
    if (!main || !shell) return;
    // 拖的距离写在 html 上：当前页（.shell）和垫着的上一页（.swipe-under）都要用。
    const root = document.documentElement;
    let swipe: Swipe | null = null;
    let left = false;
    let fallback = 0;
    let live = true;

    const set = (offset: number, width: number) => {
      root.style.setProperty("--swipe-x", `${offset}px`);
      root.style.setProperty("--swipe-progress", String(width > 0 ? Math.min(1, offset / width) : 0));
    };
    /** 跟手、弹回、移出：样式按它加过渡。 */
    const phase = (next: "follow" | "cancel" | "leave") => {
      shell.dataset.swipe = next;
      if (swipe?.under) swipe.under.dataset.swipe = next;
    };
    const reset = () => {
      delete shell.dataset.swipe;
      root.style.removeProperty("--swipe-x");
      root.style.removeProperty("--swipe-progress");
      swipe?.under?.remove();
      swipe = null;
    };

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (left || swipe?.following || !touch || event.touches.length !== 1) return;
      if (touch.clientX > DRAG.edgePx || ownsGesture(event.target) || sheetOpen()) return;
      const velocity = new DragVelocity();
      velocity.add(event.timeStamp, touch.clientX);
      swipe = {
        x: touch.clientX,
        y: touch.clientY,
        width: window.innerWidth,
        following: false,
        offset: 0,
        velocity,
        under: null,
      };
    };

    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      const current = swipe;
      if (!current || !touch) return;
      const dx = touch.clientX - current.x;
      const dy = touch.clientY - current.y;
      if (!current.following) {
        // 方向还没定时也先拦下往右的移动：iOS 上第一下没拦，之后就拦不住页面跟着动了。
        if (Math.hypot(dx, dy) < DRAG.slopPx) {
          if (dx > Math.abs(dy) && event.cancelable) event.preventDefault();
          return;
        }
        // 竖着多、往左、这时已经弹出了面板（长按成立）：不是右滑返回。
        if (dx <= Math.abs(dy) || sheetOpen()) {
          swipe = null;
          return;
        }
        current.following = true;
        current.under = mountUnderlay();
        phase("follow");
      }
      if (event.cancelable) event.preventDefault();
      current.velocity.add(event.timeStamp, touch.clientX);
      current.offset = Math.max(0, dx);
      set(current.offset, current.width);
    };

    const onEnd = (event: TouchEvent) => {
      // 还有手指按着（第二根手指抬起）：手势没完。
      if (event.touches.length > 0) return;
      const current = swipe;
      if (!current?.following) {
        swipe = null;
        return;
      }
      const fling = current.velocity.get() > DRAG.flingPxPerMs;
      const reduced = reducedMotion();
      const commit = (current.offset >= current.width * DRAG.commitRatio || fling) && latest.current?.mayLeave();
      if (!commit) {
        phase("cancel");
        set(0, current.width);
        if (reduced) reset();
        else void settle(main).then(() => live && swipe === current && reset());
        return;
      }
      // 当前页右移出，走完再真正退回；换页时页面卸掉，垫着的上一页一起收掉（见下面的清理）。
      left = true;
      phase("leave");
      set(current.width, current.width);
      void (reduced ? Promise.resolve() : settle(main)).then(() => {
        // 移出的这一会儿里页面已经因为别的原因换掉了：不再退一次。
        if (!live) return;
        skipPageTransition();
        latest.current?.leave();
        // 万一没有换页（浏览器拦下了返回），一会儿后把页面放回来。
        fallback = window.setTimeout(() => {
          left = false;
          reset();
        }, LEAVE_FALLBACK_MS);
      });
    };

    const onCancel = () => {
      if (!swipe?.following || left) {
        swipe = null;
        return;
      }
      reset();
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onCancel);
    return () => {
      live = false;
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onCancel);
      window.clearTimeout(fallback);
      reset();
    };
  }, [enabled]);
}

// ---------- 左右滑切换（群聊的聊天 / 照片墙） ----------

/** 左右滑切换不在这些地方起手：导航栏（切换条自己能点）、入口栏、底部输入条、右下角的主操作。 */
const SWITCH_OUTSIDE = "[data-shell='navbar'], [data-shell='tabbar'], .page-footer, .floating-action";

/** 别的跟手手势正在走（右滑返回、下拉刷新）。 */
function otherDragActive(): boolean {
  return document.querySelector(".shell[data-swipe], .page[data-pull]") !== null;
}

interface SwitchDrag {
  x: number;
  y: number;
  width: number;
  /** 往哪边换：1 是下一种（手指往左），-1 是上一种（手指往右）；0 是方向还没定。 */
  toward: 1 | -1 | 0;
  offset: number;
  velocity: DragVelocity;
}

export interface SwipeSwitcher {
  /** 当前是第几种（从 0 起）。 */
  index: number;
  count: number;
  onSwitch: (next: number) => void;
}

/**
 * 同一页里几种展示之间左右滑切换（群聊“聊天 / 照片墙”，规范第 7 节）：在页面中间横着滑，内容跟着手指走，
 * 顶部切换条的白块按拖过的比例跟着移；松手时拖过 1/3 宽或甩得够快就换到相邻那一种，否则弹回。
 * 往左滑换下一种、往右滑换上一种；第一种再往右、最后一种再往左不接。
 * 从左边缘起手的是右滑返回；面板、长按卡片开着，起手在能蓄力的表情、横滑的胶囊行、输入框、导航栏、底部输入条上都不接；
 * 竖着多的是滚动，浏览器已经开始滚了（移动不能拦）也不接。
 * 拖的距离写在 html 上：--view-swipe-x（像素）、--view-swipe-progress（朝切换方向拖过的比例，带正负，切换条用）、
 * --view-swipe-amount（不带正负，减少动态效果时内容变淡用）；阶段写在 html 的 data-view-swipe（follow、cancel）。
 * switcher 为 null 时不接。
 */
export function useSwipeSwitch(switcher: SwipeSwitcher | null): void {
  const latest = useRef(switcher);
  latest.current = switcher;
  const enabled = switcher !== null;

  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    let drag: SwitchDrag | null = null;
    let live = true;

    const set = (offset: number, width: number, toward: number) => {
      const amount = width > 0 ? Math.min(1, Math.abs(offset) / width) : 0;
      root.style.setProperty("--view-swipe-x", `${offset}px`);
      root.style.setProperty("--view-swipe-progress", String(amount * toward));
      root.style.setProperty("--view-swipe-amount", String(amount));
    };
    const reset = () => {
      delete root.dataset.viewSwipe;
      root.style.removeProperty("--view-swipe-x");
      root.style.removeProperty("--view-swipe-progress");
      root.style.removeProperty("--view-swipe-amount");
      drag = null;
    };

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      // 拉着的时候又按下一根手指：不重新起手。
      if (drag?.toward) return;
      drag = null;
      if (!touch || event.touches.length !== 1 || touch.clientX <= DRAG.edgePx) return;
      const target = event.target;
      if (ownsGesture(target) || (target instanceof Element && target.closest(SWITCH_OUTSIDE))) return;
      if (sheetOpen() || otherDragActive() || root.dataset.viewSwipe) return;
      const velocity = new DragVelocity();
      velocity.add(event.timeStamp, touch.clientX);
      drag = { x: touch.clientX, y: touch.clientY, width: window.innerWidth, toward: 0, offset: 0, velocity };
    };

    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      const current = drag;
      const state = latest.current;
      if (!current || !touch || !state) return;
      const dx = touch.clientX - current.x;
      const dy = touch.clientY - current.y;
      if (!current.toward) {
        if (Math.hypot(dx, dy) < DRAG.slopPx) return;
        const toward = dx < 0 ? 1 : -1;
        const next = state.index + toward;
        // 竖着多、浏览器已经在滚、那边没有了、这时已经弹出了面板（长按成立）、别的手势接了：不是切换。
        const vertical = Math.abs(dx) <= Math.abs(dy);
        if (vertical || !event.cancelable || next < 0 || next >= state.count || sheetOpen() || otherDragActive()) {
          drag = null;
          return;
        }
        current.toward = toward;
        root.dataset.viewSwipe = "follow";
      }
      if (event.cancelable) event.preventDefault();
      current.velocity.add(event.timeStamp, touch.clientX);
      current.offset = current.toward === 1 ? Math.min(0, dx) : Math.max(0, dx);
      set(current.offset, current.width, current.toward);
    };

    const onEnd = (event: TouchEvent) => {
      // 还有手指按着（第二根手指抬起）：手势没完。
      if (event.touches.length > 0) return;
      const current = drag;
      const state = latest.current;
      if (!current?.toward || !state) {
        drag = null;
        return;
      }
      const fling = current.velocity.get() * -current.toward > DRAG.flingPxPerMs;
      const next = state.index + current.toward;
      if ((Math.abs(current.offset) >= current.width * DRAG.commitRatio || fling) && next >= 0 && next < state.count) {
        // 换过去：新的那一种从拖的方向进来（动画在 styles.css），切换条的白块从拖到的地方滑到位。
        state.onSwitch(next);
        reset();
        return;
      }
      root.dataset.viewSwipe = "cancel";
      set(0, current.width, current.toward);
      const area = document.querySelector(".view-swipe");
      void (area ? settle(area) : Promise.resolve()).then(() => {
        if (live && drag === current) reset();
      });
    };

    const onCancel = () => {
      if (drag?.toward) reset();
      drag = null;
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onCancel);
    return () => {
      live = false;
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onCancel);
      reset();
    };
  }, [enabled]);
}

// ---------- 下拉刷新 ----------

type PullPhase = "pull" | "armed" | "refreshing" | "settling";

/**
 * 列表页在最顶上往下拉刷新：页面只跟手指走一半，拉过 64 出转圈（轻震一下），松手刷新，刷完 200 收回。
 * 拉的距离写进 page 的 --pull、--pull-progress，阶段写进 data-pull；转圈由页面根据 data-pull 显示。
 * onRefresh 为 null 时不接。
 */
export function usePullRefresh(page: RefObject<HTMLElement | null>, onRefresh: (() => Promise<unknown>) | null): void {
  const latest = useRef(onRefresh);
  latest.current = onRefresh;
  const enabled = onRefresh !== null;

  useEffect(() => {
    const element = page.current;
    if (!enabled || !element) return;
    let start: { x: number; y: number; following: boolean } | null = null;
    let phase: PullPhase | null = null;
    let live = true;

    const set = (pull: number) => {
      element.style.setProperty("--pull", `${pull}px`);
      element.style.setProperty("--pull-progress", String(Math.min(1, pull / DRAG.pullThresholdPx)));
    };
    const enter = (next: PullPhase | null) => {
      phase = next;
      if (next) element.dataset.pull = next;
      else delete element.dataset.pull;
      element.toggleAttribute("aria-busy", next === "refreshing");
    };
    const idle = () => {
      enter(null);
      element.style.removeProperty("--pull");
      element.style.removeProperty("--pull-progress");
    };
    /** 收回：减少动态效果时直接回去。 */
    const collapse = async () => {
      enter("settling");
      set(0);
      if (!reducedMotion()) await settle(element);
      if (live && phase === "settling") idle();
    };

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      // 拉着的时候又按下一根手指、或者还在刷新和收回：不重新起手。
      if (phase || start?.following) return;
      start = null;
      if (!touch || event.touches.length !== 1 || window.scrollY > 0) return;
      if (ownsGesture(event.target) || sheetOpen()) return;
      start = { x: touch.clientX, y: touch.clientY, following: false };
    };

    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch || (phase !== null && phase !== "pull" && phase !== "armed")) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!start.following) {
        // 方向还没定时也先拦下往下的移动，免得 iOS 先把整页拉出橡皮筋。
        if (Math.hypot(dx, dy) < DRAG.slopPx) {
          if (dy > Math.abs(dx) && window.scrollY <= 0 && event.cancelable) event.preventDefault();
          return;
        }
        // 往上、横着多、页面已经滚下去了、这时已经弹出了面板（长按成立）：不是下拉刷新。
        if (dy <= Math.abs(dx) || window.scrollY > 0 || sheetOpen()) {
          start = null;
          return;
        }
        start.following = true;
        enter("pull");
      }
      if (event.cancelable) event.preventDefault();
      const pull = Math.max(0, dy) * DRAG.pullDamping;
      set(pull);
      const armed = pull >= DRAG.pullThresholdPx;
      if (armed && phase === "pull") navigator.vibrate?.(DRAG.pullVibrateMs);
      enter(armed ? "armed" : "pull");
    };

    const onEnd = (event: TouchEvent) => {
      // 还有手指按着（第二根手指抬起）：手势没完。
      if (event.touches.length > 0) return;
      const was = start;
      start = null;
      if (!was?.following) return;
      if (phase !== "armed") {
        void collapse();
        return;
      }
      enter("refreshing");
      set(DRAG.pullThresholdPx);
      void (latest.current?.() ?? Promise.resolve())
        .catch(() => {
          // 刷新失败由页面原位提示，转圈照样收回。
        })
        .then(() => {
          if (live) void collapse();
        });
    };

    const onCancel = () => {
      const was = start;
      start = null;
      if (was?.following && (phase === "pull" || phase === "armed")) void collapse();
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onCancel);
    return () => {
      live = false;
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onCancel);
      idle();
    };
  }, [enabled, page]);
}
