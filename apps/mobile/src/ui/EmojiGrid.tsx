import { Icon } from "./Icon.js";
import type { PressProps } from "./press.js";

interface EmojiGridProps {
  emojis: readonly string[];
  /** 已经选中的表情（我点过的）。 */
  selected: ReadonlySet<string>;
  onPick: (emoji: string) => void;
  /**
   * 表情的说明，比如暗号的含义：labeled 写在表情右边；quick 不写出来，给读屏念、悬停时显示。
   */
  captions?: ReadonlyMap<string, string> | undefined;
  /** 带浅主色底的格子（长按卡片里的本群暗号）。 */
  accented?: ReadonlySet<string> | undefined;
  /**
   * grid：每格 44 起，放不下就少一列；dense：格子之间不留缝，390 宽一行 8 个；
   * quick：长按卡片第一行，一行 8 个 44×44 的圆格，最后一格是“＋”；labeled：两列，表情加含义（本群暗号）。
   */
  variant?: "grid" | "dense" | "quick" | "labeled";
  /** 跟在最后的一格（长按卡片的“＋全部表情”）：只有“＋”图标，caption 给读屏。 */
  more?: { caption: string; onClick: () => void } | undefined;
  /** 每格再绑长按手势（表情面板里长按发超级回应）。 */
  pressFor?: ((emoji: string) => PressProps) | undefined;
}

/** 一格一个表情的按钮网格，每格 44×44 起；选中的带选中底色。 */
export function EmojiGrid({
  emojis,
  selected,
  onPick,
  captions,
  accented,
  variant = "grid",
  more,
  pressFor,
}: EmojiGridProps) {
  const labeled = variant === "labeled";
  return (
    <div className="emoji-grid" data-variant={variant}>
      {emojis.map((emoji) => {
        const on = selected.has(emoji);
        const caption = captions?.get(emoji);
        const named = caption && !labeled ? `${emoji} ${caption}` : undefined;
        return (
          <button
            key={emoji}
            type="button"
            className="emoji-key"
            data-selected={on}
            data-accent={accented?.has(emoji) || undefined}
            aria-pressed={on}
            aria-label={named}
            title={named}
            {...pressFor?.(emoji)}
            onClick={() => onPick(emoji)}
          >
            {caption && labeled ? (
              <>
                <span className="emoji-key__emoji">{emoji}</span>
                <span className="emoji-key__caption">{caption}</span>
              </>
            ) : (
              emoji
            )}
          </button>
        );
      })}
      {more ? (
        <button type="button" className="emoji-key" data-more aria-label={more.caption} onClick={more.onClick}>
          <Icon name="plus" />
        </button>
      ) : null}
    </div>
  );
}
