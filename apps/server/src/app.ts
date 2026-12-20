import { HEALTH_PATH, type HealthResponse } from "@friends-eye/shared";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { type Db, isDatabaseReady } from "./db/index.js";

export interface AppDeps {
  db: Db;
}

export function buildApp(deps: AppDeps, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);

  app.get(HEALTH_PATH, async (_request, reply): Promise<HealthResponse> => {
    if (isDatabaseReady(deps.db)) return { status: "ok" };
    reply.code(503);
    return { status: "error" };
  });

  return app;
}
