import { type ButtonHTMLAttributes, type ReactNode, useId } from "react";
import { Link } from "../router/Router.js";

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
  /** 传了就是可点的切换按钮，selected 表示当前选中。 */
  onClick?: () => void;
  selected?: boolean;
}

/** 胶囊；传 to 或 onClick 时可点，点按区扩到 44×44。 */
export function Chip({ children, to, onClick, selected }: ChipProps) {
  if (to) {
    return (
      <Link to={to} className="chip tap-target">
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
        onClick={onClick}
      >
        {children}
      </button>
    );
  }
  return <span className="chip">{children}</span>;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" };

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

/** 空状态：只写最短的事实。 */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** 引用块：朋友写的原话，可带署名。 */
export function Quote({ children, by }: { children: ReactNode; by?: string | undefined }) {
  return (
    <blockquote className="quote">
      <p className="quote__text">{children}</p>
      {by ? (
        <footer className="quote__by">
          <Avatar name={by} size="s" />
          <span>{by}</span>
        </footer>
      ) : null}
    </blockquote>
  );
}

/** 只显示一次的码（恢复码等），大字居中。 */
export function CodeBlock({ children }: { children: string }) {
  return <p className="code-block">{children}</p>;
}

/** 失败原因，放在出错的按钮或那一行旁边。 */
export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <span className="error-text" role="alert">
      {children}
    </span>
  );
}

interface FieldProps {
  label: string;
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
}

/** 表单字段：标签 + 输入框。 */
export function Field({
  label,
  value,
  placeholder,
  onChange,
  multiline = false,
  maxLength,
  name,
  autoComplete,
  autoCapitalize,
  inputMode,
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
    autoCapitalize,
    spellCheck: autoCapitalize === "characters" ? false : undefined,
    onChange: onChange
      ? (event: { currentTarget: { value: string } }) => onChange(event.currentTarget.value)
      : undefined,
  };
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      {multiline ? <textarea {...common} rows={3} /> : <input {...common} inputMode={inputMode} />}
    </div>
  );
}
