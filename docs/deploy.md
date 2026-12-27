# friends-eye 部署说明

适用版本：0.4.4。部署包里也带着这份说明（`DEPLOY.md`）。

一台机器上跑一个后端进程：它同时提供接口（`/api/...`）和手机端页面，数据存在一个 SQLite 文件和一个照片目录里。对外由 HTTPS 反向代理（Caddy 或 nginx）接进来，后端本身只监听本机。

## 1. 机器要求

| 项目       | 要求                                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| 系统和架构 | 和打包的机器一致。默认包是 `linux-x64`（glibc，如 Debian 12、Ubuntu 22.04 及以上）                    |
| Node       | **24.x**（和打包时同一个大版本；原生模块 better-sqlite3、sharp 按 Node 大版本编译，换成 25 会起不来） |
| 反向代理   | 能做 HTTPS 的 Caddy 或 nginx，有域名和证书                                                            |
| 磁盘       | 程序约 100 MB；数据看照片多少，每张处理后约几百 KB 到几 MB                                            |

不需要装 pnpm、编译工具或 sqlite3 命令行。部署机器和打包机器的系统或架构不同（比如 arm64 服务器、macOS）时，在目标平台上重新打包。

## 2. 打包

在仓库根目录（需要 Node 24 和 corepack）：

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm release
```

`pnpm release` 依次做这些事：检查各包版本号一致 → `pnpm build`（类型检查、编译后端、构建手机端）→ 取后端的生产依赖 → 组装 → 打包并算 SHA-256。产出在 `release/`：

```
release/friends-eye-0.4.4-linux-x64.tar.gz          部署包
release/friends-eye-0.4.4-linux-x64.tar.gz.sha256   校验值（sha256sum 格式）
release/friends-eye-0.4.4/                          打包用的临时目录，可以删
```

包解开是一个目录 `friends-eye-0.4.4/`：

```
dist/src/        后端（编译好的 JS）
drizzle/         数据库迁移，启动时自动执行
public/          手机端静态文件（index.html、assets/、sw.js 等）
node_modules/    后端的生产依赖（含原生模块）
package.json     版本号和两条命令：npm start、npm run admin
BUILD.txt        版本、提交、Node 版本、平台、打包时间
DEPLOY.md        本说明
```

## 3. 安装

以下用这几个位置举例，可以换：

| 放什么               | 位置                                    | 属主                       |
| -------------------- | --------------------------------------- | -------------------------- |
| 程序（每版一个目录） | `/opt/friends-eye/releases/0.4.4/`      | root，只读即可             |
| 当前版本             | `/opt/friends-eye/current` → 上面的目录 | root                       |
| 数据库               | `/var/lib/friends-eye/friends-eye.db`   | friends-eye                |
| 照片                 | `/var/lib/friends-eye/photos/`          | friends-eye                |
| 环境变量             | `/etc/friends-eye/friends-eye.env`      | root:friends-eye，权限 640 |

```sh
# 校验并解开
sha256sum -c friends-eye-0.4.4-linux-x64.tar.gz.sha256
sudo mkdir -p /opt/friends-eye/releases
sudo tar -xzf friends-eye-0.4.4-linux-x64.tar.gz -C /opt/friends-eye/releases
sudo mv /opt/friends-eye/releases/friends-eye-0.4.4 /opt/friends-eye/releases/0.4.4
sudo ln -sfn /opt/friends-eye/releases/0.4.4 /opt/friends-eye/current

# 运行用户和数据目录（数据目录要能写，程序目录不用）
sudo useradd --system --home /var/lib/friends-eye --shell /usr/sbin/nologin friends-eye
sudo install -d -o friends-eye -g friends-eye -m 750 /var/lib/friends-eye /var/lib/friends-eye/photos
sudo install -d -m 755 /etc/friends-eye
```

`/etc/friends-eye/friends-eye.env`（`sudo install -m 640 -g friends-eye /dev/null /etc/friends-eye/friends-eye.env` 后编辑）：

```sh
HOST=127.0.0.1
PORT=3000
DATABASE_PATH=/var/lib/friends-eye/friends-eye.db
FEY_PHOTO_DIR=/var/lib/friends-eye/photos
FEY_TRUST_PROXY=127.0.0.1,::1
```

## 4. 环境变量

部署时要关心的：

| 环境变量                      | 作用                                                                                                                                          | 默认值                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `HOST`                        | 监听地址。放在本机反向代理后面就保持 `127.0.0.1`，不要对外监听                                                                                | `127.0.0.1`           |
| `PORT`                        | 监听端口                                                                                                                                      | `3000`                |
| `DATABASE_PATH`               | SQLite 文件。**写绝对路径**，相对路径按启动时的工作目录算；目录不存在会自动建                                                                 | `data/friends-eye.db` |
| `FEY_PHOTO_DIR`               | 照片目录。**写绝对路径**                                                                                                                      | `data/photos`         |
| `FEY_TRUST_PROXY`             | 信任哪些反向代理转来的 `X-Forwarded-For`：代理的地址或网段，逗号分隔，比如 `127.0.0.1,::1`。见第 6 节                                         | 不设（不信任）        |
| `FEY_STATIC_DIR`              | 手机端静态文件目录。一般不用设，默认用包里的 `public/`；设了但目录里没有 `index.html` 会启动失败                                              | 包里的 `public/`      |
| `FEY_COOKIE_SECURE`           | 登录 Cookie 带不带 Secure。走 HTTPS 时保持默认；设成 `false` 只用于局域网 http 调试                                                           | `true`                |
| `FEY_GROUP_CODE_REQUIRED`     | 建群要不要建群码。设成 `false` 时谁都能直接建群，新建群页不显示建群码一栏（测试阶段用）；进群仍要邀请链接和内测码。见第 10 节                 | `true`                |
| `FEY_SUPER_REACTIONS_LIMITED` | 超级回应限不限每天的次数。默认 `false` 不限，手机端次数显示“∞”；设成 `true` 时每人每天 `FEY_SUPER_REACTIONS_PER_DAY` 次（默认 5）。见第 10 节 | `false`               |
| `FEY_GAME_JUDGE`              | 群活动「这关怎么过？」用哪个裁判：`placeholder` 占位结局（不调模型、不花钱），`deepseek` 接 DeepSeek。见第 10 节                              | `placeholder`         |
| `FEY_AI_MONTHLY_BUDGET_CNY`   | 外部大模型每月最多花多少元（北京时间按月算），到上限就不再调模型，那一轮按“裁判掉线”处理、不计分，不会超支。见第 10 节                        | `100`                 |
| `FEY_DEEPSEEK_API_KEY_FILE`   | DeepSeek 接口钥匙所在的文件（只放钥匙一行），`FEY_GAME_JUDGE=deepseek` 时它和下一行必须设一个。见第 10 节、第 11.2 节                         | 不设                  |
| `FEY_DEEPSEEK_API_KEY`        | 直接写钥匙（不用钥匙文件时）。和 `FEY_DEEPSEEK_API_KEY_FILE` 只能设一个。不进仓库、不进部署包                                                 | 不设                  |
| `FEY_SCENARIO_GENERATION`     | AI 动态出题：`off` 不出新题，`deepseek` 在后端进程里定时生成新题，检查通过的进题库。钥匙和 AI 裁判共用，费用计入同一个上限。见第 10 节        | `off`                 |
| `FEY_SMTP_HOST`               | 发信用的 SMTP 服务器。设了才能用邮箱验证码重置密码，不设时这个功能关着、登录页不显示入口。其余 `FEY_SMTP_*` 见第 10.1 节                      | 不设（关）            |
| `FEY_SMTP_PASSWORD_FILE`      | SMTP 授权码所在的文件（只放授权码一行）。也可以用 `FEY_SMTP_PASSWORD` 直接写，两个只能设一个。不进仓库、不进部署包。见第 10.1 节              | 不设                  |

邀请次数、有效天数、试码频率、照片大小上限、表情回应和超级回应等业务上的默认值都能用环境变量改，完整清单在仓库 `README.md` 的环境变量表。值写错（比如该是正整数却写了 0）时后端拒绝启动，并在日志里写明是哪个变量。

## 5. 启动

先在前台试一次（会自动执行数据库迁移）：

```sh
sudo -u friends-eye sh -c 'set -a; . /etc/friends-eye/friends-eye.env; set +a; cd /opt/friends-eye/current && node dist/src/index.js'
```

日志是一行一条 JSON，能看到 `"friends-eye 后端启动"`（带版本号）和 `Server listening at http://127.0.0.1:3000`。另开一个终端：

