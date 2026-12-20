import {
  type AnchorHTMLAttributes,
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export interface RouterLocation {
  pathname: string;
  search: string;
}

interface NavigateOptions {
  replace?: boolean;
}

interface RouterValue {
  location: RouterLocation;
  navigate: (to: string, options?: NavigateOptions) => void;
  /** 有应用内上一页时退回上一页，否则（直接打开的深链接）替换成 fallback。 */
  back: (fallback: string) => void;
}

const RouterContext = createContext<RouterValue | null>(null);

/** 每条历史记录带上序号，序号大于 0 说明能在应用内退回。 */
function historyIndex(): number {
  const state: unknown = window.history.state;
  if (state && typeof state === "object" && "idx" in state && typeof state.idx === "number") return state.idx;
  return 0;
}

function readLocation(): RouterLocation {
  return { pathname: window.location.pathname, search: window.location.search };
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState(readLocation);

  useEffect(() => {
    if (historyIndex() === 0) window.history.replaceState({ idx: 0 }, "");
    const onPop = () => setLocation(readLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((to: string, options: NavigateOptions = {}) => {
    const idx = historyIndex();
    if (options.replace) window.history.replaceState({ idx }, "", to);
    else window.history.pushState({ idx: idx + 1 }, "", to);
    setLocation(readLocation());
    window.scrollTo(0, 0);
  }, []);

  const back = useCallback(
    (fallback: string) => {
      if (historyIndex() > 0) window.history.back();
      else navigate(fallback, { replace: true });
    },
    [navigate],
  );

  const value = useMemo(() => ({ location, navigate, back }), [location, navigate, back]);
  return <RouterContext value={value}>{children}</RouterContext>;
}

export function useRouter(): RouterValue {
  const value = useContext(RouterContext);
  if (!value) throw new Error("useRouter 必须在 RouterProvider 里使用");
  return value;
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: string };

/** 应用内链接：普通点击走前端路由，带修饰键时交给浏览器（新标签页等）。 */
export function Link({ to, onClick, ...rest }: LinkProps) {
  const { navigate } = useRouter();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handleClick} {...rest} />;
}
