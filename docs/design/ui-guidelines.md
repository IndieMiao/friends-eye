# 手机端界面规范（浅色 · 鼠尾草 · 390 宽）

本文件是「朋友眼里的我」手机端的界面规范，后续所有界面卡按这里的“界面验收清单”自查和验收。由 FEY-C-6（界面框架卡）建立，FEY-C-70 按所有者在 FEY-C-69 选定的“方向一 · 鼠尾草”（Q-71）改为浅色。

> 实施状态：所有者在 FEY-C-70 验收时采纳本规范（Q-72），按 FEY-C-68 拆成四张实现卡。第 1 张（FEY-C-72）已换上第 2～5、8 节的全部设计变量、浏览器外壳和状态栏，主色的字改用 `accent-text`；第 2 张（FEY-C-73）已把第 6 节的导航栏、入口栏、输入栏、切换条、按钮、输入框、头像、标签和角标、列表行、底部面板、空状态、骨架和提示条换成新形状，群聊列表、拍照和发照片、关于我、设置、登录注册按效果图调整了布局。第 3 张（FEY-C-74）已把第 6.4～6.6、6.9 节的消息气泡（连续消息合并）、照片气泡、回应条和超级回应、暗号、照片墙卡片、长按卡片（白纱、贴着消息、上下翻转）、双击落下大表情换成新样子，删掉了过渡变量 `--opacity-dimmed`。第 4 张（FEY-C-76）已接上第 7、8 节的页面转场、底部面板跟手下滑、子页右滑返回、群聊列表 / 照片墙 / 关于我的下拉刷新和减少动态效果的统一做法。所有者在 FEY-C-86 选定消息组件第二版方案 B“相纸”（Q-85）后，FEY-C-93 已把聊天和照片墙里的照片换成照片相纸（第 6.13 节）、聊天照片改为最高 240 / 长图 160 宽从顶部显示、照片墙评论合进相纸底部一行、发照片改成右下角圆形相机按钮（第 6.5 节）。

## 1. 适用范围和原则

- 只有浅色主题。不做深色，不跟随系统切换，不提供主题开关。系统切到深色模式时页面仍是浅色。
- 以 390×844（iPhone 14 竖屏）为基准设计和验收；320 宽到 600 宽都要能用，宽于 600 时内容居中、最宽 600。
- 截图和验收只看浅色、390 宽。深色截图、1440 宽截图一律写“不适用（只做浅色手机端）”。
- 三条原则：
  1. **一个主色**：鼠尾草绿只用在“自己的”和“可以点的主操作”上（自己的气泡、主按钮、当前入口、选中、超级回应）。其余全是白和灰。照片和表情是颜色的主角。
  2. **用面分层，少用线**：白底 → 浅灰面（列表组、卡片、别人的气泡）→ 浮起的白面加阴影（面板、悬浮栏）。分隔线只在同一张卡片里用，0.5px。
  3. **大圆角、胶囊**：卡片、气泡、照片圆角 20；按钮、输入栏、入口栏、胶囊都是全圆角。

## 2. 设计变量放在哪里

| 文件                               | 内容                                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile/src/theme/tokens.css` | 全部设计变量：颜色、字号、行高、字重、间距、圆角、层次、尺寸、动效、安全区                                                 |
| `apps/mobile/src/theme/theme.ts`   | `THEME_BACKGROUND`（`#ffffff`）：index.html 的 `theme-color` 和 PWA manifest 只能写字面量，从这里取，必须等于 `--color-bg` |
| `apps/mobile/src/styles.css`       | 基础样式和共用组件样式，只引用变量                                                                                         |
| `apps/mobile/index.html`           | `apple-mobile-web-app-status-bar-style` 改为 `default`（状态栏深色字）                                                     |

规则（`apps/mobile/test/theme.test.ts` 会检查）：

- 颜色字面量（`#xxx`、`rgb()`、`hsl()` 等）只能出现在 `tokens.css` 和 `theme.ts`。阴影里的颜色也写在 `tokens.css` 的 `--shadow-*` 里。缺颜色时先在 `tokens.css` 加变量，再引用。
- 不写 `prefers-color-scheme`，`color-scheme` 固定为 `light`。
- 不新增 CSS 文件，不写内联样式（`style={...}`）。
- 安全区只通过 `--safe-top` / `--safe-bottom` / `--safe-left` / `--safe-right` 使用，不在别处直接写 `env()`。
- 动效时长和曲线只用 `--duration-*` / `--ease-*`；JS 里需要毫秒数的（手势判定、表情动效）集中在 `src/ui/gestures.ts`、`src/ui/press.ts`、`src/ui/fx.ts`，数值和本文第 8 节一致。

## 3. 配色

| 变量                      | 值                          | 用途                                                                                                                 |
| ------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `--color-bg`              | `#ffffff`                   | 页面底、浏览器外壳主题色（theme.ts 的 THEME_BACKGROUND 同步）                                                        |
| `--color-surface`         | `#f4f4f6`                   | 列表组、卡片、别人的气泡、回应胶囊、次按钮、切换条底                                                                 |
| `--color-surface-raised`  | `#ffffff`                   | 浮起来的白面：切换条当前段、长按卡片、底部面板、新照片提示；一定配阴影                                               |
| `--color-surface-pressed` | `#eeeef1`                   | 按下态（白底和浅灰底上都用它）                                                                                       |
| `--color-border`          | `#e7e7ea`                   | 细分隔线（0.5px）、悬浮栏和卡片的描边                                                                                |
| `--color-border-strong`   | `#8e8e98`                   | 表单输入框边框（对白底 3.24，满足非文字 ≥3）                                                                         |
| `--color-text`            | `#111114`                   | 正文、标题                                                                                                           |
| `--color-text-secondary`  | `#55555f`                   | 说明行、作者名、数值                                                                                                 |
| `--color-text-tertiary`   | `#6b6b75`                   | 时间、占位、未选中的入口、箭头图标                                                                                   |
| `--color-accent`          | `#3a7d5f`                   | 只做“面”和图形：自己的气泡、主按钮、长按细圈、超级回应描边、开关开                                                   |
| `--color-accent-text`     | `#336f54`                   | 主色的字和线条图标：当前入口、文字按钮、选中胶囊字、暗号字                                                           |
| `--color-accent-pressed`  | `#2f6a50`                   | 主按钮、自己的气泡按下                                                                                               |
| `--color-accent-soft`     | `#eff8f4`                   | 浅主色：自己点过的回应、暗号底、选中胶囊底（改为不透明）                                                             |
| `--color-on-accent`       | `#ffffff`                   | 主色面上的字                                                                                                         |
| `--color-bubble-mine`     | `#3a7d5f`                   | 自己的气泡（不透明，粒子从后面经过时看不到，FEY-C-26）                                                               |
| `--color-avatar-me`       | `#3a7d5f`                   | “我”的头像底（跟随主色，白字 4.91）；关于我页、名单里的自己                                                          |
| `--color-avatar-1`        | `#b3466f`                   | 成员头像底 · 莓粉（白字 5.22）                                                                                       |
| `--color-avatar-2`        | `#7a6050`                   | 成员头像底 · 可可棕（白字 5.81）                                                                                     |
| `--color-avatar-3`        | `#8f6418`                   | 成员头像底 · 姜黄（白字 5.24）                                                                                       |
| `--color-avatar-4`        | `#5c6e2c`                   | 成员头像底 · 橄榄绿（白字 5.64）                                                                                     |
| `--color-avatar-5`        | `#6b6a5e`                   | 成员头像底 · 石灰（白字 5.46）                                                                                       |
| `--color-danger`          | `#d1242f`                   | 举报、撤回、退群、移除、[草稿]、连不上                                                                               |
| `--color-danger-pressed`  | `#b01e28`                   | 红色确认按钮按下                                                                                                     |
| `--color-danger-soft`     | `#fdeced`                   | 出错提示条底                                                                                                         |
| `--color-danger-border`   | `#f2b8bc`                   | 出错提示条描边                                                                                                       |
| `--color-ok`              | `#336f54`                   | 正常状态（服务器“正常”）                                                                                             |
| `--color-privacy`         | `#9a520b`                   | 可见范围提示（谁能看到）                                                                                             |
| `--color-image-a`         | `#efeff2`                   | 照片占位斜纹（浅）                                                                                                   |
| `--color-image-b`         | `#e6e6ea`                   | 照片占位斜纹（深）                                                                                                   |
| `--color-overlay`         | `rgba(255, 255, 255, 0.86)` | 玻璃栏：导航栏、底部入口栏、输入栏（加 --blur-bar）                                                                  |
| `--color-scrim`           | `rgba(17, 17, 20, 0.32)`    | 底部面板弹出时压暗后面                                                                                               |
| `--color-veil`            | `rgba(255, 255, 255, 0.72)` | 长按消息时盖住其余内容的白纱（加 --blur-veil）                                                                       |
| `--color-progress-track`  | `rgba(255, 255, 255, 0.6)`  | 照片上传进度条的轨（进度用 `accent`）                                                                                |
| `--color-photo-tag`       | `rgba(17, 17, 20, 0.62)`    | 照片上“长图”标签底，白字（叠在纯白照片上最差 4.9，FEY-C-93）；一批照片的“N 张”“1/N”、选照片格子上 ✕ 的底（FEY-C-87） |
| `--color-super`           | `#3a7d5f`                   | 超级回应：细圈、回应角标底、贴纸“×次数”底、次数点（原金色改主色）                                                    |
| `--color-super-pink`      | `#ff6b9a`                   | 只给表情粒子用                                                                                                       |
| `--color-super-soft`      | `#ffffff`                   | 超级回应表情的细圈里面（白）                                                                                         |
| `--color-super-border`    | `#3a7d5f`                   | 超级回应表情外的细圈 1.5px                                                                                           |
| `--color-super-text`      | `#336f54`                   | 盖章字                                                                                                               |
| `--color-super-dim`       | `#6a9a84`                   | 今天的次数用完后的次数点：1.5px 空心圈（对白底 3.2；没用的点是 super 实心）                                          |
| `--color-codeword-soft`   | `#eff8f4`                   | 暗号底（原紫色改浅主色）                                                                                             |
| `--color-codeword-border` | `#c5dccf`                   | 暗号字幕描边                                                                                                         |
| `--color-codeword-text`   | `#336f54`                   | 暗号字、字幕字                                                                                                       |
| `--color-fx-sky`          | `#5cc8ff`                   | 表情粒子（只在气泡下面一层，不放文字）                                                                               |
| `--color-fx-orange`       | `#ff7a1a`                   | 表情粒子                                                                                                             |
| `--color-fx-red`          | `#ff3b5c`                   | 表情粒子                                                                                                             |
| `--color-fx-cream`        | `#f2c94c`                   | 表情粒子（浅黄在白底上看不见，加深）                                                                                 |
| `--color-fx-wood`         | `#d9a066`                   | 表情粒子                                                                                                             |
| `--color-fx-white`        | `#c9ccd3`                   | 表情粒子（白色在白底上看不见，改银灰）                                                                               |
| `--color-bg-preview`      | `#f9f6f1`                   | 可见范围预览整页底（暖纸色，和本人视图区分）                                                                         |
| `--color-overlay-preview` | `rgba(249, 246, 241, 0.86)` | 可见范围预览的导航栏                                                                                                 |

