import {
  type AnchorHTMLAttributes,
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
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
  /** 登记离页确认：返回要问的话，不用问时返回 null。返回注销函数。 */
  guard: (ask: () => string | null) => () => void;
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
  const guards = useRef(new Set<() => string | null>());
  /** 自己调 history.back() 时已经问过了，接下来的 popstate 不再问。 */
  const confirmedPop = useRef(false);
  /** 系统返回被取消时要回到的地址和序号。 */
  const here = useRef({ url: "", idx: 0 });

  /** 有登记的离页确认时逐个问，有一个不同意就留在本页。 */
  const mayLeave = useCallback(() => {
    for (const ask of guards.current) {
      const question = ask();
      if (question && !window.confirm(question)) return false;
    }
    return true;
  }, []);

  useEffect(() => {
    here.current = { url: `${location.pathname}${location.search}`, idx: historyIndex() };
  }, [location]);

  useEffect(() => {
    if (historyIndex() === 0) window.history.replaceState({ idx: 0 }, "");
    const onPop = () => {
      const confirmed = confirmedPop.current;
      confirmedPop.current = false;
      if (!confirmed && !mayLeave()) {
        // 系统返回已经发生，取消时把本页重新放回历史记录。
        window.history.pushState({ idx: here.current.idx }, "", here.current.url);
        return;
      }
      setLocation(readLocation());
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [mayLeave]);

  const navigate = useCallback(
    (to: string, options: NavigateOptions = {}) => {
      if (!mayLeave()) return;
      const idx = historyIndex();
      if (options.replace) window.history.replaceState({ idx }, "", to);
      else window.history.pushState({ idx: idx + 1 }, "", to);
      setLocation(readLocation());
      window.scrollTo(0, 0);
    },
    [mayLeave],
  );

  const back = useCallback(
    (fallback: string) => {
      if (historyIndex() === 0) {
        navigate(fallback, { replace: true });
        return;
      }
      if (!mayLeave()) return;
      confirmedPop.current = true;
      window.history.back();
    },
    [navigate, mayLeave],
  );

  const guard = useCallback((ask: () => string | null) => {
    guards.current.add(ask);
    return () => {
      guards.current.delete(ask);
    };
  }, []);

  const value = useMemo(() => ({ location, navigate, back, guard }), [location, navigate, back, guard]);
  return <RouterContext value={value}>{children}</RouterContext>;
}

export function useRouter(): RouterValue {
  const value = useContext(RouterContext);
  if (!value) throw new Error("useRouter 必须在 RouterProvider 里使用");
  return value;
}

/**
 * 有没保存的修改时，离开本页（应用内链接、返回、系统返回、刷新或关掉页面）先问一句。
 * question 为 null 时不问。返回的函数立即撤掉确认，保存成功后先调它再离开。
 */
export function useLeaveGuard(question: string | null): () => void {
  const { guard } = useRouter();
  const latest = useRef(question);
  latest.current = question;
  useEffect(() => guard(() => latest.current), [guard]);
  useEffect(() => {
    if (!question) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [question]);
  return useCallback(() => {
    latest.current = null;
  }, []);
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
