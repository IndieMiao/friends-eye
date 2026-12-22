import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { RouterProvider } from "../src/router/Router.js";
import { DRAG } from "../src/ui/gestures.js";
import { ConfirmSheet, Sheet } from "../src/ui/Sheet.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const SIGNED_OUT: Reply = { status: 401, body: { error: "unauthorized", message: "请先登录" } };
const MY_GROUPS: Reply = { body: { groups: [{ id: "g1", name: "深夜食堂" }] } };

/** 模拟直接打开某个地址（新的一条历史记录，没有应用内上一页）。 */
function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

/**
 * 派发一次触摸；at 是事件时间（毫秒），用来算松手速度。others 是另外还按在屏幕上的手指数
 * （touchend 时 touches 只剩它们）。
 */
function touch(
  type: "touchstart" | "touchmove" | "touchend",
  target: EventTarget,
  x: number,
  y: number,
  at: number,
  others = 0,
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = [{ clientX: x, clientY: y }];
  const rest = Array.from({ length: others }, () => ({ clientX: 300, clientY: 600 }));
  Object.defineProperties(event, {
    touches: { value: type === "touchend" ? rest : [...point, ...rest] },
    changedTouches: { value: point },
    timeStamp: { value: at },
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** 一次拖动：起手、几步移动（每步隔 stepMs），松手。 */
function drag(target: EventTarget, from: [number, number], to: [number, number], stepMs = 100, steps = 4) {
  touch("touchstart", target, from[0], from[1], 0);
  for (let step = 1; step <= steps; step += 1) {
    const x = from[0] + ((to[0] - from[0]) * step) / steps;
    const y = from[1] + ((to[1] - from[1]) * step) / steps;
    touch("touchmove", target, x, y, step * stepMs);
  }
  touch("touchend", target, to[0], to[1], steps * stepMs + 10);
}

/** 开着一个面板，关上时卸掉它（和页面里的用法一样）；refuse 时页面不让关（正在提交）。 */
function SheetHost({ onClose, refuse = false }: { onClose: () => void; refuse?: boolean }) {
  const [open, setOpen] = useState(true);
  return open ? (
    <Sheet
      title="邀请几位朋友"
      onClose={() => {
        onClose();
        if (!refuse) setOpen(false);
      }}
    >
      <p>面板内容</p>
      <button type="button" data-press="super">
        😂
      </button>
    </Sheet>
  ) : null;
}

/** 列表读到以后，页面登记下拉刷新的 effect 也跑完（不然第一下触摸没人接）。 */
async function settleEffects() {
  await waitFor(() => expect(document.querySelector(".pull-refresh")).not.toBeNull());
  await act(async () => {});
}

beforeEach(() => {
  window.scrollTo = vi.fn();
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "startViewTransition");
  Reflect.deleteProperty(document, "visibilityState");
});

describe("页面前进、后退的转场（规范第 8 节）", () => {
  /** 浏览器的视图转场：记下每次换页时 html 上写的方向，换页回调照常执行。 */
  function fakeViewTransition() {
    const directions: (string | undefined)[] = [];
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: vi.fn((update: () => void) => {
        directions.push(document.documentElement.dataset.pageTransition);
        update();
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          updateCallbackDone: Promise.resolve(),
          skipTransition: vi.fn(),
        };
      }),
    });
    return directions;
  }

  it("进子页是前进、返回是后退；入口栏之间直接换页不转场", async () => {
    fakeServer({ "GET /api/me/profile": SIGNED_OUT, "GET /api/health": { body: { status: "ok" } } });
    const directions = fakeViewTransition();
    openAt("/me");
    fireEvent.click(await screen.findByRole("link", { name: "设置" }));
    expect(window.location.pathname).toBe("/me/settings");
    expect(directions).toEqual(["forward"]);

    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    await waitFor(() => expect(directions).toEqual(["forward", "back"]));

    fireEvent.click(screen.getByRole("link", { name: "拍照" }));
    expect(window.location.pathname).toBe("/camera");
    expect(directions).toEqual(["forward", "back"]);
  });

  it("直接打开的深链接返回上级页面也是后退", async () => {
    fakeServer({ "GET /api/health": { body: { status: "ok" } }, "GET /api/me/profile": SIGNED_OUT });
    const directions = fakeViewTransition();
    openAt("/me/settings");
    fireEvent.click(await screen.findByRole("button", { name: "返回" }));
    expect(window.location.pathname).toBe("/me");
    expect(directions).toEqual(["back"]);
  });

  it("浏览器不支持视图转场时照常换页", async () => {
    fakeServer({ "GET /api/me/profile": SIGNED_OUT, "GET /api/health": { body: { status: "ok" } } });
    openAt("/me");
    fireEvent.click(await screen.findByRole("link", { name: "设置" }));
    expect(window.location.pathname).toBe("/me/settings");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("设置");
  });
});

