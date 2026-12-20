import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import type { Db } from "./db/index.js";
import { registerHealthRoute } from "./routes/health.js";

export interface AppDeps {
  db: Db;
}

export function buildApp(deps: AppDeps, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);
  registerHealthRoute(app, deps.db);
  return app;
}
