# friends-eye

「朋友眼里的我」手机端。当前有界面框架：底部三个主入口（群聊、拍照、关于我；“照片”入口先隐藏，构建时设 `VITE_FEY_PHOTO_FEED=on` 恢复）和交互稿 v2 各画面的占位页面，只有浅色主题（鼠尾草绿）。邀请入群、群聊与照片、朋友投稿与“关于我”（写进朋友主页、待收、收下/隐藏/移除、可见范围预览、同群访客视图）已接上后端，其余页面还是占位数据。界面规范和界面验收清单见 [docs/design/ui-guidelines.md](docs/design/ui-guidelines.md)。

每个版本改了什么见 [CHANGELOG.md](CHANGELOG.md)；给受邀内测朋友看的上手说明见 [docs/beta-guide.md](docs/beta-guide.md)。

技术栈（FEY-C-2 方案，所有者已确认）：可添加到主屏幕的手机网页应用（PWA），React + Vite + vite-plugin-pwa 写前端，Node 24 + Fastify 写后端，SQLite + Drizzle 存数据，pnpm 工作区管理。

## 目录

```
apps/mobile/      手机端（React + Vite + vite-plugin-pwa）
apps/server/      后端（Fastify + SQLite/Drizzle）
apps/android-shell/ 安卓壳（Capacitor 9，出旁加载用的调试安装包）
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

用电脑浏览器打开 <http://127.0.0.1:5173>，在开发者工具里切到手机机型。打开后进入“群聊”。后端连接状态在 关于我 › 设置 › 服务器：后端和数据库正常时显示“正常”，后端没启动或数据库打不开时显示“连不上”。

本机数据库默认在 `apps/server/data/friends-eye.db`，`data/` 目录不进仓库。表定义写在 `apps/server/src/db/schema.ts`，改动后用 `pnpm --filter @friends-eye/server db:generate` 生成迁移文件（drizzle-kit）。

也可以分开启动：

```sh
pnpm --filter @friends-eye/shared build   # 后端运行前先编译共用包
pnpm --filter @friends-eye/server dev      # 只起后端
pnpm --filter @friends-eye/mobile dev      # 只起手机端
```

两边默认都只监听本机 `127.0.0.1`。

| 环境变量          | 作用                                                         | 默认值                               |
| ----------------- | ------------------------------------------------------------ | ------------------------------------ |
| `HOST`            | 后端监听地址                                                 | `127.0.0.1`                          |
| `PORT`            | 后端端口                                                     | `3000`                               |
| `DATABASE_PATH`   | SQLite 文件路径（相对后端目录），`:memory:` 为内存库         | `data/friends-eye.db`                |
| `FEY_API_TARGET`  | 手机端开发和预览时 `/api` 转发到的后端地址                   | `http://127.0.0.1:3000`              |
| `FEY_TRUST_PROXY` | 信任哪些反向代理的 `X-Forwarded-For`（地址或网段，逗号分隔） | 不信任                               |
| `FEY_STATIC_DIR`  | 后端顺带提供的手机端静态文件目录                             | 部署包里的 `public/`，本机开发时没有 |

账号与邀请的默认值（集中在 `packages/shared/src/config.ts`），后端可用环境变量覆盖，都是正整数：

