import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { photoSrc } from "../src/api/chat.js";
import { App } from "../src/app/App.js";
import {
  formatBytes,
  PHOTO_CACHE_NAME,
  PHOTO_URL_PATTERN,
  photoCacheBytes,
  requestPersistentStorage,
} from "../src/state/photoCache.js";
import { fakeServer, type Reply } from "./fakeServer.js";

/** 照片长期缓存在本机，设置里手动清理（FEY-C-91）。 */

const PRIVACY: Reply = { body: { refused: [], blocked: [], groups: [] } };
const EMAIL_ACCOUNT: Reply = { body: { email: "xiaoman@example.com", hasRecoveryCode: true } };

/** 假的 Cache Storage：按缓存名存地址和返回；deleteFails 让清理失败几次。 */
function fakeCaches(files: Record<string, Response>, { deleteFails = 0 } = {}) {
  const stores = new Map<string, Map<string, Response>>([[PHOTO_CACHE_NAME, new Map(Object.entries(files))]]);
  let failures = deleteFails;
  const api = {
    has: vi.fn(async (name: string) => stores.has(name)),
    open: vi.fn(async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        keys: async () => [...store.keys()].map((url) => new Request(new URL(url, "http://localhost"))),
        match: async (request: Request) => store.get(new URL(request.url).pathname)?.clone(),
      };
    }),
    delete: vi.fn(async (name: string) => {
      if (failures > 0) {
        failures -= 1;
        throw new Error("quota");
      }
      return stores.delete(name);
    }),
  };
  vi.stubGlobal("caches", api);
  return api;
}

const jpeg = (bytes: number, withLength = true) =>
  new Response(new Uint8Array(bytes), {
    headers: withLength ? { "content-type": "image/jpeg", "content-length": String(bytes) } : {},
  });

function openSettings() {
  window.history.replaceState(null, "", "/me/settings");
  return render(<App />);
}

const cacheRow = () => screen.findByRole("button", { name: /^清理照片缓存/ });

beforeEach(() => {
  window.scrollTo = vi.fn();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("照片缓存的规则", () => {
  it("只存照片文件（原图、缩略图），讨论、评论、照片流等接口不存", () => {
    expect(PHOTO_URL_PATTERN.test(photoSrc("g1", "p1", "full"))).toBe(true);
    expect(PHOTO_URL_PATTERN.test(`http://localhost${photoSrc("g1", "p1", "thumb")}`)).toBe(true);
    for (const url of [
      "/api/groups/g1/photos/p1",
      "/api/groups/g1/photos/p1/comments",
      "/api/groups/g1/photos",
      "/api/photos",
      "/api/groups/g1/photos/p1/image/original",
      "/api/groups/g1/photos/p1/image/full?x=1",
    ]) {
      expect(PHOTO_URL_PATTERN.test(url), url).toBe(false);
    }
  });

  it("占用大小按 content-length 加起来，没有时读出来量", async () => {
    fakeCaches({
      [photoSrc("g1", "p1", "full")]: jpeg(1_500_000),
      [photoSrc("g1", "p1", "thumb")]: jpeg(40_000, false),
    });
    expect(await photoCacheBytes()).toBe(1_540_000);
  });

  it("大小写法", () => {
    expect([0, 300, 40_000, 1_540_000, 3 * 1024 ** 3].map(formatBytes)).toEqual([
      "0 KB",
      "1 KB",
      "39 KB",
      "1.5 MB",
      "3.0 GB",
    ]);
  });

  it("启动时没有持久存储就申请一次；已经是持久的、浏览器不支持都不报错", async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal("navigator", { storage: { persisted: async () => false, persist } });
    await requestPersistentStorage();
    expect(persist).toHaveBeenCalledTimes(1);

    const again = vi.fn(async () => true);
    vi.stubGlobal("navigator", { storage: { persisted: async () => true, persist: again } });
    await requestPersistentStorage();
    expect(again).not.toHaveBeenCalled();

    vi.stubGlobal("navigator", { storage: { persisted: async () => Promise.reject(new Error("x")), persist } });
    await requestPersistentStorage();
    vi.stubGlobal("navigator", {});
    await requestPersistentStorage();
  });
});

describe("设置 › 清理照片缓存", () => {
  it("显示占用大小；确认后清空，大小归零", async () => {
    const storage = fakeCaches({
      [photoSrc("g1", "p1", "full")]: jpeg(1_500_000),
      [photoSrc("g1", "p2", "thumb")]: jpeg(600_000),
    });
    fakeServer({ "GET /api/auth/account": EMAIL_ACCOUNT, "GET /api/privacy": PRIVACY });
    openSettings();
    const row = await cacheRow();
    await waitFor(() => expect(row.textContent).toBe("清理照片缓存2.0 MB"));

    // 先确认，取消就不清。
    fireEvent.click(row);
    let sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText("清理照片缓存？")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(storage.delete).not.toHaveBeenCalled();

    fireEvent.click(row);
    sheet = screen.getByRole("dialog");
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "清理" }));
    });
    expect(storage.delete).toHaveBeenCalledWith(PHOTO_CACHE_NAME);
    await waitFor(() => expect(row.textContent).toBe("清理照片缓存0 KB"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("已清理").closest(".toast")?.getAttribute("role")).toBe("status");
  });

  it("清理失败出错提示条，大小不变；点重试再清", async () => {
    const storage = fakeCaches({ [photoSrc("g1", "p1", "full")]: jpeg(2_097_152) }, { deleteFails: 1 });
    fakeServer({ "GET /api/auth/account": EMAIL_ACCOUNT, "GET /api/privacy": PRIVACY });
    openSettings();
    const row = await cacheRow();
    await waitFor(() => expect(row.textContent).toBe("清理照片缓存2.0 MB"));
    fireEvent.click(row);
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "清理" }));
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("没清理成功");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row.textContent).toBe("清理照片缓存2.0 MB");

    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    });
    expect(storage.delete).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(row.textContent).toBe("清理照片缓存0 KB"));
  });

  it("退出登录不清照片缓存", async () => {
    const storage = fakeCaches({ [photoSrc("g1", "p1", "full")]: jpeg(1000) });
    fakeServer({
      "GET /api/auth/account": EMAIL_ACCOUNT,
      "GET /api/privacy": PRIVACY,
      "POST /api/auth/logout": { body: { ok: true } },
      "GET /api/me/profile": { status: 401, body: { error: "unauthorized", message: "请先登录" } },
    });
    openSettings();
    fireEvent.click(await screen.findByRole("button", { name: "退出登录" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "退出登录" }));
    await waitFor(() => expect(window.location.pathname).toBe("/me"));
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it("浏览器没有 Cache Storage 时不显示这一项", async () => {
    fakeServer({ "GET /api/auth/account": EMAIL_ACCOUNT, "GET /api/privacy": PRIVACY });
    openSettings();
    expect(await screen.findByText("xiaoman@example.com")).toBeTruthy();
    expect(screen.queryByText("清理照片缓存")).toBeNull();
    expect(screen.queryByRole("heading", { name: "存储" })).toBeNull();
  });
});
