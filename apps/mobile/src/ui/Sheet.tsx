import { type PointerEvent, type ReactNode, type TouchEvent, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useBackClose } from "../router/Router.js";

/** 从把手往下拖超过这么多（像素）松手就关上；往上拖同样距离展开。 */
export const SHEET_DRAG_CLOSE_PX = 80;

/** 从面板顶部往下滑超过这么多（px）就关闭；面板里已经往下滚过时不算，先滚回顶部。 */
export const SHEET_SWIPE_CLOSE_PX = 64;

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
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const drag = useRef<{ id: number; y: number } | null>(null);
  const swipeFrom = useRef<number | null>(null);
  /** 在遮罩上按下过：只有在遮罩上按下、又在遮罩上抬起才算点面板外面（长按松手补发的 click 不算）。 */
  const scrimDown = useRef(false);
  useBackClose(onClose);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const onHandleDown = (event: PointerEvent<HTMLSpanElement>) => {
    drag.current = { id: event.pointerId, y: event.clientY };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 不是浏览器正在跟踪的指针时没法捕获，松手照样判定。
    }
  };
  const onHandleUp = (event: PointerEvent<HTMLSpanElement>) => {
    const start = drag.current;
    drag.current = null;
    if (!start || start.id !== event.pointerId) return;
    const moved = event.clientY - start.y;
    if (moved > SHEET_DRAG_CLOSE_PX) close.current();
    else if (moved < -SHEET_DRAG_CLOSE_PX) onExpand?.();
  };

  // 固定高的面板（全部表情）里面自己滚动，整块下滑会和滚动抢，只从把手拖。
  const swipe = size === "auto";
  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const atTop = (panel.current?.scrollTop ?? 0) <= 0;
    swipeFrom.current = swipe && atTop && event.touches.length === 1 ? (event.touches[0]?.clientY ?? null) : null;
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const from = swipeFrom.current;
    swipeFrom.current = null;
    const to = event.changedTouches[0]?.clientY;
    if (from !== null && to !== undefined && to - from > SHEET_SWIPE_CLOSE_PX) close.current();
  };

  return createPortal(
    <div className="sheet" data-ui={ui} data-scrim={scrim}>
      <button
        type="button"
        className="sheet__scrim"
        aria-label="关闭"
        tabIndex={-1}
        onPointerDown={() => {
          scrimDown.current = true;
        }}
        onClick={() => {
          if (scrimDown.current) close.current();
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
        onTouchEnd={onTouchEnd}
      >
        <span
          className="sheet__handle"
          aria-hidden="true"
          onPointerDown={onHandleDown}
          onPointerUp={onHandleUp}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          <span className="sheet__grabber" />
        </span>
        {title || detail ? (
          <div className="sheet__head">
            {title ? <h2 className="sheet__title">{title}</h2> : null}
            {detail ? <p className="sheet__detail">{detail}</p> : null}
          </div>
        ) : null}
        {children}
      </div>
    </div>,
    document.body,
  );
}
