import type { TabDef, TabId } from "../app/routes.js";
import { Link } from "../router/Router.js";
import { Icon } from "./Icon.js";

interface TabBarProps {
  tabs: readonly TabDef[];
  current: TabId;
}

/** 底部主入口栏，当前入口高亮并标 aria-current。底部留出安全区。 */
export function TabBar({ tabs, current }: TabBarProps) {
  return (
    <nav className="tabbar" data-shell="tabbar" aria-label="主入口">
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          to={tab.path}
          className="tabbar__item"
          aria-current={tab.id === current ? "page" : undefined}
          data-tab={tab.id}
        >
          <Icon name={tab.id} />
          <span>{tab.label}</span>
        </Link>
      ))}
    </nav>
  );
}