```sh
curl -s http://127.0.0.1:3000/api/health          # {"status":"ok"}
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/me/settings   # 200（返回 index.html）
```

没问题后 Ctrl+C，交给 systemd 常驻。`/etc/systemd/system/friends-eye.service`：

```ini
[Unit]
Description=friends-eye
After=network.target

[Service]
Type=simple
User=friends-eye
Group=friends-eye
WorkingDirectory=/opt/friends-eye/current
EnvironmentFile=/etc/friends-eye/friends-eye.env
ExecStart=/usr/bin/node dist/src/index.js
Restart=on-failure
RestartSec=3
# 数据目录之外都只读
ProtectSystem=strict
ReadWritePaths=/var/lib/friends-eye
ProtectHome=true
PrivateTmp=true
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

`ExecStart` 里的 node 路径按实际安装位置写（`command -v node`）。

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now friends-eye
journalctl -u friends-eye -f
```

收到 SIGTERM 时后端会处理完手上的请求、关掉数据库再退出。

## 6. HTTPS 反向代理

后端只说 http，HTTPS 由反向代理做；登录 Cookie 默认带 Secure，所以用户**必须**通过 https 打开，直接用 http 访问会登不上。

反向代理把所有路径原样转给后端即可，不需要在代理上配前端路由回退（见第 7 节）。

**Caddy**（自动申请证书）：

```
fey.example.com {
	request_body {
		max_size 25MB
	}
	reverse_proxy 127.0.0.1:3000
}
```

