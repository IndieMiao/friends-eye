import type { ButtonHTMLAttributes, ReactNode } from "react";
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

/** 胶囊；传 to 时可点，点按区扩到 44×44。 */
export function Chip({ children, to }: { children: ReactNode; to?: string }) {
  return to ? (
    <Link to={to} className="chip tap-target">
      {children}
    </Link>
  ) : (
    <span className="chip">{children}</span>
  );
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

/** 表单字段占位：框架阶段只展示结构，不可编辑。 */
export function Field({ label, value, placeholder }: { label: string; value?: string; placeholder?: string }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <input className="field__input" readOnly value={value ?? ""} placeholder={placeholder} />
    </label>
  );
}
