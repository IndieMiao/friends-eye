import { APP_VERSION } from "@friends-eye/shared";
import { buildApp } from "./app.js";
import { readConfig } from "./config.js";
import { openDatabaseFile } from "./db/index.js";
import { runMigrations } from "./db/migrate.js";
import { defaultStaticDir } from "./http/static.js";
import { LocalDiskPhotoStore } from "./storage/photo-store.js";

const config = readConfig();
const staticDir = config.staticDir ?? defaultStaticDir();
const database = openDatabaseFile(config.databasePath);
runMigrations(database.db);
// 默认的请求日志只记方法、路径和地址，不记请求头（Cookie）和请求体（各种码都在请求体里）。
const app = buildApp(
  {
    db: database.db,
    settings: config.account,
    photoStore: new LocalDiskPhotoStore(config.photoDir),
    photoSettings: config.photos,
    reactionSettings: config.reactions,
    staticDir,
  },
  // 放在反向代理后面时按 FEY_TRUST_PROXY 认真实客户端地址（限次数按它算），见 docs/deploy.md。
  { logger: true, trustProxy: config.trustProxy },
);
app.log.info({ version: APP_VERSION, staticDir: staticDir ?? null }, "friends-eye 后端启动");
app.addHook("onClose", async () => database.close());

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