**nginx**：

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name fey.example.com;
    ssl_certificate     /etc/letsencrypt/live/fey.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/fey.example.com/privkey.pem;

    # 照片上传上限默认 20 MB（FEY_PHOTO_MAX_BYTES），这里留点余量
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name fey.example.com;
    return 301 https://$host$request_uri;
}
```

**信任代理（`FEY_TRUST_PROXY`）**：试码次数（内测码、建群码、恢复码、转移码）按客户端 IP 限制。经过反向代理后，后端看到的对端地址都是代理自己；不设 `FEY_TRUST_PROXY` 时所有用户会被算成同一个 IP，共用一份额度（默认 10 分钟 30 次），人多时会互相挤掉。

- 代理在本机：`FEY_TRUST_PROXY=127.0.0.1,::1`，`HOST` 保持 `127.0.0.1`。
- 代理在另一台机器：`HOST` 设成本机内网地址，`FEY_TRUST_PROXY` 设成代理的内网地址或网段（如 `10.0.0.5` 或 `10.0.0.0/24`），并用防火墙只放代理连进来。
- 只写代理的地址，不要写 `0.0.0.0/0` 之类的大网段：被信任的地址发来的 `X-Forwarded-For` 会被当真，写宽了别人就能伪造 IP 绕过限制。不支持 `true` 或按跳数信任。
- 后端按 `X-Forwarded-For` 从右往左取第一个不在信任名单里的地址当客户端地址；Caddy 默认、nginx 用上面的 `$proxy_add_x_forwarded_for` 都是追加，客户端自己伪造的前几段不会被采用。

## 7. 静态文件和前端路由

后端在接口之外顺带提供 `public/` 里的手机端：

- 有这个文件就返回它；`/assets/` 下的文件名带内容哈希，按一年缓存（`immutable`）；`index.html`、`sw.js`、`manifest.webmanifest` 等每次都向服务器确认（`no-cache`），发新版后用户刷新就能拿到。
- 没有这个文件、且路径最后一段不带扩展名（前端路由，比如 `/me/settings`、`/groups/…`），返回 `index.html`，所以刷新任意页面都能打开。
- 带扩展名但不存在的（比如旧版本的脚本）返回 404，不拿首页冒充。
- `/api` 下的路径只走接口，没有的接口照常返回 404。

### 7.1 照片缓存（FEY-C-91）

照片在手机上长期缓存，不设超期、不自动清理，退出登录也不清，只在“关于我 › 设置 › 清理照片缓存”里手动清（所有者在 FEY-C-83 定的）。

- **服务端**：照片文件接口（`/api/groups/…/photos/…/image/full|thumb`）成功时返回 `Cache-Control: private, max-age=31536000, immutable`：同一地址的照片内容不会变，只许用户自己的浏览器存一年，`private` 不许反向代理、CDN 等共享缓存存。权限校验照旧，每次请求到后端都先查登录和群成员；没登录（401）、不是成员或照片已撤回（403）的返回仍是 `no-store`。其余接口仍是 `no-store`。反向代理不要配置成忽略 `private` 去缓存 `/api`。
- **手机端**：Service Worker 把看过的照片存进浏览器的 Cache Storage（名为 `fey-photos`），之后再显示、关掉再打开都直接从本机读，不再下载。下载时绕过浏览器自己的 HTTP 缓存，照片只存在 `fey-photos` 一处，所以设置里能统计占用、清理后再看会真的重新下载。启动时向浏览器申请持久存储（`navigator.storage.persist()`），空间紧张时尽量不被系统清掉；Chrome、Safari 按自己的规则批准或不批准，Firefox 会弹一次询问。
- **没有 Service Worker 时**（首次打开、Service Worker 还没接管的那一次，或不支持的浏览器）：照片按上面的响应头进浏览器自己的 HTTP 缓存，同样不重复下载，但设置里统计不到、清不掉，只能在浏览器的“清除网站数据”里清。

**隐私取舍**：

- 看过的照片会一直留在这台手机上，直到用户在设置里清理或清除浏览器的网站数据。共用一台手机、退出登录后换别人登录时，前一个人看过的照片仍在本机缓存里；新登录的人只能通过群聊页看到自己有权看的照片，但懂开发者工具的人能直接翻出缓存的文件。
- 作者撤回、被拍的人请求移除之后，后端删掉文件、接口返回 403，群聊和照片墙也不再显示这张照片；但已经看过的人手机上的缓存不会因此删掉（不做自动清理）。这和对方之前能“保存图片”是同一类风险。
- 代理和 CDN 不会存照片（`private`），服务器以外只有用户自己的手机上有。

## 8. 数据库迁移

后端每次启动时自动执行 `drizzle/` 里还没执行过的迁移，执行过的会跳过；运营命令（第 10 节）也会先做同样的检查。不需要手动跑迁移。

迁移只往前走。升级前先备份（第 9 节）；新版本有问题要回到旧版本时，用升级前的备份恢复数据库，不能只换回旧程序。

## 9. 数据目录和备份

要备份的只有两样：

| 内容   | 位置                                                                  |
| ------ | --------------------------------------------------------------------- |
| 数据库 | `DATABASE_PATH`，运行中旁边还会有 `-wal`、`-shm` 两个文件（WAL 模式） |
| 照片   | `FEY_PHOTO_DIR` 整个目录                                              |

程序目录、环境变量文件可以随时从部署包和本说明重建（环境变量文件建议另存一份）。

**不要在后端运行时直接 `cp` 数据库文件**：WAL 模式下最近的写入可能还在 `-wal` 里，单拷主文件会丢数据甚至拷出损坏的库。用自带的备份命令，后端开着也能备，得到的是一个完整、独立的库文件：

```sh
sudo -u friends-eye sh -c 'set -a; . /etc/friends-eye/friends-eye.env; set +a; cd /opt/friends-eye/current && node dist/src/cli/admin-main.js db backup --to /var/backups/friends-eye/db-$(date +%Y%m%d-%H%M%S).db'
sudo rsync -a /var/lib/friends-eye/photos/ /var/backups/friends-eye/photos/
```

先备数据库、再备照片：这样备份里的每条记录对应的照片都在（多出几张没人引用的照片无妨）。备份文件已存在时命令拒绝执行，不会覆盖旧备份。备份目录要事先建好并让 friends-eye 能写（`sudo install -d -o friends-eye -g friends-eye -m 750 /var/backups/friends-eye`）；`--to` 的目录不存在时命令会自己建。

可以放进 friends-eye 用户的 crontab 每天跑一次，并把 `/var/backups/friends-eye` 再同步到别的机器；旧的数据库备份按需清理。

**恢复**：

```sh
sudo systemctl stop friends-eye
sudo -u friends-eye rm -f /var/lib/friends-eye/friends-eye.db-wal /var/lib/friends-eye/friends-eye.db-shm
sudo -u friends-eye cp /var/backups/friends-eye/db-20261220-030000.db /var/lib/friends-eye/friends-eye.db
sudo rsync -a --delete /var/backups/friends-eye/photos/ /var/lib/friends-eye/photos/
sudo chown -R friends-eye:friends-eye /var/lib/friends-eye
sudo systemctl start friends-eye
```

## 10. 生成建群码和其他运营命令

建群码发给种子用户，凭码建群；用过即失效，明文只在命令输出里显示这一次（库里只存哈希）。命令直接读写 `DATABASE_PATH` 指向的库，后端开着也能用：

```sh
sudo -u friends-eye sh -c 'set -a; . /etc/friends-eye/friends-eye.env; set +a; cd /opt/friends-eye/current && node dist/src/cli/admin-main.js group-code create'
# 可设次数和天数：… group-code create --uses 3 --days 14
```

输出：

```
建群码：XXXX-XXXX-XXXX
可用 1 次，2026-12-27T08:00:00.000Z 前有效。只显示这一次，请直接发给种子用户。
```

一定要带上环境变量文件再运行：不带的话 `DATABASE_PATH` 用默认的相对路径，会在当前目录另建一个空库，生成的码在线上用不了。

**测试阶段不用建群码**：在环境变量文件里加一行 `FEY_GROUP_CODE_REQUIRED=false`，再 `sudo systemctl restart friends-eye`。之后谁都能直接建群，手机端“新建群”页不显示建群码一栏，只填群名（第一次用时加昵称）；手机端按后端的设置决定显示与否，不用重新打包。删掉这一行（或改成 `true`）再重启就恢复要码，已经生成、还没用的建群码照常能用。这个开关只管建群：进群照旧要邀请链接和内测码。

**接 AI 裁判（DeepSeek）**：默认是占位结局，不调模型、不花钱。钥匙放在单独的文件里（只放钥匙一行），在环境变量文件里加两行，再 `sudo systemctl restart friends-eye`：

```sh
FEY_GAME_JUDGE=deepseek
FEY_DEEPSEEK_API_KEY_FILE=/etc/friends-eye/secrets/deepseek-api-key
```

钥匙文件建成 `root:friends-eye`、`0440`（`sudo install -d -m 750 -g friends-eye /etc/friends-eye/secrets`，再把钥匙写进文件后 `sudo chown root:friends-eye … && sudo chmod 0440 …`），后端的用户读得到，别的用户读不到；钥匙不要写进仓库、部署包或聊天记录。也可以不用文件，直接在环境变量文件里写 `FEY_DEEPSEEK_API_KEY=<钥匙>`（环境变量文件按第 3 节是 `640`），两个只能设一个。文件读不了、是空的或两个都设了，后端拒绝启动，日志里写明原因（不打印钥匙）。换钥匙：改文件内容再重启。启动日志里 `gameJudge` 显示 `deepseek:deepseek-flash` 就是接上了（日志不打印钥匙）。只设钥匙、不设 `FEY_GAME_JUDGE=deepseek` 不会调模型。模型名、接口地址、单次超时和内容安全审核的配置项见仓库 `README.md` 的环境变量表，一般不用改。费用每月最多 `FEY_AI_MONTHLY_BUDGET_CNY` 元（默认 100，按北京时间的自然月）：发请求前先按单次最多花多少预留额度，到上限就不再调模型，那一轮显示“裁判掉线”、不计分，下个月 1 日自动恢复；要提前恢复就调高这个数再重启。每局用了多少、本月花了多少：`node dist/src/cli/admin-main.js games usage`（每局一行，最后写合计、本月已花和上限）。要停用就删掉 `FEY_GAME_JUDGE` 这一行再重启，回到占位结局；进行中的对局照常走完。

**AI 动态出题（FEY-C-106）**：题库默认只有人写的 100 道题（每次启动自动导入，已有的不重复导入）。要让后端定时用 DeepSeek 出新题，先照上一段配好钥匙（`FEY_DEEPSEEK_API_KEY_FILE`，同一把），再加一行 `FEY_SCENARIO_GENERATION=deepseek` 并重启。默认每 24 小时一批、每批 5 道（`FEY_SCENARIO_GENERATION_INTERVAL_HOURS`、`FEY_SCENARIO_GENERATION_BATCH_SIZE`，从来没生成过就在启动后马上生成第一批）。每道候选题检查字段、题名重复和内容，再把自带的每种解法交给 AI 裁判，都判为脱身才进题库，标为新题；没通过的记下原因。生成和检查的费用和 AI 裁判一起算每月上限，到上限就不再生成，已经进题库的题照常抽。启动日志里 `scenarioGeneration` 显示 `deepseek:deepseek-flash 每 24 小时 5 道` 就是开了。新题被玩家举报一次就下架（`FEY_SCENARIO_REPORT_THRESHOLD` 可调），人写的题被举报只记下。查看和处理：

```sh
… node dist/src/cli/admin-main.js scenarios batches            # 每批一行：通过几道、拒收几道、调用次数、token、估算费用；最后写题库概况和本月已花
… node dist/src/cli/admin-main.js scenarios rejections         # 没通过的候选题和原因
… node dist/src/cli/admin-main.js scenarios remove <题目编号>  # 下架一道题；restore 重新上架
```

出题只在后端进程里跑，不要另起进程或定时脚本去出题：每月上限的预留只记在后端进程的内存里，另起进程会各算各的、可能超支。要停用就删掉 `FEY_SCENARIO_GENERATION` 这一行再重启。

**超级回应的每日次数**：内测期间默认不限次数，手机端全部表情面板和长按蓄力时的次数显示“∞”。要恢复限制，在环境变量文件里加一行 `FEY_SUPER_REACTIONS_LIMITED=true`（每天几次用 `FEY_SUPER_REACTIONS_PER_DAY` 调，默认 5），再 `sudo systemctl restart friends-eye`；当天已经发过的也算进次数，按 `FEY_SUPER_REACTION_TIME_ZONE` 的 0 点恢复。手机端按后端返回的次数显示，不用重新打包。删掉这一行（或改成 `false`）再重启就又不限。

其他命令（同样的前缀）：

```sh
… node dist/src/cli/admin-main.js reports export > reports.jsonl              # 导出举报，每行一条 JSON
… node dist/src/cli/admin-main.js reports export --since 2026-12-01T00:00:00Z
… node dist/src/cli/admin-main.js db backup --to <备份文件>                   # 见第 9 节
… node dist/src/cli/admin-main.js games usage > usage.jsonl                    # AI 裁判每局的调用次数、用量和估算费用，本月已花多少
```

**帮忘了密码和恢复码的用户登回（FEY-C-119）**：用户只记得邮箱、密码和恢复码都忘了，又没法用邮箱验证码重置（没配发信，见第 10.1 节；或者收不到信）时，运营者按邮箱给这个账号重新生成恢复码：

```sh
sudo -u friends-eye sh -c 'set -a; . /etc/friends-eye/friends-eye.env; set +a; cd /opt/friends-eye/current && node dist/src/cli/admin-main.js account recovery-code --email <邮箱>'
```

输出：

```
账号：阿哲（azhe@example.com）
新恢复码：XXXX-XXXX-XXXX-XXXX
旧恢复码已作废。新码只显示这一次，只交给账号本人：请对方在登录页点“忘记密码？用恢复码找回”，填这个码并设新密码。
```

- 这条命令能接管任何账号：执行前先确认来找的人就是账号本人（比如用你们平时的联系方式核对），新码只交给本人，不要发到群里，也不要写进日志、文件、工单或卡片。
- 执行后这个账号原来的恢复码立即作废，库里只存新码的哈希；不改密码，已登录的设备不受影响。用户凭新码设好新密码后，按现有的找回流程，这个账号其它设备上的登录一并退出；这个码随之作废，找回页接着显示一个新的恢复码，提醒对方存好。
- 没有确认步骤：输出第一行是账号昵称和邮箱，核对一下是不是要找的人。邮箱格式不对或找不到账号时报错退出（退出码 2 或 1），不改任何数据。邮箱不区分大小写、首尾空白会去掉。
- 只能在服务器上执行，没有对应的网页或接口。

### 10.1 发信（SMTP）和用邮箱验证码重置密码

已绑定邮箱的用户忘了密码时，可以让后端给邮箱发一个 6 位验证码，凭它设新密码。发信走通用 SMTP，不绑定哪家服务商，换服务商只改配置。**没配 SMTP 时这个功能关着**：登录页不显示入口，相关接口返回 404，登录、恢复码找回都不受影响。

下面拿**阿里云邮件推送**、用 `gensen.cn` 下的地址发信举例。别的服务商（企业邮箱、126、QQ 邮箱等）照样填 SMTP 服务器、端口、账号和授权码即可，域名解析按那家的说明做。

#### 10.1.1 在阿里云邮件推送里准备（人在控制台操作）

建议用子域名 `mail.gensen.cn` 发信，不动 `gensen.cn` 本身的邮箱和解析。

1. 开通邮件推送（按量付费，价格以阿里云页面为准），记下所在地域：后面的 SMTP 服务器和 SPF 记录都跟地域走。
2. **发信域名**里新建 `mail.gensen.cn`，点“配置”，控制台会列出要加的解析记录和每条的值。
3. 到 `gensen.cn` 的域名解析（阿里云云解析或别的服务商）里加记录。主机记录写的是 `gensen.cn` 下面的那一段；**记录值一律从控制台复制**，下表的值只是示意：

   | 用途       | 记录类型 | 主机记录                                              | 记录值（示意，以控制台为准）                                         | 要不要加                 |
   | ---------- | -------- | ----------------------------------------------------- | -------------------------------------------------------------------- | ------------------------ |
   | 所有权验证 | TXT      | `aliyundm.mail`                                       | 控制台给的一串验证码                                                 | 必须                     |
   | SPF        | TXT      | `mail`                                                | `v=spf1 include:spfdm-cn-hangzhou.aliyun.com -all`（地域不同值不同） | 必须                     |
   | DKIM       | TXT      | 控制台给的，形如 `aliyun-cn-hangzhou._domainkey.mail` | 控制台给的公钥 `v=DKIM1; k=rsa; p=…`                                 | 必须，不加很容易进垃圾箱 |
   | MX         | MX       | `mail`                                                | `mxdm.aliyun.com`（优先级 10）                                       | 控制台要求验证时加       |
   | DMARC      | TXT      | `_dmarc.mail`                                         | `v=DMARC1; p=none; rua=mailto:dmarc_report@service.aliyun.com`       | 建议加                   |

   控制台里可能还有一条用来统计打开和点击的 CNAME（`dmtrace.mail`），验证码邮件用不到，可以不加。加完回到控制台点“验证”，每一项都显示通过才能发信；解析生效可能要几分钟到几小时。
4. **发信地址**里新建 `noreply@mail.gensen.cn`，类型选“触发邮件”（一封一封发给单个用户的通知类邮件），回信地址可以不设。
5. 在这个发信地址上“设置 SMTP 密码”。这个 SMTP 密码就是下面的授权码，不是阿里云账号的登录密码。
6. 记下 SMTP 服务器：华东 1（杭州）是 `smtpdm.aliyun.com`，别的地域控制台写的不一样（比如新加坡是 `smtpdm-ap-southeast-1.aliyun.com`），端口用 465（SSL）。

#### 10.1.2 配到服务器上（主机操作员）

**授权码放文件里**，和 DeepSeek 钥匙一样（第 10 节）：

```sh
sudo install -d -m 750 -g friends-eye /etc/friends-eye/secrets
sudo sh -c 'umask 0227; cat > /etc/friends-eye/secrets/smtp-password'   # 粘贴 SMTP 密码一行，回车后 Ctrl+D
sudo chown root:friends-eye /etc/friends-eye/secrets/smtp-password
sudo chmod 0440 /etc/friends-eye/secrets/smtp-password
```

**在环境变量文件里加这几行**，再 `sudo systemctl restart friends-eye`：

```sh
FEY_SMTP_HOST=smtpdm.aliyun.com
FEY_SMTP_SECURITY=tls
FEY_SMTP_USER=noreply@mail.gensen.cn
FEY_SMTP_PASSWORD_FILE=/etc/friends-eye/secrets/smtp-password
FEY_SMTP_FROM=noreply@mail.gensen.cn
FEY_SMTP_FROM_NAME=朋友眼里的我
```

| 配置项                   | 作用                                                                                                                                                  | 默认值                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `FEY_SMTP_HOST`          | SMTP 服务器地址。不设就关掉这个功能                                                                                                                   | 不设                      |
| `FEY_SMTP_SECURITY`      | 加密方式：`tls` 一连上就加密（一般是 465 端口）；`starttls` 先连上再升级加密，服务器不支持升级就不发（一般是 587）；`none` 不加密，只许连本机，调试用 | `tls`                     |
| `FEY_SMTP_PORT`          | 端口                                                                                                                                                  | `tls` 465、`starttls` 587 |
| `FEY_SMTP_USER`          | 登录 SMTP 的账号，阿里云邮件推送就是发信地址。不需要登录的内网中继可以不设（那样授权码也不设）                                                        | 不设                      |
| `FEY_SMTP_PASSWORD_FILE` | 授权码（阿里云叫 SMTP 密码）所在的文件，`root:friends-eye`、`0440`。设了 `FEY_SMTP_USER` 就要设它或 `FEY_SMTP_PASSWORD`                               | 不设                      |
| `FEY_SMTP_PASSWORD`      | 直接写授权码（不用文件时），只写在服务器的环境变量文件里；和上一行只能设一个                                                                          | 不设                      |
| `FEY_SMTP_FROM`          | 发件地址，只写地址。要和服务商那边登记的发信地址一致，不然会被拒发                                                                                    | 设了服务器就必须设        |
| `FEY_SMTP_FROM_NAME`     | 收件人看到的发件人名字，最多 64 个字；名字里有空格时整个值用双引号括起来                                                                              | `朋友眼里的我`            |
| `FEY_SMTP_TIMEOUT_MS`    | 连接和每一步最多等几毫秒                                                                                                                              | `10000`                   |

配错（加密方式拼错、`none` 却连外部服务器、设了账号没设授权码、授权码文件读不了或是空的、没设发件地址或格式不对）时后端拒绝启动，日志里写明是哪一项，不打印授权码。启动日志“friends-eye 后端启动”那一行里 `smtp` 显示 `smtpdm.aliyun.com:465 tls` 就是打开了（没配时是 `off`），日志里不出现账号和授权码。换授权码：改文件内容再重启。要关掉：删掉 `FEY_SMTP_HOST` 这一行再重启。

**验证码的规则**（默认值都能用环境变量改，一般不用动）：

| 配置项                                   | 作用                                                         | 默认值 |
| ---------------------------------------- | ------------------------------------------------------------ | ------ |
| `FEY_PASSWORD_RESET_CODE_TTL_MINUTES`    | 验证码有效几分钟。只能用一次，重新发码后旧的作废             | `15`   |
| `FEY_PASSWORD_RESET_CODE_MAX_ATTEMPTS`   | 一个验证码最多填错几次，到了就作废、要重新发                 | `5`    |
| `FEY_PASSWORD_RESET_SENDS_PER_IP`        | 同一 IP 在一个发码窗口里最多发几次                           | `10`   |
| `FEY_PASSWORD_RESET_SENDS_PER_EMAIL`     | 同一个邮箱在一个发码窗口里最多发几次（防止拿别人的邮箱刷信） | `3`    |
| `FEY_PASSWORD_RESET_SEND_WINDOW_MINUTES` | 发码窗口的分钟数                                             | `60`   |

填验证码和邮箱登录、恢复码等共用按 IP 的试码额度（`FEY_CODE_ATTEMPTS_PER_WINDOW`，默认 10 分钟 30 次）。按 IP 限次数要先照第 6 节设好 `FEY_TRUST_PROXY`，不然所有人都算成代理的地址。

**行为**：

- 邮箱没注册时，发码的返回和注册过的一模一样（只是不发信），填码时也报同一句“验证码不对或已过期”，看不出谁注册过。没绑定邮箱的老账号只能用恢复码找回。
- 信在后台发，接口不等发完。发不出去时用户只是收不到信，后端日志记一条“重置密码的验证码邮件没发出去”，只带错误类别和 SMTP 应答码（比如 `EAUTH` 是账号或授权码不对，`EENVELOPE`/550 是收件人被拒，`ETIMEDOUT`、`ECONNECTION` 是连不上），不带验证码、收件人和授权码。
- 库里只存验证码的加盐哈希（`password_reset_codes` 表，启动时自动迁移建好），过期的码下次发码时顺手清掉。
- 重置成功后这个账号原来所有设备都退出登录，当前设备用新密码登上，和用恢复码找回一样；恢复码不变。

**配好后试一次**：用一个绑定了邮箱的测试账号，在登录页走一遍“用邮箱验证码重置密码”，确认收到信、能用新密码登录、别的设备被退出。收不到信先看垃圾箱，再看后端日志里有没有上面那条错误；`EAUTH` 先核对发信地址和 SMTP 密码，进垃圾箱多半是 SPF、DKIM 没验证通过（回阿里云控制台看发信域名的验证状态）。

## 11. 升级和回滚

```sh
# 先备份（第 9 节），再解开新版本
sudo tar -xzf friends-eye-0.4.4-linux-x64.tar.gz -C /opt/friends-eye/releases
sudo mv /opt/friends-eye/releases/friends-eye-0.4.4 /opt/friends-eye/releases/0.4.4
sudo ln -sfn /opt/friends-eye/releases/0.4.4 /opt/friends-eye/current
sudo systemctl restart friends-eye
curl -s http://127.0.0.1:3000/api/health
```

回滚：把 `current` 指回旧目录，并按第 9 节用升级前的备份恢复数据库（新版本可能已经执行了新的迁移）。

### 11.1 从 0.3.0 升到 0.3.1

**数据库**：启动时自动执行两条新迁移，不用手动做什么：

- `0011_group_rename_notice`：消息表加一列，用来记“某某把群名改成了……”这类提示（FEY-C-88）。
- `0012_photo_batches`：新建照片图片表，一条照片可以带最多 9 张图（FEY-C-87）。已有的单张照片不动，读出来是“一批一张”。

只加表、加列，不改也不删旧数据。迁移只往前走：执行过之后要回到 0.3.0，必须用升级前的备份恢复数据库（第 9 节），不能只换回旧程序（升级后发的多张照片旧程序认不出）。所以**升级前一定先备份**。

**环境变量**：原来的环境变量文件原样保留，包括测试阶段的 `FEY_GROUP_CODE_REQUIRED=false`。新加的配置项：

| 配置项                        | 要不要动                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FEY_SUPER_REACTIONS_LIMITED` | 不用加。默认 `false`，超级回应不限次数、手机端显示“∞”；升级后原来的每天 5 次限制就不再生效。要继续限次数，加一行 `FEY_SUPER_REACTIONS_LIMITED=true`（见第 10 节） |
| 照片缓存（FEY-C-91）          | 没有新的环境变量。照片接口改成允许手机自己缓存一年（`private`），反向代理照第 6 节原样转发即可；不要另配成缓存 `/api`（见第 7.1 节）                              |

