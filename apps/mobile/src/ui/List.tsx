import type { ReactNode } from "react";
import { Link } from "../router/Router.js";
import { Icon } from "./Icon.js";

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
  /** 有 to 时整行可点，右侧带箭头。 */
  to?: string | undefined;
  tone?: "default" | "danger";
}

/** 列表行：左侧头像或图标，中间标题和说明，右侧数值或箭头。 */
export function Row({ title, detail, leading, trailing, to, tone = "default" }: RowProps) {
  const body = (
    <>
      {leading ? <span className="row__leading">{leading}</span> : null}
      <span className="row__text">
        <span className="row__title">{title}</span>
        {detail ? <span className="row__detail">{detail}</span> : null}
      </span>
      {trailing ? <span className="row__trailing">{trailing}</span> : null}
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
  onClick: () => void;
  tone?: "default" | "danger";
  disabled?: boolean;
}

/** 行尾的文字按钮（撤销、复制等），放进 Row 的 trailing；整行不能再传 to。 */
export function RowAction({ children, onClick, tone = "default", disabled = false }: RowActionProps) {
  return (
    <button type="button" className="row__action" data-tone={tone} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

interface CheckRowProps {
  title: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** 带勾选框的一行，整行都可以点。 */
export function CheckRow({ title, checked, onChange }: CheckRowProps) {
  return (
    <li>
      <label className="row" data-ui="row">
        <input
          type="checkbox"
          className="row__check"
          checked={checked}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <span className="row__text">
          <span className="row__title">{title}</span>
        </span>
      </label>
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
}

/** 单选的一行，整行都可以点（发照片选群）。 */
export function RadioRow({ name, title, detail, leading, checked, onChange }: RadioRowProps) {
  return (
    <li>
      <label className="row" data-ui="row">
        {leading ? <span className="row__leading">{leading}</span> : null}
        <span className="row__text">
          <span className="row__title">{title}</span>
          {detail ? <span className="row__detail">{detail}</span> : null}
        </span>
        <input type="radio" className="row__check" name={name} checked={checked} onChange={onChange} />
      </label>
    </li>
  );
}
