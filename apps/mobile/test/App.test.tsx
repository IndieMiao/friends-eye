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
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ status: "ok" })),
  );
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("主入口", () => {
  it("打开根地址进入照片首页，底部四个入口，照片高亮", async () => {
    openAt("/");
    await waitFor(() => expect(window.location.pathname).toBe("/photos"));
    const links = within(tabBar()).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["照片", "群聊", "拍照", "关于我"]);
    expect(within(tabBar()).getByRole("link", { current: "page" }).textContent).toBe("照片");
    expect(heading().textContent).toBe("照片");
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
  });

  it("点入口切换页面，高亮跟着走", () => {
    openAt("/photos");
    for (const [label, path] of [
      ["群聊", "/chats"],
      ["拍照", "/camera"],
      ["关于我", "/me"],
      ["照片", "/photos"],
    ] as const) {
      fireEvent.click(within(tabBar()).getByRole("link", { name: label }));
      expect(window.location.pathname).toBe(path);
      expect(heading().textContent).toBe(label);
      expect(within(tabBar()).getByRole("link", { current: "page" }).textContent).toBe(label);
    }
  });
});

describe("子页返回", () => {
  it("应用内进入子页，返回退回上一页", async () => {
    openAt("/chats");
    fireEvent.click(screen.getByRole("link", { name: /深夜食堂/ }));
    expect(window.location.pathname).toBe("/groups/g1");
    expect(screen.queryByRole("navigation", { name: "主入口" })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "返回" }));
      await new Promise<void>((resolve) => window.addEventListener("popstate", () => resolve(), { once: true }));
    });
    expect(window.location.pathname).toBe("/chats");
    expect(heading().textContent).toBe("群聊");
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

  it("未知地址显示没有这个页面，可回到照片", () => {
    openAt("/nowhere");
    expect(heading().textContent).toBe("没有这个页面");
    fireEvent.click(screen.getByRole("link", { name: "回到照片" }));
    expect(window.location.pathname).toBe("/photos");
  });
});

describe("设置里的两份名单", () => {
  it("不收投稿的人和已屏蔽的人各进各的页面", () => {
    openAt("/me/settings");
    fireEvent.click(screen.getByRole("link", { name: /不收投稿的人/ }));
    expect(window.location.pathname).toBe("/me/settings/refused");
    expect(heading().textContent).toBe("不收投稿的人");
    expect(screen.getByText("没有不收投稿的人")).toBeTruthy();
    cleanup();
    openAt("/me/settings");
    fireEvent.click(screen.getByRole("link", { name: /已屏蔽的人/ }));
    expect(window.location.pathname).toBe("/me/settings/blocked");
    expect(heading().textContent).toBe("已屏蔽的人");
    expect(screen.getByText("没有屏蔽的人")).toBeTruthy();
  });
});

describe("地址里的内容不存在", () => {
  it.each([
    ["/groups/zzz", "群聊", "没有这个群"],
    ["/groups/zzz/settings", "群设置", "没有这个群"],
    ["/groups/zzz/invite", "邀请朋友", "没有这个群"],
    ["/groups/zzz/invites", "已发出的邀请", "没有这个群"],
    ["/groups/zzz/codes", "本群暗号", "没有这个群"],
    ["/groups/zzz/codes/new", "新建暗号", "没有这个群"],
    ["/groups/zzz/codes/c1", "修改暗号", "没有这个群"],
    ["/groups/g1/codes/zzz", "修改暗号", "没有这个暗号"],
    ["/groups/zzz/members", "成员", "没有这个群"],
    ["/groups/zzz/members/m2", "成员", "没有这个群"],
    ["/groups/g1/members/zzz", "成员", "没有这个成员"],
    ["/groups/zzz/photos/p1", "照片", "没有这个群"],
    ["/groups/g1/photos/zzz", "照片", "没有这张照片"],
    ["/groups/g1/photos/zzz/withdraw", "撤回照片", "没有这张照片"],
    ["/groups/zzz/messages/p1/reactions", "回应", "没有这个群"],
    ["/groups/zzz/contribute", "写进谁的主页", "没有这个群"],
    ["/groups/g1/contribute/zzz", "写进谁的主页", "没有这个成员"],
    ["/me/inbox/zzz", "预览", "没有这条内容"],
    ["/me/entries/zzz", "条目", "没有这个条目"],
  ])("%s 只显示空状态", (path, title, empty) => {
    const { container } = openAt(path);
    expect(heading().textContent).toBe(title);
    expect(container.querySelector(".page")?.textContent).toBe(empty);
    expect(screen.queryByText("0 人")).toBeNull();
    expect(screen.queryByRole("button", { name: "返回" })).toBeTruthy();
  });

  it("发照片预选的群不存在时选第一个群", () => {
    openAt("/camera/compose?group=zzz");
    expect(screen.getByText(/只有 深夜食堂 的 6 人能看到/)).toBeTruthy();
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

describe("fetchHealth", () => {
  it("非 2xx 视为不可用", async () => {
    await expect(fetchHealth(async () => jsonResponse({ status: "ok" }, 503))).resolves.toBe("down");
  });

  it("返回体不对视为不可用", async () => {
    await expect(fetchHealth(async () => jsonResponse({ status: "maybe" }))).resolves.toBe("down");
  });
});
