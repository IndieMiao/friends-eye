import { buildApp } from "./app.js";
import { readConfig } from "./config.js";
import { openDatabaseFile } from "./db/index.js";
import { runMigrations } from "./db/migrate.js";
import { LocalDiskPhotoStore } from "./storage/photo-store.js";

const config = readConfig();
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
  },
  { logger: true },
);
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