### 3.1 用色规则

- **`accent` 只做面和图形，不当字**：它在浅灰面上只有 4.47。主色的字和线条图标一律用 `accent-text`。
- 自己的气泡用 `bubble-mine`（等于主色），字用 `on-accent`；别人的气泡用 `surface`，字用 `text`。
- 超级回应原来是金色、暗号原来是紫色（FEY-C-16、FEY-C-26），浅色版统一改为主色：超级回应是“表情外一圈 1.5px 主色细圈 + 主色底白字的数字角标”（FEY-C-94 起不再加 ✦），暗号是“浅主色底 + 主色字”。表情粒子（`--color-fx-*`）只画在气泡下面一层，不放文字，不受“界面不用紫、蓝”的限制。
- 举报、撤回、退群这些危险操作用 `danger`，而且**一定和普通操作分开放**（长按卡片里举报单独一块，隔 8；确认面板里红色按钮在右）。主色和举报红色差 ΔE00 58.4，一眼能分开。
- 头像没有照片时用白色首字 + 底色：**“我”的头像跟随主色 `avatar-me`**（不再固定玫瑰色，FEY-C-69#259）；成员按成员编号对 5 取余，依次用 `avatar-1`～`avatar-5`（莓粉、可可棕、姜黄、橄榄绿、石灰）。五个成员色白字都 ≥ 4.5，不用紫、蓝，也避开和主色、举报红太近的颜色（和主色 ΔE00 ≥ 15，和举报红 ≥ 18）。
- 照片占位用 `image-a` / `image-b` 斜纹。

### 3.2 对比度（WCAG 2.x，半透明色按叠在 `--color-bg` 上计算）

| 字 \ 底          |    bg |  surface | surface-pressed | accent-soft | overlay（叠白） | bg-preview |
| ---------------- | ----: | -------: | --------------: | ----------: | --------------: | ---------: |
| text             | 18.85 |    17.16 |           16.28 |       17.42 |           18.85 |      17.49 |
| text-secondary   |  7.37 |     6.71 |            6.36 |        6.81 |            7.37 |       6.83 |
| text-tertiary    |  5.27 |      4.8 |            4.55 |        4.87 |            5.27 |       4.89 |
| accent-text      |  5.93 |      5.4 |            5.12 |        5.48 |            5.93 |        5.5 |
| accent（只做面） |  4.91 | **4.47** |        **4.24** |        4.53 |            4.91 |       4.55 |
| danger           |  5.24 |     4.77 |            4.53 |        4.85 |            5.24 |       4.86 |
| privacy          |  5.86 |     5.33 |            5.06 |        5.41 |            5.86 |       5.43 |

| 组合                                       |    对比度 |
| ------------------------------------------ | --------: |
| on-accent / accent（自己的气泡、主按钮）   |      4.91 |
| on-accent / accent-pressed                 |      6.37 |
| on-accent / danger（红色确认按钮、角标）   |      5.24 |
| accent-text / super-soft（盖章字）         |      5.93 |
| on-accent / super（回应角标、×次数）       |      4.91 |
| codeword-text / codeword-soft（暗号）      |      5.48 |
| text / danger-soft（出错条）               |     16.51 |
| danger / danger-soft                       |      4.59 |
| border-strong / bg（输入框边，非文字）     |      3.24 |
| accent / bg（细圈、开关、描边，非文字）    |      4.91 |
| accent / accent-soft（选中表情格的细圈）   |      4.53 |
| super-dim / bg（次数用完的空心点，非文字） |       3.2 |
| on-accent / avatar-me（“我”的头像首字）    |      4.91 |
| on-accent / avatar-1 莓粉                  |      5.22 |
| on-accent / avatar-2 可可棕                |      5.81 |
| on-accent / avatar-3 姜黄                  |      5.24 |
| on-accent / avatar-4 橄榄绿                |      5.64 |
| on-accent / avatar-5 石灰                  |      5.46 |
| on-accent / photo-tag（叠在白底上，最差）  |      5.32 |
| text-tertiary / bg（未选中入口图标）       |      5.27 |
| 主色 / 举报红（CIEDE2000 色差）            | ΔE00 58.4 |

- 所有文字颜色在 bg、surface、surface-pressed、accent-soft、overlay 上都 ≥ 4.5（AA 正文）。表里**加粗**的是 < 4.5，只有 `accent` 两格，所以 `accent` 不当字。
- 图标、输入框边、细圈、次数点这类非文字元素 ≥ 3（`super-dim` 空心点 3.2）。
- 禁用（`--opacity-disabled` 0.4）按 WCAG 不计入对比度要求。
- 新增颜色或改值后跑 `pnpm --filter @friends-eye/mobile exec vitest run test/theme.test.ts`，对比度测试不过不能交付。

### 3.3 群活动演绎舞台的布景色（FEY-C-101）

「这关怎么过？」的演绎舞台（方案 A 2D 纸片剧场，FEY-C-99 设计稿第 3 版）是一块 canvas，布景用 `--color-stage-*`：墙 `stage-wall`、地 `stage-floor`、踢脚 `stage-base`、木头 `stage-wood`、柜台 `stage-counter`、门 `stage-door` / `stage-door-frame` / `stage-door-dark`、道具纸片和标签纸 `stage-paper`、货架杂物 `stage-item-a/b/c`、门里透出的光 `stage-glow`、聚光灯外压暗 `stage-dim`、小人影子 `stage-shadow`、幕布褶子 `stage-fold`。这些颜色只画布景，不放正文文字；舞台上的字用 `text` / `text-secondary`，幕布用 `accent`，印章“脱身”用 `accent-text`、“被困”用 `text-secondary`；纸片小人的头就是头像（`avatar-me`、`avatar-1`～`5` 加白色首字）。canvas 从 CSS 读这些变量，代码里不写颜色字面量。

## 4. 字体和字号

| 变量                         | 值           | 用途                                               |
| ---------------------------- | ------------ | -------------------------------------------------- |
| `--font-family`              | `系统字体栈` | -apple-system, PingFang SC … Noto Color Emoji      |
| `--font-size-tab`            | `10px`       | 底部入口文字                                       |
| `--font-size-caption`        | `12px`       | 作者名、导航副标题、时间、照片墙卡头时间、贴纸次数 |
| `--font-size-footnote`       | `13px`       | 说明行、小标题右侧“全部 ›”、标签、空状态           |
| `--font-size-subhead`        | `14px`       | 照片墙卡头的名字                                   |
| `--font-size-body`           | `15px`       | 正文、气泡、列表标题、按钮                         |
| `--font-size-input`          | `16px`       | 输入框（iOS 小于 16 会放大页面）                   |
| `--font-size-title`          | `17px`       | 导航标题、区块小标题、面板标题                     |
| `--font-size-large`          | `24px`       | 主页名字                                           |
| `--font-size-display`        | `32px`       | 入口首页大标题（群聊、拍照、关于我）、登录页标题   |
| `--font-size-emoji`          | `28px`       | 全部表情面板里的表情                               |
| `--font-size-emoji-quick`    | `24px`       | 长按卡片第一行的表情                               |
| `--font-size-emoji-quick-on` | `30px`       | 长按卡片里按住（蓄力）的那一格放大到 30            |
| `--font-size-reaction`       | `26px`       | 回应条上的表情（FEY-C-94）                         |
| `--font-size-badge`          | `10px`       | 回应数字角标（只放数字，600 粗）                   |
| `--font-size-sticker`        | `44px`       | 聊天照片上的超级回应贴纸                           |
| `--font-size-sticker-wall`   | `52px`       | 照片墙照片上的超级回应贴纸                         |
| `--line-height-tight`        | `1.25`       | 标题、单行                                         |
| `--line-height-body`         | `1.45`       | 正文、气泡                                         |
| `--font-weight-regular`      | `400`        | 正文                                               |
| `--font-weight-medium`       | `500`        | 作者名、切换条未选段                               |
| `--font-weight-bold`         | `600`        | 导航标题、按钮、小标题、回应数字                   |
| `--font-weight-heavy`        | `700`        | 大标题、主页名字、角标数字                         |
| `--letter-spacing-display`   | `-0.02em`    | 32 和 24 号字收一点字距                            |

- 字体栈不变：`-apple-system, PingFang SC, Helvetica Neue, Noto Sans SC, Noto Sans CJK SC, sans-serif`，再接系统彩色 Emoji 字体。
- 层次靠字重拉开：大标题 32/700，名字 24/700，导航和区块标题 17/600，正文 15/400，说明 13，作者名和时间 12。
- 24 号以上收字距 `--letter-spacing-display`；数字（条数、人数）用等宽数字 `font-variant-numeric: tabular-nums`。

## 5. 间距、圆角和尺寸

间距只用 4 的倍数：`--space-1` 4、`--space-2` 8、`--space-3` 12、`--space-4` 16、`--space-5` 20、`--space-6` 24、`--space-8` 32。

| 位置           | 取值                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 页面左右内边距 | `--space-4`（16），且不小于左右安全区；入口首页大标题左边 20                                                                                                                                           |
| 页面里区块之间 | 小标题上方 22～28，小标题到内容 `--space-2`                                                                                                                                                            |
| 列表组         | 浅灰卡片，圆角 `--radius-l`；行内边距上下 `--space-2`、左右 `--space-4`，行内元素间 `--space-3`；最小行高 52                                                                                           |
| 卡片内边距     | 上下 14、左右 16；卡片之间 10                                                                                                                                                                          |
| 消息之间       | 14（`--message-gap`）；同一人连续几条之间 4（`--message-gap-follow`），只在第一条显示头像（自己的在右边，不显示名字）和名字；时间行打断连续（6.14）；上一条下面挂着回应条、评论入口或发送状态时仍隔 14 |
| 气泡内边距     | 上下 9、左右 14（`--bubble-padding-y` / `--bubble-padding-x`）                                                                                                                                         |
| 回应表情之间   | 6（`--chip-gap`）；换行时行距 12（`--reaction-row-gap`），表情扩出的点按区上下两行正好相接、不重叠                                                                                                     |
| 照片墙卡片之间 | 28（`--wall-gap`）                                                                                                                                                                                     |
| 按钮之间       | 10～12                                                                                                                                                                                                 |
| 空状态上下     | `--space-8`                                                                                                                                                                                            |

### 5.1 圆角