| 环境变量                          | 作用                                                                 | 默认值 |
| --------------------------------- | -------------------------------------------------------------------- | ------ |
| `FEY_INVITE_MAX_USES`             | 邀请默认可用次数                                                     | `1`    |
| `FEY_INVITE_TTL_DAYS`             | 邀请默认有效天数                                                     | `3`    |
| `FEY_INVITE_MAX_USES_LIMIT`       | 邀请人最多能设的可用次数                                             | `20`   |
| `FEY_INVITE_TTL_DAYS_LIMIT`       | 邀请人最多能设的有效天数                                             | `30`   |
| `FEY_INVITE_CODE_MAX_ATTEMPTS`    | 同一张邀请连续输错内测码多少次后锁定                                 | `5`    |
| `FEY_SESSION_TTL_DAYS`            | 登录有效天数                                                         | `180`  |
| `FEY_TRANSFER_CODE_TTL_MINUTES`   | 设备转移码有效分钟数                                                 | `10`   |
| `FEY_PASSWORD_MIN_LENGTH`         | 密码至少几位                                                         | `8`    |
| `FEY_PASSWORD_SCRYPT_LOG_N`       | 密码哈希 scrypt 的成本 log2 N（10–20），调高只影响之后设的密码       | `15`   |
| `FEY_CODE_ATTEMPTS_PER_WINDOW`    | 同一 IP 在一个时间窗内最多试几次码（内测码、建群码、邮箱登录等合计） | `30`   |
| `FEY_CODE_ATTEMPT_WINDOW_MINUTES` | 上面那个时间窗的分钟数                                               | `10`   |
| `FEY_COOKIE_SECURE`               | 登录 Cookie 是否带 Secure；只在用局域网 IP 走 http 调试时设 `false`  | `true` |
| `FEY_GROUP_CODE_REQUIRED`         | 建群要不要建群码；`false` 时不用码就能建群，新建群页不显示建群码一栏 | `true` |

群聊和照片（集中在 `packages/shared/src/config.ts`，接口清单见 `docs/plans/C-17.md`）：

| 环境变量              | 作用                               | 默认值              |
| --------------------- | ---------------------------------- | ------------------- |
| `FEY_PHOTO_DIR`       | 照片文件的存放目录（相对后端目录） | `data/photos`       |
| `FEY_PHOTO_MAX_BYTES` | 上传照片的大小上限（字节），正整数 | `20971520`（20 MB） |

表情回应、超级回应、本群暗号和通知（集中在 `packages/shared/src/config.ts`，接口清单见 `docs/plans/C-19.md`、`docs/plans/C-25.md`，“看过没有”见 `docs/plans/C-37.md`，双击表情和新人提示见 `docs/plans/C-35.md`）：

| 环境变量                            | 作用                                                                           | 默认值          |
| ----------------------------------- | ------------------------------------------------------------------------------ | --------------- |
| `FEY_CODEWORD_LIMIT`                | 每群最多几个暗号，正整数                                                       | `6`             |
| `FEY_CODEWORD_EDITORS`              | 谁能增改删暗号：`member` 群成员都可以，`creator` 只有建群的人                  | `member`        |
| `FEY_REACTIONS_PER_USER_PER_TARGET` | 一个人在同一条内容上最多同时点几种表情，正整数                                 | `20`            |
| `FEY_SUPER_REACTIONS_LIMITED`       | 超级回应限不限每天的次数：`false` 不限（次数显示“∞”），`true` 按下一行的次数限 | `false`         |
| `FEY_SUPER_REACTIONS_PER_DAY`       | 限次数时每人每天能发几次超级回应，正整数                                       | `5`             |
| `FEY_SUPER_REACTION_TIME_ZONE`      | 超级回应次数按哪个时区的 0 点恢复（IANA 时区名）                               | `Asia/Shanghai` |
| `FEY_SUPER_SEEN_PER_USER`           | 每人在服务器上最多留几条“看过的超级回应”，正整数                               | `5000`          |
| `FEY_SUPER_SEEN_DAYS`               | “看过的超级回应”留多少天，正整数                                               | `365`           |
| `FEY_LONG_PRESS_HINT_LIMIT`         | 新人“长按消息可以回应”提示在每个群最多显示几次，正整数                         | `2`             |

群活动「这关怎么过？」的 AI 裁判（做法见 `docs/plans/C-104.md`，对局规则见 `docs/plans/C-100.md`）。默认用占位结局，不调模型、不花钱；`FEY_GAME_JUDGE=deepseek` 才接 DeepSeek：

