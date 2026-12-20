import type { PressProps } from "./press.js";

interface EmojiGridProps {
  emojis: readonly string[];
  /** 已经选中的表情（我点过的）。 */
  selected: ReadonlySet<string>;
  onPick: (emoji: string) => void;
  /** 表情下面（quick）或右边（labeled）的小字，比如暗号的含义。 */
  captions?: ReadonlyMap<string, string> | undefined;
  /**
   * grid：每格 44 起，放不下就少一列；dense：格子之间不留缝，390 宽一行 8 个；
   * quick：一行等宽的高方块（长按面板的快捷表情）；labeled：两列，表情加含义（本群暗号）。
   */
  variant?: "grid" | "dense" | "quick" | "labeled";
  /** 跟在最后的一格（长按面板的“全部表情”）。 */
  more?: { emoji: string; caption: string; onClick: () => void } | undefined;
  /** 每格再绑长按手势（表情面板里长按发超级回应）。 */
  pressFor?: ((emoji: string) => PressProps) | undefined;
}

/** 一格一个表情的按钮网格，每格 44×44 起；选中的带选中底色。 */
export function EmojiGrid({ emojis, selected, onPick, captions, variant = "grid", more, pressFor }: EmojiGridProps) {
  return (
    <div className="emoji-grid" data-variant={variant}>
      {emojis.map((emoji) => {
        const on = selected.has(emoji);
        const caption = captions?.get(emoji);
        return (
          <button
            key={emoji}
            type="button"
            className="emoji-key"
            data-selected={on}
            aria-pressed={on}
            {...pressFor?.(emoji)}
            onClick={() => onPick(emoji)}
          >
            {caption ? (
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
        <button type="button" className="emoji-key" onClick={more.onClick}>
          <span className="emoji-key__emoji">{more.emoji}</span>
          <span className="emoji-key__caption">{more.caption}</span>
        </button>
      ) : null}
    </div>
  );
}
