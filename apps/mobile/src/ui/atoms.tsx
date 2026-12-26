import { type ButtonHTMLAttributes, type ReactNode, type Ref, useCallback, useEffect, useId, useState } from "react";
import { Link } from "../router/Router.js";
import { Icon, type IconName } from "./Icon.js";
import type { PressProps } from "./press.js";

/** 成员头像有几种底色（tokens.css 的 --color-avatar-1～5）。 */
const AVATAR_TONES = 5;

/** 按编号取成员头像的底色：编号各字符的码点相加，对 5 取余，得 1～5（规范第 3.1、6.3 节）。 */
export function avatarTone(key: string): number {
  let sum = 0;
  for (const char of key) sum += char.codePointAt(0) ?? 0;
  return (sum % AVATAR_TONES) + 1;
}

interface AvatarProps {
  name: string;
  /** xs 20（署名行）、card 28（照片墙卡头）、s 32（消息、名单）、m 44（群聊列表）、l 64（主页）。 */
  size?: "xs" | "card" | "s" | "m" | "l";
  /** 成员或群的编号，按它取底色；不传时按名字取。 */
  id?: string | undefined;
  /** 自己：底色跟随主色（avatar-me）。 */
  me?: boolean;
}

/** 头像：没有照片时白色首字；自己用主色底，成员和群按编号对 5 取余用五个成员色。 */
export function Avatar({ name, size = "m", id, me = false }: AvatarProps) {
  return (
    <span className="avatar" data-size={size} data-tone={me ? "me" : avatarTone(id ?? name)} aria-hidden="true">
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
  /** 只有图形、读屏念不出意思时（“添加”的虚线笑脸、+3）写明做什么。 */
  label?: string;
  /** 可点的胶囊再绑长按手势（回应条上的表情长按蓄力发超级回应，见 ui/press.ts）。 */
  press?: PressProps | undefined;
  /** 可点的胶囊的按钮元素（播表情动效时要找到它）。 */
  ref?: Ref<HTMLButtonElement> | undefined;
  /** 传了就是可去掉的一项（填名字邀请的名单），胶囊带“✕”，点了去掉；removeLabel 给读屏用。 */
  onRemove?: () => void;
  removeLabel?: string;
  /** 回应表情的样子（规范第 6.6 节）：super 有人发了超级回应（表情外主色细圈）；codeword 本群暗号（浅主色圆底）；add 末尾的虚线笑脸。 */
  tone?: "super" | "codeword" | "add" | undefined;
  /** 可点的胶囊正在提交（半透明）、刚才没提交上（红描边），游戏答案的回应用（FEY-C-105）。 */
  busy?: boolean;
  failed?: boolean;
}

/** 胶囊；传 to、onClick 或 onRemove 时可点，点按区扩到 44×44。 */
export function Chip({
  children,
  to,
  onClick,
  selected,
  label,
  press,
  ref,
  onRemove,
  removeLabel,
  tone,
  busy,
  failed,
}: ChipProps) {
  if (onRemove) {
    return (
      <button type="button" className="chip tap-target" aria-label={removeLabel} onClick={onRemove}>
        {children}
        <span className="chip__remove" aria-hidden="true">
          ✕
        </span>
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
        data-tone={tone}
        data-busy={busy || undefined}
        data-failed={failed || undefined}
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

/**
 * primary 主按钮（一屏一个）；secondary 次按钮；text 文字按钮（无底主色字）；
 * danger-secondary 列表里的危险操作（浅灰底红字）；danger 只用于确认危险操作（撤回、退群、屏蔽）的那个按钮。
 */
export type ButtonVariant = "primary" | "secondary" | "text" | "danger-secondary" | "danger";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** 处理中：字前面 16 的转圈，不可再点（字由页面换成“正在…”）。 */
  busy?: boolean;
};

export function Button({
  variant = "primary",
  busy = false,
  className,
  type = "button",
  disabled,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={["button", className].filter(Boolean).join(" ")}
      data-variant={variant}
      data-busy={busy || undefined}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      {...rest}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function ButtonLink({
  to,
  children,
  variant = "primary",
}: {
  to: string;
  children: ReactNode;
  variant?: "primary" | "secondary" | "text";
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

/**
 * 空状态和整页出错：72 的浅灰圆里放线条图标（可不放），下面一句最短的事实；
 * action 是紧跟在下面的一个按钮（群聊列表“建群”、整页出错“重试”）。
 */
export function Empty({ children, icon, action }: { children: ReactNode; icon?: IconName; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon ? (
        <span className="empty__icon">
          <Icon name={icon} />
        </span>
      ) : null}
      <p>{children}</p>
      {action}
    </div>
  );
}

/** 加载超过 300ms 才出的骨架：list 列表行，chat 气泡和照片，cards 卡片。形状和真实内容一致，读屏念“正在加载”。 */
export function Skeleton({
  variant = "list",
  rows = 3,
  leading = "avatar",
  lines = 2,
}: {
  variant?: "list" | "chat" | "cards";
  rows?: number;
  /** 列表行左边：avatar 44（群聊列表）、avatar-s 32（名单）、none 没有头像（设置类列表）。 */
  leading?: "avatar" | "avatar-s" | "none";
  /** 列表行文字几行：1 只有标题，2 标题加说明。 */
  lines?: 1 | 2;
}) {
  const keys = Array.from({ length: rows }, (_, index) => index);
  return (
    <div className="skeleton" role="status" aria-label="正在加载" data-variant={variant}>
      {variant === "list" ? (
        <div className="list">
          {keys.map((key) => (
            <div key={key} className="row skeleton__row">
              {leading === "none" ? null : (
                <span
                  className="skeleton__block skeleton__avatar"
                  data-size={leading === "avatar-s" ? "s" : undefined}
                />
              )}
              <span className="skeleton__lines">
                <span className="skeleton__block skeleton__line" />
                {lines === 2 ? <span className="skeleton__block skeleton__line" /> : null}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {variant === "chat"
        ? keys.map((key) => (
            <span key={key} className="skeleton__block skeleton__bubble" data-mine={key % 2 === 1 || undefined} />
          ))
        : null}
      {variant === "chat" ? <span className="skeleton__block skeleton__photo" /> : null}
      {variant === "cards" ? keys.map((key) => <span key={key} className="skeleton__block skeleton__photo" />) : null}
    </div>
  );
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

/**
 * 页面里的一张卡片：标题、说明和一组按钮（进群后的邀请提示、别人拉我进群）。muted 时标题变灰（已失效）。
 * leading 是标题左边的头像（拉我进群的那个人）。
 */
export function Card({
  title,
  detail,
  leading,
  muted = false,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  leading?: ReactNode;
  muted?: boolean;
  children?: ReactNode;
}) {
  const text = (
    <>
      <p className="card__title">{title}</p>
      {detail ? <p className="card__detail">{detail}</p> : null}
    </>
  );
  return (
    <section className="card" data-ui="card" data-muted={muted || undefined}>
      {leading ? (
        <div className="card__head">
          {leading}
          <div className="card__head-text">{text}</div>
        </div>
      ) : (
        text
      )}
      {children}
    </section>
  );
}

/**
 * 居中的一行事实（时间线开头的“某人 拉你进了群”、群里的“某某把群名改成了……”）。
 * 是时间线里的一条时传 itemId（记位置、滚回那条用）。
 */
export function Note({ children, itemId }: { children: ReactNode; itemId?: string | undefined }) {
  return (
    <p className="note" data-item-id={itemId}>
      {children}
    </p>
  );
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
  /** 出错原因：输入框描红边，下面一句红字。 */
  error?: string | null | undefined;
  disabled?: boolean;
  /** 多行输入框右下角显示“已写字数/maxLength”（群活动的答案框）。 */
  counter?: boolean;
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
  error,
  disabled,
  counter = false,
}: FieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const common = {
    id,
    className: "field__input",
    name,
    placeholder,
    maxLength,
    value: value ?? "",
    readOnly: !onChange,
    disabled,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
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
      {multiline && counter && maxLength ? (
        <span className="field__box">
          <textarea {...common} rows={3} />
          <span className="field__count" aria-hidden="true">
            {Array.from(value ?? "").length}/{maxLength}
          </span>
        </span>
      ) : multiline ? (
        <textarea {...common} rows={3} />
      ) : action ? (
        <span className="field__bar">
          <input {...common} type={type} inputMode={inputMode} />
          {action}
        </span>
      ) : (
        <input {...common} type={type} inputMode={inputMode} />
      )}
      {error ? (
        <span className="error-text field__error" id={errorId} role="alert">
          <Icon name="alert" />
          {error}
        </span>
      ) : null}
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
  top = false,
}: {
  src: string;
  width?: number | undefined;
  height?: number | undefined;
  alt: string;
  onLoad?: ((size: { width: number; height: number }) => void) | undefined;
  /** 没加载出来（断网、服务器出错）：页面换成 PhotoFailed，点重试再挂一张新的。 */
  onError?: (() => void) | undefined;
  /**
   * fill：占满所在区域的宽度，最高 --photo-max-height（照片卡、照片墙）。
   * chat：聊天相纸里，宽高就用 width、height（见 chatPhotoBox），放不下时只收窄、多裁一点（FEY-C-93）。
   * full：占满宽度、不限高，完整显示原图（讨论页，长图可以上下滑）。
   */
  fit?: "fill" | "chat" | "full";
  /** 长图：从顶部开始显示，裁掉的是底部（规范第 6.13 节）。 */
  top?: boolean;
}) {
  return (
    <img
      className="photo"
      data-fit={fit === "fill" ? undefined : fit}
      data-top={top || undefined}
      src={src}
      width={width}
      height={height}
      alt={alt}
      loading="lazy"
      decoding="async"
      onLoad={
        onLoad
          ? (event) => onLoad({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
          : undefined
      }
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
  /** disabled：还不能切过去（群活动还没开始的轮次）；mark：段名后面的主色小圆点（正在进行的那一轮）。 */
  options: readonly { value: T; label: string; disabled?: boolean; mark?: boolean }[];
  value: T;
  onChange: (value: T) => void;
}

/** 两到四段等宽的切换（群聊“聊天 / 照片墙”、群活动的轮次）：当前段实底高亮，点另一段立即切换，不用确认。 */
export function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  return (
    <fieldset className="segmented" aria-label={label} data-count={options.length} data-index={index}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="segmented__item tap-target"
          aria-pressed={option.value === value}
          disabled={option.disabled}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
        >
          {option.label}
          {option.mark ? <span className="segmented__mark" aria-hidden="true" /> : null}
        </button>
      ))}
    </fieldset>
  );
}

/**
 * 浮在页面右下角的主操作：56 的主色圆钮，里面一个线条图标，读屏念 label（照片墙的“发照片”，FEY-C-93）。
 * 在底部安全区之上；页面内容底部自动留出它的高度。往下滚时缩成 44，往上滚恢复（减少动态效果时不缩）。
 */
export function FloatingLink({ to, icon, label }: { to: string; icon: IconName; label: string }) {
  const compact = useScrollingDown();
  return (
    <Link to={to} className="fab" aria-label={label} data-compact={compact || undefined}>
      <Icon name={icon} />
    </Link>
  );
}

/** 往下滚超过这么多（像素）才算在往下滚，往上滚同样多才恢复，手指抖一下不来回变。 */
export const FAB_SCROLL_SLACK_PX = 8;

/** 页面正在往下滚（看更早的内容）：右下角的主操作缩小；往上滚或回到顶部时恢复（规范第 6.5 节）。 */
function useScrollingDown(): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y <= 0) {
        last = 0;
        setDown(false);
        return;
      }
      if (Math.abs(y - last) < FAB_SCROLL_SLACK_PX) return;
      setDown(y > last);
      last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return down;
}

interface FilePickProps {
  children: ReactNode;
  /** 给输入框指定编号，取景框等别的 label 可以指向同一个输入框。 */
  id?: string | undefined;
  /** 选好的照片，按选的顺序；没开 multiple 时只有一张。 */
  onPick: (files: File[]) => void;
  /** 直接打开相机（手机上）；不传是从相册选。 */
  camera?: boolean;
  /** 从相册一次选几张（一批照片，FEY-C-87）。 */
  multiple?: boolean;
  variant?: "primary" | "secondary";
  /**
   * shutter：拍照页的快门圆钮；round：52 的圆钮，放 icon；tile：发照片页照片格子末尾的“＋”方格。
   * 这几种都只露图形，children 只给读屏念。不传是普通按钮。
   */
  shape?: "shutter" | "round" | "tile" | undefined;
  icon?: IconName | undefined;
}

/** 选照片的按钮：外观是按钮（或快门、圆钮、方格），点开系统的相机或相册。 */
export function FilePick({
  children,
  id,
  onPick,
  camera = false,
  multiple = false,
  variant = "primary",
  shape,
  icon,
}: FilePickProps) {
  return (
    <label className="button" data-variant={variant} data-shape={shape}>
      {shape ? <span className="visually-hidden">{children}</span> : children}
      {icon ? <Icon name={icon} /> : null}
      <input
        id={id}
        type="file"
        className="visually-hidden"
        accept="image/*"
        multiple={multiple || undefined}
        capture={camera ? "environment" : undefined}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) onPick(files);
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

interface ToastProps {
  children: ReactNode;
  /** error：浅红底红描边（出错）。 */
  tone?: "default" | "error" | undefined;
  /** 出错时的“重试”；带了它提示条就不自动消失，可以点。 */
  onRetry?: (() => void) | undefined;
  /** 带“重试”时右边的 ✕。 */
  onClose?: (() => void) | undefined;
}

/**
 * 提示条（“已复制”“没保存成功”等）：从顶部浮出，过一会儿由页面收起，不挡点击。
 * 带“重试”的出错条不自动消失，点 ✕ 或重试成功才收起（规范第 6.12 节，WCAG 2.2.1）。
 */
export function Toast({ children, tone = "default", onRetry, onClose }: ToastProps) {
  return (
    <div className="toast" role={tone === "error" ? "alert" : "status"} data-tone={tone}>
      <span className="toast__icon">
        <Icon name={tone === "error" ? "alert" : "check"} />
      </span>
      <span className="toast__text">{children}</span>
      {onRetry ? <TextAction onClick={onRetry}>重试</TextAction> : null}
      {onClose ? (
        <button type="button" className="icon-button toast__close" aria-label="关闭" onClick={onClose}>
          <Icon name="close" />
        </button>
      ) : null}
    </div>
  );
}

/** 提示条停留多久（毫秒）；带“重试”的出错条不按它收起。 */
export const TOAST_STAY_MS = 3000;

export interface ToastRequest {
  text: string;
  tone?: "default" | "error" | undefined;
  onRetry?: (() => void) | undefined;
}

/**
 * 页面里用的提示条：show(文字) 显示，过 TOAST_STAY_MS 自己收起；show({ text, tone: "error", onRetry }) 是带重试的出错条，
 * 不自动消失，点 ✕ 收起，点“重试”先收起再重试（重试又失败时页面再 show 一次）。返回要放进页面的元素和 show。
 */
export function useToast(): [ReactNode, (request: string | ToastRequest) => void] {
  const [request, setRequest] = useState<ToastRequest | null>(null);
  const sticky = Boolean(request?.onRetry);
  useEffect(() => {
    if (!request || sticky) return;
    const timer = window.setTimeout(() => setRequest(null), TOAST_STAY_MS);
    return () => window.clearTimeout(timer);
  }, [request, sticky]);
  const show = useCallback(
    (next: string | ToastRequest) => setRequest(typeof next === "string" ? { text: next } : next),
    [],
  );
  const retry = request?.onRetry;
  const node = request ? (
    <Toast
      key="toast"
      tone={request.tone}
      onRetry={
        retry
          ? () => {
              setRequest(null);
              retry();
            }
          : undefined
      }
      onClose={retry ? () => setRequest(null) : undefined}
    >
      {request.text}
    </Toast>
  ) : null;
  return [node, show];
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