| 环境变量                          | 作用                                                                                                 | 默认值                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------- |
| `FEY_GAME_JUDGE`                  | 用哪个裁判：`placeholder` 占位结局，`deepseek` 接 DeepSeek                                           | `placeholder`              |
| `FEY_DEEPSEEK_API_KEY_FILE`       | DeepSeek 接口钥匙所在的文件（只放钥匙一行）。`FEY_GAME_JUDGE=deepseek` 时它和下一行必须设一个        | 不设                       |
| `FEY_DEEPSEEK_API_KEY`            | 直接写钥匙（不用文件时），只写在服务器的环境变量文件里；和上一行只能设一个                           | 不设                       |
| `FEY_DEEPSEEK_MODEL`              | 模型名（DeepSeek 官方文档里的名字）                                                                  | `deepseek-flash`           |
| `FEY_DEEPSEEK_BASE_URL`           | 接口地址，只许 https（本机调试才可以用 http）                                                        | `https://api.deepseek.com` |
| `FEY_DEEPSEEK_SAFETY_CHECK`       | 平台的内容安全审核：`high` 打开，`low` 只用平台默认的检查                                            | `high`                     |
| `FEY_AI_MONTHLY_BUDGET_CNY`       | 外部大模型每月费用上限（元，北京时间按月算），可以带小数。到上限就不再调模型，那一轮按“裁判掉线”处理 | `100`                      |
| `FEY_DEEPSEEK_ATTEMPT_TIMEOUT_MS` | 单次请求最多等几毫秒（全轮 12 秒，留一次重试的时间），正整数                                         | `5500`                     |

题库和 AI 动态出题（做法见 `docs/plans/C-106.md`）。后端启动时自动把人写的 100 道题导入题库，每局从题库里在架的题抽；默认不出新题，`FEY_SCENARIO_GENERATION=deepseek` 才在后端进程里定时生成，钥匙、模型和接口地址用上表的 `FEY_DEEPSEEK_*`，费用计入同一个每月上限：

| 环境变量                                 | 作用                                                       | 默认值   |
| ---------------------------------------- | ---------------------------------------------------------- | -------- |
| `FEY_SCENARIO_GENERATION`                | `off` 不出新题，`deepseek` 用 DeepSeek 定时出题            | `off`    |
| `FEY_SCENARIO_GENERATION_INTERVAL_HOURS` | 每隔几小时生成一批（从上一批开始算，时间存在库里），正整数 | `24`     |
| `FEY_SCENARIO_GENERATION_BATCH_SIZE`     | 每批生成几道候选题，1 到 10                                | `5`      |
| `FEY_SCENARIO_GENERATION_TIMEOUT_MS`     | 一次生成请求最多等几毫秒，正整数                           | `180000` |
| `FEY_SCENARIO_REPORT_THRESHOLD`          | 新题被几个不同的人举报就下架（人写的题只记下举报），正整数 | `1`      |

发信和用邮箱验证码重置密码（FEY-C-121，部署步骤见 `docs/deploy.md` 第 10.1 节）。不设 `FEY_SMTP_HOST` 时这个功能关着，登录页不显示入口：

