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

`pnpm android:apk` 就是 `pnpm --filter @friends-eye/android-shell apk`，依次做：找到签名钥匙并用 `keytool` 核对证书指纹 → 构建手机端网页 → `cap sync android` → `gradlew assembleDebug`（用这把钥匙签名）→ 用 `apksigner` 核对安装包的签名证书、用 `aapt2` 核对包名、versionName、versionCode → 拷到 `release/`。第一次在一台机器上打包前，先按下一节放好钥匙。

产出在 `apps/android-shell/release/`：`friends-eye-<版本>-android-debug.apk` 和 `.sha256`（sha256sum 格式）。`release/`、`apps/mobile/dist-native/` 和安卓工程的 `build/`、`.gradle/` 都不进仓库。

可以调的环境变量：

| 环境变量               | 作用                                                                                                      | 默认值                |
| ---------------------- | --------------------------------------------------------------------------------------------------------- | --------------------- |
| `FEY_SERVER_HOST`      | 安装包连哪个服务器（只写域名，走 https）                                                                  | `fey-test.gensen.cn`  |
| `GRADLE_USER_HOME`     | Gradle 和依赖的缓存目录；家目录不可写时设成可写目录                                                       | `~/.gradle`           |
| `ANDROID_USER_HOME`    | Android 工具的用户目录（分析设置等）；`pnpm android:apk` 的签名钥匙不放这里，见“签名钥匙”一节             | `~/.android`          |
| `FEY_GRADLE_DIST_ZIP`  | 打包机下载 `services.gradle.org` 很慢时，指向事先下好的 `gradle-9.8.2-all.zip`，脚本把它放进 wrapper 缓存 | 不设，由 wrapper 下载 |
| `ORG_GRADLE_PROJECT_*` | 覆盖 `android/gradle.properties` 里的 SDK 版本，见上一节                                                  | 不设                  |

Gradle zip 无论是 wrapper 下载的还是 `FEY_GRADLE_DIST_ZIP` 给的，都按 `android/gradle/wrapper/gradle-wrapper.properties` 里的 `distributionSha256Sum` 校验，对不上就不用。

签名钥匙相关的环境变量见下一节。

## 签名钥匙

安装包固定用打包机上一个长期目录里的同一把调试钥匙签名，签名证书就每次都一样：发布配置里登记的测试证书对得上，手机上能直接覆盖安装新版本。钥匙只放在打包机上，**钥匙文件、口令都不进仓库、不传到卡上、不贴进日志**；证书指纹是公开信息，可以写进卡片和文档。

`pnpm android:apk` 每次出包：

1. 找钥匙：默认 `~/.local/share/friends-eye/android/debug.keystore`。**没有就停止出包**，提示怎么放，不会自动生成一把新的（否则签名就和已发出的包不同了）。
2. 用 `keytool` 读出钥匙里证书的 SHA-256 指纹，和期望指纹比对。**没配期望指纹、或者对不上，都停止出包**；对不上时两个指纹都会写出来。
3. Gradle 用这把钥匙签名（`android/app/build.gradle` 的 `signingConfigs.debug` 读脚本传过去的环境变量）。
4. 出包后再用 `apksigner` 核对：安装包只有一个签名者，证书就是期望的那张。

| 环境变量                        | 作用                                                           | 默认值                                              |
| ------------------------------- | -------------------------------------------------------------- | --------------------------------------------------- |
| `FEY_ANDROID_KEYSTORE`          | 钥匙文件路径（相对路径按执行命令的目录算）                     | `~/.local/share/friends-eye/android/debug.keystore` |
| `FEY_ANDROID_CERT_SHA256`       | 期望的证书 SHA-256 指纹，64 位十六进制，带不带冒号、大小写都行 | 不设，读钥匙旁边的 `<钥匙文件>.cert-sha256`         |
| `FEY_ANDROID_KEY_ALIAS`         | 钥匙里的别名                                                   | `androiddebugkey`                                   |
| `FEY_ANDROID_KEYSTORE_PASSWORD` | 钥匙文件的口令                                                 | `android`                                           |
| `FEY_ANDROID_KEY_PASSWORD`      | 钥匙本身的口令                                                 | 同 `FEY_ANDROID_KEYSTORE_PASSWORD`                  |

