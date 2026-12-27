# 安卓壳

把 `apps/mobile` 的手机网页打进 Capacitor 9 安卓壳，出一个旁加载用的调试安装包（包名 `cn.gensen.friendseye.dev`），默认连测试服 `fey-test.gensen.cn`。网页版和服务端不受影响：只有设了 `FEY_NATIVE_SHELL=1` 的构建才会改动手机端产物。

## 怎么接的

- 网页文件打进安装包（`FEY_NATIVE_SHELL=1` 构建到 `apps/mobile/dist-native`，不带 Service Worker）。
- 页面网址用服务器的域名（`capacitor.config.ts` 的 `server.hostname`），`MainActivity` 把同域名下 `/api/` 开头的请求交给 WebView 正常发到服务器，其余从包里读。接口、照片、登录 Cookie、邀请链接都和浏览器里一样同源，服务端不用改。
- 振动：`apps/mobile/src/native/vibrate.ts` 在壳里把 `navigator.vibrate` 换成 Haptics 插件；浏览器里没有 `window.Capacitor`，不改。
- 返回键：`@capacitor/app` 默认行为，页面能后退就后退，否则退出。
- 版本号：versionName 取仓库根目录 `package.json` 的 `version`；versionCode = 主版本 × 10000 + 次版本 × 100 + 修订号（0.4.1 → 401）。升版本时照常改根目录和各包的 `package.json`（含本目录的），不用再单独改安卓工程。

## 需要什么

| 东西        | 版本                                                              | 说明                                                                       |
| ----------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| JDK         | 21 或更新                                                         | Capacitor 9 / AGP 9 要求。`JAVA_HOME` 指向它；没设时用 `PATH` 里的 `java`  |
| Android SDK | `platforms;android-36`、`build-tools;36.1.0`                      | `ANDROID_HOME`（或 `ANDROID_SDK_ROOT`）指向 SDK 目录。SDK 目录可以是只读的 |
| Node / pnpm | 和仓库其余部分一样                                                | 先在仓库根目录 `pnpm install`                                              |
| 网络        | 首次构建要下载 Gradle 9.8.2 和 Maven 依赖（google、mavenCentral） | 下好后缓存在 `GRADLE_USER_HOME`，之后再打包不用联网                        |

SDK 版本写在 `android/gradle.properties`（`feyCompileSdk`、`feyBuildTools`），机器上装的是别的版本时不用改文件，用环境变量覆盖：

```sh
export ORG_GRADLE_PROJECT_feyCompileSdk=37        # 用 platforms;android-37（同时作为 targetSdk）
export ORG_GRADLE_PROJECT_feyBuildTools=37.0.0    # 用 build-tools;37.0.0
```

compileSdk 默认停在 36（Android 16），所以 `androidx.core` 用 1.17.0（1.19 起要求 compileSdk 37，见 `android/variables.gradle`）。改成 37 时可以一起把它升回 Capacitor 模板的 1.19.1。

## 打包

在仓库根目录：

```sh
export JAVA_HOME=<JDK 21 目录>
export ANDROID_HOME=<Android SDK 目录>
pnpm install
pnpm android:apk
```

`pnpm android:apk` 就是 `pnpm --filter @friends-eye/android-shell apk`，依次做：构建手机端网页 → `cap sync android` → `gradlew assembleDebug` → 用 `aapt2` 核对包名、versionName、versionCode → 拷到 `release/`。

产出在 `apps/android-shell/release/`：`friends-eye-<版本>-android-debug.apk` 和 `.sha256`（sha256sum 格式）。`release/`、`apps/mobile/dist-native/` 和安卓工程的 `build/`、`.gradle/` 都不进仓库。

可以调的环境变量：

| 环境变量               | 作用                                                                                                      | 默认值                |
| ---------------------- | --------------------------------------------------------------------------------------------------------- | --------------------- |
| `FEY_SERVER_HOST`      | 安装包连哪个服务器（只写域名，走 https）                                                                  | `fey-test.gensen.cn`  |
| `GRADLE_USER_HOME`     | Gradle 和依赖的缓存目录；家目录不可写时设成可写目录                                                       | `~/.gradle`           |
| `ANDROID_USER_HOME`    | 调试签名钥匙 `debug.keystore` 放在这里，没有时 Gradle 自动生成                                            | `~/.android`          |
| `FEY_GRADLE_DIST_ZIP`  | 打包机下载 `services.gradle.org` 很慢时，指向事先下好的 `gradle-9.8.2-all.zip`，脚本把它放进 wrapper 缓存 | 不设，由 wrapper 下载 |
| `ORG_GRADLE_PROJECT_*` | 覆盖 `android/gradle.properties` 里的 SDK 版本，见上一节                                                  | 不设                  |

Gradle zip 无论是 wrapper 下载的还是 `FEY_GRADLE_DIST_ZIP` 给的，都按 `android/gradle/wrapper/gradle-wrapper.properties` 里的 `distributionSha256Sum` 校验，对不上就不用。

## 装到手机上

- 安装包用调试签名。签名钥匙是打包机 `ANDROID_USER_HOME/debug.keystore`，换一台机器、或者删掉它再打的包，签名就和之前不同。**手机上装过签名不同的旧包（例如以前的测试包）时，要先卸载旧包再装**，否则系统会提示“应用未安装”或签名冲突。卸载后要重新登录，账号和数据都在服务器上，不受影响。
- 用 `adb install release/friends-eye-<版本>-android-debug.apk`，或者把文件传到手机上点开安装（要允许“安装未知应用”）。
- 同一台打包机、同一个钥匙连着打的包可以直接覆盖安装（versionCode 跟着版本号变大）。

仓库里没有、也不要放任何签名钥匙、keystore 或凭据。

## 已知限制

- 只有调试包：没有固定的发布签名，没有上架应用商店，没有 CI 自动出包，不在线更新（新版本要重新装包）。
- 包里开了 WebView 调试（`webContentsDebuggingEnabled`），方便用电脑 Chrome 的 `chrome://inspect` 排查，正式发布前要关。
- 保存原图在壳里大概率不行；邀请页没有调用系统分享的按钮；应用图标和启动图还是 Capacitor 默认的。
- 只做安卓，没有 iPhone 壳。
