import { APP_VERSION } from "@friends-eye/shared";
import { buildApp } from "./app.js";
import { readConfig } from "./config.js";
import { openDatabaseFile } from "./db/index.js";
import { runMigrations } from "./db/migrate.js";
import { createDeepSeekJudge } from "./domain/deepseek-judge.js";
import { GameService, startGameClock } from "./domain/game-service.js";
import { ModelBudget } from "./domain/model-budget.js";
import { defaultStaticDir } from "./http/static.js";
import { LocalDiskPhotoStore } from "./storage/photo-store.js";

/** 对局定时任务的间隔。 */
const GAME_CLOCK_INTERVAL_MS = 1000;

const config = readConfig();
const staticDir = config.staticDir ?? defaultStaticDir();
const database = openDatabaseFile(config.databasePath);
runMigrations(database.db);
// 群活动的对局由服务端每秒推进一次（FEY-C-100），发起人离线、重启后都接着走。
// 出错时记到后端日志里（app 在下面建好之后才会用到）。
// 裁判默认是占位结局；FEY_GAME_JUDGE=deepseek 时接 DeepSeek（FEY-C-104），钥匙只从环境变量读。
// 模型费用每月上限（Q-99，默认 100 元）：到上限就不再调模型，那一轮按裁判掉线处理。
const judgeConfig = config.gameJudge;
const now = () => new Date();
const games = new GameService({
  db: database.db,
  now,
  budget: new ModelBudget(database.db, config.modelMonthlyBudgetCny, now),
  ...(judgeConfig.kind === "deepseek"
    ? {
        judge: createDeepSeekJudge({
          apiKey: judgeConfig.apiKey,
          baseUrl: judgeConfig.baseUrl,
          model: judgeConfig.model,
          safetyCheck: judgeConfig.safetyCheck,
          attemptTimeoutMs: judgeConfig.attemptTimeoutMs,
        }),
      }
    : {}),
  onError: (error) => app.log.error(error, "对局推进出错"),
});
// 默认的请求日志只记方法、路径和地址，不记请求头（Cookie）和请求体（各种码都在请求体里）。
const app = buildApp(
  {
    db: database.db,
    settings: config.account,
    photoStore: new LocalDiskPhotoStore(config.photoDir),
    photoSettings: config.photos,
    reactionSettings: config.reactions,
    games,
    staticDir,
  },
  // 放在反向代理后面时按 FEY_TRUST_PROXY 认真实客户端地址（限次数按它算），见 docs/deploy.md。
  { logger: true, trustProxy: config.trustProxy },
);
app.log.info(
  {
    version: APP_VERSION,
    staticDir: staticDir ?? null,
    gameJudge: judgeConfig.kind === "deepseek" ? `deepseek:${judgeConfig.model}` : "placeholder",
    modelMonthlyBudgetCny: config.modelMonthlyBudgetCny,
  },
  "friends-eye 后端启动",
);
const stopGameClock = startGameClock(games, GAME_CLOCK_INTERVAL_MS);
app.addHook("onClose", async () => {
  stopGameClock();
  await games.idle();
  database.close();
});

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
