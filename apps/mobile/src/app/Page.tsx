import { type ReactNode, useEffect } from "react";
import { useRouter } from "../router/Router.js";
import { NavBar, type TitlePicker } from "../ui/NavBar.js";
import { useCurrentRoute } from "./current.js";
import { homePath, parentPath } from "./routes.js";

const APP_NAME = "朋友眼里的我";

interface PageProps {
  title: string;
  subtitle?: string | undefined;
  actions?: ReactNode;
  /** 固定在页面底部的输入条等，放在安全区之上。 */
  footer?: ReactNode;
  /** 不显示返回按钮（例如只显示一次的恢复码，确认保存前不让离开）。 */
  hideBack?: boolean;
  /** 标题做成下拉（可见范围预览切换以哪个群的成员看）。 */
  titlePicker?: TitlePicker | undefined;
  /** preview：可见范围预览，整页底色和导航栏换成预览色，和本人视图区分开。 */
  tone?: "preview" | undefined;
  /** 导航栏标题下面常驻的一行（群聊的“聊天 / 照片墙”切换）。 */
  toolbar?: ReactNode;
  children: ReactNode;
}

/**
 * 页面骨架：顶部导航栏 + 内容。入口首页没有返回按钮，其它页面都有：
 * 应用内有上一页时退回上一页，直接打开的深链接退到路由表里登记的上级页面。
 */
export function Page({
  title,
  subtitle,
  actions,
  footer,
  hideBack = false,
  titlePicker,
  tone,
  toolbar,
  children,
}: PageProps) {
  const resolved = useCurrentRoute();
  const { back } = useRouter();
  const isTabHome = Boolean(resolved?.route.tab);

  useEffect(() => {
    document.title = isTabHome && resolved?.route.path === homePath() ? APP_NAME : `${title} · ${APP_NAME}`;
  }, [title, isTabHome, resolved]);

  return (
    <>
      <NavBar
        title={title}
        subtitle={subtitle}
        actions={actions}
        titlePicker={titlePicker}
        tone={tone}
        toolbar={toolbar}
        onBack={isTabHome || hideBack ? undefined : () => back(resolved ? parentPath(resolved) : homePath())}
      />
      <div className="page" data-tone={tone}>
        {children}
      </div>
      {footer ? <div className="page-footer">{footer}</div> : null}
    </>
  );
}
