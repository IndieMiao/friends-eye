import type { FormEvent, ReactNode, Ref } from "react";
import { Icon } from "./Icon.js";

interface ComposerProps {
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  /** 点“发送”或回车；内容为空时不会调用。 */
  onSend: (text: string) => void;
  maxLength?: number | undefined;
  /** 输入框左边的按钮（发照片等）。 */
  leading?: ReactNode;
  /** 发送键左边的按钮（群聊的“＋”群活动）；写了字时让位给发送键，不显示。 */
  trailing?: ReactNode;
  /** 定向回复时输入框上方的引用条（照片墙里写明评论的是哪张照片）；cancelLabel 是 ✕ 的读屏名称，默认“取消回复”。 */
  quote?: { text: string; onCancel: () => void; cancelLabel?: string } | null;
  inputRef?: Ref<HTMLInputElement> | undefined;
}

/** 页面底部的输入条，放进 Page 的 footer。 */
export function Composer({
  placeholder,
  value,
  onChange,
  onSend,
  maxLength,
  leading,
  trailing,
  quote,
  inputRef,
}: ComposerProps) {
  const text = value.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text) onSend(text);
  };
  return (
    <form className="composer" onSubmit={submit}>
      {quote ? (
        <div className="composer__quote">
          <span className="composer__quote-text">{quote.text}</span>
          <button
            type="button"
            className="icon-button"
            aria-label={quote.cancelLabel ?? "取消回复"}
            onClick={quote.onCancel}
          >
            <Icon name="close" />
          </button>
        </div>
      ) : null}
      <div className="composer__bar">
        {leading}
        <input
          ref={inputRef}
          className="field__input composer__input"
          value={value}
          placeholder={placeholder}
          aria-label={placeholder}
          maxLength={maxLength}
          enterKeyHint="send"
          onChange={(event) => onChange(event.currentTarget.value)}
        />
        {text ? null : trailing}
        <button type="submit" className="composer__send" aria-label="发送" disabled={!text}>
          <Icon name="send" />
        </button>
      </div>
    </form>
  );
}
