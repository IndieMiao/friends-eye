import { afterEach, describe, expect, it, vi } from "vitest";
import { installNativeVibrate, vibrateSteps } from "../src/native/vibrate.js";

describe("安卓壳里的振动（FEY-C-82 实验）", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("振动样式换成每段的开始时间和时长：单个数字、[振, 停, 振]、0 和空样式", () => {
    expect(vibrateSteps(10)).toEqual([{ at: 0, duration: 10 }]);
    expect(vibrateSteps([12, 40, 18])).toEqual([
      { at: 0, duration: 12 },
      { at: 52, duration: 18 },
    ]);
    expect(vibrateSteps(0)).toEqual([]);
    expect(vibrateSteps([])).toEqual([]);
  });

  it("浏览器里没有 window.Capacitor：不改 navigator.vibrate", () => {
    const before = navigator.vibrate;
    expect(installNativeVibrate(window)).toBe(false);
    expect(navigator.vibrate).toBe(before);
  });

  it("壳里按样式分段调 Haptics.vibrate，新的振动取消还没开始的段", () => {
    vi.useFakeTimers();
    const nativePromise = vi.fn(() => Promise.resolve());
    const navigatorStub = {} as Navigator;
    const win = { navigator: navigatorStub, Capacitor: { isNativePlatform: () => true, nativePromise } };
    expect(installNativeVibrate(win as unknown as Window)).toBe(true);

    expect(navigatorStub.vibrate([12, 40, 18])).toBe(true);
    vi.advanceTimersByTime(0);
    expect(nativePromise).toHaveBeenCalledWith("Haptics", "vibrate", { duration: 12 });
    navigatorStub.vibrate(10);
    vi.advanceTimersByTime(100);
    expect(nativePromise.mock.calls).toEqual([
      ["Haptics", "vibrate", { duration: 12 }],
      ["Haptics", "vibrate", { duration: 10 }],
    ]);
  });
});
