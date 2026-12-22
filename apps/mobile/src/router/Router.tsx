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
import { flushSync } from "react-dom";
import { ensureEntry, entryKey, freshEntry, historyIndex, newEntryKey } from "./entry.js";

export interface RouterLocation {
  pathname: string;
  search: string;
}

/** 换页的方向：前进是新页从右推入，后退是当前页右移出（规范第 8 节）。 */
export type PageDirection = "forward" | "back";

interface NavigateOptions {
  replace?: boolean;
  /** 换页转场的方向；不传时新开一页算前进，replace 不做转场（跳转、改地址）。 */
  direction?: PageDirection;
  /** 已经问过离页确认（右滑返回松手前问过），不再问。 */
  confirmed?: boolean;
}

interface BackOptions {
  /** 已经问过离页确认，不再问。 */
  confirmed?: boolean;
}

interface RouterValue {
  location: RouterLocation;
  navigate: (to: string, options?: NavigateOptions) => void;
  /** 有应用内上一页时退回上一页，否则（直接打开的深链接）替换成 fallback。 */
  back: (fallback: string, options?: BackOptions) => void;
  /** 登记离页确认：返回要问的话，不用问时返回 null。返回注销函数。 */
  guard: (ask: () => string | null) => () => void;
  /** 现在离开本页行不行：有没保存的修改时问一句，不同意返回 false。 */
  mayLeave: () => boolean;
}

interface RouterProviderProps {
  children: ReactNode;
  /** 两个地址之间换页要不要做转场（入口栏之间直接换页）；不传都做。 */
  transition?: ((from: string, to: string) => boolean) | undefined;
  /** 新开一页之前（旧页还在屏幕上）：idx 是旧页在历史记录里的序号。 */
  beforePush?: ((idx: number) => void) | undefined;
}

const RouterContext = createContext<RouterValue | null>(null);

/** back() 正连着面板垫的那条一起退掉时，面板关上时不要再自己退一次（history.go 是异步的）。 */
let leavingOverlay: string | null = null;

/** 下一次换页不做转场：右滑返回已经把页面拖走了，或者浏览器自己做过返回的动画。 */
let skipNextTransition = false;

export function skipPageTransition(): void {
  skipNextTransition = true;
}

function canTransition(): boolean {
  return typeof document.startViewTransition === "function" && document.visibilityState === "visible";
}

/** 底部面板开着时垫的那条历史记录的编号；不是面板垫的为 null。 */
function overlayKey(): string | null {
  const state: unknown = window.history.state;
  if (state && typeof state === "object" && "overlay" in state && typeof state.overlay === "string")
    return state.overlay;
  return null;
}

function readLocation(): RouterLocation {
  return { pathname: window.location.pathname, search: window.location.search };
}

