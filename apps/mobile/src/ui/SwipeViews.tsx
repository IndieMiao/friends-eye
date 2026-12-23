import { type ReactNode, useState } from "react";
import { useSwipeSwitch } from "./swipe.js";

interface SwipeViewsProps {
  /** 当前是第几种展示（从 0 起，和顶部切换条的顺序一致）。 */
  index: number;
  count: number;
  /** 滑过去以后换到第几种；和点切换条走同一个处理。 */
  onSwitch: (next: number) => void;
  children: ReactNode;
}

/**
 * 同一页里几种展示的内容区（群聊“聊天 / 照片墙”）：在页面中间左右滑切换，内容跟手，顶部切换条的白块跟着移（规范第 7 节）。
 * 滑过去以后新的那一种从滑的方向进来；减少动态效果时不跟手移动、只变淡，换过去淡入 120。点切换条换的不做位移。
 */
export function SwipeViews({ index, count, onSwitch, children }: SwipeViewsProps) {
  // 滑过去的那一次：新的一种从哪边进来。点切换条换的不带。
  const [entered, setEntered] = useState<{ index: number; from: "next" | "prev" } | null>(null);
  useSwipeSwitch({
    index,
    count,
    onSwitch: (next) => {
      setEntered({ index: next, from: next > index ? "next" : "prev" });
      onSwitch(next);
    },
  });
  return (
    <div
      key={index}
      className="view-swipe"
      data-enter={entered?.index === index ? entered.from : undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setEntered(null);
      }}
    >
      {children}
    </div>
  );
}
