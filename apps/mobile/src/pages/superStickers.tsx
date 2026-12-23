import type { ReactionCount } from "@friends-eye/shared";
import { useLayoutEffect, useRef } from "react";
import { fxSupported, reducedMotion } from "../ui/fx.js";

/** 照片上最多几张超级回应贴纸（设计说明 FEY-C-86 第 4.4 节）。 */
export const STICKER_LIMIT = 3;

export interface Sticker {
  emoji: string;
  /** 这个表情的超级回应次数；1 次不写数字。 */
  times: number;
}

/**
 * 照片上的超级回应贴纸和回应条怎么对应（设计说明 FEY-C-86 第 4.4 节，三个方案相同）：
 * 每个发过超级回应的表情一张；次数 = 这个表情的超级回应次数；按次数从多到少排，同样多按最早发的在前；最多 3 张。
 */
export function stickersOf(counts: readonly ReactionCount[]): Sticker[] {
  return counts
    .filter((count) => count.supers.length > 0)
    .map((count) => ({
      emoji: count.emoji,
      times: count.supers.length,
      // supers 按发出的先后排，第一个就是最早的。
      first: count.supers[0]?.sentAt ?? "",
    }))
    .sort((a, b) => b.times - a.times || a.first.localeCompare(b.first))
    .slice(0, STICKER_LIMIT)
    .map(({ emoji, times }) => ({ emoji, times }));
}

/** 一张贴纸换了位置（新贴纸排到它前面）时从原处滑过去的时长。 */
const SHIFT_MS = 200;

/**
 * 照片右上角的超级回应贴纸（FEY-C-94，方案 B；一批照片在聊天里贴在第一张上，在照片墙横滑时贴在当前那张的“1/N”下面）：每张是带白边和投影的大表情，常驻显示，2 次以上右下角写“×次数”。
 * 放在照片上面一层，不挡点按（点贴纸等于点照片，长按照片照旧）。只是装饰，读屏不念（回应条上有同样的信息）。
 * 第一张压在最上面：倒着排进 DOM，后画的在上。第一次画出来以后才加上的贴纸带 data-new，淡入出现；
 * 超级回应的动画（ui/fx 的 playBurst）播的时候先藏着它，落位时再出现。旧贴纸被挤到后面时从原处滑过去（减少动态效果时直接换位）。
 */
export function SuperStickers({ counts }: { counts: readonly ReactionCount[] }) {
  const stickers = stickersOf(counts);
  const initial = useRef<Set<string> | null>(null);
  initial.current ??= new Set(stickers.map((sticker) => sticker.emoji));
  const box = useRef<HTMLSpanElement>(null);
  const places = useRef(new Map<string, { left: number; top: number }>());
  const order = stickers.map((sticker) => sticker.emoji).join(" ");

  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在顺序变了以后量一次。
  useLayoutEffect(() => {
    const element = box.current;
    const before = places.current;
    const after = new Map<string, { left: number; top: number }>();
    // 量相对照片的位置（不受页面滚动影响）。
    for (const sticker of element?.querySelectorAll<HTMLElement>(".sticker") ?? []) {
      const emoji = sticker.dataset.sticker ?? "";
      const now = { left: sticker.offsetLeft, top: sticker.offsetTop };
      after.set(emoji, now);
      const was = before.get(emoji);
      if (!was || !fxSupported() || reducedMotion()) continue;
      const dx = was.left - now.left;
      const dy = was.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      sticker.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], {
        duration: SHIFT_MS,
        easing: "ease-out",
      });
    }
    places.current = after;
  }, [order]);

  // 没有贴纸时也留着空容器：超级回应的动画靠它找到照片在哪（ui/fx 的 photoFrameOf）。
  return (
    <span className="stickers" aria-hidden="true" ref={box}>
      {stickers
        .map((sticker, index) => ({ ...sticker, index: index + 1 }))
        .reverse()
        .map((sticker) => (
          <span
            key={sticker.emoji}
            className="sticker"
            data-sticker={sticker.emoji}
            data-index={sticker.index}
            data-new={initial.current?.has(sticker.emoji) ? undefined : true}
          >
            <span className="sticker__emoji">{sticker.emoji}</span>
            {sticker.times > 1 ? <span className="sticker__times">×{sticker.times}</span> : null}
          </span>
        ))}
    </span>
  );
}
