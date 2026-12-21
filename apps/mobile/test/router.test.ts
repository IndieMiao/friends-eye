// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  homePath,
  parentPath,
  pathTo,
  ROUTES,
  redirectFor,
  resolveRoute,
  TABS,
  visibleTabs,
} from "../src/app/routes.js";
import { buildPath, matchPath, normalizePath } from "../src/router/path.js";
import { SAMPLE_PATHS } from "./samples.js";

describe("路径匹配", () => {
  it("按模式取参数", () => {
    expect(matchPath("/groups/:groupId/photos/:photoId", "/groups/g1/photos/p%201")).toEqual({
      groupId: "g1",
      photoId: "p 1",
    });
    expect(matchPath("/groups/:groupId", "/groups/g1/settings")).toBeNull();
    expect(matchPath("/groups/:groupId", "/chats/g1")).toBeNull();
  });

  it("拼路径时编码参数，缺参数报错", () => {
    expect(buildPath("/invite/:code", { code: "a/b" })).toBe("/invite/a%2Fb");
    expect(() => buildPath("/invite/:code")).toThrow("缺少参数 code");
  });

  it("结尾斜杠和空路径归一", () => {
    expect(normalizePath("/chats/")).toBe("/chats");
    expect(normalizePath("")).toBe("/");
  });
});

describe("路由表", () => {
  it("编号和路径都不重复", () => {
    expect(new Set(ROUTES.map((route) => route.id)).size).toBe(ROUTES.length);
    expect(new Set(ROUTES.map((route) => route.path)).size).toBe(ROUTES.length);
  });

  it("每个路由的样例地址都解析回自己", () => {
    for (const { route, path } of SAMPLE_PATHS) {
      expect(resolveRoute(path)?.route.id, path).toBe(route.id);
    }
  });

  it("固定段优先于参数段", () => {
    expect(resolveRoute("/groups/new")?.route.id).toBe("groupNew");
    expect(resolveRoute("/groups/g1/codes/new")?.route.id).toBe("groupCodeNew");
  });

  it("四个主入口各有一个首页，其它页面都登记了返回去处", () => {
    expect(TABS.map((tab) => tab.label)).toEqual(["照片", "群聊", "拍照", "关于我"]);
    for (const tab of TABS) expect(resolveRoute(tab.path)?.route.tab).toBe(tab.id);
    for (const { route, path } of SAMPLE_PATHS) {
      if ("tab" in route) continue;
      const resolved = resolveRoute(path);
      if (!resolved) throw new Error(path);
      const parent = parentPath(resolved);
      expect(parent, path).not.toBe(path);
      expect(resolveRoute(parent), `${path} 的上级 ${parent}`).not.toBeNull();
    }
  });

  it("交互稿 v2 的 A–I 组都有页面承载", () => {
    const screens = new Set<string>(ROUTES.flatMap((route) => route.screens));
    for (const group of ["A", "B", "C", "D", "E", "F", "G", "H", "I"]) {
      expect(
        [...screens].some((screen) => screen.startsWith(group)),
        group,
      ).toBe(true);
    }
    for (const screen of ["A1", "A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B5", "C1", "C2", "D4", "E1", "E2"]) {
      expect(screens.has(screen), screen).toBe(true);
    }
    for (const screen of ["F2", "F3", "G1", "G2", "G4", "H1", "H2", "H3", "I1", "I2", "I3", "I4"]) {
      expect(screens.has(screen), screen).toBe(true);
    }
  });

  it("pathTo 按编号拼地址", () => {
    expect(pathTo("photo", { groupId: "g1", photoId: "p1" })).toBe("/groups/g1/photos/p1");
  });
});

describe("照片流开关（FEY-C-66）", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("默认关着：入口只有群聊、拍照、关于我，首页是群聊，/photos 跳到群聊", () => {
    expect(visibleTabs().map((tab) => tab.label)).toEqual(["群聊", "拍照", "关于我"]);
    expect(homePath()).toBe("/chats");
    expect(redirectFor("/")).toBe("/chats");
    expect(redirectFor("/photos")).toBe("/chats");
    expect(redirectFor("/photos/")).toBe("/chats");
    expect(redirectFor("/chats")).toBeNull();
    expect(redirectFor("/groups/g1/photos/p1")).toBeNull();
    expect(parentPath({ route: { id: "login", path: "/login", screens: [] }, params: {} })).toBe("/chats");
  });

  it("打开后“照片”入口恢复，首页回到照片", () => {
    vi.stubEnv("VITE_FEY_PHOTO_FEED", "on");
    expect(visibleTabs()).toEqual(TABS);
    expect(homePath()).toBe("/photos");
    expect(redirectFor("/")).toBe("/photos");
    expect(redirectFor("/photos")).toBeNull();
  });

  it("其它取值都算关着", () => {
    for (const value of ["", "1", "true", "ON"]) {
      vi.stubEnv("VITE_FEY_PHOTO_FEED", value);
      expect(
        visibleTabs().some((tab) => tab.id === "photos"),
        value,
      ).toBe(false);
    }
  });
});
