import { HEALTH_PATH, type HealthResponse } from "@friends-eye/shared";

export type HealthState = "checking" | "ok" | "down";

export async function fetchHealth(fetcher: typeof fetch = fetch): Promise<HealthState> {
  try {
    const response = await fetcher(HEALTH_PATH, { headers: { accept: "application/json" } });
    if (!response.ok) return "down";
    const body = (await response.json()) as Partial<HealthResponse>;
    return body.status === "ok" ? "ok" : "down";
  } catch {
    return "down";
  }
}