**升级后检查**：`/api/health` 返回 `{"status":"ok"}`；手机端 关于我 › 设置 › 关于 里版本是 0.3.1；原来的账号不用重新登录，群、消息、照片和表情回应都在。

### 11.2 从 0.3.1 升到 0.4.0

0.4.0 加了群活动「这关怎么过？」：群聊里开一局、AI 裁判（默认不开）、答案上的表情回应和引用、题库和 AI 动态出题（默认不开）。

**升级前先备份**：照第 9 节备份数据库和照片目录。这次带五条新迁移，回滚只能靠这份备份。

**数据库**：启动时自动执行五条新迁移，不用手动做什么：

- `0013_group_games`：新建对局、座位、轮次、答案、战报和对局事件表（FEY-C-100）。
- `0014_ai_model_calls`：新建大模型调用记账表，每次调用记一行（用途、对局和轮次、模型、结果、token、费用），用来按局算费用和控制每月上限。不记答案、结局和成员（FEY-C-104）。
- `0015_scenario_bank`：新建题库表、出题批次表、拒收记录表和题目举报表，记账表加一列批次（FEY-C-106）。
- `0016_game_reveal_script`：轮次表加舞台和演绎时间表两列，答案表加剧本一列（FEY-C-108）。
- `0017_game_answer_social`：新建答案表情回应表和答案举报表；答案表加隐藏两列，战报表加本局笑点两列，消息表加一列引用的答案（FEY-C-105）。

