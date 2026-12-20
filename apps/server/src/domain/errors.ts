import type { ApiError, ApiErrorCode } from "@friends-eye/shared";

/** 业务上的失败：带 HTTP 状态码和对外的错误码，由统一的错误处理转成 JSON。 */
export class ApiFailure extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly extra: Omit<ApiError, "error" | "message"> = {},
  ) {
    super(message);
    this.name = "ApiFailure";
  }
}

export const unauthorized = () => new ApiFailure(401, "unauthorized", "请先登录");
/** 不是群成员，或群不存在：两种情况返回同样的结果，不暴露群是否存在。 */
export const forbidden = () => new ApiFailure(403, "forbidden", "无权访问");
export const invalidInput = (message: string) => new ApiFailure(400, "invalid_input", message);
