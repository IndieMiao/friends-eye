import { type ButtonHTMLAttributes, type ReactNode, type Ref, useEffect, useId, useState } from "react";
import { Link } from "../router/Router.js";
import { Icon } from "./Icon.js";
import type { PressProps } from "./press.js";

export function Avatar({ name, size = "m" }: { name: string; size?: "s" | "m" | "l" }) {
  return (
    <span className="avatar" data-size={size} aria-hidden="true">
      {name.slice(0, 1)}
    </span>
  );
}

/** 照片占位块，后续接真实图片时替换。 */
export function PhotoBox({ label }: { label: string }) {
  return (
    <div className="photo-box" role="img" aria-label={label}>
      <span>{label}</span>
    </div>
  );
}

interface ChipProps {
  children: ReactNode;
  to?: string;
  /** 传了就是可点的按钮；再传 selected 是切换按钮，表示当前选中。 */
  onClick?: () => void;
  selected?: boolean;
  /** 只有图形、读屏念不出意思时（🙂＋、+3）写明做什么。 */
  label?: string;
  /** 可点的胶囊再绑长按手势（回应条上的表情长按蓄力发超级回应，见 ui/press.ts）。 */
  press?: PressProps | undefined;
  /** 可点的胶囊的按钮元素（播表情动效时要找到它）。 */
  ref?: Ref<HTMLButtonElement> | undefined;
  /** 传了就是可去掉的一项（填名字邀请的名单），胶囊带“✕”，点了去掉；removeLabel 给读屏用。 */
  onRemove?: () => void;
  removeLabel?: string;
}

/** 胶囊；传 to、onClick 或 onRemove 时可点，点按区扩到 44×44。 */
export function Chip({ children, to, onClick, selected, label, press, ref, onRemove, removeLabel }: ChipProps) {
  if (onRemove) {
    return (
      <button type="button" className="chip tap-target" aria-label={removeLabel} onClick={onRemove}>
        {children}
        <span aria-hidden="true">✕</span>
      </button>
    );
  }
  if (to) {
    return (
      <Link to={to} className="chip tap-target" aria-label={label}>
        {children}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        className="chip tap-target"
        data-selected={selected}
        aria-pressed={selected}
        aria-label={label}
        ref={ref}
        {...press}
        onClick={onClick}
      >
        {children}
      </button>
    );
  }
  return <span className="chip">{children}</span>;
}

/** danger：确认危险操作（撤回、退群、屏蔽）的那个按钮。 */
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" };

export function Button({ variant = "primary", className, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} className={["button", className].filter(Boolean).join(" ")} data-variant={variant} {...rest} />
  );
}

export function ButtonLink({
  to,
  children,
  variant = "primary",
}: {
  to: string;
  children: ReactNode;
  variant?: "primary" | "secondary";
}) {
  return (
    <Link to={to} className="button" data-variant={variant}>
      {children}
    </Link>
  );
}

/** 一行胶囊入口（“关于我”顶部）：不换行；放得下时居中，放不下时整行横着滑，左右滑到屏幕边。 */
export function ChipStrip({ children }: { children: ReactNode }) {
  return <div className="chip-strip">{children}</div>;
}

/** 角标（待收条数），超过 99 写 99+。 */
export function Badge({ count }: { count: number }) {
  return <span className="badge">{count > 99 ? "99+" : count}</span>;
}

/** 空状态：只写最短的事实。 */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/**
 * 引用块：朋友写的原话，可带署名，或者一行出处（“🔒 你在 深夜食堂 的评论 · 不可改”）。
 * image 是照片的缩略图（举报页认出要举报的那张），放在原话上面；照片没配文时 children 可以为空。
 */
export function Quote({
  children,
  by,
  note,
  image,
}: {
  children?: ReactNode;
  by?: string | undefined;
  note?: string | undefined;
  image?: ReactNode;
}) {
  return (
    <blockquote className="quote">
      {image ? <div className="quote__image">{image}</div> : null}
      {children ? <p className="quote__text">{children}</p> : null}
      {by ? (
        <footer className="quote__by">
          <Avatar name={by} size="s" />
          <span>{by}</span>
        </footer>
      ) : null}
      {note ? <footer className="quote__note">{note}</footer> : null}
    </blockquote>
  );
}

/** 只显示一次的码（恢复码等），大字居中。 */
export function CodeBlock({ children }: { children: string }) {
  return <p className="code-block">{children}</p>;
}

/** 页面里的一张卡片：标题、说明和一组按钮（进群后的邀请提示、别人拉我进群）。muted 时标题变灰（已失效）。 */
export function Card({
  title,
  detail,
  muted = false,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  muted?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="card" data-ui="card" data-muted={muted || undefined}>
      <p className="card__title">{title}</p>
      {detail ? <p className="card__detail">{detail}</p> : null}
      {children}
    </section>
  );
}

