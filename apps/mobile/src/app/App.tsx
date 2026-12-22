import { useEffect } from "react";
import { PAGES } from "../pages/index.js";
import { NotFoundPage } from "../pages/NotFoundPage.js";
import { RouterProvider, useRouter } from "../router/Router.js";
import { refreshInboxCount, useInboxCount } from "../state/inboxCount.js";
import { useSessionEpoch } from "../state/session.js";
import { rememberPage } from "../ui/swipe.js";
import { TabBar } from "../ui/TabBar.js";
import { CurrentRouteContext } from "./current.js";
import { RefreshNotice } from "./RefreshNotice.js";
import { redirectFor, resolveRoute, visibleTabs, wantsPageTransition } from "./routes.js";

export function App() {
  return (
    <RouterProvider transition={wantsPageTransition} beforePush={rememberPage}>
      <Shell />
    </RouterProvider>
  );
}

function Shell() {
  const { location, navigate } = useRouter();
  // 根地址进首页；照片流关着时 /photos 进群聊。换地址前先按新地址显示，不闪一下旧页面。
  const redirect = redirectFor(location.pathname);

  useEffect(() => {
    if (redirect) navigate(redirect, { replace: true });
  }, [redirect, navigate]);

  const resolved = resolveRoute(redirect ?? location.pathname);
  const PageComponent = resolved ? PAGES[resolved.route.id] : NotFoundPage;
  const tab = resolved?.route.tab;
  const inboxCount = useInboxCount();
  const epoch = useSessionEpoch();

  // 入口栏出现时重新读待收条数（回到入口首页、切回这个页面时），角标以服务器为准。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 每换一个入口首页、登录状态变了都重读一次。
  useEffect(() => {
    if (!tab) return;
    void refreshInboxCount();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshInboxCount();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [tab, location.pathname, epoch]);

  return (
    <CurrentRouteContext value={resolved}>
      <div className="shell">
        <main className="shell__main" data-shell="main" data-route={resolved?.route.id ?? "notFound"}>
          {/* 登录、退出后当前页面整个重新挂载，所有数据重读。 */}
          <PageComponent key={`${epoch}:${redirect ?? location.pathname}`} />
        </main>
        {tab ? (
          <TabBar tabs={visibleTabs()} current={tab} badges={{ me: { count: inboxCount, label: "条待收" } }} />
        ) : null}
      </div>
      {/* 放在 .shell 外面：右滑返回垫的上一页样子里不带它。 */}
      <RefreshNotice key={`${epoch}:${location.pathname}${location.search}`} />
    </CurrentRouteContext>
  );
}
