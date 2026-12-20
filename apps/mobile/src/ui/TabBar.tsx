import type { TabDef, TabId } from "../app/routes.js";
import { Link } from "../router/Router.js";
import { Badge } from "./atoms.js";
import { Icon } from "./Icon.js";

/** 入口上的角标：条数和读屏时念的说明（“条待收”）。 */
export interface TabBadge {
  count: number;
  label: string;
}

interface TabBarProps {
  tabs: readonly TabDef[];
  current: TabId;
  /** 有数时在入口图标右上显示角标，0 不显示。 */
  badges?: Partial<Record<TabId, TabBadge>>;
}

/** 底部主入口栏，当前入口高亮并标 aria-current。底部留出安全区。 */
export function TabBar({ tabs, current, badges = {} }: TabBarProps) {
  return (
    <nav className="tabbar" data-shell="tabbar" aria-label="主入口">
      {tabs.map((tab) => {
        const badge = badges[tab.id];
        const shown = badge && badge.count > 0 ? badge : null;
        return (
          <Link
            key={tab.id}
            to={tab.path}
            className="tabbar__item"
            aria-current={tab.id === current ? "page" : undefined}
            aria-label={shown ? `${tab.label}，${shown.count} ${shown.label}` : undefined}
            data-tab={tab.id}
          >
            <span className="tabbar__icon">
              <Icon name={tab.id} />
              {shown ? <Badge count={shown.count} /> : null}
            </span>
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
