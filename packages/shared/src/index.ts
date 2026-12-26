/** 后端健康检查的路径，前后端共用。 */
export const HEALTH_PATH = "/api/health";

/** 健康检查的返回体。只说明服务和数据库能不能用，不带版本、环境或路径等信息。 */
export interface HealthResponse {
  status: "ok" | "error";
}

export * from "./account.js";
export * from "./chat.js";
export * from "./config.js";
export * from "./friends.js";
export * from "./game.js";
export * from "./gestures.js";
export * from "./privacy.js";
export * from "./profile.js";
export * from "./reactions.js";
export * from "./version.js";