/** 居中的一行事实（时间线开头的“某人 拉你进了群”）。 */
export function Note({ children }: { children: ReactNode }) {
  return <p className="note">{children}</p>;
}

/** 失败原因，放在出错的按钮或那一行旁边。 */
export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <span className="error-text" role="alert">
      {children}
    </span>
  );
}

/**
 * 一个按钮连同它的失败原因：原因紧挨在按钮上方（交互稿 v2 S2），几个按钮叠放时也看得出是哪个出的错。
 * 放在 .actions 里，一个按钮一个。
 */
export function FailableAction({ error, children }: { error: string | null | undefined; children: ReactNode }) {
  return (
    <div className="actions__item">
      {error ? <ErrorText>{error}</ErrorText> : null}
      {children}
    </div>
  );
}

interface FieldProps {
  label: string;
  /** 标签只给读屏用，不显示（旁边已有说明它的胶囊或小标题时）。 */
  hideLabel?: boolean;
  value?: string | undefined;
  placeholder?: string | undefined;
  /** 不传时只展示，不可编辑（框架占位页用）。 */
  onChange?: ((value: string) => void) | undefined;
  /** 多行输入。 */
  multiline?: boolean;
  maxLength?: number | undefined;
  name?: string | undefined;
  autoComplete?: string | undefined;
  autoCapitalize?: "off" | "characters" | undefined;
  inputMode?: "text" | "numeric" | undefined;
  /** email：邮箱（手机键盘带 @）；password：密码（输入时显示成圆点）。不传是普通文字。 */
  type?: "text" | "email" | "password" | undefined;
  /** 输入框右边的按钮（如“添加”）。 */
  action?: ReactNode;
}

/** 表单字段：标签 + 输入框，可带右侧按钮。 */
export function Field({
  label,
  hideLabel = false,
  value,
  placeholder,
  onChange,
  multiline = false,
  maxLength,
  name,
  autoComplete,
  autoCapitalize,
  inputMode,
  type,
  action,
}: FieldProps) {
  const id = useId();
  const common = {
    id,
    className: "field__input",
    name,
    placeholder,
    maxLength,
    value: value ?? "",
    readOnly: !onChange,
    autoComplete,
    // 邮箱、密码不自动大写、不查拼写。
    autoCapitalize: type === "email" || type === "password" ? "off" : autoCapitalize,
    spellCheck: autoCapitalize === "characters" || type === "email" || type === "password" ? false : undefined,
    onChange: onChange
      ? (event: { currentTarget: { value: string } }) => onChange(event.currentTarget.value)
      : undefined,
  };
  return (
    <div className="field">
      <label className={hideLabel ? "visually-hidden" : "field__label"} htmlFor={id}>
        {label}
      </label>
      {multiline ? (
        <textarea {...common} rows={3} />
      ) : action ? (
        <span className="field__bar">
          <input {...common} type={type} inputMode={inputMode} />
          {action}
        </span>
      ) : (
        <input {...common} type={type} inputMode={inputMode} />
      )}
    </div>
  );
}

/** 搜索框：放大镜加输入框，没有可见的标签（读屏念 placeholder）；边输边搜。 */
export function SearchField({
  value,
  placeholder,
  onChange,
  onFocus,
}: {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onFocus?: (() => void) | undefined;
}) {
  return (
    <label className="search-field">
      <Icon name="search" />
      <input
        type="search"
        className="field__input search-field__input"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        enterKeyHint="search"
        onChange={(event) => onChange(event.currentTarget.value)}
        onFocus={onFocus}
      />
    </label>
  );
}

/** 真实照片。宽高用来占位，图片没下来之前页面不跳。 */
export function PhotoImage({
  src,
  width,
  height,
  alt,
  onLoad,
  onError,
  fit = "fill",
}: {
  src: string;
  width?: number | undefined;
  height?: number | undefined;
  alt: string;
  onLoad?: (() => void) | undefined;
  /** 没加载出来（断网、服务器出错）：页面换成 PhotoFailed，点重试再挂一张新的。 */
  onError?: (() => void) | undefined;
  /**
   * fill：占满所在区域的宽度（照片卡、照片墙、讨论页）。
   * bubble：聊天气泡里，宽高就用 width、height（见 chatPhotoBox），再按气泡宽度上限缩小（FEY-C-58）。
   */
  fit?: "fill" | "bubble";
}) {
  return (
    <img
      className="photo"
      data-fit={fit === "bubble" ? fit : undefined}
      src={src}
      width={width}
      height={height}
      alt={alt}
      loading="lazy"
      decoding="async"
      onLoad={onLoad}
      onError={onError}
    />
  );
}

