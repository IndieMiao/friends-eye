import type { ReactNode } from "react";
import { Link } from "../router/Router.js";
import { Icon, type IconName } from "./Icon.js";

interface NavBarProps {
  title: string;
  subtitle?: string | undefined;
  /** 传了就在左侧显示返回按钮。 */
  onBack?: (() => void) | undefined;
  actions?: ReactNode;
}

/** 顶部导航栏：左返回、中标题、右操作。顶部留出刘海安全区。 */
export function NavBar({ title, subtitle, onBack, actions }: NavBarProps) {
  return (
    <header className="navbar" data-shell="navbar">
      <div className="navbar__side">
        {onBack ? (
          <button type="button" className="icon-button" aria-label="返回" onClick={onBack}>
            <Icon name="back" />
          </button>
        ) : null}
      </div>
      <div className="navbar__title">
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      <div className="navbar__side navbar__side--end">{actions}</div>
    </header>
  );
}

interface NavActionProps {
  icon: IconName;
  label: string;
  to: string;
}

/** 导航栏右侧的图标链接。 */
export function NavAction({ icon, label, to }: NavActionProps) {
  return (
    <Link to={to} className="icon-button" aria-label={label}>
      <Icon name={icon} />
    </Link>
  );
}
