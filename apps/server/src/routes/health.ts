import { HEALTH_PATH, type HealthResponse } from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { type Db, isDatabaseReady } from "../db/index.js";

export function registerHealthRoute(app: FastifyInstance, db: Db): void {
  app.get(HEALTH_PATH, async (_request, reply): Promise<HealthResponse> => {
    if (isDatabaseReady(db)) return { status: "ok" };
    reply.code(503);
    return { status: "error" };
  });
}
