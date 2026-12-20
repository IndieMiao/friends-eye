import { createContext, useContext } from "react";
import type { ResolvedRoute } from "./routes.js";

/** 当前页面匹配到的路由，未知地址时为 null。 */
export const CurrentRouteContext = createContext<ResolvedRoute | null>(null);

export function useCurrentRoute(): ResolvedRoute | null {
  return useContext(CurrentRouteContext);
}

export function useParam(name: string): string | undefined {
  return useCurrentRoute()?.params[name];
}