| 环境变量                                 | 作用                                                                                 | 默认值                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------- |
| `FEY_SMTP_HOST`                          | SMTP 服务器地址                                                                      | 不设（关）                |
| `FEY_SMTP_SECURITY`                      | `tls` 一连上就加密，`starttls` 连上后升级（不支持就不发），`none` 不加密、只许连本机 | `tls`                     |
| `FEY_SMTP_PORT`                          | 端口                                                                                 | `tls` 465、`starttls` 587 |
| `FEY_SMTP_USER`                          | 登录 SMTP 的账号；不需要登录的中继可以不设                                           | 不设                      |
| `FEY_SMTP_PASSWORD_FILE`                 | 授权码所在的文件（只放一行）；设了账号就要设它或下一行                               | 不设                      |
| `FEY_SMTP_PASSWORD`                      | 直接写授权码，只写在服务器的环境变量文件里；和上一行只能设一个                       | 不设                      |
| `FEY_SMTP_FROM`                          | 发件地址，只写地址（要和服务商登记的发信地址一致）                                   | 设了服务器就必须设        |
| `FEY_SMTP_FROM_NAME`                     | 收件人看到的发件人名字，最多 64 个字                                                 | `朋友眼里的我`            |
| `FEY_SMTP_TIMEOUT_MS`                    | 连接和每一步最多等几毫秒，正整数                                                     | `10000`                   |
| `FEY_PASSWORD_RESET_CODE_TTL_MINUTES`    | 验证码有效分钟数，正整数                                                             | `15`                      |
| `FEY_PASSWORD_RESET_CODE_MAX_ATTEMPTS`   | 一个验证码最多填错几次就作废，正整数                                                 | `5`                       |
| `FEY_PASSWORD_RESET_SENDS_PER_IP`        | 同一 IP 在一个发码窗口里最多发几次，正整数                                           | `10`                      |
| `FEY_PASSWORD_RESET_SENDS_PER_EMAIL`     | 同一个邮箱在一个发码窗口里最多发几次（注册没注册都一样算），正整数                   | `3`                       |
| `FEY_PASSWORD_RESET_SEND_WINDOW_MINUTES` | 发码窗口的分钟数，正整数                                                             | `60`                      |

填验证码和内测码、邮箱登录等共用 `FEY_CODE_ATTEMPTS_PER_WINDOW` 的按 IP 额度。

后端启动时自动执行 `apps/server/drizzle/` 里还没执行过的数据库迁移。

## 运营命令

生成建群码（发给种子用户，凭码建群；用过即失效，明文只显示这一次）：

```sh
pnpm --filter @friends-eye/server admin group-code create            # 默认可用 1 次、7 天内有效
pnpm --filter @friends-eye/server admin group-code create --uses 3 --days 14
```

导出举报（每行一条 JSON，交给运营者处理；举报没有对外的读取接口）：

```sh
pnpm --filter @friends-eye/server admin reports export > reports.jsonl
pnpm --filter @friends-eye/server admin reports export --since 2026-12-01T00:00:00Z
```

备份数据库（后端开着也能备，见 [docs/deploy.md](docs/deploy.md)）：

```sh
pnpm --filter @friends-eye/server admin db backup --to /backup/friends-eye.db
```

导出 AI 裁判的用量（每局一行 JSON：模型调用次数、token、估算费用（元），最后写合计和本月已花多少、上限多少；见 `docs/plans/C-104.md`）：

```sh
pnpm --filter @friends-eye/server admin games usage > usage.jsonl
pnpm --filter @friends-eye/server admin games usage --since 2026-12-01T00:00:00Z
```

题库和 AI 动态出题（见 `docs/plans/C-106.md`）：每批的用量和费用、没通过检查的候选题和原因、下架或重新上架一道题：

```sh
pnpm --filter @friends-eye/server admin scenarios batches > batches.jsonl      # 每批一行，最后写合计、题库概况和本月已花多少
pnpm --filter @friends-eye/server admin scenarios rejections --since 2026-12-01T00:00:00Z
pnpm --filter @friends-eye/server admin scenarios remove <题目编号>
pnpm --filter @friends-eye/server admin scenarios restore <题目编号>
```

出题只在后端进程里跑，没有手动出题的命令（每月上限的预留只在后端进程内存里）。

给指定邮箱的账号重新生成恢复码（帮忘了密码和恢复码的用户登回；旧码立即作废，新码只显示这一次、只交给账号本人，见 [docs/deploy.md](docs/deploy.md) 第 10 节）：

```sh
pnpm --filter @friends-eye/server admin account recovery-code --email <邮箱>
```

