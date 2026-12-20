import { type ReactNode, useEffect } from "react";
import { useRouter } from "../router/Router.js";
import { NavBar } from "../ui/NavBar.js";
import { useCurrentRoute } from "./current.js";
import { HOME_PATH, parentPath } from "./routes.js";

const APP_NAME = "朋友眼里的我";

interface PageProps {
  title: string;
  subtitle?: string | undefined;
  actions?: ReactNode;
  /** 固定在页面底部的输入条等，放在安全区之上。 */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * 页面骨架：顶部导航栏 + 内容。四个入口首页没有返回按钮，其它页面都有：
 * 应用内有上一页时退回上一页，直接打开的深链接退到路由表里登记的上级页面。
 */
export function Page({ title, subtitle, actions, footer, children }: PageProps) {
  const resolved = useCurrentRoute();
  const { back } = useRouter();
  const isTabHome = Boolean(resolved?.route.tab);

  useEffect(() => {
    document.title = isTabHome && resolved?.route.id === "photos" ? APP_NAME : `${title} · ${APP_NAME}`;
  }, [title, isTabHome, resolved]);

  return (
    <>
      <NavBar
        title={title}
        subtitle={subtitle}
        actions={actions}
        onBack={isTabHome ? undefined : () => back(resolved ? parentPath(resolved) : HOME_PATH)}
      />
      <div className="page">{children}</div>
      {footer ? <div className="page-footer">{footer}</div> : null}
    </>
  );
}