别名和口令的默认值是安卓调试钥匙的通用约定（Android Studio 自动生成的 `~/.android/debug.keystore` 也是这一套），不是秘密。钥匙换成别的口令时，口令只用环境变量给，不要写进仓库或任何提交的文件。脚本把口令交给 `keytool` 和 Gradle 时都走环境变量，不出现在命令行和输出里。

### 配期望指纹

推荐的默认做法：把指纹写在钥匙旁边的文件里，一行，和钥匙同一个目录：

```sh
echo '<证书 SHA-256 指纹>' > ~/.local/share/friends-eye/android/debug.keystore.cert-sha256
```

也可以每次用环境变量 `FEY_ANDROID_CERT_SHA256` 给，环境变量优先。这个指纹要和发布配置里登记的测试证书（外发预检的 `test_certificate_sha256`）是同一个值；换钥匙时两处一起改。

读出一把钥匙的指纹（核对、写期望指纹时用）：

```sh
keytool -list -v -keystore ~/.local/share/friends-eye/android/debug.keystore -alias androiddebugkey -storepass android | grep SHA256
```

### 第一次建钥匙

一台打包机上还没有固定钥匙、也没有可以迁移的旧钥匙时，由打包机的管理员建一把：

```sh
mkdir -p ~/.local/share/friends-eye/android
chmod 700 ~/.local/share/friends-eye/android
keytool -genkeypair -v -keystore ~/.local/share/friends-eye/android/debug.keystore \
  -storetype PKCS12 -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=Android Debug,O=Android,C=US" -storepass android -keypass android
chmod 600 ~/.local/share/friends-eye/android/debug.keystore
```

然后按上面读出指纹，写进 `debug.keystore.cert-sha256`，并把发布配置里登记的测试证书改成这个指纹。**新钥匙签的第一个包，和以前任何包的签名都不同，装过旧包的手机要卸载一次**；之后同一把钥匙出的包都能直接覆盖安装。

### 迁移到另一台打包机

把 `debug.keystore` 和 `debug.keystore.cert-sha256` 两个文件原样拷到新机器的同一个目录（或用 `FEY_ANDROID_KEYSTORE` 指向的位置），目录权限 700、钥匙文件权限 600，例如：

```sh
ssh 新打包机 'mkdir -p ~/.local/share/friends-eye/android && chmod 700 ~/.local/share/friends-eye/android'
scp -p ~/.local/share/friends-eye/android/debug.keystore ~/.local/share/friends-eye/android/debug.keystore.cert-sha256 \
  新打包机:~/.local/share/friends-eye/android/
```

只走 `scp` / `ssh` 这类加密通道，不要经过聊天、卡片附件、仓库或共享文件库。拷过去后在新机器上用上面的 `keytool` 命令读一次指纹，和 `debug.keystore.cert-sha256` 对一下。迁移不换证书，用户不用卸载。

钥匙要备份：丢了只能新建一把，所有用户都得卸载一次重装。备份同样只放在打包机管理员自己掌握的加密位置。

## 装到手机上

- 安装包用调试签名，钥匙固定（见“签名钥匙”一节）。固定钥匙以前打的包（0.4.1 及更早）每次签名都不同，**手机上装过签名不同的旧包时，要先卸载旧包再装**，否则系统会提示“应用未安装”或签名冲突。卸载后要重新登录，账号和数据都在服务器上，不受影响。
- 用 `adb install release/friends-eye-<版本>-android-debug.apk`，或者把文件传到手机上点开安装（要允许“安装未知应用”）。
- 同一把固定钥匙打的包可以直接覆盖安装（versionCode 跟着版本号变大），换打包机时按“迁移到另一台打包机”拷钥匙就不受影响。

仓库里没有、也不要放任何签名钥匙、keystore、口令或凭据。

## 已知限制

- 只有调试包：没有正式的发布签名，没有上架应用商店，没有 CI 自动出包，不在线更新（新版本要重新装包）。
- 包里开了 WebView 调试（`webContentsDebuggingEnabled`），方便用电脑 Chrome 的 `chrome://inspect` 排查，正式发布前要关。
- 保存原图在壳里大概率不行；邀请页没有调用系统分享的按钮；应用图标和启动图还是 Capacitor 默认的。
- 只做安卓，没有 iPhone 壳。