| 变量             | 值      | 用途                                         |
| ---------------- | ------- | -------------------------------------------- |
| `--radius-s`     | `8px`   | 切换条当前段、小标签、表情格按下底           |
| `--radius-m`     | `12px`  | 切换条底、表单输入框、照片占位里的小块       |
| `--radius-l`     | `20px`  | 气泡、照片、卡片、列表组、长按卡片、照片相纸 |
| `--radius-photo` | `14px`  | 相纸里的照片（相纸圆角 20 − 内边距 6）       |
| `--radius-xl`    | `28px`  | 底部面板顶角                                 |
| `--radius-full`  | `999px` | 按钮、输入栏、入口栏、胶囊、头像             |

### 5.2 层次（面和阴影）

| 变量                                                    | 值                                                                    | 用途                                                                  |
| ------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `--shadow-1`                                            | `0 1px 2px rgba(17, 17, 20, 0.06), 0 1px 6px rgba(17, 17, 20, 0.05)`  | 贴着底面的小浮起：切换条当前段                                        |
| `--shadow-2`                                            | `0 0 0 0.5px var(--color-border), 0 6px 20px rgba(17, 17, 20, 0.07)`  | 悬浮栏：输入栏、底部入口栏、新照片提示、出错条                        |
| `--shadow-3`                                            | `0 0 0 0.5px var(--color-border), 0 12px 36px rgba(17, 17, 20, 0.13)` | 弹出层：长按卡片、底部面板、菜单                                      |
| `--shadow-lift`                                         | `0 12px 32px rgba(17, 17, 20, 0.14)`                                  | 长按时浮起的那条消息                                                  |
| `--shadow-paper`                                        | `0 0 0 0.5px var(--color-border), 0 4px 16px rgba(17, 17, 20, 0.07)`  | 照片相纸：0.5 描边 + 轻阴影（第 6.13 节）；一批照片后面叠着的相纸同样 |
| `--shadow-sticker`                                      | `drop-shadow(0 2px 4px rgba(17, 17, 20, 0.22))`                       | 超级回应贴纸投影（filter，第 6.13 节）                                |
| `--z-bar / --z-veil / --z-lift / --z-sheet / --z-toast` | `40 / 60 / 70 / 80 / 90`                                              | 叠放顺序：栏 < 白纱 < 浮起的消息 < 面板 < 提示                        |

| 层       | 用什么                                                     | 例子                                             |
| -------- | ---------------------------------------------------------- | ------------------------------------------------ |
| 0 · 底   | `bg` 白                                                    | 页面                                             |
| 1 · 面   | `surface` 浅灰，无阴影                                     | 列表组、卡片、别人的气泡、输入框（聊天）、次按钮 |
| 2 · 悬浮 | `overlay` 玻璃白 + `--blur-bar` + `--shadow-2`             | 导航栏（滚动后）、底部入口栏、输入栏、新照片提示 |
| 3 · 弹出 | `surface-raised` 白 + `--shadow-3`，后面 `scrim` 或 `veil` | 底部面板、长按卡片、菜单                         |

### 5.3 尺寸

| 变量                            | 值                                                | 用途                                                                                   |
| ------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `--navbar-height`               | `52px`                                            | 导航栏内容高（另加顶部安全区）                                                         |
| `--navbar-large-height`         | `56px`                                            | 入口首页大标题行高                                                                     |
| `--navbar-toolbar-height`       | `48px`                                            | 切换条 36 + 上 2 + 下 10                                                               |
| `--segmented-height`            | `36px`                                            | “聊天 / 照片墙”切换条高（内边距 3）                                                    |
| `--tabbar-height`               | `60px`                                            | 悬浮入口栏胶囊高                                                                       |
| `--bar-inset`                   | `24px`                                            | 入口栏左右离屏边                                                                       |
| `--composer-height`             | `52px`                                            | 悬浮输入栏胶囊高，左右离屏边 12                                                        |
| `--float-gap`                   | `12px`                                            | 悬浮栏离底的最小距离；有底部横条时取 max(12, 安全区 − 6)                               |
| `--tap-min`                     | `44px`                                            | 最小可点区                                                                             |
| `--icon-size`                   | `24px`                                            | 导航、入口栏图标                                                                       |
| `--icon-size-s`                 | `20px`                                            | 列表行、长按卡片、按钮里的图标                                                         |
| `--icon-size-l`                 | `48px`                                            | 空状态图标                                                                             |
| `--avatar-size`                 | `44px`                                            | 群聊列表头像                                                                           |
| `--avatar-size-s`               | `32px`                                            | 消息头像                                                                               |
| `--avatar-size-xs`              | `20px`                                            | 署名行、导航栏成员叠放（24）                                                           |
| `--avatar-size-l`               | `64px`                                            | 主页头像                                                                               |
| `--avatar-size-card`            | `28px`                                            | 照片墙卡头头像（`Avatar size="card"`）                                                 |
| `--badge-size`                  | `20px`                                            | 角标高和最小宽                                                                         |
| `--chip-height`                 | `28px`                                            | 标签高（点按区由 tap-target 补到 44）                                                  |
| `--fx-pill-height`              | `28px`                                            | 蓄力时的次数气泡、暗号字幕高                                                           |
| `--quick-key-height`            | `44px`                                            | 长按卡片表情格 44×44                                                                   |
| `--quick-more-size`             | `36px`                                            | 长按卡片最后一格“＋”的浅灰圆                                                           |
| `--reaction-size`               | `32px`                                            | 回应条上每个表情和末尾“添加”的方框 32×32，无底（FEY-C-94）                             |
| `--chip-gap`                    | `6px`                                             | 回应表情之间                                                                           |
| `--reaction-row-gap`            | `12px`                                            | 回应表情换行行距                                                                       |
| `--reaction-badge-size`         | `16px`                                            | 回应数字角标高和最小宽                                                                 |
| `--reaction-badge-offset`       | `-5px`                                            | 角标压出表情方框右下的距离                                                             |
| `--reaction-add-icon`           | `22px`                                            | 回应条末尾“添加”的虚线笑脸                                                             |
| `--reaction-inset`              | `3px`                                             | 相纸里回应条左右缩进（表情框里本身留了 3，表情和配文对齐）                             |
| `--reaction-chat-width`         | `254px`                                           | 聊天里文字消息下的回应条最宽（和相纸里一样，一行 6 个）                                |
| `--super-border-width`          | `1.5px`                                           | 超级回应表情外的主色细圈                                                               |
| `--sticker-outline`             | `1.5px`                                           | 照片上贴纸的白边（四向描边）和“×次数”的外圈                                            |
| `--sticker-tilt-1`              | `8deg`                                            | 照片上第一张贴纸转的角度                                                               |
| `--sticker-tilt-2`              | `-10deg`                                          | 第二张                                                                                 |
| `--sticker-tilt-3`              | `4deg`                                            | 第三张                                                                                 |
| `--progress-height`             | `4px`                                             | 照片上传进度条高                                                                       |
| `--sheet-row-height`            | `48px`                                            | 长按卡片、菜单面板的操作行                                                             |
| `--hairline`                    | `0.5px`                                           | 分隔线、栏描边                                                                         |
| `--border-width`                | `1px`                                             | 输入框边框                                                                             |
| `--focus-ring-width`            | `2px`                                             | 键盘焦点环（主色，离元素 2px）                                                         |
| `--blur-bar`                    | `18px`                                            | 玻璃栏模糊                                                                             |
| `--blur-veil`                   | `10px`                                            | 长按白纱模糊                                                                           |
| `--opacity-disabled`            | `0.4`                                             | 禁用                                                                                   |
| `--opacity-sending`             | `0.6`                                             | 发送中的气泡                                                                           |
| `--press-scale`                 | `0.97`                                            | 按住消息、卡片、按钮缩一下                                                             |
| `--press-scale-chip`            | `0.94`                                            | 按住回应表情、标签缩一下                                                               |
| `--pop-from-scale`              | `0.96`                                            | 长按卡片从消息处放出：0.96 → 1                                                         |
| `--content-max-width`           | `600px`                                           | 内容最宽，宽于 600 时居中                                                              |
| `--photo-aspect`                | `4 / 3`                                           | 照片占位比例                                                                           |
| `--viewfinder-aspect`           | `3 / 4`                                           | 拍照取景框比例                                                                         |
| `--photo-max-height`            | `480px`                                           | 照片墙照片最高（讨论页不限高，完整显示原图）                                           |
| `--photo-card-width`            | `272px`                                           | 聊天里照片相纸最宽（照片区宽 260 = 272 − 2 × 6，第 6.13 节）                           |
| `--paper-padding`               | `6px`                                             | 相纸内边距；配文、回应条、评论行再往里缩 6                                             |
| `--photo-chat-max-height`       | `240px`                                           | 聊天照片最高                                                                           |
| `--photo-chat-min-height`       | `96px`                                            | 聊天照片最矮（全景），左右居中裁                                                       |
| `--photo-chat-long-width`       | `160px`                                           | 长图（高宽比 > 1.5）宽，160 × 240 从顶部显示；以上四项和 theme.ts 的 `CHAT_PHOTO` 同步 |
| `--photo-stack-offset`          | `6px`                                             | 聊天里一批照片：上下留出后面相纸转出去的边（FEY-C-87）                                 |
| `--photo-stack-turn-1 / 2`      | `-4deg / 3deg`                                    | 聊天里一批照片：后面两张相纸各转多少                                                   |
| `--photo-batch-peek`            | `40px`                                            | 照片墙、讨论页里一批照片：右边露出下一张多宽                                           |
| `--fab-size / -compact`         | `56px / 44px`                                     | 照片墙右下角发照片圆钮，往下滚时缩成 44                                                |
| `--fab-icon-size`               | `26px`                                            | 发照片圆钮里的线条相机                                                                 |
| `--fab-right / --fab-bottom`    | `20px / 34px`                                     | 发照片圆钮离右、离底（不小于右安全区、`--float-bottom`）                               |
| `--fab-clearance`               | `22px`                                            | 照片墙列表底部留白 = 圆钮 56 + 离底 34 + 22 = 112                                      |
| `--sheet-max-height`            | `80dvh`                                           | 底部面板最高                                                                           |
| `--sheet-tall-height`           | `84dvh`                                           | 全部表情面板初始高                                                                     |
| `--sheet-full-height`           | `calc(100dvh - var(--safe-top) - var(--space-4))` | 全部表情面板搜索或上拖时的高                                                           |
| `--fx-big-size`                 | `64px`                                            | 表情动效大表情的格子（FEY-C-26）                                                       |
| `--fx-big-font-size`            | `52px`                                            | 表情动效大表情字号                                                                     |
| `--fx-ring-width`               | `3px`                                             | 超级回应蓄力细圈粗细                                                                   |
| `--fx-dot-size`                 | `6px`                                             | 超级回应次数点                                                                         |
| `--quota-slot-width`            | `72px`                                            | 表情面板次数行右侧留的空位宽（FEY-C-16）                                               |
| `--quota-slot-height`           | `28px`                                            | 次数空位高                                                                             |
| `--field-height`                | `50px`                                            | 表单输入框高                                                                           |
| `--round-button-size`           | `40px`                                            | 输入栏里的相机圆钮、发送键；搜索框高                                                   |
| `--tab-item-width / height`     | `80px / 52px`                                     | 入口栏里每个入口；快门外径取 80 − 4                                                    |
| `--segmented-padding`           | `3px`                                             | 切换条内边距                                                                           |
| `--control-size / stroke / dot` | `22px / 1.5px / 7px`                              | 单选圈、勾选框；关是 1.5 深描边，单选开是 7 主色环                                     |
| `--switch-width / height`       | `51px / 31px`                                     | 开关                                                                                   |
| `--quote-bar-width`             | `3px`                                             | 定向回复引用条左边的主色竖线                                                           |
| `--grabber-width / height`      | `36px / 5px`                                      | 底部面板把手                                                                           |
| `--empty-size / icon-size`      | `72px / 32px`                                     | 空状态的浅灰圆和里面的线条图标                                                         |
| `--spinner-size`                | `16px`                                            | 按钮处理中的转圈；输入框出错行的 ⓘ                                                     |
| `--pull-spinner-size`           | `22px`                                            | 下拉刷新的主色转圈（减少动态效果时换成同样大的静止刷新图标）                           |
| `--pull-threshold`              | `64px`                                            | 下拉刷新拉过这么多出转圈（`gestures.ts` 的 `DRAG.pullThresholdPx` 同步）               |
| `--toast-min-height`            | `48px`                                            | 提示条最小高                                                                           |
| `--float-bottom`                | `max(--float-gap, --safe-bottom − 6px)`           | 悬浮栏（入口栏、输入栏、右下角主操作）离底（第 9 节）                                  |
| `--safe-top`                    | `env(safe-area-inset-top, 0px)`                   | 顶部安全区，只在这里读 env()（第 9 节）                                                |
| `--safe-bottom`                 | `env(safe-area-inset-bottom, 0px)`                | 底部安全区                                                                             |
| `--safe-left`                   | `env(safe-area-inset-left, 0px)`                  | 左安全区                                                                               |
| `--safe-right`                  | `env(safe-area-inset-right, 0px)`                 | 右安全区                                                                               |

