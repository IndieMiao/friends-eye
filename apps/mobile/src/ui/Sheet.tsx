import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface SheetProps {
  /** 读屏念的面板名。 */
  label: string;
  onClose: () => void;
  children: ReactNode;
}

/** 从底部弹出的面板（表情面板等）：点面板外面、按 Esc 关闭；内容超高时面板里滚动。 */
export function Sheet({ label, onClose, children }: SheetProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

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

  return createPortal(
    <div className="sheet" data-ui="sheet">
      <button type="button" className="sheet__scrim" aria-label="关闭" tabIndex={-1} onClick={onClose} />
      <div className="sheet__panel" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={panel}>
        <span className="sheet__grabber" aria-hidden="true" />
        {children}
      </div>
    </div>,
    document.body,
  );
}
