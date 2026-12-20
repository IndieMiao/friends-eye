interface EmojiGridProps {
  emojis: readonly string[];
  /** 已经选中的表情（我点过的）。 */
  selected: ReadonlySet<string>;
  onPick: (emoji: string) => void;
}

/** 一格一个表情的按钮网格，每格 44×44 起；选中的带选中底色。 */
export function EmojiGrid({ emojis, selected, onPick }: EmojiGridProps) {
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
            onClick={() => onPick(emoji)}
          >
            {emoji}
          </button>
        );
      })}
    </div>
  );
}