命令读写 `DATABASE_PATH` 指向的数据库，和后端用的是同一个。账号与邀请接口的清单见 `docs/plans/C-8.md`，隐私、屏蔽、举报与撤回见 `docs/plans/C-23.md`。

在安卓模拟器里看：先 `adb reverse tcp:5173 tcp:5173`，再在模拟器浏览器打开 `http://localhost:5173`。

## 打包部署

```sh
pnpm release
```

构建后在 `release/` 下产出部署包 `friends-eye-<版本>-<系统>-<架构>.tar.gz` 和它的 `.sha256`：内含编译好的后端、生产依赖、数据库迁移和手机端静态文件，后端同时提供页面和接口。版本号在 `packages/shared/src/version.ts` 和各 `package.json`，手机端 关于我 › 设置 › 关于 里能看到。怎么装、环境变量、HTTPS 反向代理、数据目录和备份、生成建群码见 [docs/deploy.md](docs/deploy.md)。

## 安卓调试安装包

有 JDK 21 和 Android SDK 的机器上：

```sh
JAVA_HOME=<JDK 21 目录> ANDROID_HOME=<Android SDK 目录> pnpm android:apk
```

在 `apps/android-shell/release/` 下产出 `friends-eye-<版本>-android-debug.apk` 和 `.sha256`，包名 `cn.gensen.friendseye.dev`，versionName 和应用版本一致，默认连测试服。签名固定用打包机 `~/.local/share/friends-eye/android/debug.keystore` 里的钥匙，出包前核对证书指纹，没有钥匙或指纹对不上就停下。需要的 SDK 版本、签名钥匙怎么放和迁移、可调的环境变量、装过旧包要先卸载和已知限制见 [apps/android-shell/README.md](apps/android-shell/README.md)。

## 检查命令

| 步骤    | 命令                             | 做什么                                                                                                                     |
| ------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| install | `pnpm install --frozen-lockfile` | 按锁文件安装依赖                                                                                                           |
| build   | `pnpm build`                     | `tsc -b` 检查全部包的类型，再构建后端和手机端                                                                              |
| test    | `pnpm test`                      | Vitest 跑后端、手机端和安卓壳出包脚本的单测                                                                                |
| lint    | `pnpm lint`                      | Biome 检查格式和代码规范（只检查不改文件；`pnpm format` 自动修）                                                           |
| deps    | `pnpm check:deps`                | dependency-cruiser 检查依赖方向                                                                                            |
| e2e     | `pnpm e2e`                       | Playwright 起后端和手机端预览，跑 iPhone 14 与 Pixel 7 两种机型；要先 `pnpm build`，首次运行前 `pnpm e2e:install` 装浏览器 |

`.github/workflows/cardigan-check.yml` 的六步执行的就是这六条命令；CI 里 install 前先 `corepack enable`，e2e 前先装 Chromium 和 WebKit。

检查流水线六步说明：预检和合并检查都在 GitHub 的 ubuntu-latest 上按上表顺序执行，任一步退出码非 0 即判整次检查失败，后面的步骤不再执行。

## 许可

- 代码：源码、脚本、工具、配置、测试和文档按 Apache License 2.0 授权，全文见 [LICENSE](LICENSE)。
- 自有素材：应用图标等本项目自有的非代码素材（设计稿、插图、截图、动效、音效等）不在 Apache License 2.0 范围内，保留所有权利。具体是哪些文件见 [ASSETS-LICENSE](ASSETS-LICENSE)，目前是 `apps/mobile/public/` 下的三张应用图标。
- 第三方素材：保持原许可。`apps/mobile/public/noto/` 里的 Noto 动态表情来自 Google，按 CC BY 4.0 授权，署名在 关于我 › 设置 › 关于 里，详见 [ASSETS-LICENSE](ASSETS-LICENSE) 和 [该目录的说明](apps/mobile/public/noto/README.md)。
