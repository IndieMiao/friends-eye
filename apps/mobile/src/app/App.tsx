import { useEffect } from "react";
import { PAGES } from "../pages/index.js";
import { NotFoundPage } from "../pages/NotFoundPage.js";
import { normalizePath } from "../router/path.js";
import { RouterProvider, useRouter } from "../router/Router.js";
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

  return (
    <CurrentRouteContext value={resolved}>
      <div className="shell">
        <main className="shell__main" data-shell="main" data-route={resolved?.route.id ?? "notFound"}>
          <PageComponent key={location.pathname} />
        </main>
        {tab ? <TabBar tabs={TABS} current={tab} /> : null}
      </div>
    </CurrentRouteContext>
  );
}
