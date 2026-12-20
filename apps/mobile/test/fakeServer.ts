import { vi } from "vitest";

export type Reply = { status?: number; body: unknown } | "network";
type Handler = (body: Record<string, unknown> | undefined) => Reply;

/** 按“方法 路径”登记的假后端，记下每次请求。路径含查询串，没登记的请求直接报错。 */
export function fakeServer(routes: Record<string, Handler | Reply | Reply[]>) {
  const calls: { key: string; url: string; body: Record<string, unknown> | undefined }[] = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ key, url, body });
    const route = routes[key];
    if (route === undefined) throw new Error(`没有登记 ${key}`);
    const reply = typeof route === "function" ? route(body) : Array.isArray(route) ? (route.shift() as Reply) : route;
    if (reply === "network") throw new TypeError("network down");
    // 204 之类没有返回体的状态不能带正文。
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(reply.body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetcher);
  return { calls, fetcher, routes };
}
