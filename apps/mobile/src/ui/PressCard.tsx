import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBackClose } from "../router/Router.js";

/** 卡片和被长按的那条之间留多少（像素）。 */
export const PRESS_CARD_GAP = 12;
/** 卡片离屏幕上下边（安全区以内）至少留多少（像素）。 */
export const PRESS_CARD_EDGE = 8;

/** 卡片放在消息下方（below）还是翻到上方（above）。 */
export type PressCardPlace = "below" | "above";

/**
 * 算卡片放在哪：下方放得下就放下方；放不下、上方放得下就翻到上方；都放不下时把页面往上推，
 * 让卡片排在消息下方，消息顶边最多推到 top；推完还放不下就压住消息的下半截，卡片本身不出屏。
 * 坐标都是视口坐标；返回卡片顶边的视口坐标和需要滚动的距离。
 */
export function placePressCard(
  anchor: { top: number; bottom: number },
  card: number,
  view: { top: number; bottom: number },
): { place: PressCardPlace; top: number; scroll: number } {
  const below = anchor.bottom + PRESS_CARD_GAP;
  if (below + card <= view.bottom) return { place: "below", top: below, scroll: 0 };
  const above = anchor.top - PRESS_CARD_GAP - card;
  if (above >= view.top) return { place: "above", top: above, scroll: 0 };
  const need = below + card - view.bottom;
  const scroll = Math.max(0, Math.min(need, anchor.top - view.top));
  const top = Math.max(view.top, Math.min(below - scroll, view.bottom - card));
  return { place: "below", top, scroll };
}

/** 视口里卡片能用的上下边：安全区和留边以内。 */
function viewport(element: HTMLElement): { top: number; bottom: number } {
  const style = getComputedStyle(element);
  const read = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
  return {
    top: read("--safe-top") + PRESS_CARD_EDGE,
    bottom: window.innerHeight - read("--safe-bottom") - PRESS_CARD_EDGE,
  };
}

/**
 * 长按消息时盖住其余内容的白纱（规范第 6.9 节）：被长按的那条（带 data-focused）浮在白纱上面。
 * 点白纱关上；长按松手补发的 click 不算，只有在白纱上按下、又在白纱上抬起才算。
 */
export function PressVeil({ onClose, covered = false }: { onClose: () => void; covered?: boolean }) {
  const down = useRef(false);
  return createPortal(
    <button
      type="button"
      className="press-veil"
      // 上面又盖了底部面板时由面板自己的遮罩负责“关闭”，白纱不再给读屏念。
      aria-label={covered ? undefined : "关闭"}
      aria-hidden={covered || undefined}
      tabIndex={-1}
      onPointerDown={() => {
        down.current = true;
      }}
      onClick={() => {
        if (down.current) onClose();
        down.current = false;
      }}
    />,
    document.body,
  );
}

interface PressCardProps {
  /** 读屏念的名字（“操作”）。 */
  label: string;
  /** 被长按的那条（整行）：卡片贴着它放。 */
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** 卡片里的内容：第一行表情，下面是操作。 */
  children: ReactNode;
  /** 单独一块的危险操作（举报、撤回），隔 8 放在卡片外面。 */
  danger?: ReactNode;
}

/**
 * 长按消息、照片、评论弹出的卡片（规范第 6.9 节，FEY-C-69 定稿）：不是底部面板，是贴着消息的浮层。
 * 消息下方放得下就在下方；放不下时整张翻到消息上方，顺序倒过来（危险操作在最上，表情行贴着消息）。
 * 卡片跟着页面内容走（页面滚动时不和消息错开）。按 Esc、按系统返回、点白纱都会关上；后面的白纱由调用方放 PressVeil。
 */
export function PressCard({ label, anchor, onClose, children, danger }: PressCardProps) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [place, setPlace] = useState<PressCardPlace>("below");
  const placed = useRef<PressCardPlace>("below");
  useBackClose(onClose);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") close.current();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHidden);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // 量好消息和卡片再放：先在画出来之前定上下，必要时把页面推一下；卡片的位置按页面坐标写，滚动时跟着内容走。
  useLayoutEffect(() => {
    const element = anchor.current;
    const card = root.current;
    if (!element || !card) return;
    const view = viewport(card);
    const height = card.offsetHeight;
    const spot = placePressCard(element.getBoundingClientRect(), height, view);
    let top = spot.top;
    if (spot.scroll) {
      // 页面到底了可能推不了那么多：按推完以后消息实际的位置再放一次。
      window.scrollBy(0, spot.scroll);
      const moved = element.getBoundingClientRect();
      top = Math.max(view.top, Math.min(moved.bottom + PRESS_CARD_GAP, view.bottom - height));
    }
    placed.current = spot.place;
    setPlace(spot.place);
    card.style.top = `${top + window.scrollY}px`;
  }, [anchor]);

  // 打开后这一条变高变矮（读回来的回应条多了一行）：按原来的上下再贴一次，不再推页面。
  useEffect(() => {
    const element = anchor.current;
    const card = root.current;
    if (!element || !card || typeof ResizeObserver === "undefined") return;
    let initial = true;
    const observer = new ResizeObserver(() => {
      // 开始观察时会先报一次当前大小，那时已经放好了。
      if (initial) {
        initial = false;
        return;
      }
      const view = viewport(card);
      const rect = element.getBoundingClientRect();
      const height = card.offsetHeight;
      const wanted = placed.current === "below" ? rect.bottom + PRESS_CARD_GAP : rect.top - PRESS_CARD_GAP - height;
      card.style.top = `${Math.max(view.top, Math.min(wanted, view.bottom - height)) + window.scrollY}px`;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchor]);

  return createPortal(
    <div
      className="press-card"
      data-ui="message-panel"
      data-place={place}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      ref={root}
    >
      <div className="press-card__menu">{children}</div>
      {danger ? <div className="press-card__danger">{danger}</div> : null}
    </div>,
    document.body,
  );
}
