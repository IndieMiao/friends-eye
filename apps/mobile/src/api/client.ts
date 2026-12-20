import type { ApiError } from "@friends-eye/shared";

/** 接口调用的结果：成功带返回体；失败带后端的错误码，或者 network 表示没连上或返回体不对。 */
export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; status: number; error: ApiError | { error: "network"; message: string } };

export type ApiFailure = Extract<ApiResult<unknown>, { ok: false }>;

const NETWORK_MESSAGE = "网络连不上";

function isApiError(value: unknown): value is ApiError {
  return Boolean(value) && typeof value === "object" && typeof (value as ApiError).error === "string";
}

/**
 * 调后端接口。会话放在 HttpOnly Cookie 里，同源请求浏览器自动带上；
 * 令牌、内测码一律放请求体，不进网址。
 */
export async function api<T>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown } = {},
  fetcher: typeof fetch = fetch,
): Promise<ApiResult<T>> {
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const init: RequestInit = { method, headers: { accept: "application/json" }, credentials: "same-origin" };
  if (options.body !== undefined) {
    init.headers = { accept: "application/json", "content-type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  let response: Response;
  try {
    response = await fetcher(path, init);
  } catch {
    return { ok: false, status: 0, error: { error: "network", message: NETWORK_MESSAGE } };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  // 204 没有返回体（删除、不收、移除、撤回等）。
  if (response.status === 204) return { ok: true, data: undefined as T };
  if (response.ok && body !== undefined) return { ok: true, data: body as T };
  if (!response.ok && isApiError(body)) return { ok: false, status: response.status, error: body };
  return { ok: false, status: response.status, error: { error: "network", message: NETWORK_MESSAGE } };
}