只加表、加列，0.3.1 的账号、群、消息、照片和回应都不动。

**题库**：第一次启动时把人写的 100 道题导入题库（日志里没有单独的一行，几秒内完成），之后每次启动只补新的、不重复导入。对局从这 100 道题里抽。

**环境变量**：原来的环境变量文件原样保留，包括测试阶段的 `FEY_GROUP_CODE_REQUIRED=false`。什么都不加时，「这关怎么过？」用占位结局（不调模型、不花钱），也不出新题。新加的配置项：

| 配置项                      | 要不要动                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `FEY_GAME_JUDGE`            | 接 AI 裁判时加一行 `FEY_GAME_JUDGE=deepseek`；不加就是占位结局                                                                       |
| `FEY_DEEPSEEK_API_KEY_FILE` | 接 AI 裁判或打开出题时加一行，指向钥匙文件，比如测试服上的 `/etc/friends-eye/secrets/deepseek-api-key`（`root:friends-eye`、`0440`） |
| `FEY_SCENARIO_GENERATION`   | 打开 AI 动态出题时加一行 `FEY_SCENARIO_GENERATION=deepseek`；不加就不出新题                                                          |
| `FEY_DEEPSEEK_MODEL`        | 一般不用加。默认 `deepseek-flash`（所有者选的 DeepSeek Flash 4.1）；只能用登记了价格的模型（`deepseek-flash`、`deepseek-v4-pro`）    |
| `FEY_AI_MONTHLY_BUDGET_CNY` | 一般不用加。默认每月 100 元（Q-99），AI 裁判和出题合用，到上限不再调模型                                                             |

