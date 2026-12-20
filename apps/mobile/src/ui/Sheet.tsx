import { type PointerEvent, type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useBackClose } from "../router/Router.js";

/** 从把手往下拖超过这么多（像素）松手就关上；往上拖同样距离展开。 */
export const SHEET_DRAG_CLOSE_PX = 80;

interface SheetProps {
  /** 读屏念的面板名。 */
  label: string;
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
 * 从底部弹出的面板（表情面板、长按消息的操作面板等）：点面板外面、按 Esc、按系统返回、
 * 从把手往下拖都会关闭；内容超高时面板里滚动。
 */
export function Sheet({ label, onClose, children, ui = "sheet", scrim = "dim", size = "auto", onExpand }: SheetProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const drag = useRef<{ id: number; y: number } | null>(null);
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
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onHandleUp = (event: PointerEvent<HTMLSpanElement>) => {
    const start = drag.current;
    drag.current = null;
    if (!start || start.id !== event.pointerId) return;
    const moved = event.clientY - start.y;
    if (moved > SHEET_DRAG_CLOSE_PX) onClose();
    else if (moved < -SHEET_DRAG_CLOSE_PX) onExpand?.();
  };

  return createPortal(
    <div className="sheet" data-ui={ui} data-scrim={scrim}>
      <button type="button" className="sheet__scrim" aria-label="关闭" tabIndex={-1} onClick={onClose} />
      <div
        className="sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        data-size={size}
        ref={panel}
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
        {children}
      </div>
    </div>,
    document.body,
  );
}
