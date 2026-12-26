import {
  createContext,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { useBackClose } from "../router/Router.js";
import { Button, ErrorText, FailableAction } from "./atoms.js";
import { reducedMotion } from "./fx.js";
import { DRAG, DragVelocity } from "./gestures.js";
import { Icon, type IconName } from "./Icon.js";
import { List, Row } from "./List.js";

/** 从把手往上拖超过这么多（像素）松手就展开（全部表情面板）。 */
export const SHEET_EXPAND_PX = 80;

/** 退场动画最多等这么久（毫秒）：动画被打断、没有结束事件时也照样关上。 */
const LEAVE_FALLBACK_MS = 1000;

/** 调了 onClose 过这么久面板还在（页面这时不让关，比如正在提交），就把面板放回来（毫秒）。 */
const REFUSED_CLOSE_MS = 100;

/** 面板里的“取消”等按钮用它关面板：和点外面、按 Esc 一样先滑出再关。 */
const SheetDismissContext = createContext<() => void>(() => {});

export function useSheetDismiss(): () => void {
  return useContext(SheetDismissContext);
}

interface Drag {
  /** 把手上按下的指针；从面板顶部下滑（触摸）时为 null。 */
  pointerId: number | null;
  /** 起手的横坐标：横着多的是在横滑或蓄力，不跟。 */
  fromX: number;
  from: number;
  /** 已经认定是往下拖，面板跟着手指走。 */
  following: boolean;
  /** 往下拖了多少（像素，不小于 0）。 */
  offset: number;
  /** 一共移动了多少，往上为负（把手往上拖展开）。 */
  moved: number;
  velocity: DragVelocity;
}

interface SheetProps {
  /** 读屏念的面板名；有 title 时可省略，用标题。 */
  label?: string;
  /** 面板标题（进群后的“邀请几位朋友”）。 */
  title?: ReactNode;
  /** 标题下面的一句正文。 */
  detail?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** 面板的 data-ui，页面样式按它区分是哪种面板。 */
  ui?: string;
  /** dim：压暗后面的页面；clear：后面不压暗（长按消息时由页面自己把其余内容调淡、高亮那一条）。 */
  scrim?: "dim" | "clear";
  /** auto：按内容高，超高时面板里滚动；tall：固定高（全部表情面板）；full：几乎全屏。 */
  size?: "auto" | "tall" | "full";
  /** 传了就能从把手往上拖展开。 */
  onExpand?: (() => void) | undefined;
}

/**
 * 从底部弹出的面板（表情面板、长按消息的操作面板、进群后的邀请提示）：点面板外面、按 Esc、按系统返回、
 * 从把手往下拖都会关闭，按内容高的面板在顶部往下滑也会关闭；内容超高时面板里滚动。
 * 往下拖时面板跟着手指走，松手时拖过面板高的 1/3 或速度够快就滑出关上，否则弹回（规范第 7 节）。
 * 面板自己关（点外面、Esc、返回、下拖、useSheetDismiss）时先滑出再调 onClose；页面直接卸掉面板时不等动画。
 */
export function Sheet({
  label,
  title,
  detail,
  onClose,
  children,
  ui = "sheet",
  scrim = "dim",
  size = "auto",
  onExpand,
}: SheetProps) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const drag = useRef<Drag | null>(null);
  const leaving = useRef(false);
  const mounted = useRef(true);
  /** 在遮罩上按下过：只有在遮罩上按下、又在遮罩上抬起才算点面板外面（长按松手补发的 click 不算）。 */
  const scrimDown = useRef(false);

  /** 调 onClose；页面没让关（面板还挂着）时把面板放回原位，下次还能关。 */
  const closeNow = useCallback(() => {
    if (!mounted.current) return;
    close.current();
    window.setTimeout(() => {
      const sheet = root.current;
      if (!mounted.current || !sheet) return;
      leaving.current = false;
      delete sheet.dataset.leaving;
      sheet.style.removeProperty("--sheet-drag");
      sheet.style.removeProperty("--sheet-drag-progress");
    }, REFUSED_CLOSE_MS);
  }, []);

  /** 先滑出（减少动态效果时淡出）再关；松手下拖关的、减少动态效果时直接关。 */
  const dismiss = useCallback(
    (fromDrag = false) => {
      if (leaving.current) return;
      leaving.current = true;
      const sheet = root.current;
      if (!sheet || (fromDrag && reducedMotion())) {
        closeNow();
        return;
      }
      sheet.dataset.leaving = "";
      const parts = [sheet, ...sheet.querySelectorAll(":scope > .sheet__scrim, :scope > .sheet__panel")];
      const running = parts.flatMap((part) => part.getAnimations?.() ?? []);
      if (running.length === 0) {
        closeNow();
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(fallback);
        closeNow();
      };
      const fallback = window.setTimeout(finish, LEAVE_FALLBACK_MS);
      void Promise.allSettled(running.map((animation) => animation.finished)).then(finish);
    },
    [closeNow],
  );
  useBackClose(dismiss);

  useEffect(() => {
    mounted.current = true;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      mounted.current = false;
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [dismiss]);

  /** 面板跟着手指：拖动中不加过渡，遮罩按拖过的比例变淡。 */
  const follow = (offset: number) => {
    const sheet = root.current;
    if (!sheet) return;
    const height = panel.current?.getBoundingClientRect().height ?? 0;
    sheet.dataset.dragging = "";
    sheet.style.setProperty("--sheet-drag", `${offset}px`);
    sheet.style.setProperty("--sheet-drag-progress", String(height > 0 ? Math.min(1, offset / height) : 0));
  };

  const startDrag = (pointerId: number | null, x: number, y: number, at: number) => {
    const velocity = new DragVelocity();
    velocity.add(at, y);
    drag.current = { pointerId, fromX: x, from: y, following: pointerId !== null, offset: 0, moved: 0, velocity };
  };

  /** track 为 false 时不计速度（松手那一下的位置）。 */
  const moveDrag = (x: number, y: number, at: number, track = true) => {
    const current = drag.current;
    if (!current) return;
    current.moved = y - current.from;
    if (track) current.velocity.add(at, y);
    if (!current.following) {
      // 从面板顶部下滑：先看方向，往上是在滚面板里的内容，横着多是在横滑，都不跟。
      const dx = Math.abs(x - current.fromX) || 0;
      if (Math.hypot(dx, current.moved) < DRAG.slopPx) return;
      if (current.moved <= dx || (panel.current?.scrollTop ?? 0) > 0) {
        drag.current = null;
        return;
      }
      current.following = true;
    }
    current.offset = Math.max(0, current.moved);
    follow(current.offset);
  };

  /** 松手：拖过面板高的 1/3 或速度够快就关，把手往上拖够了就展开，否则弹回。 */
  const endDrag = (x: number | undefined, y: number | undefined, at: number) => {
    if (y !== undefined && drag.current && y !== drag.current.from + drag.current.moved)
      moveDrag(x ?? drag.current.fromX, y, at, false);
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    const sheet = root.current;
    if (sheet) delete sheet.dataset.dragging;
    const height = panel.current?.getBoundingClientRect().height ?? 0;
    const limit = Math.max(height * DRAG.commitRatio, DRAG.sheetMinClosePx);
    const fling = current.velocity.get() > DRAG.flingPxPerMs && current.offset > DRAG.slopPx;
    if (current.offset >= limit || fling) {
      dismiss(true);
      return;
    }
    sheet?.style.removeProperty("--sheet-drag");
    sheet?.style.removeProperty("--sheet-drag-progress");
    if (current.pointerId !== null && current.moved < -SHEET_EXPAND_PX) onExpand?.();
  };

  const cancelDrag = () => {
    drag.current = null;
    const sheet = root.current;
    if (!sheet) return;
    delete sheet.dataset.dragging;
    sheet.style.removeProperty("--sheet-drag");
    sheet.style.removeProperty("--sheet-drag-progress");
  };

  const onHandleDown = (event: PointerEvent<HTMLSpanElement>) => {
    startDrag(event.pointerId, event.clientX, event.clientY, event.timeStamp);
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 不是浏览器正在跟踪的指针时没法捕获，松手照样判定。
    }
  };
  const onHandleMove = (event: PointerEvent<HTMLSpanElement>) => {
    if (drag.current?.pointerId === event.pointerId) moveDrag(event.clientX, event.clientY, event.timeStamp);
  };
  const onHandleUp = (event: PointerEvent<HTMLSpanElement>) => {
    if (drag.current?.pointerId === event.pointerId) endDrag(event.clientX, event.clientY, event.timeStamp);
  };

  // 固定高的面板（全部表情）里面自己滚动，整块下滑会和滚动抢，只从把手拖。把手上的触摸由指针事件处理；
  // 按在能蓄力的表情上是在发超级回应，不拖面板。
  const swipe = size === "auto";
  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    const owned = event.target instanceof Element && event.target.closest(".sheet__handle, [data-press]");
    const atTop = (panel.current?.scrollTop ?? 0) <= 0;
    if (swipe && atTop && !owned && touch && event.touches.length === 1)
      startDrag(null, touch.clientX, touch.clientY, event.timeStamp);
    else if (drag.current?.pointerId === null) cancelDrag();
  };
  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (drag.current?.pointerId === null && touch) moveDrag(touch.clientX, touch.clientY, event.timeStamp);
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.changedTouches[0];
    if (drag.current?.pointerId === null) endDrag(touch?.clientX, touch?.clientY, event.timeStamp);
  };

  return createPortal(
    <div className="sheet" data-ui={ui} data-scrim={scrim} ref={root}>
      <button
        type="button"
        className="sheet__scrim"
        aria-label="关闭"
        tabIndex={-1}
        onPointerDown={() => {
          scrimDown.current = true;
        }}
        onClick={() => {
          if (scrimDown.current) dismiss();
          scrimDown.current = false;
        }}
      />
      <div
        className="sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === "string" ? title : undefined)}
        tabIndex={-1}
        data-size={size}
        ref={panel}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={cancelDrag}
      >
        <span
          className="sheet__handle"
          aria-hidden="true"
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={cancelDrag}
        >
          <span className="sheet__grabber" />
        </span>
        {title || detail ? (
          <div className="sheet__head">
            {title ? <h2 className="sheet__title">{title}</h2> : null}
            {detail ? <p className="sheet__detail">{detail}</p> : null}
          </div>
        ) : null}
        <SheetDismissContext value={dismiss}>{children}</SheetDismissContext>
      </div>
    </div>,
    document.body,
  );
}

