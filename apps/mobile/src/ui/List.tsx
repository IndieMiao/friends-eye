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
