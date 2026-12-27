import { APP_VERSION } from "@friends-eye/shared";
import { buildApp } from "./app.js";
import { readConfig } from "./config.js";
import { openDatabaseFile } from "./db/index.js";
import { runMigrations } from "./db/migrate.js";
import { createDeepSeekJudge } from "./domain/deepseek-judge.js";
import { GameService, startGameClock } from "./domain/game-service.js";
import { ModelBudget } from "./domain/model-budget.js";
import { DbScenarioSource, seedCuratedScenarios, skippedCuratedWarning } from "./domain/scenario-bank.js";
import {
  createDeepSeekScenarioModel,
  failInterruptedBatches,
  ScenarioGenerator,
  startScenarioGeneration,
} from "./domain/scenario-generator.js";
import { defaultStaticDir } from "./http/static.js";
import { createSmtpMailer } from "./mail/mailer.js";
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
// 题库（FEY-C-106）：每次启动导入人写的 100 道题（FEY-C-103，已有的不重复导入），开局从库里上架的题抽。
// AI 动态出题默认关（FEY_SCENARIO_GENERATION=deepseek 才开），在本进程里定时生成，钥匙和 AI 裁判共用。
// 每月费用上限的预留只在本进程内存里，所以 AI 裁判和出题必须共用下面这一个 ModelBudget。
const judgeConfig = config.gameJudge;
const generationConfig = config.scenarioGeneration;
const now = () => new Date();
// 人写题和库里已有的题重名时只跳过那道题（app 建好后记告警），不让后端起不来（FEY-C-110）。
const seeded = seedCuratedScenarios(database.db, now());
failInterruptedBatches(database.db, now());
const budget = new ModelBudget(database.db, config.modelMonthlyBudgetCny, now);
const games = new GameService({
  db: database.db,
  now,
  budget,
  env: { scenarios: new DbScenarioSource(database.db) },
  scenarioReportThreshold: config.scenarioReportThreshold,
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
    // 没配 FEY_SMTP_HOST 时为 null：用邮箱验证码重置密码的功能关着（FEY-C-121）。授权码只从环境变量或文件读。
    mailer: createSmtpMailer(config.mail),
  },
  // 放在反向代理后面时按 FEY_TRUST_PROXY 认真实客户端地址（限次数按它算），见 docs/deploy.md。
  { logger: true, trustProxy: config.trustProxy },
);
let generator: ScenarioGenerator | null = null;
let stopGeneration = () => {};
if (generationConfig.kind === "deepseek") {
  const { deepseek } = generationConfig;
  generator = new ScenarioGenerator({
    db: database.db,
    now,
    budget,
    model: createDeepSeekScenarioModel({
      apiKey: deepseek.apiKey,
      baseUrl: deepseek.baseUrl,
      model: deepseek.model,
      safetyCheck: deepseek.safetyCheck,
      timeoutMs: generationConfig.timeoutMs,
    }),
    judge: createDeepSeekJudge({
      apiKey: deepseek.apiKey,
      baseUrl: deepseek.baseUrl,
      model: deepseek.model,
      safetyCheck: deepseek.safetyCheck,
      attemptTimeoutMs: deepseek.attemptTimeoutMs,
    }),
    batchSize: generationConfig.batchSize,
  });
}
app.log.info(
  {
    version: APP_VERSION,
    staticDir: staticDir ?? null,
    gameJudge: judgeConfig.kind === "deepseek" ? `deepseek:${judgeConfig.model}` : "placeholder",
    scenarioGeneration:
      generationConfig.kind === "deepseek"
        ? `deepseek:${generationConfig.deepseek.model} 每 ${generationConfig.intervalHours} 小时 ${generationConfig.batchSize} 道`
        : "off",
    modelMonthlyBudgetCny: config.modelMonthlyBudgetCny,
    // 只记发信服务器和加密方式，不记账号和授权码。
    smtp: config.mail.kind === "smtp" ? `${config.mail.host}:${config.mail.port} ${config.mail.security}` : "off",
  },
  "friends-eye 后端启动",
);
if (seeded.skipped.length > 0) {
  app.log.warn({ skippedScenarios: seeded.skipped }, skippedCuratedWarning(seeded.skipped));
}
const stopGameClock = startGameClock(games, GAME_CLOCK_INTERVAL_MS);
if (generator && generationConfig.kind === "deepseek") {
  const running = generator;
  stopGeneration = startScenarioGeneration(running, {
    intervalMs: generationConfig.intervalHours * 60 * 60 * 1000,
    onError: (error) => app.log.error(error, "AI 动态出题出错"),
  });
}
app.addHook("onClose", async () => {
  stopGameClock();
  stopGeneration();
  await games.idle();
  await generator?.close();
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
