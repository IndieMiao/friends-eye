import { APP_VERSION } from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchHealth } from "../src/api/health.js";
import { App } from "../src/app/App.js";
import { SAMPLE_PATHS } from "./samples.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** 模拟直接打开某个地址（新的一条历史记录，没有应用内上一页）。 */
function openAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

function tabBar() {
  return screen.getByRole("navigation", { name: "主入口" });
}

function heading() {
  return screen.getByRole("heading", { level: 1 });
}

beforeEach(() => {
  // 后端正常但没有登录：健康检查通过，其余接口都是 401。读后端的页面见 chat.test.tsx、invite.test.tsx。
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/health"
        ? jsonResponse({ status: "ok" })
        : jsonResponse({ error: "unauthorized", message: "请先登录" }, 401),
    ),
  );
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function clickThroughTabs(tabs: readonly (readonly [string, string])[]) {
  for (const [label, path] of tabs) {
    fireEvent.click(within(tabBar()).getByRole("link", { name: label }));
    expect(window.location.pathname).toBe(path);
    expect(heading().textContent).toBe(label);
    expect(within(tabBar()).getByRole("link", { current: "page" }).textContent).toBe(label);
  }
}

describe("主入口（照片流先隐藏，FEY-C-66）", () => {
  it("打开根地址进入群聊首页，底部三个入口，群聊高亮", async () => {
    openAt("/");
    await waitFor(() => expect(window.location.pathname).toBe("/chats"));
    const links = within(tabBar()).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["群聊", "拍照", "关于我"]);
    expect(within(tabBar()).getByRole("link", { current: "page" }).textContent).toBe("群聊");
    expect(heading().textContent).toBe("群聊");
    expect(document.title).toBe("朋友眼里的我");
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
  });

  it("直接打开 /photos 跳到群聊，不留在历史里", async () => {
    const entries = window.history.length;
    openAt("/photos");
    expect(heading().textContent).toBe("群聊");
    expect(screen.queryByRole("link", { name: "照片" })).toBeNull();
    await waitFor(() => expect(window.location.pathname).toBe("/chats"));
    expect(window.history.length).toBe(entries);
    expect(within(tabBar()).getByRole("link", { current: "page" }).textContent).toBe("群聊");
  });

  it("点入口切换页面，高亮跟着走", () => {
    openAt("/chats");
    clickThroughTabs([
      ["拍照", "/camera"],
      ["关于我", "/me"],
      ["群聊", "/chats"],
    ]);
  });
});

describe("主入口（打开照片流开关）", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_FEY_PHOTO_FEED", "on");
  });

  it("打开根地址进入照片首页，底部四个入口，照片高亮", async () => {
    openAt("/");
    await waitFor(() => expect(window.location.pathname).toBe("/photos"));
    const links = within(tabBar()).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["照片", "群聊", "拍照", "关于我"]);
    expect(within(tabBar()).getByRole("link", { current: "page" }).textContent).toBe("照片");
    expect(heading().textContent).toBe("照片");
    expect(document.title).toBe("朋友眼里的我");
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
  });

  it("点入口切换页面，高亮跟着走", () => {
    openAt("/photos");
    clickThroughTabs([
      ["群聊", "/chats"],
      ["拍照", "/camera"],
      ["关于我", "/me"],
      ["照片", "/photos"],
    ]);
  });

  it("未知地址可回到照片", () => {
    openAt("/nowhere");
    fireEvent.click(screen.getByRole("link", { name: "回到照片" }));
    expect(window.location.pathname).toBe("/photos");
  });
});

describe("子页返回", () => {
  it("应用内进入子页，返回退回上一页", async () => {
    openAt("/me");
    fireEvent.click(screen.getByRole("link", { name: "设置" }));
    expect(window.location.pathname).toBe("/me/settings");
    expect(screen.queryByRole("navigation", { name: "主入口" })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "返回" }));
      await new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    });
    expect(window.location.pathname).toBe("/me");
    expect(heading().textContent).toBe("关于我");
  });

  it("直接打开深链接，返回到登记的上级页面", () => {
    openAt("/groups/g1/settings");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    expect(window.location.pathname).toBe("/groups/g1");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    expect(window.location.pathname).toBe("/chats");
    expect(within(tabBar()).getByRole("link", { current: "page" }).textContent).toBe("群聊");
  });

  it.each(SAMPLE_PATHS.map(({ route, path }) => [route.id, path, "tab" in route] as const))(
    "%s（%s）能打开",
    (_id, path, isTab) => {
      openAt(path);
      expect(heading().textContent).not.toBe("");
      expect(screen.queryByText("没有这个页面")).toBeNull();
      if (isTab) {
        expect(tabBar()).toBeTruthy();
      } else {
        expect(screen.getByRole("button", { name: "返回" })).toBeTruthy();
        expect(screen.queryByRole("navigation", { name: "主入口" })).toBeNull();
      }
    },
  );

  it("未知地址显示没有这个页面，可回到群聊", () => {
    openAt("/nowhere");
    expect(heading().textContent).toBe("没有这个页面");
    // 整页出错同空状态样式：浅灰圆里的图标、一句事实、次按钮都在空状态里（规范 6.12）。
    const link = screen.getByRole("link", { name: "回到群聊" });
    const empty = link.closest(".empty");
    expect(empty?.querySelector(".empty__icon svg")).toBeTruthy();
    expect(link.getAttribute("data-variant")).toBe("secondary");
    fireEvent.click(link);
    expect(window.location.pathname).toBe("/chats");
  });
});

describe("设置里的两份名单", () => {
  // 名单读后端，列表内容、恢复和取消屏蔽见 privacy.test.tsx。
  it("不让 TA 送到我主页的人和已屏蔽的人各进各的页面", () => {
    openAt("/me/settings");
    fireEvent.click(screen.getByRole("link", { name: /不让 TA 送到我主页/ }));
    expect(window.location.pathname).toBe("/me/settings/refused");
    expect(heading().textContent).toBe("不让 TA 送到我主页");
    cleanup();
    openAt("/me/settings");
    fireEvent.click(screen.getByRole("link", { name: /已屏蔽的人/ }));
    expect(window.location.pathname).toBe("/me/settings/blocked");
    expect(heading().textContent).toBe("已屏蔽的人");
  });
});

describe("后端连接状态（设置页）", () => {
  it("后端健康时显示正常", async () => {
    openAt("/me/settings");
    expect(screen.getByRole("status").textContent).toBe("正在连接");
    await waitFor(() => expect(screen.getByRole("status").dataset.state).toBe("ok"));
    expect(screen.getByRole("status").textContent).toBe("正常");
    expect(fetch).toHaveBeenCalledWith("/api/health", expect.anything());
  });

  it("后端连不上时显示连不上", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    openAt("/me/settings");
    await waitFor(() => expect(screen.getByRole("status").dataset.state).toBe("down"));
    expect(screen.getByRole("status").textContent).toBe("连不上");
  });
});

describe("版本号（设置页）", () => {
  it("关于里显示当前版本号", () => {
    openAt("/me/settings");
    expect(screen.getByText("版本").closest("li")?.textContent).toBe(`版本${APP_VERSION}`);
    expect(APP_VERSION).toBe("0.3.0");
  });
});

describe("fetchHealth", () => {
  it("非 2xx 视为不可用", async () => {
    await expect(fetchHealth(async () => jsonResponse({ status: "ok" }, 503))).resolves.toBe("down");
  });

  it("返回体不对视为不可用", async () => {
    await expect(fetchHealth(async () => jsonResponse({ status: "maybe" }))).resolves.toBe("down");
  });
});
