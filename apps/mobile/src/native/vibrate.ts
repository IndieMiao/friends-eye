/**
 * 安卓壳（apps/android-shell，FEY-C-82 实验）里把网页振动接到原生振动。
 * 安卓 WebView 的 navigator.vibrate 不一定生效，壳里改走 Capacitor 的 Haptics 插件；
 * 浏览器里没有 window.Capacitor，什么都不改。
 */

interface NativeBridge {
  isNativePlatform?: () => boolean;
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
}

/** 振动样式 [振, 停, 振, …] 换成每段振动的开始时间和时长，单位毫秒。 */
export function vibrateSteps(pattern: VibratePattern): { at: number; duration: number }[] {
  const list = typeof pattern === "number" ? [pattern] : Array.from(pattern);
  const steps: { at: number; duration: number }[] = [];
  let at = 0;
  list.forEach((value, index) => {
    const ms = Math.max(0, Math.round(value));
    if (index % 2 === 0 && ms > 0) steps.push({ at, duration: ms });
    at += ms;
  });
  return steps;
}

export function installNativeVibrate(win: Window & { Capacitor?: NativeBridge } = window): boolean {
  const bridge = win.Capacitor;
  if (!bridge?.isNativePlatform?.() || !bridge.nativePromise) return false;
  const call = bridge.nativePromise.bind(bridge);
  let timers: ReturnType<typeof setTimeout>[] = [];
  const vibrate = (pattern: VibratePattern): boolean => {
    for (const timer of timers) clearTimeout(timer);
    timers = vibrateSteps(pattern).map(({ at, duration }) =>
      setTimeout(() => {
        call("Haptics", "vibrate", { duration }).catch(() => undefined);
      }, at),
    );
    return true;
  };
  Object.defineProperty(win.navigator, "vibrate", { value: vibrate, configurable: true });
  return true;
}
