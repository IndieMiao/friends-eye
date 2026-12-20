import { useEffect } from "react";
import { PAGES } from "../pages/index.js";
import { NotFoundPage } from "../pages/NotFoundPage.js";
import { normalizePath } from "../router/path.js";
import { RouterProvider, useRouter } from "../router/Router.js";
import { refreshInboxCount, useInboxCount } from "../state/inboxCount.js";
import { TabBar } from "../ui/TabBar.js";
import { CurrentRouteContext } from "./current.js";
import { HOME_PATH, resolveRoute, TABS } from "./routes.js";

export function App() {
  return (
    <RouterProvider>
      <Shell />
    </RouterProvider>
  );
}

function Shell() {
  const { location, navigate } = useRouter();
  const isRoot = normalizePath(location.pathname) === "/";

  useEffect(() => {
    if (isRoot) navigate(HOME_PATH, { replace: true });
  }, [isRoot, navigate]);

  const resolved = resolveRoute(isRoot ? HOME_PATH : location.pathname);
  const PageComponent = resolved ? PAGES[resolved.route.id] : NotFoundPage;
  const tab = resolved?.route.tab;
  const inboxCount = useInboxCount();

  // 入口栏出现时重新读待收条数（回到入口首页、切回这个页面时），角标以服务器为准。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 每换一个入口首页重读一次。
  useEffect(() => {
    if (!tab) return;
    void refreshInboxCount();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshInboxCount();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [tab, location.pathname]);

  return (
    <CurrentRouteContext value={resolved}>
      <div className="shell">
        <main className="shell__main" data-shell="main" data-route={resolved?.route.id ?? "notFound"}>
          <PageComponent key={location.pathname} />
        </main>
        {tab ? <TabBar tabs={TABS} current={tab} badges={{ me: { count: inboxCount, label: "条待收" } }} /> : null}
      </div>
    </CurrentRouteContext>
  );
}
