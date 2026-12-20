import type { PressProps } from "./press.js";

interface EmojiGridProps {
  emojis: readonly string[];
  /** 已经选中的表情（我点过的）。 */
  selected: ReadonlySet<string>;
  onPick: (emoji: string) => void;
  /** 每格再绑长按手势（表情面板里长按发超级回应）。 */
  pressFor?: ((emoji: string) => PressProps) | undefined;
}

/** 一格一个表情的按钮网格，每格 44×44 起；选中的带选中底色。 */
export function EmojiGrid({ emojis, selected, onPick, pressFor }: EmojiGridProps) {
  return (
    <div className="emoji-grid">
      {emojis.map((emoji) => {
        const on = selected.has(emoji);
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
            {emoji}
          </button>
        );
      })}
    </div>
  );
}
