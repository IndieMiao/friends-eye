import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const apiPort = 3100;
const webPort = 4173;
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  outputDir: "../test-results",
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "iphone", use: { ...devices["iPhone 14"] } },
    { name: "android", use: { ...devices["Pixel 7"] } },
  ],
  // 先跑过 pnpm build：后端跑构建产物，前端用 vite preview，后端用独立端口。
  webServer: [
    {
      command: "node apps/server/dist/src/index.js",
      cwd: repoRoot,
      // 关掉建群码：account.spec.ts 连真后端从建群注册开始走（其余用例在浏览器里假装接口）。
      env: { HOST: "127.0.0.1", PORT: String(apiPort), DATABASE_PATH: ":memory:", FEY_GROUP_CODE_REQUIRED: "false" },
      url: `http://127.0.0.1:${apiPort}/api/health`,
      reuseExistingServer: !isCI,
      timeout: 30_000,
    },
    {
      command: "pnpm --filter @friends-eye/mobile preview",
      cwd: repoRoot,
      env: { FEY_API_TARGET: `http://127.0.0.1:${apiPort}` },
      url: `http://127.0.0.1:${webPort}`,
      reuseExistingServer: !isCI,
      timeout: 30_000,
    },
  ],
});