/** 照片没加载出来时占在图位上：“图片没加载出来 ↻ 重试”，点了只重载这一张（FEY-C-10 S1）。 */
export function PhotoFailed({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <div className="photo-box photo-box--failed" role="img" aria-label={label}>
      <span>图片没加载出来</span>
      <TextAction onClick={onRetry}>↻ 重试</TextAction>
    </div>
  );
}

interface SegmentedProps<T extends string> {
  /** 读屏念的这组切换的名字，如“展示模式”。 */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** 两三段等宽的切换（群聊“聊天 / 照片墙”）：当前段实底高亮，点另一段立即切换，不用确认。 */
export function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <fieldset className="segmented" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="segmented__item tap-target"
          aria-pressed={option.value === value}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

/** 浮在页面右下角的主操作（照片墙的“📷 发照片”），在底部安全区之上；页面内容底部自动留出它的高度。 */
export function FloatingLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="button floating-action" data-variant="primary">
      {children}
    </Link>
  );
}

interface FilePickProps {
  children: ReactNode;
  /** 给输入框指定编号，取景框等别的 label 可以指向同一个输入框。 */
  id?: string | undefined;
  onPick: (file: File) => void;
  /** 直接打开相机（手机上）；不传是从相册选。 */
  camera?: boolean;
  variant?: "primary" | "secondary";
}

/** 选照片的按钮：外观是按钮，点开系统的相机或相册。 */
export function FilePick({ children, id, onPick, camera = false, variant = "primary" }: FilePickProps) {
  return (
    <label className="button" data-variant={variant}>
      {children}
      <input
        id={id}
        type="file"
        className="visually-hidden"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) onPick(file);
        }}
      />
    </label>
  );
}

/** 行内的小文字按钮（回复、重试、删除），点按区扩到 44×44。 */
export function TextAction({
  children,
  onClick,
  tone = "default",
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: "default" | "danger";
}) {
  return (
    <button type="button" className="text-action tap-target" data-tone={tone} onClick={onClick}>
      {children}
    </button>
  );
}

/** 操作没成功时在那一处原位提示：⚠ 原因，能重试时带“重试”。 */
export function RetryState({ text, onRetry }: { text: string; onRetry?: (() => void) | undefined }) {
  return (
    <span className="send-state">
      <ErrorText>⚠ {text}</ErrorText>
      {onRetry ? <TextAction onClick={onRetry}>重试</TextAction> : null}
    </span>
  );
}

/**
 * 点一下弹出的字幕（暗号的含义）的读屏文字，过一会儿由页面收起。画面上的字幕由 fx.ts 的 taglineFx
 * 从回应条右侧弹出（FEY-C-38），这里只给读屏念，不占版面。
 */
export function Caption({ children }: { children: ReactNode }) {
  return (
    <p className="visually-hidden" role="status">
      {children}
    </p>
  );
}

/** 底部轻提示（“已复制”“没保存成功”等）：浮在底部入口栏或输入条上方居中，不挡点击，过一会儿由页面收起。 */
export function Toast({ children }: { children: ReactNode }) {
  return (
    <p className="toast" role="status">
      {children}
    </p>
  );
}

/** 底部轻提示停留多久（毫秒）。 */
export const TOAST_STAY_MS = 2000;

/** 页面里用的底部轻提示：show(文字) 显示，过 TOAST_STAY_MS 自己收起。返回要放进页面的元素和 show。 */
export function useToast(): [ReactNode, (text: string) => void] {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!text) return;
    const timer = window.setTimeout(() => setText(null), TOAST_STAY_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return [text ? <Toast key="toast">{text}</Toast> : null, setText];
}

interface SendStateProps {
  status: "sending" | "failed" | "sent";
  error: string | null;
  /** 发送中显示的文字，照片带上传进度。 */
  sendingText?: string;
  onRetry?: (() => void) | undefined;
  onDiscard: () => void;
}

/** 正在发、没发出去的那条内容旁边的原位状态：失败时可重试、可删掉。 */
export function SendState({ status, error, sendingText = "发送中", onRetry, onDiscard }: SendStateProps) {
  if (status === "sent") return null;
  if (status === "sending") {
    return (
      <span className="send-state" role="status">
        {sendingText}
      </span>
    );
  }
  return (
    <span className="send-state">
      <ErrorText>⚠ {error}</ErrorText>
      {onRetry ? <TextAction onClick={onRetry}>重试</TextAction> : null}
      <TextAction tone="danger" onClick={onDiscard}>
        删除
      </TextAction>
    </span>
  );
}
