import { type ReactNode, type TouchEvent, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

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
}

/** 从底部弹出的面板（表情面板、进群后的邀请提示）：点面板外面、按 Esc 或往下滑关闭；内容超高时面板里滚动。 */
export function Sheet({ label, title, detail, onClose, children }: SheetProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const swipeFrom = useRef<number | null>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const atTop = (panel.current?.scrollTop ?? 0) <= 0;
    swipeFrom.current = atTop && event.touches.length === 1 ? (event.touches[0]?.clientY ?? null) : null;
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const from = swipeFrom.current;
    swipeFrom.current = null;
    const to = event.changedTouches[0]?.clientY;
    if (from !== null && to !== undefined && to - from > SHEET_SWIPE_CLOSE_PX) close.current();
  };

  return createPortal(
    <div className="sheet" data-ui="sheet">
      <button type="button" className="sheet__scrim" aria-label="关闭" tabIndex={-1} onClick={onClose} />
      <div
        className="sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === "string" ? title : undefined)}
        tabIndex={-1}
        ref={panel}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <span className="sheet__grabber" aria-hidden="true" />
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
