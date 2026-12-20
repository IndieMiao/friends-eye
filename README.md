# friends-eye

「朋友眼里的我」手机端。当前有界面框架：底部四个主入口（照片、群聊、拍照、关于我）和交互稿 v2 各画面的占位页面，只有深色主题，还没有接业务数据。界面规范和界面验收清单见 [docs/design/ui-guidelines.md](docs/design/ui-guidelines.md)。

技术栈（FEY-C-2 方案，所有者已确认）：可添加到主屏幕的手机网页应用（PWA），React + Vite + vite-plugin-pwa 写前端，Node 24 + Fastify 写后端，SQLite + Drizzle 存数据，pnpm 工作区管理。

## 目录

```
apps/mobile/      手机端（React + Vite + vite-plugin-pwa）
apps/server/      后端（Fastify + SQLite/Drizzle）
packages/shared/  前后端共用的类型和常量
e2e/              Playwright 端到端测试（模拟 iPhone 14 和 Pixel 7）
```

## 准备

需要 Node 24 及以上。pnpm 版本由根目录 `package.json` 的 `packageManager` 字段固定，用 corepack 启用：

```sh
corepack enable
pnpm install
```

## 本机启动

```sh
pnpm dev
```

同时启动后端和手机端：

- 后端：<http://127.0.0.1:3000>，健康检查 <http://127.0.0.1:3000/api/health>
- 手机端：<http://127.0.0.1:5173>，开发服务器把 `/api` 转发给后端

用电脑浏览器打开 <http://127.0.0.1:5173>，在开发者工具里切到手机机型。打开后进入“照片”。后端连接状态在 关于我 › 设置 › 服务器：后端和数据库正常时显示“正常”，后端没启动或数据库打不开时显示“连不上”。

本机数据库默认在 `apps/server/data/friends-eye.db`，`data/` 目录不进仓库。表定义写在 `apps/server/src/db/schema.ts`，改动后用 `pnpm --filter @friends-eye/server db:generate` 生成迁移文件（drizzle-kit）。

也可以分开启动：

```sh
pnpm --filter @friends-eye/shared build   # 后端运行前先编译共用包
pnpm --filter @friends-eye/server dev      # 只起后端
pnpm --filter @friends-eye/mobile dev      # 只起手机端
```

两边默认都只监听本机 `127.0.0.1`。

| 环境变量         | 作用                                                 | 默认值                  |
| ---------------- | ---------------------------------------------------- | ----------------------- |
| `HOST`           | 后端监听地址                                         | `127.0.0.1`             |
| `PORT`           | 后端端口                                             | `3000`                  |
| `DATABASE_PATH`  | SQLite 文件路径（相对后端目录），`:memory:` 为内存库 | `data/friends-eye.db`   |
| `FEY_API_TARGET` | 手机端开发和预览时 `/api` 转发到的后端地址           | `http://127.0.0.1:3000` |

在安卓模拟器里看：先 `adb reverse tcp:5173 tcp:5173`，再在模拟器浏览器打开 `http://localhost:5173`。

## 检查命令

| 步骤    | 命令                             | 做什么                                                                                                                     |
| ------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| install | `pnpm install --frozen-lockfile` | 按锁文件安装依赖                                                                                                           |
| build   | `pnpm build`                     | `tsc -b` 检查全部包的类型，再构建后端和手机端                                                                              |
| test    | `pnpm test`                      | Vitest 跑后端和手机端单测                                                                                                  |
| lint    | `pnpm lint`                      | Biome 检查格式和代码规范（只检查不改文件；`pnpm format` 自动修）                                                           |
| deps    | `pnpm check:deps`                | dependency-cruiser 检查依赖方向                                                                                            |
| e2e     | `pnpm e2e`                       | Playwright 起后端和手机端预览，跑 iPhone 14 与 Pixel 7 两种机型；要先 `pnpm build`，首次运行前 `pnpm e2e:install` 装浏览器 |

`.github/workflows/cardigan-check.yml` 的六步执行的就是这六条命令；CI 里 install 前先 `corepack enable`，e2e 前先装 Chromium 和 WebKit。

检查流水线六步说明：预检和合并检查都在 GitHub 的 ubuntu-latest 上按上表顺序执行，任一步退出码非 0 即判整次检查失败，后面的步骤不再执行。