describe("底部面板跟手下滑关闭（规范第 7 节）", () => {
  function renderSheet(refuse = false) {
    const onClose = vi.fn();
    render(
      <RouterProvider>
        <SheetHost onClose={onClose} refuse={refuse} />
      </RouterProvider>,
    );
    const panel = screen.getByRole("dialog", { name: "邀请几位朋友" });
    const root = panel.closest<HTMLElement>(".sheet");
    if (!root) throw new Error("没有面板");
    return { panel, root, onClose };
  }

  it("面板跟着手指往下走，松手没拖够就弹回", () => {
    const { panel, root, onClose } = renderSheet();
    touch("touchstart", panel, 100, 500, 0);
    touch("touchmove", panel, 100, 515, 100);
    touch("touchmove", panel, 100, 540, 200);
    expect(root.style.getPropertyValue("--sheet-drag")).toBe("40px");
    expect(root.dataset.dragging).toBe("");
    touch("touchend", panel, 100, 540, 210);
    expect(onClose).not.toHaveBeenCalled();
    expect(root.style.getPropertyValue("--sheet-drag")).toBe("");
    expect(root.dataset.dragging).toBeUndefined();
  });

  it("拖过面板高的 1/3 松手就关", () => {
    const { panel, onClose } = renderSheet();
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 400, 390, 300));
    drag(panel, [100, 400], [100, 500]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("没拖够但往下甩得快也关；往上拖是在滚面板内容，不跟", () => {
    const { panel, root, onClose } = renderSheet();
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 400, 390, 300));
    touch("touchstart", panel, 100, 400, 0);
    touch("touchmove", panel, 100, 380, 50);
    expect(root.dataset.dragging).toBeUndefined();
    touch("touchend", panel, 100, 380, 60);
    expect(onClose).not.toHaveBeenCalled();
    // 40px 用 40ms：1px/ms，比 0.5px/ms 快
    drag(panel, [100, 400], [100, 440], 10);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("把手可以拖：鼠标或手指按住把手下拖关闭", () => {
    const { panel, onClose } = renderSheet();
    const handle = panel.querySelector(".sheet__handle");
    if (!handle) throw new Error("没有把手");
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 100 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 150 });
    expect(panel.closest<HTMLElement>(".sheet")?.style.getPropertyValue("--sheet-drag")).toBe("50px");
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 200 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 200 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("按 Esc 先滑出，滑完才关", async () => {
    const { root, onClose } = renderSheet();
    let finish = () => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const panel = root.querySelector(".sheet__panel") as HTMLElement;
    panel.getAnimations = () => [{ finished } as unknown as Animation];
    fireEvent.keyDown(document, { key: "Escape" });
    expect(root.dataset.leaving).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      finish();
      await finished;
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("按在能蓄力的表情上往下滑是在发超级回应，面板不跟；第二根手指按下时面板回位", () => {
    const { panel, root, onClose } = renderSheet();
    const key = screen.getByRole("button", { name: "😂" });
    drag(key, [100, 400], [100, 600]);
    expect(root.dataset.dragging).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
    touch("touchstart", panel, 100, 400, 0);
    touch("touchmove", panel, 100, 440, 100);
    expect(root.style.getPropertyValue("--sheet-drag")).toBe("40px");
    touch("touchstart", panel, 200, 400, 150, 1);
    expect(root.style.getPropertyValue("--sheet-drag")).toBe("");
    expect(root.dataset.dragging).toBeUndefined();
  });

  it("页面这时不让关（正在提交）：面板滑出后放回原位，之后还能再关", () => {
    vi.useFakeTimers();
    const { root, onClose } = renderSheet(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(root.dataset.leaving).toBeUndefined();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("确认面板的“取消”也先滑出再关", () => {
    const onClose = vi.fn();
    render(
      <RouterProvider>
        <ConfirmSheet
          title="撤回这条消息？"
          confirm="撤回"
          busyText="正在撤回"
          busy={false}
          error={null}
          onConfirm={vi.fn()}
          onClose={onClose}
        />
      </RouterProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("子页右滑返回（规范第 7 节）", () => {
  async function openSettingsFromMe() {
    fakeServer({ "GET /api/me/profile": SIGNED_OUT, "GET /api/health": { body: { status: "ok" } } });
    openAt("/me");
    fireEvent.click(await screen.findByRole("link", { name: "设置" }));
    expect(window.location.pathname).toBe("/me/settings");
    const shell = document.querySelector<HTMLElement>(".shell");
    if (!shell) throw new Error("没有外壳");
    return shell;
  }

  it("从左边缘起手往右，页面跟手，下面垫着上一页；没拖够松手弹回", async () => {
    const shell = await openSettingsFromMe();
    touch("touchstart", document.body, 8, 300, 0);
    const move = touch("touchmove", document.body, 108, 305, 400);
    expect(move.defaultPrevented).toBe(true);
    expect(shell.dataset.swipe).toBe("follow");
    expect(document.documentElement.style.getPropertyValue("--swipe-x")).toBe("100px");
    const under = document.querySelector(".swipe-under");
    expect(under?.getAttribute("aria-hidden")).toBe("true");
    expect(under?.querySelector("h1")?.textContent).toBe("关于我");
    touch("touchend", document.body, 108, 305, 410);
    expect(window.location.pathname).toBe("/me/settings");
    await waitFor(() => expect(shell.dataset.swipe).toBeUndefined());
    expect(document.querySelector(".swipe-under")).toBeNull();
  });

  it("拖过 1/3 宽松手就退回上一页，不再做一次换页转场", async () => {
    await openSettingsFromMe();
    drag(document.body, [8, 300], [200, 300], 200);
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    expect(await screen.findByRole("heading", { level: 1, name: "关于我" })).toBeTruthy();
    expect(document.querySelector(".swipe-under")).toBeNull();
  });

  it("不从左边缘起手、竖着滑、入口首页上都不返回", async () => {
    const shell = await openSettingsFromMe();
    drag(document.body, [60, 300], [300, 300], 200);
    drag(document.body, [8, 300], [20, 500], 200);
    expect(shell.dataset.swipe).toBeUndefined();
    expect(window.location.pathname).toBe("/me/settings");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    drag(document.body, [8, 300], [300, 300], 200);
    expect(window.location.pathname).toBe("/me");
    expect(shell.dataset.swipe).toBeUndefined();
  });
});

describe("下拉刷新（规范第 7 节）", () => {
  it("群聊列表在顶部往下拉过 64 松手重读，拉的时候页面只走一半，过阈值轻震一下", async () => {
    const server = fakeServer({ "GET /api/groups": MY_GROUPS, "GET /api/pulls": { body: { pulls: [] } } });
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { ...navigator, vibrate });
    openAt("/chats");
    await screen.findByRole("list", { name: "群聊" });
    await settleEffects();
    const page = document.querySelector<HTMLElement>(".page");
    if (!page) throw new Error("没有页面");
    const reads = () => server.calls.filter((call) => call.key === "GET /api/groups").length;

    // 拉 80，页面走 40：没过阈值，松手只收回
    drag(document.body, [200, 200], [200, 280]);
    await waitFor(() => expect(page.dataset.pull).toBeUndefined());
    expect(reads()).toBe(1);
    expect(vibrate).not.toHaveBeenCalled();

    touch("touchstart", document.body, 200, 200, 0);
    touch("touchmove", document.body, 200, 260, 100);
    expect(page.dataset.pull).toBe("pull");
    expect(page.style.getPropertyValue("--pull")).toBe("30px");
    touch("touchmove", document.body, 200, 340, 200);
    expect(page.dataset.pull).toBe("armed");
    expect(vibrate).toHaveBeenCalledWith(DRAG.pullVibrateMs);
    touch("touchend", document.body, 200, 340, 210);
    expect(page.dataset.pull).toBe("refreshing");
    expect(page.getAttribute("aria-busy")).not.toBeNull();
    // 重读时列表还在，不闪成骨架
    expect(screen.getByRole("list", { name: "群聊" })).toBeTruthy();
    await waitFor(() => expect(page.dataset.pull).toBeUndefined());
    expect(reads()).toBe(2);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it("拉着的时候第二根手指按下又抬起，手势照常结束，不会卡在拉下来的位置", async () => {
    const server = fakeServer({ "GET /api/groups": MY_GROUPS, "GET /api/pulls": { body: { pulls: [] } } });
    openAt("/chats");
    await screen.findByRole("list", { name: "群聊" });
    await settleEffects();
    const page = document.querySelector<HTMLElement>(".page");
    if (!page) throw new Error("没有页面");
    touch("touchstart", document.body, 200, 200, 0);
    touch("touchmove", document.body, 200, 360, 100);
    expect(page.dataset.pull).toBe("armed");
    touch("touchstart", document.body, 300, 600, 150, 1);
    touch("touchend", document.body, 300, 600, 200, 1);
    expect(page.dataset.pull).toBe("armed");
    touch("touchend", document.body, 200, 360, 250);
    await waitFor(() => expect(page.dataset.pull).toBeUndefined());
    expect(server.calls.filter((call) => call.key === "GET /api/groups")).toHaveLength(2);
    drag(document.body, [200, 200], [200, 360]);
    await waitFor(() => expect(server.calls.filter((call) => call.key === "GET /api/groups")).toHaveLength(3));
  });

  it("页面已经往下滚了、在子页上都不下拉刷新", async () => {
    const server = fakeServer({ "GET /api/groups": MY_GROUPS, "GET /api/pulls": { body: { pulls: [] } } });
    openAt("/chats");
    await screen.findByRole("list", { name: "群聊" });
    await settleEffects();
    Object.defineProperty(window, "scrollY", { configurable: true, value: 120 });
    drag(document.body, [200, 200], [200, 400]);
    expect(server.calls.filter((call) => call.key === "GET /api/groups")).toHaveLength(1);
    expect(document.querySelector(".pull-refresh")).not.toBeNull();
    cleanup();
    fakeServer({ "GET /api/me/profile": SIGNED_OUT, "GET /api/health": { body: { status: "ok" } } });
    openAt("/me/settings");
    expect(document.querySelector(".pull-refresh")).toBeNull();
  });
});
