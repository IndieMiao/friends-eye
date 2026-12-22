import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "../router/Router.js";
import { Icon } from "../ui/Icon.js";
import { NavBar, type TitlePicker } from "../ui/NavBar.js";
import { usePullRefresh, useSwipeBack } from "../ui/swipe.js";
import { useCurrentRoute } from "./current.js";
import { homePath, parentPath } from "./routes.js";

const APP_NAME = "朋友眼里的我";

type Refresh = () => Promise<unknown>;

/** 页面里的一部分（群聊页的照片墙）登记下拉刷新。 */
const RefreshContext = createContext<((refresh: Refresh | null) => void) | null>(null);

/**
 * 在页面里登记下拉刷新（规范第 7 节：群聊列表、照片墙、关于我）：在最顶上往下拉，松手调 refresh，等它结束再收回转圈。
 * 页面自己能拿到数据时直接给 Page 传 onRefresh；数据在页面里某一部分（照片墙）时在那一部分里调这个。
 */
export function usePageRefresh(refresh: Refresh): void {
  const register = useContext(RefreshContext);
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!register) return;
    register(() => latest.current());
    return () => register(null);
  }, [register]);
}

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
  /** 标题用 32 号大字写在页面最上面（登录），导航栏只留返回，滚过去才出现小标题。 */
  headline?: boolean;
  /** 下拉刷新（群聊列表、关于我）：重读页面数据，返回的 Promise 结束时收回转圈。 */
  onRefresh?: Refresh | undefined;
  children: ReactNode;
}

/**
 * 页面骨架：顶部导航栏 + 内容。入口首页是 32 号大标题、没有返回按钮，其它页面都有：
 * 应用内有上一页时退回上一页，直接打开的深链接退到路由表里登记的上级页面。有返回的页面也能从左边缘右滑返回。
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
  headline = false,
  onRefresh,
  children,
}: PageProps) {
  const resolved = useCurrentRoute();
  const { back, mayLeave } = useRouter();
  const isTabHome = Boolean(resolved?.route.tab);
  const canGoBack = !isTabHome && !hideBack;
  const fallback = resolved ? parentPath(resolved) : homePath();
  const page = useRef<HTMLDivElement>(null);
  const [registered, setRegistered] = useState<Refresh | null>(null);
  const refresh = onRefresh ?? registered;
  const register = useMemo(() => (next: Refresh | null) => setRegistered(() => next), []);

  useEffect(() => {
    document.title = isTabHome && resolved?.route.path === homePath() ? APP_NAME : `${title} · ${APP_NAME}`;
  }, [title, isTabHome, resolved]);

  useSwipeBack(canGoBack ? { mayLeave, leave: () => back(fallback, { confirmed: true }) } : null);
  usePullRefresh(page, refresh);

  return (
    <>
      <NavBar
        title={title}
        subtitle={subtitle}
        actions={actions}
        titlePicker={titlePicker}
        tone={tone}
        toolbar={toolbar}
        variant={isTabHome ? "large" : headline ? "headline" : "default"}
        onBack={canGoBack ? () => back(fallback) : undefined}
      />
      <div className="page" data-tone={tone} ref={page}>
        {refresh ? (
          <div className="pull-refresh" aria-hidden="true">
            <span className="spinner" />
            <span className="pull-refresh__icon">
              <Icon name="refresh" />
            </span>
          </div>
        ) : null}
        {headline && !isTabHome ? <h1 className="page__headline">{title}</h1> : null}
        <RefreshContext value={register}>{children}</RefreshContext>
      </div>
      {footer ? <div className="page-footer">{footer}</div> : null}
    </>
  );
}
