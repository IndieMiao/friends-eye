import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "../src/router/Router.js";
import {
  Avatar,
  avatarTone,
  Button,
  Empty,
  Field,
  Segmented,
  Skeleton,
  TOAST_STAY_MS,
  Toast,
  useToast,
} from "../src/ui/atoms.js";
import { NavBar } from "../src/ui/NavBar.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** 页面里用 useToast 的样子：两个按钮分别弹成功提示和带重试的出错条。 */
function ToastHost({ onRetry }: { onRetry: () => void }) {
  const [toast, show] = useToast();
  return (
    <>
      <button type="button" onClick={() => show("已复制")}>
        成功
      </button>
      <button type="button" onClick={() => show({ text: "没保存上", tone: "error", onRetry })}>
        出错
      </button>
      {toast}
    </>
  );
}

describe("提示条（规范第 6.12 节，FEY-C-73）", () => {
  it("成功的提示条过 3 秒自己收起", () => {
    vi.useFakeTimers();
    render(<ToastHost onRetry={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "成功" }));
    expect(screen.getByRole("status").textContent).toContain("已复制");
    act(() => vi.advanceTimersByTime(TOAST_STAY_MS - 1));
    expect(screen.queryByRole("status")).not.toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("带“重试”的出错条不自己消失：点 ✕ 收起，点“重试”收起并重试", () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    render(<ToastHost onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "出错" }));
    act(() => vi.advanceTimersByTime(TOAST_STAY_MS * 10));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("没保存上");
    expect(alert.getAttribute("data-tone")).toBe("error");
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByRole("alert")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "出错" }));
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("没有重试时出错条也只是提示，不带按钮", () => {
    render(<Toast tone="error">没复制成功</Toast>);
    expect(screen.getByRole("alert").querySelector("button")).toBeNull();
  });
});

describe("共用组件的状态（规范第 6 节，FEY-C-73）", () => {
  it("按钮处理中：前面转圈，不能再点，读屏知道在忙", () => {
    const onClick = vi.fn();
    render(
      <Button busy onClick={onClick}>
        正在登录
      </Button>,
    );
    const button = screen.getByRole("button", { name: "正在登录" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector(".spinner")).not.toBeNull();
  });

  it("头像：自己用主色底；成员按编号对 5 取余，同一编号总是同一种颜色", () => {
    const { container } = render(
      <>
        <Avatar name="晴子" id="u1" me />
        <Avatar name="阿蓝" id="u2" />
        <Avatar name="阿蓝" id="u2" size="s" />
      </>,
    );
    const tones = [...container.querySelectorAll(".avatar")].map((avatar) => avatar.getAttribute("data-tone"));
    expect(tones[0]).toBe("me");
    expect(tones[1]).toBe(tones[2]);
    for (const key of ["a", "b", "c", "d", "e", "f", "member-1", "3f2c9a"]) {
      expect(avatarTone(key)).toBeGreaterThanOrEqual(1);
      expect(avatarTone(key)).toBeLessThanOrEqual(5);
    }
    // 五种颜色都会用到
    expect(new Set(["a", "b", "c", "d", "e"].map(avatarTone)).size).toBe(5);
  });

  it("输入框出错：描红、下面一句原因，读屏把原因和输入框连起来", () => {
    render(<Field label="邮箱" value="lin.yi@mail" onChange={() => {}} error="邮箱格式不对" />);
    const input = screen.getByLabelText("邮箱");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const reason = screen.getByRole("alert");
    expect(reason.textContent).toBe("邮箱格式不对");
    expect(input.getAttribute("aria-describedby")).toBe(reason.id);
  });

  it("空状态：一句事实，可带一个按钮", () => {
    render(
      <Empty icon="chats" action={<button type="button">建群</button>}>
        没有群聊
      </Empty>,
    );
    expect(screen.getByText("没有群聊")).toBeTruthy();
    expect(screen.getByRole("button", { name: "建群" })).toBeTruthy();
  });

  it("列表骨架和真实行同形：名单是 32 头像一行字，设置类列表没有头像（FEY-C-77）", () => {
    const { container } = render(
      <>
        <Skeleton leading="avatar-s" lines={1} rows={2} />
        <Skeleton leading="none" lines={1} rows={3} />
        <Skeleton />
      </>,
    );
    const [names, plain, groups] = [...container.querySelectorAll(".skeleton")];
    expect(names?.querySelectorAll(".skeleton__row")).toHaveLength(2);
    expect(names?.querySelector(".skeleton__avatar")?.getAttribute("data-size")).toBe("s");
    expect(names?.querySelectorAll(".skeleton__row:first-child .skeleton__line")).toHaveLength(1);
    expect(plain?.querySelectorAll(".skeleton__row")).toHaveLength(3);
    expect(plain?.querySelector(".skeleton__avatar")).toBeNull();
    expect(groups?.querySelector(".skeleton__avatar")?.hasAttribute("data-size")).toBe(false);
    expect(groups?.querySelectorAll(".skeleton__row:first-child .skeleton__line")).toHaveLength(2);
    expect(screen.getAllByRole("status", { name: "正在加载" })).toHaveLength(3);
  });

  it("切换条记下当前是第几段，白块按它滑过去", () => {
    const options = [
      { value: "chat", label: "聊天" },
      { value: "wall", label: "照片墙" },
    ] as const;
    const { container, rerender } = render(
      <Segmented label="展示模式" options={options} value="chat" onChange={() => {}} />,
    );
    const group = container.querySelector(".segmented");
    expect(group?.getAttribute("data-index")).toBe("0");
    rerender(<Segmented label="展示模式" options={options} value="wall" onChange={() => {}} />);
    expect(group?.getAttribute("data-index")).toBe("1");
    expect(screen.getByRole("button", { name: "照片墙" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("导航栏（规范第 6.8 节，FEY-C-73）", () => {
  const renderBar = (variant: "default" | "large") =>
    render(
      <RouterProvider>
        <NavBar title="群聊" variant={variant} onBack={variant === "default" ? () => {} : undefined} />
      </RouterProvider>,
    );

  it("入口首页是大标题，读屏只念一次标题，没有返回", () => {
    const { container } = renderBar("large");
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["群聊"]);
    expect(container.querySelector(".navbar")?.hasAttribute("data-large")).toBe(true);
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
  });

  it("滚动前白底无线，滚动后才换玻璃底和细线", () => {
    const { container } = renderBar("default");
    const bar = container.querySelector(".navbar");
    expect(bar?.hasAttribute("data-scrolled")).toBe(false);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 120 });
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(bar?.hasAttribute("data-scrolled")).toBe(true);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(bar?.hasAttribute("data-scrolled")).toBe(false);
  });
});
