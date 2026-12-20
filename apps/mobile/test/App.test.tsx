import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchHealth } from "../src/api/health.js";
import { App } from "../src/app/App.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("首页", () => {
  it("后端健康时显示“后端正常”", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ status: "ok" }));
    vi.stubGlobal("fetch", fetcher);
    render(<App />);
    expect(screen.getByRole("status").textContent).toBe("正在连接后端");
    expect((await screen.findByText("后端正常")).dataset.state).toBe("ok");
    expect(fetcher).toHaveBeenCalledWith("/api/health", expect.anything());
  });

  it("后端连不上时显示“连不上后端”", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    render(<App />);
    expect((await screen.findByText("连不上后端")).dataset.state).toBe("down");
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