其余可调的（出题间隔和道数、举报几次下架、单次超时等）见第 10 节和仓库 `README.md` 的环境变量表，一般不用改。

**接 AI 裁判（FEY-C-104）**：照第 10 节放好钥匙文件，在环境变量文件里加 `FEY_GAME_JUDGE=deepseek` 和 `FEY_DEEPSEEK_API_KEY_FILE=…` 两行，`sudo systemctl restart friends-eye`。启动日志“friends-eye 后端启动”那一行里 `gameJudge` 是 `deepseek:deepseek-flash`、`modelMonthlyBudgetCny` 是 100。开一局交卷，揭晓里的结局不再是“（占位结局，AI 裁判接入后换成真实结局）”；`node dist/src/cli/admin-main.js games usage` 能看到这一局的调用次数和费用。

**打开 AI 动态出题（FEY-C-106）**：钥匙和 AI 裁判共用一把，所以先照上一段配好 `FEY_DEEPSEEK_API_KEY_FILE`，再加一行 `FEY_SCENARIO_GENERATION=deepseek` 并重启（设了出题却没设钥匙，后端拒绝启动）。同一行启动日志里 `scenarioGeneration` 是 `deepseek:deepseek-flash 每 24 小时 5 道`（没打开时是 `off`）。第一次打开时启动后马上出第一批，之后每 24 小时一批；`node dist/src/cli/admin-main.js scenarios batches` 看每批通过几道、花了多少。

**升级后检查**：

- `/api/health` 返回 `{"status":"ok"}`；启动日志里 `version` 是 `0.4.0`，`gameJudge`、`scenarioGeneration` 和上面配的一致（没配钥匙时是 `placeholder`、`off`）。
- 手机端 关于我 › 设置 › 关于 里版本是 0.4.0；原来的账号不用重新登录，群、消息、照片和表情回应都在。
- `node dist/src/cli/admin-main.js scenarios batches` 标准错误的最后几行写着“题库：人写在架 100 道”。
- 群聊输入栏的“＋”里能开「这关怎么过？」。

**回滚到 0.3.1**：

```sh
sudo systemctl stop friends-eye
sudo ln -sfn /opt/friends-eye/releases/0.3.1 /opt/friends-eye/current
# 再照第 9 节“恢复”，用升级前的备份恢复数据库和照片目录
sudo systemctl start friends-eye
```

不能只换回旧程序：迁移只往前走，升级后的库里多了新表和新列。用备份恢复后，升级后发的消息、照片和开过的局都会丢掉。回滚后环境变量文件里新加的 `FEY_GAME_JUDGE`、`FEY_SCENARIO_GENERATION` 等行 0.3.1 不认，留着也不影响。

### 11.3 从 0.4.0 升到 0.4.1

0.4.1 只修「这关怎么过？」的几处问题，没有新功能（见 `CHANGELOG.md`）。

**数据库**：没有新迁移，升级后仍是 0000–0017 共 18 条，库里的东西一样不改。人写的 100 道题没有改动，启动时不会重新导入或更新。

**环境变量**：不用改，也没有新配置项。原来的文件原样保留，AI 裁判和动态出题开着就还开着，没开就还关着。

**步骤**：

