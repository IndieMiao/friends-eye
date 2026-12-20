import { useEffect, useRef } from "react";

/** 滚到某一条时和导航栏下沿之间留的空（像素），等于 --space-4。 */
const ANCHOR_GAP = 16;

/** 离页面最下面不到这么多（像素）算停在最新处。 */
export const AT_END_SLACK_PX = 48;

/** 滚动后多久记一次位置（毫秒）：手指停下来再记，不每一帧都写本机存储。 */
export const SCROLL_SAVE_MS = 200;

function headerBottom(): number {
  return document.querySelector(".navbar")?.getBoundingClientRect().bottom ?? 0;
}

/** 容器里带 data-item-id 的条目中，第一条露在导航栏下面的。 */
export function topVisibleItem(container: Element | null): HTMLElement | null {
  if (!container) return null;
  const top = headerBottom();
  for (const element of container.querySelectorAll<HTMLElement>("[data-item-id]")) {
    if (element.getBoundingClientRect().bottom > top + 1) return element;
  }
  return null;
}

/** 把这一条的顶部滚到导航栏下面。 */
export function scrollItemToTop(element: Element): void {
  const top = element.getBoundingClientRect().top + window.scrollY - headerBottom() - ANCHOR_GAP;
  window.scrollTo(0, Math.max(0, top));
}

export function isAtEnd(): boolean {
  const { scrollHeight } = document.documentElement;
  return window.scrollY + window.innerHeight >= scrollHeight - AT_END_SLACK_PX;
}

/** 页面滚动停下 SCROLL_SAVE_MS 后调一次 onSettle（记下停在哪条）。 */
export function useScrollSettle(onSettle: () => void, enabled = true): void {
  const latest = useRef(onSettle);
  latest.current = onSettle;
  useEffect(() => {
    if (!enabled) return;
    let timer = 0;
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => latest.current(), SCROLL_SAVE_MS);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
    };
  }, [enabled]);
}