export function RouterProvider({ children, transition, beforePush }: RouterProviderProps) {
  // 页面挂上之前先给当前这条历史记录补上编号：页面读到的数据按它存（api/pageCache.ts）。
  const [location, setLocation] = useState(() => {
    ensureEntry();
    return readLocation();
  });
  const guards = useRef(new Set<() => string | null>());
  /** 自己调 history.back() 时已经问过了，接下来的 popstate 不再问。 */
  const confirmedPop = useRef(false);
  /** 系统返回被取消时要回到的地址、序号和编号。 */
  const here = useRef({ url: "", idx: 0, key: "" });
  /** 屏幕上现在是哪一页（转场开始前的旧页）。 */
  const shown = useRef(location);
  shown.current = location;
  const transitionFor = useRef(transition);
  transitionFor.current = transition;
  const running = useRef<ViewTransition | null>(null);

  /**
   * 按地址栏显示新页面。有方向、两页之间要转场、浏览器支持时用视图转场：旧页截一张图，新页挂好后两者按方向滑动，
   * 样式在 styles.css（::view-transition-*）。after 在新页挂好后执行（回到顶部）。
   */
  const show = useCallback((direction: PageDirection | null, after?: () => void) => {
    const next = readLocation();
    const skip = skipNextTransition;
    skipNextTransition = false;
    const wanted = transitionFor.current?.(shown.current.pathname, next.pathname) ?? true;
    if (!direction || skip || !wanted || !canTransition()) {
      setLocation(next);
      after?.();
      return;
    }
    // 上一次转场还没放完又换页：上一次直接到位。
    running.current?.skipTransition();
    // 新页要等下一帧才挂上：这期间来的系统返回按新地址判断，挂的时候也按那时的地址栏。
    here.current = { url: `${next.pathname}${next.search}`, idx: historyIndex(), key: entryKey() ?? "" };
    const root = document.documentElement;
    root.dataset.pageTransition = direction;
    const current = document.startViewTransition(() => {
      flushSync(() => setLocation(readLocation()));
      after?.();
    });
    running.current = current;
    current.ready.catch(() => {
      // 被下一次换页打断（skipTransition）时没有动画，照常换页。
    });
    void current.finished.finally(() => {
      if (running.current !== current) return;
      running.current = null;
      delete root.dataset.pageTransition;
    });
  }, []);

  /** 有登记的离页确认时逐个问，有一个不同意就留在本页。 */
  const mayLeave = useCallback(() => {
    for (const ask of guards.current) {
      const question = ask();
      if (question && !window.confirm(question)) return false;
    }
    return true;
  }, []);

  useEffect(() => {
    here.current = { url: `${location.pathname}${location.search}`, idx: historyIndex(), key: entryKey() ?? "" };
  }, [location]);

  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const confirmed = confirmedPop.current;
      confirmedPop.current = false;
      leavingOverlay = null;
      // 地址没变（关底部面板退掉垫的那条）：不算离页，不问。
      const now = readLocation();
      if (`${now.pathname}${now.search}` === here.current.url) {
        here.current.idx = historyIndex();
        return;
      }
      if (!confirmed && !mayLeave()) {
        // 系统返回已经发生，取消时把本页重新放回历史记录。
        window.history.pushState(
          { idx: here.current.idx, key: here.current.key || newEntryKey() },
          "",
          here.current.url,
        );
        return;
      }
      // 浏览器自己的返回手势已经做过动画（iOS Safari 侧滑），不再转场一次。
      if (event.hasUAVisualTransition) skipPageTransition();
      show(historyIndex() < here.current.idx ? "back" : "forward");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [mayLeave, show]);

  const navigate = useCallback(
    (to: string, options: NavigateOptions = {}) => {
      if (!options.confirmed && !mayLeave()) return;
      const idx = historyIndex();
      // 从底部面板里跳页：替换面板垫的那条，返回时直接回到面板下面的页面。
      const overlay = overlayKey();
      if (!options.replace) beforePush?.(overlay ? idx - 1 : idx);
      if (options.replace || overlay) window.history.replaceState(freshEntry(idx), "", to);
      else window.history.pushState(freshEntry(idx + 1), "", to);
      show(options.direction ?? (options.replace ? null : "forward"), () => window.scrollTo(0, 0));
    },
    [mayLeave, show, beforePush],
  );

  const back = useCallback(
    (fallback: string, options: BackOptions = {}) => {
      // 从底部面板里退出本页（撤回了这张照片、拒收了这个人）：连面板垫的那条一起退掉，不只是关面板。
      const overlay = overlayKey();
      const steps = overlay ? 2 : 1;
      if (historyIndex() - (steps - 1) <= 0) {
        navigate(fallback, { replace: true, direction: "back", confirmed: options.confirmed ?? false });
        return;
      }
      if (!options.confirmed && !mayLeave()) return;
      confirmedPop.current = true;
      leavingOverlay = overlay;
      window.history.go(-steps);
    },
    [navigate, mayLeave],
  );

  const guard = useCallback((ask: () => string | null) => {
    guards.current.add(ask);
    return () => {
      guards.current.delete(ask);
    };
  }, []);

  const value = useMemo(
    () => ({ location, navigate, back, guard, mayLeave }),
    [location, navigate, back, guard, mayLeave],
  );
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

/** 刚关掉、还没退掉的面板记录：同一轮里又打开面板（换一种面板、开发模式重挂）就接着用这一条。 */
let releasing: { key: string; timer: number } | null = null;

/**
 * 面板开着时按系统返回（安卓返回键、浏览器后退、侧滑）先关面板，不离开本页：
 * 打开时在历史记录里垫一条同地址的记录，返回退掉它时调 onClose；面板从别处关上时自己退掉这一条。
 * 从面板里跳到别的页面时，路由替换掉这一条（见 navigate）。
 */
export function useBackClose(onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    let key: string;
    if (releasing && overlayKey() === releasing.key) {
      window.clearTimeout(releasing.timer);
      key = releasing.key;
    } else {
      key = Math.random().toString(36).slice(2);
      // 垫的这条还算本页：编号和本页一样。
      window.history.pushState({ idx: historyIndex() + 1, key: entryKey() ?? newEntryKey(), overlay: key }, "");
    }
    releasing = null;
    const onPop = () => {
      if (overlayKey() !== key) close.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (overlayKey() !== key || leavingOverlay === key) return;
      const timer = window.setTimeout(() => {
        if (releasing?.key === key) releasing = null;
        if (overlayKey() === key && leavingOverlay !== key) window.history.back();
      }, 0);
      releasing = { key, timer };
    };
  }, []);
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: string };

/**
 * 应用内链接：普通点击走前端路由，带修饰键时交给浏览器（新标签页等）。
 * 链接里的内容弹出的底部面板挂在 body 上，React 仍把面板里的点击冒泡到链接：不在链接里面的点击不跳转。
 */
export function Link({ to, onClick, ...rest }: LinkProps) {
  const { navigate } = useRouter();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handleClick} {...rest} />;
}