1. 照第 9 节备份数据库和照片目录（这次没有迁移，备份只防万一）。
2. 照第 11 节开头的命令解开 0.4.1、把 `current` 指过去、`sudo systemctl restart friends-eye`。
3. 重启时正在进行的对局不会丢：后端起来后从库里接着往下走。重启那几秒里到了截止时间的那一步，起来后马上补上。

**升级后检查**：

- `/api/health` 返回 `{"status":"ok"}`；启动日志“friends-eye 后端启动”那一行里 `version` 是 `0.4.1`，`gameJudge`、`scenarioGeneration` 和升级前一样（没配钥匙时是 `placeholder`、`off`）。
- 启动日志里没有“人写题库有 … 道题和题库里已有的题重名”这条告警。真有的话后端照常运行，只是那几道题没导入；改人写题库的题名再重启即可。
- 手机端 关于我 › 设置 › 关于 里版本是 0.4.1；原来的账号不用重新登录，群、消息、照片、表情回应、开过的局和题库都在。

**回滚到 0.4.0**：没有新迁移，0.4.0 能直接读 0.4.1 用过的库，只换回程序就行，升级后发的消息和开过的局都留着：

```sh
sudo ln -sfn /opt/friends-eye/releases/0.4.0 /opt/friends-eye/current
sudo systemctl restart friends-eye
```

只有库本身出了问题，才照第 9 节“恢复”用升级前的备份恢复数据库和照片目录，这时升级后的数据会丢掉。

**还在 0.3.1 的机器**：直接装 0.4.1，按第 11.2 节做（迁移、题库、配置项都一样，把文中的 0.4.0 换成 0.4.1），不用先装 0.4.0。回滚到 0.3.1 同第 11.2 节，必须用备份恢复。

### 11.4 从 0.4.1 升到 0.4.2

0.4.2 只加了一条运营命令：按邮箱给账号重新生成恢复码（第 10 节“帮忘了密码和恢复码的用户登回”，FEY-C-119）。手机端和「这关怎么过？」都没有变化（见 `CHANGELOG.md`）。

**数据库**：没有新迁移，升级后仍是 0000–0017 共 18 条，库里的东西一样不改。新命令用的是账号表里原有的恢复码两列（恢复码的哈希和生成时间），不加表也不加列。人写的 100 道题没有改动，启动时不会重新导入或更新。

**环境变量**：不用改，也没有新配置项。原来的文件原样保留，AI 裁判和动态出题开着就还开着，没开就还关着。

**步骤**：

1. 照第 9 节备份数据库和照片目录（这次没有迁移，备份只防万一）。
2. 照第 11 节开头的命令解开 0.4.2、把 `current` 指过去、`sudo systemctl restart friends-eye`。
3. 重启时正在进行的对局不会丢：后端起来后从库里接着往下走。

**升级后检查**：

- `/api/health` 返回 `{"status":"ok"}`；启动日志“friends-eye 后端启动”那一行里 `version` 是 `0.4.2`，`gameJudge`、`scenarioGeneration` 和升级前一样（没配钥匙时是 `placeholder`、`off`）。
- 启动日志里没有“人写题库有 … 道题和题库里已有的题重名”这条告警。
- 新命令在：照第 10 节的前缀执行 `node dist/src/cli/admin-main.js account recovery-code`（不带邮箱），应报“要用 --email 指定账号的邮箱”并列出用法，退出码 2，不改数据。不要为了试命令对真实账号执行，执行一次就会作废那个账号原来的恢复码。
- 手机端 关于我 › 设置 › 关于 里版本是 0.4.2；原来的账号不用重新登录，群、消息、照片、表情回应、开过的局和题库都在。

**回滚到 0.4.1**：没有新迁移，0.4.1 能直接读 0.4.2 用过的库，只换回程序就行，升级后发的消息和开过的局都留着：

```sh
sudo ln -sfn /opt/friends-eye/releases/0.4.1 /opt/friends-eye/current
sudo systemctl restart friends-eye
```

用新命令重新生成过的恢复码，回滚后照样能用（库里存的是同一列里的哈希）；只是 0.4.1 里没有这条命令，要再生成就得升回 0.4.2。只有库本身出了问题，才照第 9 节“恢复”用升级前的备份恢复数据库和照片目录，这时升级后的数据会丢掉，备份之后重新生成的恢复码也会回到旧码。

**还在 0.4.0 的机器**：直接装 0.4.2，按第 11.3 节做（没有迁移，把文中的 0.4.1 换成 0.4.2），不用先装 0.4.1；回滚到 0.4.0 同样只换回程序。**还在 0.3.1 的机器**：直接装 0.4.2，按第 11.2 节做（迁移、题库、配置项都一样，把文中的 0.4.0 换成 0.4.2）；回滚到 0.3.1 同第 11.2 节，必须用备份恢复。

### 11.5 从 0.4.2 升到 0.4.3

0.4.3 加了用邮箱验证码重置密码（FEY-C-121 后端、FEY-C-122 登录页）。这个功能要配好发信（第 10.1 节）才打开；不配时用的人看不到变化（见 `CHANGELOG.md`）。「这关怎么过？」和其它功能都没有变化。

**升级前先备份**：照第 9 节备份数据库和照片目录。这次有一条新迁移，库坏了要靠这份备份。

**数据库**：启动时自动执行一条新迁移，不用手动做什么：

- `0018_password_reset_codes`：新建重置密码验证码表 `password_reset_codes`（每行一个验证码：所属账号、加盐的哈希、填错几次、什么时候过期、什么时候用掉）和两个索引（FEY-C-121）。

只加一张表，原有的表一张不改，账号、群、消息、照片、对局和题库都不动；升级后是 0000–0018 共 19 条。人写的 100 道题没有改动，启动时不会重新导入或更新。迁移出错时后端起不来、日志里写明原因，能起来就说明迁移已经执行好了。

**环境变量**：原来的文件原样保留，AI 裁判和动态出题开着就还开着，没开就还关着。**什么都不加时邮箱重置关着**：登录页不显示入口，只有原来的“忘记密码？用恢复码找回”。新加的配置项是 `FEY_SMTP_*`（发信）和 `FEY_PASSWORD_RESET_*`（验证码有效期、次数，一般不用动），都在第 10.1 节。可以先只升级、不配发信；等发信账号准备好（第 10.1.1 节），再照第 10.1.2 节加配置、重启，不用再换程序。

**步骤**：

1. 照第 9 节备份数据库和照片目录。
2. 照第 11 节开头的命令解开 0.4.3、把 `current` 指过去、`sudo systemctl restart friends-eye`。
3. 重启时正在进行的对局不会丢：后端起来后从库里接着往下走。

**升级后检查**（还没配发信时）：

- `/api/health` 返回 `{"status":"ok"}`；启动日志“friends-eye 后端启动”那一行里 `version` 是 `0.4.3`，`smtp` 是 `off`，`gameJudge`、`scenarioGeneration` 和升级前一样（没配钥匙时是 `placeholder`、`off`）。
- 启动日志里没有“人写题库有 … 道题和题库里已有的题重名”这条告警，也没有错误。
- `curl -s http://127.0.0.1:3000/api/auth/password-reset` 返回 `{"emailCode":false}`（功能关着）。
- 手机端登录页只有“忘记密码？用恢复码找回”；关于我 › 设置 › 关于 里版本是 0.4.3；原来的账号不用重新登录，群、消息、照片、表情回应、开过的局和题库都在。
- 运营命令照旧：照第 10 节的前缀执行 `node dist/src/cli/admin-main.js account recovery-code`（不带邮箱），应报用法、退出码 2，不改数据。