/** 面板里的“取消”：和点外面一样先滑出再关。 */
function CancelButton({ disabled }: { disabled?: boolean }) {
  const dismiss = useSheetDismiss();
  return (
    <Button variant="secondary" disabled={disabled} onClick={() => dismiss()}>
      取消
    </Button>
  );
}

interface ConfirmSheetProps {
  /** 问句：“撤回这条消息？”“退出 深夜食堂？” */
  title: string;
  /** 连带的影响（“小满主页上由它而来的 “🍜 人形美食地图” 会一起下架”）；没有就只问一句。 */
  detail?: ReactNode;
  /** 确认按钮上的字（“撤回”“退出”“屏蔽”）。 */
  confirm: string;
  /** 提交中按钮上的字。 */
  busyText: string;
  busy: boolean;
  /** 提交失败的原因，原位显示在确认按钮上方；再点就是重试。 */
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * 危险操作的确认（交互稿 v2 I3 撤回、I4 退群、H3 屏蔽）：底部面板里一句问话、可选的连带影响，
 * 左“取消”右确认；点确认才提交，失败在确认按钮上方原位提示，面板不关。
 */
export function ConfirmSheet({ title, detail, confirm, busyText, busy, error, onConfirm, onClose }: ConfirmSheetProps) {
  return (
    <Sheet title={title} detail={detail} ui="confirm" onClose={onClose}>
      <div className="actions actions--row">
        <CancelButton disabled={busy} />
        <FailableAction error={error}>
          <Button variant="danger" busy={busy} onClick={onConfirm}>
            {busy ? busyText : confirm}
          </Button>
        </FailableAction>
      </div>
    </Sheet>
  );
}

export interface MenuItem {
  key: string;
  label: string;
  tone?: "danger";
  /** 行尾的线条图标（举报的旗子、隐藏的划掉的眼睛），颜色跟着这一行。 */
  icon?: IconName;
  onClick: () => void;
}

/**
 * 点 ⋯ 弹出的一组操作（交互稿 v2 G3 更多操作、H3 屏蔽或举报）：一张列表卡片，下面“取消”。
 * 就地提交的操作失败时，原因写在列表下方，面板不关。
 */
export function MenuSheet({
  label,
  items,
  busy = false,
  error = null,
  onClose,
}: {
  label: string;
  items: readonly MenuItem[];
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
}) {
  return (
    <Sheet label={label} ui="menu" onClose={onClose}>
      <List>
        {items.map((item) => (
          <Row
            key={item.key}
            title={item.label}
            tone={item.tone ?? "default"}
            trailing={item.icon ? <Icon name={item.icon} /> : undefined}
            disabled={busy}
            onClick={item.onClick}
          />
        ))}
      </List>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <div className="actions">
        <CancelButton />
      </div>
    </Sheet>
  );
}