## 6. 组件

页面只用下面这些组件组合，不在页面里自己拼导航栏、入口栏或列表行。缺少能力时先扩展共用组件。组件文件位置和接口沿用现有（`src/app/Page.tsx`、`src/ui/*.tsx`），本节只规定样子和状态。各状态的图见 `c70-sheet-2-basic.png`、`c70-sheet-3-message.png`、`c70-sheet-4-bars.png`、`c70-sheet-5-states.png`。

### 6.0 组件位置和接口

| 组件                                                                                                                                                                                                                                                                                                       | 位置                    | 说明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Page`                                                                                                                                                                                                                                                                                                     | `src/app/Page.tsx`      | 顶部导航栏 + 内容 + 可选底部输入条（`footer`）。入口首页没有返回按钮，其它页面自动有；`toolbar` 在标题下面常驻一行、跟导航栏一起固定（群聊“聊天 / 照片墙”切换，导航栏多 48）；`hideBack` 只用于确认前不能离开的一步（如保存恢复码）；`titlePicker` 把标题做成下拉（可见范围预览切换群）；`tone="preview"` 整页换预览底色；`onRefresh` 打开下拉刷新（群聊列表、关于我），数据在页面里某一部分时由那一部分调 `usePageRefresh`（照片墙）；有返回的页面都能从左边缘右滑返回                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `NavBar` / `NavAction`                                                                                                                                                                                                                                                                                     | `src/ui/NavBar.tsx`     | 导航栏；右侧图标操作用 `NavAction`（传 `to` 跳页，传 `onClick` 在本页弹出面板）；标题下拉是透明的系统下拉框盖在标题上，点按区 44 高                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `TabBar`                                                                                                                                                                                                                                                                                                   | `src/ui/TabBar.tsx`     | 底部主入口（群聊、拍照、关于我，照片流开关打开时最前面多一个“照片”），入口几个就分几等份，由外壳按路由自动显示，页面不要自己放；“关于我”带待收角标（`badges`），条数由外壳读待收得到                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `List` / `Row` / `RowAction` / `CheckRow` / `RadioRow`                                                                                                                                                                                                                                                     | `src/ui/List.tsx`       | 分组列表；`Row` 传 `to` 时整行可点并带箭头，传 `onClick` 时整行是立即执行的就地操作（从主页隐藏、移除、选暗号、展开其余几人，再传 `selected` 是切换），`tone="danger"` 用于危险操作、`tone="accent"` 用于展开这类页内操作行；行尾文字按钮（撤销、复制、发短信）用 `RowAction` 放进 `trailing`，可并排几个，只有图形的（✕）传 `icon` 和 `label`，点按区补足 44×44；行尾有两个按钮时说明行自动换行不截断；勾选行用 `CheckRow`（可带头像、行尾状态），单选行（发照片选群、写进谁的主页）用 `RadioRow`，不能选的传 `disabled` 整行置灰；点了就保存的开关（群设置里“让本群朋友把话送到我主页”）用 `SwitchRow`（整行是 `role="switch"`，失败原因放进 `detail`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Section`                                                                                                                                                                                                                                                                                                  | `src/ui/Section.tsx`    | 带小标题的一段                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `Avatar`、`PhotoBox`、`PhotoImage`、`PhotoFailed`、`Segmented`、`FloatingLink`、`Chip`、`ChipStrip`、`Badge`、`Button`、`ButtonLink`、`FailableAction`、`FilePick`、`TextAction`、`SendState`、`RetryState`、`Caption`、`Empty`、`Field`、`Quote`、`CodeBlock`、`ErrorText`、`Card`、`Note`、`SearchField` | `src/ui/atoms.tsx`      | 头像、照片占位、真实照片（`onError` 时换成 `PhotoFailed`：图位上“图片没加载出来 ↻ 重试”）、两段等宽切换（当前段实底高亮，点了立即切换）、浮在右下角的主操作（照片墙的“发照片”：56 主色圆钮 + 线条图标，传 `icon` 和读屏名 `label`，往下滚缩成 44；内容底部自动留出它的高度）、胶囊（传 `onClick` 为按钮，再传 `selected` 为切换按钮；只有图形时传 `label`；传 `onRemove` 为可去掉的一项）、一行胶囊入口（“关于我”顶部：不换行，放得下时居中，放不下时整行横着滑）、角标、按钮（`variant="danger"` 只用于确认危险操作）、按钮连同紧挨在它上方的失败原因（几个按钮叠放时用）、打开相机或相册的按钮、行内小文字按钮（回复、重试、删除）、发送中和没发出去的原位状态、操作失败的原位提示和重试（点表情失败、没生成、没发出）、点一下弹出的字幕（暗号含义）、空状态、表单字段（传 `onChange` 可编辑，`multiline` 多行，`action` 右侧按钮，`hideLabel` 标签只给读屏，`type` 为 `email` / `password` 时是邮箱或密码框）、带署名或出处说明（`note`）的引用（`image` 放照片缩略图，举报页认出举报的是哪张）、只显示一次的码、出错按钮旁的失败原因、带标题和按钮组的卡片（进群提示、拉我进群）、时间线居中的一行事实、带放大镜的搜索框 |
| `SwipeViews`                                                                                                                                                                                                                                                                                               | `src/ui/SwipeViews.tsx` | 同一页里几种展示的内容区（群聊“聊天 / 照片墙”）：在中间左右滑切换，内容跟手，顶部切换条白块跟着移，和点切换条走同一个处理（`index`、`count`、`onSwitch`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `BatchCount` / `stackLayers` / `PhotoCarousel` / `PhotoPicks`                                                                                                                                                                                                                                              | `src/ui/PhotoBatch.tsx` | 一批照片（FEY-C-87，第 6.13 节）：聊天相纸后面叠几张（`stackLayers`，挂在相纸外层 `paper-stack` 上）和第一张右下“N 张”；照片墙、讨论页里一次一张左右滑、右边露出下一张 40、右上“1/N”（`fit="contain"` 完整显示，`wrap` 把每张包成链接，`start` 从第几张看起）；发照片页上三列方格，拖动或方向键排顺序、✕ 去掉、末尾“＋”接着选。`FilePick` 传 `multiple` 一次选几张                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `Sheet`                                                                                                                                                                                                                                                                                                    | `src/ui/Sheet.tsx`      | 从底部弹出的面板（全部表情面板、进群后的邀请提示）：可带 `title`、`detail`（一句正文）；点面板外面、按 Esc、按系统返回、从把手下拖都会关闭，按内容高的面板在顶部往下滑也关闭（跟手，过 1/3 高或甩得快才关，否则弹回）；面板里的“取消”用 `useSheetDismiss()` 关，和点外面一样先滑出；`scrim="clear"` 后面不压暗，`size` 固定高；超高时面板里滚动。危险操作的确认（撤回、退群、屏蔽）用 `ConfirmSheet`（一句问话、可选的连带影响，左“取消”右红色确认，失败原因在确认按钮上方）；点 ⋯ 弹出的一组操作用 `MenuSheet`（列表卡片加“取消”）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `EmojiGrid`                                                                                                                                                                                                                                                                                                | `src/ui/EmojiGrid.tsx`  | 表情按钮网格，每格不小于 44×44，放不下就少一列；另有 8 列密排、长按卡片的一行 8 格（`quick`，暗号格浅主色底，最后一格“＋”）、暗号两列三种排法                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `PressCard` / `PressVeil`                                                                                                                                                                                                                                                                                  | `src/ui/PressCard.tsx`  | 长按消息、照片、评论弹出的卡片（第 6.9 节）：贴着被长按的那一条（`anchor`），下方放不下翻到上方；`danger` 是单独一块的举报或撤回；按 Esc、系统返回、点白纱关闭。`PressVeil` 是后面的白纱，被长按的那一行加 `data-focused` 浮在白纱上面                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `Composer`                                                                                                                                                                                                                                                                                                 | `src/ui/Composer.tsx`   | 底部输入条（放进 `Page` 的 `footer`），可带左侧按钮和定向回复的引用条（`quote.cancelLabel` 改 ✕ 的读屏名称）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Icon`                                                                                                                                                                                                                                                                                                     | `src/ui/Icon.tsx`       | 线条图标，颜色跟随文字                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

路由登记在 `src/app/routes.ts`：每个页面一条，写明承载的交互稿画面编号和直接打开时“返回”去的上级页面；页面里的链接一律用 `pathTo(编号, 参数)` 拼地址。入口首页是 `/chats`、`/camera`、`/me`，根地址 `/` 跳到首页 `/chats`。照片流（`/photos`）先隐藏（FEY-C-66）：开关在 `src/app/features.ts`，构建时设 `VITE_FEY_PHOTO_FEED=on` 才显示“照片”入口、首页改回 `/photos`；关着时直接打开 `/photos` 跳到 `/chats`。首页、入口和跳转统一用 `routes.ts` 的 `homePath()`、`visibleTabs()`、`redirectFor()`，不要写死 `/photos`。

群聊页的展示模式登记在 `src/pages/groupChat.tsx` 的 `GROUP_VIEWS`（聊天、照片墙），顶部“聊天 / 照片墙”切换按登记顺序排；每群记住的模式和位置只存本机，见 `src/state/groupView.ts`。

表情回应条一律用 `src/pages/reactions.tsx` 的 `ReactionBar`：没有回应时什么都不显示，有回应时“添加”（虚线笑脸）只在末尾（FEY-C-27、FEY-C-94）。回应条和胶囊所在的容器不要 `overflow: hidden`（会裁掉 `tap-target` 扩出的点按区），可点胶囊换行时行距不小于 `--space-3`（回应表情是 12，见第 6.6 节）。

有写入、可能改了没保存的页面用 `src/router/Router.tsx` 的 `useLeaveGuard(问话)`：应用内链接、返回、浏览器后退、刷新或关页都会先问一句；保存成功后先调它返回的函数再离开。

### 6.1 按钮 `Button` / `ButtonLink` / `TextAction`

| 种类                                        | 默认                                            | 按下                        | 禁用     | 处理中                                  | 键盘焦点               |
| ------------------------------------------- | ----------------------------------------------- | --------------------------- | -------- | --------------------------------------- | ---------------------- |
| 主按钮                                      | `accent` 底、`on-accent` 字，高 44 胶囊，15/600 | `accent-pressed` + 缩 0.97  | 整体 0.4 | 字换成“正在…”，前面 16 的转圈，不可再点 | 外面 2px 白再 2px 主色 |
| 次按钮                                      | `surface` 底、`text` 字                         | `surface-pressed` + 缩 0.97 | 0.4      | 同上                                    | 同上                   |
| 文字按钮                                    | 无底、`accent-text` 字                          | `surface-pressed` 圆底      | 0.4      | 同上                                    | 同上                   |
| 危险操作（`variant="danger"` 之外的列表里） | `surface` 底、`danger` 字                       | `surface-pressed`           | 0.4      | 同上                                    | 同上                   |
| 红色确认（`ConfirmSheet`）                  | `danger` 底、白字                               | `danger-pressed`            | 0.4      | 同上                                    | 同上                   |

一屏只有一个主按钮。两个按钮并排时左次右主，等宽。

### 6.2 输入框 `Field` / `SearchField` / `Composer`

| 状态     | 表单输入框（登录、注册、写主页）                                | 聊天输入栏 `Composer`                                                                  |
| -------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 空       | 白底、1px `border-strong`、圆角 12、高 50，占位 `text-tertiary` | 悬浮胶囊 52，玻璃白 + `shadow-2`；左相机圆钮（`surface` 底），中间占位“发消息”，右表情 |
| 聚焦     | 2px `accent` 描边，光标主色                                     | 胶囊不变，键盘顶起                                                                     |
| 有值     | 字 `text` 16                                                    | 右边表情键换成发送键（40 圆、主色底、白色纸飞机）                                      |
| 出错     | 2px `danger` 描边，下面 13 号红字一句原因（带 ⓘ 图标）          | 消息原位显示“没发出去 · 重试”                                                          |
| 禁用     | `surface` 底、无边、字 `text-tertiary`                          | —                                                                                      |
| 定向回复 | —                                                               | 上方引用条：`surface` 底、左边 3px 主色竖线、“回复 某人：原话”、右 ✕                   |

标签在输入框上方，13/500 `text-secondary`。输入框字号一律 16。搜索框是 40 高的 `surface` 胶囊，左放大镜。

### 6.3 头像 `Avatar`

64（主页）/ 44（群聊列表）/ 32（消息、名单；自己的消息也显示，放在右边）/ 24（导航栏成员叠放，白描边 2，叠 8）/ 20（署名行）。没有照片时首字 `on-accent` 白、600、字号为头像的 0.42；底色：自己用 `avatar-me`（等于主色，4.91），成员用 `avatar-1`～`5`（按成员编号对 5 取余，5.22～5.81），群头像按群编号同样取。可点的头像点按区补到 44。

### 6.4 文字和照片气泡（`messageRow`、`chatParts`）

| 状态              | 样子                                                                       |
| ----------------- | -------------------------------------------------------------------------- |
| 别人的            | `surface` 底、`text` 字，圆角 20，内边距 9/14，左边头像 32 + 作者名 12/500 |
| 自己的            | `bubble-mine` 底、白字，靠右，右边头像 32（`avatar-me`），不写名字         |
| 照片              | 不是气泡，是一张照片相纸（第 6.13 节）                                     |
| 按住              | 0.15 秒起缩 0.97，底换 pressed（自己的 `accent-pressed`）                  |
| 发送中            | 气泡 0.6 透明，下面 12 号“正在发送”                                        |
| 没发出去          | 下面红字“没发出去 · 重试”，点了原位再发                                    |
| 撤回              | 一行 1px `border` 描边的“你撤回了一条消息”，13 号 `text-tertiary`          |
| 长按中            | 浮起：`shadow-lift`，其余内容盖白纱                                        |
| 照片 · 加载中     | `image-a/b` 斜纹                                                           |
| 照片 · 上传中     | 底部 4 高进度条（白 60% 轨、主色进度，`<progress>`），下面仍写“上传中 N%”  |
| 照片 · 没加载出来 | `surface` 底，中间 ↻ + “图片没加载出来”，点了重试                          |

照片的加载中、上传中、没加载出来三种状态都在相纸里的照片位上。照片、配文、回应条和评论行的样子见第 6.13 节（FEY-C-93 起配文不再是气泡）。

### 6.5 照片墙卡片（`photoWall`）

卡头：头像 28、名字 14/600、时间 12 `text-tertiary`、右边 ⋯（点按区 44），在相纸外面。下面一张照片相纸（第 6.13 节）：照片在相纸里通栏，高度按原图比例（最高 `--photo-max-height`），长图（高宽比 > 1.5）从顶部显示、左下角“长图”；配文、回应条、评论行。评论行是“评论图标 + 最新一条 + 条数”，整行点了进讨论页；不再单独放“写评论”（要写评论点进讨论页，或长按照片 / ⋯ 里“回复”在底部弹出评论输入条）。最新一条长按出评论菜单（v2 F1）；正在发、没发出去的评论在评论行下面原位显示“没发出去 · 重试”。卡片之间 28，卡片本身不加底色和描边。新照片提示是浮在顶部的白胶囊（`shadow-2`，主色字“↑ 3 张新照片”）。

**发照片入口**（FEY-C-93，项目规则 `ui/no-emoji-label-buttons`）：右下角 56 的圆形主色按钮（`accent` 底，按下 `accent-pressed`，`shadow-2`），里面 26 的线条相机图标（`on-accent`），读屏名“发照片”，不用 emoji、不写字；离右 20、离底 34（不小于右安全区和 `--float-bottom`）。照片墙里不显示输入栏。列表底部留白 112（按钮 56 + 离底 34 + 22），最后一张卡片的评论条数不被挡。往下滚（超过 8px）时按钮缩成 44、往上滚或回到顶部恢复（120 · `ease-standard`）；减少动态效果时不缩。

### 6.6 回应条 `ReactionBar`、暗号

所有者在 FEY-C-86 验收（Q-85）选定方案 B，FEY-C-94 落地（设计说明 FEY-C-86 第 4 节，样式图 c86-sheet-reactions.png 的 B 列）：去掉超级回应前的 ✦ 和“添加”的“＋”，表情不加底、更大，数字改成右下角标。

| 状态       | 样子                                                                                                                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 别人的回应 | 32×32 的方框，无底，表情 26；人数是右下角压出 5 的角标：高 16、最小宽 16，10/600 `text-secondary`，`surface-raised` 白底 + 0.5 `border` 细描边，外圈 1.5 白边和表情分开                                                             |
| 自己点过   | 角标 `accent-soft` 底、`accent-text` 字                                                                                                                                                                                             |
| 超级回应   | 表情外一圈 1.5px `super-border` 主色细圈（圈里 `super-soft` 白），角标 `super` 底、`on-accent` 白字；**不加 ✦**。照片上另有贴纸（第 6.13 节）                                                                                       |
| 刚加上     | 放大 1.08 + 外圈 5px `accent-soft`，600ms 回落（`--ease-spring`）                                                                                                                                                                   |
| 按下       | 缩 0.94，圆底 `surface-pressed`                                                                                                                                                                                                     |
| 没回应上   | 回应条后面原位红字原因，点了重试                                                                                                                                                                                                    |
| 添加       | 有回应时只在末尾出现：32×32，22 的“虚线外圈笑脸”线条图标（虚线 2 / 3.2，线宽 1.7），`text-tertiary`，读屏名“添加回应”；没回应时整条不显示（FEY-C-27）。它和输入栏的表情键不同：输入栏是**实线**笑脸、`text-secondary`，打开表情面板 |
| +N / 收起  | 超过两行折叠成“+N”，展开后末尾“收起”：和表情同高的 `surface` 小胶囊，12/600 `text-secondary`                                                                                                                                        |
| 暗号       | `codeword-soft` 底、`codeword-text` 字 15/600，圆角 20；回声 🦦 只在气泡外；回应条上的暗号表情是 `codeword-soft` 圆底，新人前几次看到时表情后面带“· 含义”（变成浅主色胶囊）                                                         |

| 一行放几个           | 容器宽                                          | 一行 |
| -------------------- | ----------------------------------------------- | ---- |
| 聊天里的照片相纸     | 照片区 260 − 左右各 3 = 254                     | 6    |
| 聊天里的文字消息     | 最宽 254（`--reaction-chat-width`，和相纸一致） | 6    |
| 照片墙相纸（390 宽） | 346 − 左右各 3 = 340                            | 9    |

表情之间 6、换行行距 12。点按区：每个表情往上扩 3、往下扩 9、左右各扩 3，**横向 38、竖向 44**，相邻的正好相接、不重叠（第 11 节第 7 条的例外，所有者在 Q-85 同意）；“添加”在末尾，往右多扩到 44。回应条容器不要 `overflow: hidden`。回应条上不加常驻标记；照片上的超级回应贴纸见第 6.13 节。

### 6.7 底部入口栏 `TabBar`

悬浮胶囊：高 60，左右离屏边 24，离底 `max(--float-gap, --safe-bottom − 6px)`，玻璃白 + `shadow-2`。三个入口（群聊、拍照、关于我），每个 80×52：图标 24 + 字 10/600。未选中 `text-tertiary`，当前 `accent-text` 且带 `aria-current="page"`；按下是 `surface-pressed` 圆底。“关于我”的待收角标：红底白字，白描边 2，贴图标右上；尺寸和字号与第 6.11 节的角标一致（高 20、12/700，FEY-C-73 统一用 `--badge-size`）。只在入口首页出现，子页不显示。内容区底部留出 60 + 离底距离 + 16。

### 6.8 导航栏 `NavBar` / `Page`

| 种类         | 样子                                                                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 入口首页     | 没有返回；大标题行高 56，标题 32/700 左对齐（左 20），右边最多一个图标按钮（群聊“＋”、拍照“翻转”、关于我“设置”）。滚动后大标题收起为 17/600 居中的小标题（`--duration-fade`） |
| 子页         | 内容高 52：左返回、标题 17/600 居中（可带 12 号副标题）、右边最多两个图标按钮                                                                                                 |
| 群聊         | 子页 + 右边成员叠放（24 头像三枚）+ 标题下常驻“聊天 / 照片墙”切换条（`--navbar-toolbar-height` 48）                                                                           |
| 滚动前 / 后  | 滚动前白底无线；滚动后 `overlay` 玻璃白 + `--blur-bar` + 底边 0.5px `border`                                                                                                  |
| 可见范围预览 | 整页 `bg-preview` 暖纸色，标题即下拉“以 某群 成员看 ▾”                                                                                                                        |

切换条 `Segmented`：高 36，`surface` 底、圆角 12、内边距 3；当前段白底（`surface-raised`）+ `shadow-1`、600 字；点了立即切换，白块 `--duration-fast` 滑过去。

### 6.9 底部面板 `Sheet` / `MenuSheet` / `ConfirmSheet`、长按卡片

| 种类                         | 样子                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 底部面板                     | `surface-raised` 白，顶角 28，把手 36×5（`border` 色），`shadow-3`；后面 `scrim`；可带标题 17/600 居中和一句正文；超高时面板里滚动，最高 `--sheet-max-height`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 菜单面板（点 ⋯）             | 一组操作放在 `surface` 列表卡片里（危险项红字放最后），下面单独一个“取消”次按钮                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 确认面板                     | 一句问话（标题）+ 可选的连带影响（正文 `text-secondary`）+ 左“取消”次按钮、右红色确认；失败原因在确认按钮上方                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 全部表情面板                 | 初始 84dvh，搜索或上拖时几乎全屏；搜索框、本群暗号、常用、8 列表情（每格 ≥ 44）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 长按卡片（消息、照片、评论） | 不是底部面板，是贴着消息的浮层（FEY-C-69 定稿）：背景盖 `veil` 白纱 + `--blur-veil`，被按的消息浮起（`shadow-lift`）。消息下方一张白卡（圆角 20、`shadow-3`）：第一行 8 格（6 个常用表情、本群暗号、＋全部表情），每格 44×44，行左右内边距 3；下面是“回复 / 写进朋友主页 / 保存图片（照片）或复制（文字）”，每行 48、右边 20 图标。**举报单独一块**，在卡片下面，隔 8，红字带旗子。消息在屏幕下半部、放不下时整张翻到消息上方，顺序倒过来（举报在最上，表情行贴着消息）；上下都放不下（很高的照片）时先把页面往上推，推不动时卡片压住消息下半截，卡片本身不出屏。卡片和消息隔 12，卡片跟着页面内容走。常用表情是我最近用过的、再用默认的补（❤️ 😂 🔥 👍 😮 😭 🎉），本群第一个暗号单独一格（浅主色底）；本群没有暗号时常用表情 7 个。自己的消息“撤回”和举报一样单独一块；其余操作按原规则（自己的多写进朋友主页、管理回应）。“双击用的表情”不在卡片里写，放在全部表情面板的列表里（“双击用的表情 ❤️”一行，点了选） |

### 6.10 列表行 `List` / `Row` / `CheckRow` / `RadioRow` / `SwitchRow`

| 状态            | 样子                                                                                                                 |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| 默认            | 在 `surface` 卡片里；标题 15/400，可带 13 号说明（`text-secondary`，一行截断）；行尾数值 `text-tertiary` + 18 的箭头 |
| 按下            | 整行 `surface-pressed`                                                                                               |
| 带头像          | 头像 44（群聊列表）或 32（名单），分隔线从文字左边开始                                                               |
| [草稿]          | 说明行前面红字“[草稿]”                                                                                               |
| 危险 / 页内操作 | 标题 `danger` / `accent-text`，不带箭头                                                                              |
| 禁用            | 整行 0.4                                                                                                             |
| 单选            | 行尾 22 圆圈：关是 1.5px `border-strong`，开是 7px 主色环                                                            |
| 勾选            | 行尾 22 圆角方块：关是 1.5px 描边，开是主色底白勾                                                                    |
| 开关            | 51×31：关是 `surface-pressed` 底 + 1px `border-strong`，开是主色底；点了就保存，失败原因放进说明行                   |

### 6.11 标签和角标 `Chip` / `ChipStrip` / `Badge`

标签胶囊高 28、13/500、`surface` 底；选中 `accent-soft` 底 + 1px 主色描边 + 主色字 + ✓；按下缩 0.96；可去掉的一项右边 ✕（点按区 44）。群名标签圆角 8、高 22、12 号、`accent-soft` 底。可见范围提示是 `privacy` 色的一行字加 👁 图标，不加底。角标高 20、最小宽 20、12/700：在主按钮上是白底主色字，在入口栏上是红底白字。

### 6.12 空状态、加载、出错 `Empty` / `RetryState` / `ErrorText`

| 状态       | 样子                                                                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 空状态     | 72 的 `surface` 圆里放 32 线条图标，下面一句最短的事实（13 号 `text-tertiary`），例如“没有群聊”“没有待收的内容”“没有照片”；入口首页的空状态可以带一个主按钮（群聊列表“建群”）           |
| 加载       | 超过 300ms 才出骨架：形状和真实内容一致（列表行、气泡、照片），`surface` → `surface-pressed` 微光，1.2 秒一轮；减少动态效果时不走微光                                                   |
| 下拉刷新   | 顶部 22 的主色转圈，不写字                                                                                                                                                              |
| 按钮处理中 | 见 6.1                                                                                                                                                                                  |
| 整页出错   | 同空状态样式：“网络连不上” + 次按钮“重试”；“没有这个群”只写事实                                                                                                                         |
| 原位出错   | 按钮上方一句红字原因（“没加入”“没拒绝”），按钮还能再点                                                                                                                                  |
| 提示条     | 顶部浮出（安全区下 8），白底 `shadow-2`，圆角 20，最高 48；成功的 3 秒后消失。出错用 `danger-soft` 底 + `danger-border` 描边；带“重试”时不自动消失，重试成功或点 ✕ 才收起（WCAG 2.2.1） |

### 6.13 照片相纸（`photoPaper`、`chatParts`、`photoWall`）

所有者在 FEY-C-86 验收（Q-85）选定方案 B“相纸”，FEY-C-93 落地照片卡片、聊天照片尺寸、评论行和发照片入口；多图批次的排法由 FEY-C-87、回应条新样子和照片上的超级回应贴纸由 FEY-C-94 补进本节。

| 部分                   | 样子                                                                                                                                                                                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 相纸                   | `surface-raised` 白底 + `--shadow-paper`（0.5 `border` 描边 + 轻阴影），内边距 6，圆角 20；照片圆角 14。照片、配文、回应条、评论行都在相纸里，和绿色、灰色气泡一眼分开                                                                                                                                            |
| 聊天里                 | 别人的在左（头像 32 + 名字），自己的靠右；相纸跟着照片宽（照片宽 + 12，最宽 272），配文、回应条、评论行不撑宽相纸，跟着折行或截断；窄屏放不下时照片只收窄、多裁一点                                                                                                                                               |
| 照片墙                 | 卡头在相纸外面；照片在相纸里通栏。正在发、没发出去的照片也是同样的相纸，“上传中 N%”“没发出去 · 重试”在相纸底部                                                                                                                                                                                                    |
| 配文                   | 照片下面隔 8 的正文 15/1.45 `text`，左右再缩 6，不是气泡                                                                                                                                                                                                                                                          |
| 回应条                 | 配文下面隔 8，左右缩 3（表情框里本身留了 3，表情和配文对齐）；下面留出表情往下扩的点按区 9 再接评论行。样子见第 6.6 节：聊天一行 6 个、照片墙一行 9 个                                                                                                                                                            |
| 贴纸                   | 照片右上角，每个发过超级回应的表情一张白边贴纸，常驻显示（FEY-C-94，见下面“照片上的超级回应”）                                                                                                                                                                                                                    |
| 评论行                 | 0.5 `border` 细线隔开，高 44，14 号：评论图标 20（`text-secondary`）+ 最新一条（谁说的 `text-secondary`、原话 `text`，回复写“小鹿 回复 阿哲：原话”，一行放不下截断）+ 条数（`text-secondary`，等宽数字）；没有评论时只写“评论”。整行点了进讨论页（之后一小会儿的点按不响应，双击的第二下不落到讨论页里）          |
| 按住                   | 按住照片或配文 0.15 秒起整张相纸缩 0.97；长按时整张相纸浮起（`shadow-lift`）                                                                                                                                                                                                                                      |
| 一批（聊天）           | 一次发的 2～9 张（FEY-C-87）：相纸里只放第一张（尺寸同单张），相纸后面再叠 1～2 张白相纸（转 −4° / 3°、缩 0.97，`--shadow-paper`），第一张右下角“N 张”（20 高、`photo-tag` 底、白字 12/600，前面 12 的叠放图标）；点了进讨论页从第一张看起                                                                        |
| 一批（照片墙、讨论页） | 一次一张左右滑（按张吸附），右边露出下一张 `--photo-batch-peek`，右上角“1/N”（同“N 张”的标签）；高度按第一张，后面几张在同样大的框里，照片墙裁满、讨论页完整显示（放不满处留白底）；点哪一张就从那一张进讨论页。在横滑条上左右滑归照片自己，不切换“聊天 / 照片墙”，也不触发右滑返回。配文、回应、评论都算在整批上 |
| 一批没传上             | 发送状态上面一排 44 的小方图，没传上的描 2px 红、压 ⚠，右上 ✕ 可去掉那一张；“重试”只重传没传上的，全部传上才整批发出                                                                                                                                                                                              |

聊天里一张照片多大（`chatPhotoBox`，数值见第 5.3 节）：

| 情况                                                     | 显示                                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 先取照片区宽 260，高按原图比例                           | 横图 4:3 → 260 × 195                                                                                   |
| 比 96 还矮（全景 3:1）                                   | 260 × 96，左右居中裁                                                                                   |
| 比 240 还高：先缩窄让高 = 240，不裁                      | 方图 → 240 × 240；竖图 3:4 → 180 × 240                                                                 |
| 缩窄后不到 160 宽（高宽比 > 1.5：9:16 竖图、手机长截图） | **160 × 240，从顶部开始显示**，底部被裁；左下角“长图”标签（`photo-tag` 底、白字 12/500，胶囊，离边 8） |
| 点开                                                     | 讨论页完整显示原图（通栏、不限高），长图跟着页面上下滑                                                 |
| 照片墙                                                   | 通栏，最高 `--photo-max-height`；长图同样从顶部显示加“长图”                                            |

**照片上的超级回应**（FEY-C-94，`superStickers.tsx`；设计说明 FEY-C-86 第 4.4 节，图 c86-sheet-super.png 的 B 行）：

| 规则                                                                              | 示例：小鹿的草莓塔                                             |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 回应条上的数字 = 用这个表情回应的人数（含超级回应）                               | 😂 3、🔥 2                                                     |
| 回应条上带主色细圈 = 这个表情里有人发了超级回应                                   | 😂、🔥 都带细圈                                                |
| 照片上每个发过超级回应的表情一张贴纸；次数 = 这个表情的超级回应次数，1 次不写数字 | 😂 ×3（三人都是超级回应）；🔥 不写数字（两人里只有我发了超级） |
| 贴纸按超级次数从多到少排，最多 3 张；同样多按最早发的在前                         | 😂 在前，🔥 在后                                               |

- 样子：贴纸是表情 44（照片墙 52）加 1.5 白边（四向描边）和 `--shadow-sticker` 投影，依次转 8° / −10° / 4°；第一张贴在照片右上角（离边 4），第二张往左 0.95 个字、往下 0.34 个字，第三张往左 1.85 个字，后面的压在前面的下面。2 次以上贴纸右下角写“×次数”（`super` 底白字 12/600，高 20，外圈 1.5 白边）。
- 一批照片（FEY-C-87）的回应算在整批上：聊天里贴纸贴在叠放的第一张上（“N 张”在右下角，不冲突）；照片墙横滑时贴在当前那张的右上角、“1/N”下面（往下让开 8 + 20），右边露出的下一张上不贴。
- 常驻显示，在照片上面一层；不挡点按（点贴纸等于点照片，长按照片照旧），读屏不念（回应条上有同样的信息）。回应关了时不显示。
- 出现时（自己发的、别人发的第一次露出、名单里点重播）：0–300ms 新的超级表情从 1.4 倍“拍”在照片正中（转 −6°），拍上那一下冲击波、表情和彩纸从照片中间炸开，相纸外圈发光、抖一下（FEY-C-26 的粒子照旧，不再只在边框上走）；300–900ms 缩小，贴到右上角它那张贴纸的位置，旧贴纸从原处滑到后面（200ms），贴好时贴纸放大一下（1.15，220ms）。别人发的、带暗号的，拍上去以后多停 500ms，照片里大表情下方写发送人和盖章字。这个表情不在前 3 张里时贴向第一个位置后淡掉。
- 减少动态效果：不拍、不飞、不炸，贴纸直接淡入（120ms），旧贴纸直接换位。
- 文字消息、评论和照片流、讨论页的通栏照片卡没有贴纸，超级回应照旧是 FEY-C-26 的炸场。

### 6.14 时间行（`chatParts` 的 `TimeRow`，`chatText` 的 `timeMarks` / `postTime`）

聊天里插在消息之间、居中的一行时间（FEY-C-86 设计说明第 3.2 节，所有者在 Q-85 采纳）。

| 项                 | 规则                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| 什么时候插一条时间 | 这条消息离**上一次显示的时间**超过 5 分钟（不是离上一条消息）                                        |
| 打开聊天           | 屏幕上第一条消息上面一定有时间                                                                       |
| 往上翻加载更早的   | 每批第一条一定有时间，批内单独按 5 分钟算；已经显示的时间行不变，不影响新消息的判断                  |
| 跨天               | 跨了自然日一定插一条，哪怕没到 5 分钟（23:58 → 00:01）                                               |
| 正在发的消息       | 按现在的时间接着算，要插时插在第一条正在发的上面；发出去后换成服务器的时间，位置不变                 |
| 头像和名字         | 时间行把连续打断：时间行后的第一条重新显示头像和名字（第 5 节）                                      |
| 照片墙             | 不插时间行，卡头写时间，格式同下                                                                     |
| 样式               | 居中，12 / 500，`text-tertiary`（白底 5.27），上下各 2（`--chat-time-padding-y`），和上下消息间距 14 |

格式（按手机本地时区，24 小时制；照片卡头、评论里的时间也用这一套）：今天 `15:30`；昨天 `昨天 22:14`；2～6 天前 `周六 15:30`（按自然日算，不加“前天”）；今年更早 `12月3日 15:30`；往年 `2025年12月3日 15:30`。

示例（今天是周二，按时间先后；单测见 `apps/mobile/test/chatTime.test.ts`）：

| 消息            | 上一次显示的时间 | 插不插                  | 显示       |
| --------------- | ---------------- | ----------------------- | ---------- |
| 周六 09:12 小鹿 | —（屏幕第一条）  | 插                      | 周六 09:12 |
| 周一 23:58 七七 | 周六 09:12       | 插                      | 昨天 23:58 |
| 周二 00:01 我   | 周一 23:58       | 插（跨天，只隔 3 分钟） | 00:01      |
| 周二 00:03 我   | 周二 00:01       | 不插                    | —          |
| 周二 09:12 阿柚 | 周二 00:01       | 插                      | 09:12      |
| 周二 09:16 阿柚 | 周二 09:12       | 不插                    | —          |

### 6.15 群活动「这关怎么过？」（FEY-C-101）

按 FEY-C-99 设计稿第 3 版实现，代码在 `src/pages/game.tsx`（入口、报名卡、战报、活动条）、`src/pages/gamePanel.tsx`（面板）、`src/pages/gameStage.ts`（舞台）、`src/state/game.ts`（快照和轮询），说明见 `docs/plans/C-101.md`。

- 输入栏“＋”：`Composer` 的 `trailing`，40 圆、无底、`text-secondary` 线条图标；写了字让位给发送键。
- 报名卡、战报：群消息里的通栏卡片，`surface-raised` 白底 + 1px `border` + `shadow-1`，圆角 20，内边距 14/16；36 的游戏图标（浅主色圆角方块里主色“出门”线条图标，不用 emoji）；状态标签高 28、圆角 8（报名中、第 n/3 轮浅主色，结束了浅灰）。点卡片空白处打开面板。
- 活动条：切换条下方 4，白胶囊 44 高、`shadow-2`；✕ 收起成右上角小胶囊。
- 面板：固定高的底部面板，头部 17/600 标题 + 12 阶段说明、28 高浅主色倒计时胶囊、⋯、⌄；轮次切换用 `Segmented`（扩展了 `disabled`、主色小圆点 `mark` 和四段）；答案框用 `Field` 的 `multiline` + `counter`（16 号字、最少 96 高、右下 x/80）。
- 结果标签：高 28、圆角 8、13 号：脱身 +1 主色底白字，被困白底灰字 1px 描边，跳过、超时、已退出无底描边。被困不用红色。
- 答案上的互动（FEY-C-105，`src/pages/gameSocial.tsx`，说明见 `docs/plans/C-105.md`）：答案卡底部四个表情胶囊用 `Chip`（高 28，白底 1px `border` 细描边，有数字才显示数字；自己点过的 `accent-soft` 底 + 1px 主色描边、不加 ✓；提交中 `opacity-sending`，没回应上 1px `danger` 描边 + 顶部带“重试”的出错条），右边引用图标、⋯（`MenuSheet`，危险行行尾带旗子或划掉的眼睛）。被隐藏的答案是 1px `border` 描边、圆角 20 的占位“这条内容已被隐藏”。从引用、笑点点进来的那条 1.5 主色描边，外圈 `accent-soft` 1.2 秒后淡出。
- 引用到群聊：`Composer` 的 `quote` 带 `label` 时是两段（12/600 主色出处 + 最多两行原话）；聊天里气泡上方的引用小卡是 `surface` 面、圆角 20，左边内嵌 3 的主色圆头竖线（被隐藏时 `border-strong` 灰），12/600 主色标题、14 号正文。本局笑点卡（结算页）是 `surface` 面、圆角 20；战报里的笑点行是 `surface` 面、圆角 12、最小高 44。

## 7. 交互

各手势的帧示意见 `c70-sheet-6-motion.png`。判定数值沿用 `src/ui/gestures.ts`、`src/ui/press.ts` 的现值，本次不改。

| 手势                 | 判定                                         | 画面反馈                                                                                                            | 振动        | 减少动态效果时                                                                 |
| -------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------ |
| 点按                 | 按下 ≤ 200ms、移动 ≤ 10px                    | 按下立即换 pressed 底（不等）；按钮、卡片、气泡 150ms 缩到 0.97；松手 150ms 回                                      | 无          | 只换底色，不缩放                                                               |
| 长按消息、照片、评论 | 按住 450ms、移动 ≤ 10px                      | 150ms 起缩 0.97；成立时白纱淡入 200，消息浮起，卡片 220 从消息处放出（0.96→1 + 淡入）                               | 10ms        | 不缩、不浮起，白纱和卡片 120ms 淡入                                            |
| 长按后滑到表情       | 手指不松滑到格上（也可松手再点）             | 选中格放大到 30（120，`--ease-spring`）；停住 650ms 细圈走满成超级回应，右上出现 ✦                                  | 走满时 18ms | 不放大，只换底色；细圈照走（它表示进度）                                       |
| 松手                 | —                                            | 卡片收起 160；新回应放大一下（600）                                                                                 | 无          | 直接收起，胶囊淡入 120                                                         |
| 双击消息             | 两下间隔 ≤ 280ms、相距 ≤ 24px                | 落点弹出大 ❤️（默认回应），落进回应条，新胶囊放大一下                                                               | 10–40–10    | 不弹大表情，胶囊直接出现、淡入 120                                             |
| 右滑返回（子页）     | 从左边缘 20px 内起手                         | 页面跟手；过 1/3 宽或速度 > 0.5px/ms 就返回，否则弹回                                                               | 无          | 跟手照旧，松手直接到位不回弹                                                   |
| 左右滑切换（群聊）   | 在内容上起手，横着多；不从左边缘 20px 内起手 | 内容跟手、切换条白块按拖过的比例跟着移；过 1/3 宽或速度 > 0.5px/ms 就换到相邻那一种（新的从滑的方向推入），否则弹回 | 无          | 内容不移动、按拖过的比例变淡到 0.5；换过去淡入 120，没拖够淡回 120；白块不跟手 |
| 下滑关面板           | 在把手或面板顶部往下                         | 跟手；过 1/3 高或速度快就关（200），否则弹回                                                                        | 无          | 松手直接关或直接回位                                                           |
| 下拉刷新             | 群聊列表、照片墙、关于我在顶部往下拉         | 0.5 阻尼；过 64 出转圈；完成后 200 收回                                                                             | 过阈值 10ms | 转圈换成静止图标                                                               |
| 横滑胶囊行           | 放不下时                                     | 原生惯性滚动                                                                                                        | 无          | 不变                                                                           |

- 群聊左右滑切换（FEY-C-89）：往左滑是下一种（聊天 → 照片墙），往右滑是上一种；聊天再往右、照片墙再往左不接。从左边缘起手的仍是右滑返回；长按卡片、表情面板、底部面板开着时，起手在能蓄力的表情、横滑的胶囊行、输入框、导航栏、底部输入条、右下角主操作上时都不切换；竖着多的是滚动，浏览器已经开始滚了也不接。实现在 `src/ui/swipe.ts` 的 `useSwipeSwitch` 和 `src/ui/SwipeViews.tsx`。
- iPhone 网页不支持振动，只有画面；振动只在支持的手机上出现，不作为唯一反馈。
- 读屏：长按卡片里的每一项在读屏的“自定义操作”里各有一项；双击回应有对应按钮。

## 8. 动效

| 变量                                               | 值                                  | 用途                                                                              |
| -------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------- |
| `--duration-fast`                                  | `120ms`                             | 胶囊选中、开关、表情格放大                                                        |
| `--duration-press`                                 | `150ms`                             | 按下缩放、按下底色                                                                |
| `--duration-fade`                                  | `200ms`                             | 淡入淡出、白纱                                                                    |
| `--duration-card`                                  | `220ms`                             | 长按卡片出现                                                                      |
| `--duration-sheet`                                 | `280ms`                             | 底部面板滑入                                                                      |
| `--duration-sheet-out`                             | `200ms`                             | 底部面板滑出                                                                      |
| `--duration-page`                                  | `300ms`                             | 页面前进：新页推入                                                                |
| `--duration-page-out`                              | `250ms`                             | 页面后退：当前页右移出                                                            |
| `--duration-pop`                                   | `600ms`                             | 回应放大一下、炸场（FEY-C-26）                                                    |
| `--delay-skeleton`                                 | `300ms`                             | 加载超过这么久才出骨架                                                            |
| `--duration-shimmer`                               | `1.2s`                              | 骨架微光一轮                                                                      |
| `--duration-spin`                                  | `1.2s`                              | 转圈一圈：按钮处理中、下拉刷新                                                    |
| `--duration-fx-pulse` / `--duration-fx-blink`      | `500ms` / `400ms`                   | 超级回应蓄满的发光脉冲、下一个次数点闪烁（FEY-C-16，原样）                        |
| `--ease-standard`                                  | `cubic-bezier(0.2, 0, 0, 1)`        | 位置和大小变化的默认曲线                                                          |
| `--ease-enter`                                     | `cubic-bezier(0.16, 1, 0.3, 1)`     | 进入：面板、卡片、页面推入                                                        |
| `--ease-exit`                                      | `cubic-bezier(0.4, 0, 1, 1)`        | 离开：收起、页面推出                                                              |
| `--ease-spring`                                    | `cubic-bezier(0.34, 1.56, 0.64, 1)` | 小回弹：新回应、选中表情、角标出现                                                |
| `--page-behind-shift` / `--page-behind-brightness` | `-30%` / `0.92`                     | 页面前进时旧页左移 30%、压暗 8%；后退、右滑返回时上一页从这里回来                 |
| `--view-switch-shift` / `--view-switch-dim`        | `30%` / `0.5`                       | 群聊左右滑切换：新的一种从滑的方向偏 30% 推入；减少动态效果时拖满一屏内容淡到 0.5 |

| 场景                        | 进入                                                                                                           | 离开                                            | 减少动态效果时                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------- |
| 页面前进 / 后退             | 新页从右推入 300 · `ease-enter`；旧页左移 30%、压暗 8%                                                         | 当前页右移出 250 · `ease-exit`                  | 交叉淡入 120                    |
| 入口栏切换                  | 不做位移，直接换页                                                                                             | —                                               | 不变                            |
| 群聊左右滑切换聊天 / 照片墙 | 跟手；松手换过去时新的一种从滑的方向偏 30% 推入 + 淡入 300 · `ease-enter`，白块 120 到位；点切换条换的不做位移 | 没拖够弹回 250 · `ease-enter`                   | 不移动，变淡；淡入 / 淡回 120   |
| 底部面板                    | 从下滑入 280 · `ease-enter`；`scrim` 淡入 200                                                                  | 滑出 200 · `ease-exit`                          | 面板和 scrim 淡入淡出 120       |
| 长按卡片                    | 从消息处 0.96→1 + 淡入 220 · `ease-enter`                                                                      | 淡出 160 · `ease-exit`                          | 白纱和卡片淡入 120（同第 7 节） |
| 切换条、开关、胶囊选中      | 120 · `ease-standard`                                                                                          | —                                               | 直接切换                        |
| 提示条                      | 从顶部下移 8 + 淡入 200                                                                                        | 成功的 3 秒后淡出 200；带重试的出错条不自动消失 | 只淡入淡出                      |
| 新回应 / 角标出现           | 1 → 1.08 → 1 · 600 · `ease-spring`                                                                             | —                                               | 不放大，淡入 120                |
| 炸场、超级回应（FEY-C-26）  | 原样（pop 600、burst 1600）                                                                                    | —                                               | 原样（reduced 900，原地淡出）   |
| 照片上的超级回应贴纸        | 0–300 拍在照片正中并炸开；300–900 缩小贴到右上角，旧贴纸滑走 200，贴好放大一下（第 6.13 节）                   | 常驻                                            | 贴纸直接淡入 120                |

- 实现（FEY-C-76）：换页用浏览器的视图转场（`src/router/Router.tsx`，样式是 `styles.css` 的 `::view-transition-*`，方向写在 `html[data-page-transition]`），不支持的浏览器直接换页；入口栏之间、同一页只改参数不转场（`routes.ts` 的 `wantsPageTransition`）。iOS Safari 自己的侧滑返回已经做过动画时不再转场。右滑返回、下拉刷新在 `src/ui/swipe.ts`，跟手的距离写进 CSS 变量；右滑时下面垫的是上一页离开时的样子（只看不能点）。底部面板自己关（点外面、Esc、返回、下拖、`useSheetDismiss`）时先滑出再关，页面直接卸掉面板时不等动画。
- `styles.css` 里的过渡和动画只用 `--duration-*` / `--delay-*` 和 `--ease-*`（`linear`、`steps()` 除外），`theme.test.ts` 会检查。
- “减少动态效果”指系统的 `prefers-reduced-motion: reduce`。打开时：不做位移、缩放、回弹；需要的状态变化用 120ms 淡入淡出；表示进度的（超级回应细圈、上传进度）照常。
- 同一时间只让一个东西动得明显：长按卡片出来时，背景不再做别的动画。

## 9. 安全区

`index.html` 已设 `viewport-fit=cover`；状态栏样式改为 `default`（浅底深字）。添加到主屏幕后页面会铺到刘海和底部横条下面，所以：

- 顶部导航栏上内边距 = `--safe-top`；
- 悬浮入口栏、悬浮输入栏离底 = `max(--float-gap, --safe-bottom − 6px)`；
- 页面左右内边距取 `max(--space-4, 左右安全区)`；
- 内容区底部留出悬浮栏高度 + 离底距离 + `--space-4`，最后一行不被遮住。

## 10. 文案

- 界面上不加解释性、提示性的说明小字；需要说明的放进帮助、悬停提示或文档。
- 空状态只写最短的事实，例如“没有屏蔽的人”“没有待收的内容”。
- 交互稿里规定的产品文案（如可见范围“只有 深夜食堂 的 6 人能看到”、撤回确认）照写。

## 11. 界面验收清单

每张界面卡交付时逐条写“通过 / 不通过 / 未核 / 不适用”，附截图附件编号或测量值；设计验收按同一张表复核。

| #   | 检查项                                                                                     | 怎么测                                                                                                      |
| --- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| 1   | 只有浅色；系统切到深色也不变                                                               | 浏览器模拟 `prefers-color-scheme: dark` 截图，背景仍为 `--color-bg`；`theme.test.ts` 通过                   |
| 2   | 颜色只用设计变量，没有新的颜色字面量、内联样式、新 CSS 文件                                | `theme.test.ts` 通过；diff 里没有 `#xxx` / `rgb(`                                                           |
| 3   | 文字对比度 ≥ 4.5（图标、大字 ≥ 3）；`accent` 没当字用                                      | 第 3.2 节表格；新颜色写出测量值                                                                             |
| 4   | 字号、字重、间距、圆角、阴影、动效只用第 4、5、8 节的变量                                  | 读 diff；关键元素写出计算后的字号和尺寸                                                                     |
| 5   | 390×844 下无横向滚动                                                                       | 每个改动页面测 `document.documentElement.scrollWidth ≤ clientWidth`，另抽查 320 宽                          |
| 6   | 刘海和底部安全区不遮挡                                                                     | 把 `--safe-top` 设 47px、`--safe-bottom` 设 34px 截图：导航栏高 99、入口栏底离屏边 28，内容最后一行完整可见 |
| 7   | 可点区域 ≥ 44×44（例外：回应表情横向 ≥ 38、竖向 ≥ 44、不重叠，Q-85，第 6.6 节）            | 测图标按钮、按钮、列表行、胶囊的点按区                                                                      |
| 8   | 导航：入口首页没有返回；子页有返回；应用内返回上一页，直接打开的深链接返回路由表登记的上级 | 单测或 e2e；新页面登记 `parent`                                                                             |
| 9   | 底部当前入口高亮且带 `aria-current="page"`；子页不显示入口栏                               | 截图 + 单测                                                                                                 |
| 10  | 页面只用第 6 节的共用组件，没有自己拼导航栏、入口栏、列表行                                | 读 diff                                                                                                     |
| 11  | 没有解释性说明小字；空状态只写事实                                                         | 截图逐页看                                                                                                  |
| 12  | 输入框字号 16px                                                                            | 测计算后的字号                                                                                              |
| 13  | 有写入的页面按卡片“状态与保存”实现保存时机、离页、失败提示、读写一致                       | 卡片“状态与保存”为“无写入”时写不适用                                                                        |
| 14  | 减少动态效果：模拟 `prefers-reduced-motion: reduce` 时按第 7、8 节最后一列                 | 截图或录屏                                                                                                  |
| 15  | 截图：390 宽浅色，改动页面改动前后各一张，固定占位数据、浏览器版本、DPR                    | 附件编号；写明 Chromium 版本、DPR、视口、模拟的安全区                                                       |
| 16  | 深色截图、1440 宽截图                                                                      | 写“不适用（只做浅色手机端）”                                                                                |
| 17  | 未核项如实写出（如真机“添加到主屏幕”、WebKit 渲染、振动）                                  | 交付的“已知缺口”                                                                                            |
