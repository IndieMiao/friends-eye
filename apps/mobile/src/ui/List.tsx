import type { ReactNode } from "react";
import { Link } from "../router/Router.js";
import { Icon } from "./Icon.js";
import type { PressProps } from "./press.js";

export function List({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className="list" aria-label={label}>
      {children}
    </ul>
  );
}

interface RowProps {
  title: ReactNode;
  detail?: ReactNode | undefined;
  leading?: ReactNode | undefined;
  trailing?: ReactNode | undefined;
  /** 行尾是一段可能很长的文字（群设置里的群名）：最多占一行的 60%，放不下截断。 */
  truncateTrailing?: boolean;
  /** 有 to 时整行可点，右侧带箭头。 */
  to?: string | undefined;
  /** 有 onClick 时整行是按钮（就地操作，不跳页，如从主页隐藏、移除、展开其余几人）；再传 selected 是切换按钮。和 to 二选一。 */
  onClick?: (() => void) | undefined;
  selected?: boolean | undefined;
  disabled?: boolean;
  /** danger 用于危险操作；accent 用于页内操作行（展开其余几人）。 */
  tone?: "default" | "danger" | "accent";
  /** 整行是按钮时再绑长按手势（表情面板里的暗号长按发超级回应）。 */
  press?: PressProps | undefined;
}

/** 列表行：左侧头像或图标，中间标题和说明，右侧数值或箭头。 */
export function Row({
  title,
  detail,
  leading,
  trailing,
  truncateTrailing = false,
  to,
  onClick,
  selected,
  disabled = false,
  tone = "default",
  press,
}: RowProps) {
  const body = (
    <>
      {leading ? <span className="row__leading">{leading}</span> : null}
      <span className="row__text">
        <span className="row__title">{title}</span>
        {detail ? <span className="row__detail">{detail}</span> : null}
      </span>
      {trailing ? (
        <span className="row__trailing" data-truncate={truncateTrailing || undefined}>
          {trailing}
        </span>
      ) : null}
      {to ? (
        <span className="row__chevron">
          <Icon name="chevron" />
        </span>
      ) : null}
    </>
  );
  return (
    <li>
      {to ? (
        <Link to={to} className="row" data-ui="row" data-tone={tone}>
          {body}
        </Link>
      ) : onClick ? (
        <button
          type="button"
          className="row"
          data-ui="row"
          data-tone={tone}
          data-selected={selected}
          aria-pressed={selected}
          disabled={disabled}
          {...press}
          onClick={onClick}
        >
          {body}
        </button>
      ) : (
        <div className="row" data-ui="row" data-tone={tone}>
          {body}
        </div>
      )}
    </li>
  );
}

interface RowActionProps {
  children: ReactNode;
  onClick?: (() => void) | undefined;
  /** 打开系统应用的地址（如 sms:），给了就是链接。 */
  href?: string | undefined;
  /** 按钮文字说不清对象时（如“✕”）给读屏用的名字。 */
  label?: string | undefined;
  /** 只有一个图形（✕）时传 icon：点按区补足 44×44，必须同时给 label。 */
  icon?: boolean;
  tone?: "default" | "danger";
  disabled?: boolean;
}

/** 行尾的文字按钮（撤销、复制、发短信等），放进 Row 的 trailing，可以并排放几个；整行不能再传 to。 */
export function RowAction({
  children,
  onClick,
  href,
  label,
  icon = false,
  tone = "default",
  disabled = false,
}: RowActionProps) {
  const shape = icon ? "icon" : undefined;
  if (href) {
    return (
      <a className="row__action" data-tone={tone} data-shape={shape} href={href} aria-label={label} onClick={onClick}>
        {children}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="row__action"
      data-tone={tone}
      data-shape={shape}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

interface CheckRowProps {
  title: ReactNode;
  leading?: ReactNode | undefined;
  /** 行尾的状态文字（如“已邀请”）。 */
  trailing?: ReactNode | undefined;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

/** 带勾选框的一行，整行都可以点，勾选框在行尾；disabled 时置灰不能勾。 */
export function CheckRow({ title, leading, trailing, checked, disabled = false, onChange }: CheckRowProps) {
  return (
    <li>
      <label className="row" data-ui="row" data-disabled={disabled || undefined}>
        {leading ? <span className="row__leading">{leading}</span> : null}
        <span className="row__text">
          <span className="row__title">{title}</span>
        </span>
        {trailing ? <span className="row__trailing">{trailing}</span> : null}
        <input
          type="checkbox"
          className="row__check"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
      </label>
    </li>
  );
}

interface SwitchRowProps {
  title: ReactNode;
  /** 说明行；保存失败时放原位的失败原因。 */
  detail?: ReactNode | undefined;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

/** 开关的一行（投稿权限）：整行是开关，点了就保存，读屏念“开关，已打开”。 */
export function SwitchRow({ title, detail, checked, disabled = false, onChange }: SwitchRowProps) {
  return (
    <li>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className="row"
        data-ui="row"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="row__text">
          <span className="row__title">{title}</span>
          {detail ? <span className="row__detail">{detail}</span> : null}
        </span>
        <span className="switch" data-on={checked || undefined} aria-hidden="true" />
      </button>
    </li>
  );
}

interface RadioRowProps {
  name: string;
  title: ReactNode;
  detail?: ReactNode | undefined;
  leading?: ReactNode | undefined;
  checked: boolean;
  onChange: () => void;
  /** 不能选（写进朋友主页时没开放投稿的人），整行置灰。 */
  disabled?: boolean;
}

/** 单选的一行，整行都可以点（发照片选群、写进谁的主页）。 */
export function RadioRow({ name, title, detail, leading, checked, onChange, disabled = false }: RadioRowProps) {
  return (
    <li>
      <label className="row" data-ui="row" data-disabled={disabled || undefined}>
        {leading ? <span className="row__leading">{leading}</span> : null}
        <span className="row__text">
          <span className="row__title">{title}</span>
          {detail ? <span className="row__detail">{detail}</span> : null}
        </span>
        <input
          type="radio"
          className="row__check"
          name={name}
          checked={checked}
          disabled={disabled}
          onChange={onChange}
        />
      </label>
    </li>
  );
}