**配好发信后再检查**：启动日志里 `smtp` 是配的服务器、端口和加密方式（比如 `smtpdm.aliyun.com:465 tls`），日志里不出现账号和授权码；上面那条 `curl` 返回 `{"emailCode":true}`；登录页点“忘记密码？”弹出“用邮箱验证码重置”和“用恢复码找回”两项。再照第 10.1 节“配好后试一次”用测试账号走一遍。

**回滚到 0.4.2**：只换回程序就行，不用恢复备份。0.4.2 启动时看到库里已执行的迁移比它自己带的都新，就一条也不执行、也不报错；多出来的 `password_reset_codes` 表它不认、也不碰。升级后发的消息、开过的局、用邮箱验证码设的新密码都留着：

```sh
sudo ln -sfn /opt/friends-eye/releases/0.4.2 /opt/friends-eye/current
sudo systemctl restart friends-eye
```

环境变量文件里新加的 `FEY_SMTP_*`、`FEY_PASSWORD_RESET_*` 几行 0.4.2 不认，留着也不影响，授权码文件也可以留着。回滚后登录页回到只有恢复码找回，收不到信或忘了恢复码的人照第 10 节用 `account recovery-code` 兜底。以后再升回 0.4.3 时 0018 已经执行过，不会重复执行；回滚前发出、还没过期的验证码升回后仍能用一次。只有库本身出了问题，才照第 9 节“恢复”用升级前的备份恢复数据库和照片目录，这时升级后的数据会丢掉。

**还在 0.4.1 或 0.4.0 的机器**：直接装 0.4.3，按本节做（迁移一样只有 0018 这一条，把文中的 0.4.2 换成原来的版本），不用先装 0.4.2；回滚同样只换回原来的程序。**还在 0.3.1 的机器**：直接装 0.4.3，先照第 11.2 节准备（0013–0017 五条迁移、题库、配置项），启动时连同 0018 共六条迁移一起执行；回滚到 0.3.1 同第 11.2 节，必须用备份恢复。

### 11.6 从 0.4.3 升到 0.4.4

0.4.4 的后端和手机端网页和 0.4.3 一样，只改了版本号。这一版是为了出 0.4.1 之后的第一个安卓安装包（另见安卓包所在的卡），把 0.4.2、0.4.3 的改动带进安卓包：邮箱验证码重置密码（FEY-C-121、C-122）、运营命令补发恢复码（FEY-C-119）、安卓包固定签名钥匙（FEY-C-117）。见 `CHANGELOG.md`。

**数据库**：没有新迁移，升级后仍是 0000–0018 共 19 条，库里的东西一样不改。人写的 100 道题没有改动，启动时不会重新导入或更新。

**环境变量**：不用改，也没有新配置项。原来的文件原样保留：发信（`FEY_SMTP_*`）配了就还开着邮箱重置，没配就还关着；AI 裁判和动态出题开着就还开着，没开就还关着。

**步骤**：

1. 照第 9 节备份数据库和照片目录（这次没有迁移，备份只防万一）。
2. 照第 11 节开头的命令解开 0.4.4、把 `current` 指过去、`sudo systemctl restart friends-eye`。
3. 重启时正在进行的对局不会丢：后端起来后从库里接着往下走。

**升级后检查**：

- `/api/health` 返回 `{"status":"ok"}`；启动日志“friends-eye 后端启动”那一行里 `version` 是 `0.4.4`，`smtp`、`gameJudge`、`scenarioGeneration` 和升级前一样（没配发信时 `smtp` 是 `off`；配了是服务器、端口和加密方式，比如 `smtpdm.aliyun.com:465 tls`；没配钥匙时是 `placeholder`、`off`）。
- 启动日志里没有“人写题库有 … 道题和题库里已有的题重名”这条告警，也没有错误。
- `curl -s http://127.0.0.1:3000/api/auth/password-reset` 和升级前一样：配了发信是 `{"emailCode":true}`，没配是 `{"emailCode":false}`。
- 手机端 关于我 › 设置 › 关于 里版本是 0.4.4；原来的账号不用重新登录，群、消息、照片、表情回应、开过的局和题库都在。配了发信的，登录页点“忘记密码？”仍有“用邮箱验证码重置”和“用恢复码找回”两项。
- 运营命令照旧：照第 10 节的前缀执行 `node dist/src/cli/admin-main.js account recovery-code`（不带邮箱），应报用法、退出码 2，不改数据。

**回滚到 0.4.3**：没有新迁移，0.4.3 能直接读 0.4.4 用过的库，只换回程序就行，升级后发的消息、开过的局、用邮箱验证码设的新密码都留着；环境变量不用动：

```sh
sudo ln -sfn /opt/friends-eye/releases/0.4.3 /opt/friends-eye/current
sudo systemctl restart friends-eye
```

升级前发出、还没过期的验证码，升级后和回滚后都还能用一次（同一张表）。只有库本身出了问题，才照第 9 节“恢复”用升级前的备份恢复数据库和照片目录，这时升级后的数据会丢掉。

**还在 0.4.2、0.4.1 或 0.4.0 的机器**：直接装 0.4.4，按第 11.5 节做（迁移只有 0018 这一条，把文中的 0.4.3 换成 0.4.4），不用先装 0.4.3；回滚同第 11.5 节，只换回原来的程序。**还在 0.3.1 的机器**：直接装 0.4.4，先照第 11.2 节准备，启动时 0013–0018 共六条迁移一起执行；回滚到 0.3.1 同第 11.2 节，必须用备份恢复。

## 12. 排查

| 现象                                        | 看哪里                                                                                                           |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 起不来                                      | `journalctl -u friends-eye`：环境变量写错、Node 版本不对（原生模块报 `NODE_MODULE_VERSION`）、数据目录没有写权限 |
| `/api/health` 返回 503 `{"status":"error"}` | 数据库打不开：检查 `DATABASE_PATH` 和权限                                                                        |
| 页面打得开但登不上                          | 是不是用 http 打开的；代理有没有把 `Set-Cookie` 原样转回                                                         |
| 大家频繁看到“尝试太频繁”                    | `FEY_TRUST_PROXY` 没设或写错（第 6 节）                                                                          |
| 收不到重置密码的验证码                      | 垃圾箱；后端日志里的“重置密码的验证码邮件没发出去”和它的错误类别；`FEY_SMTP_*` 配置（第 10.1 节）                |
| 发照片失败（413）                           | 代理的请求体上限（`client_max_body_size` / `max_size`）比 `FEY_PHOTO_MAX_BYTES` 小                               |
| 设置页的版本号                              | 手机端 关于我 › 设置 › 关于 › 版本；后端启动日志里也有                                                           |
