# 安卓壳（FEY-C-82 实验，不合并）

把 `apps/mobile` 的网页打进 Capacitor 9 安卓壳，出一个旁加载用的调试安装包，连测试服 `fey-test.gensen.cn`。

## 怎么接的

- 网页文件打进安装包（`FEY_NATIVE_SHELL=1` 构建到 `apps/mobile/dist-native`，不带 Service Worker）。
- 页面网址用测试服的域名（`server.hostname`），`MainActivity` 把同域名下 `/api/` 开头的请求交给 WebView 正常发到测试服，其余从包里读。接口、照片、登录 Cookie、邀请链接都和浏览器里一样同源，服务端不用改。换服务器：构建时设 `FEY_SERVER_HOST`。
- 振动：`apps/mobile/src/native/vibrate.ts` 在壳里把 `navigator.vibrate` 换成 Haptics 插件；浏览器里不改。
- 返回键：`@capacitor/app` 默认行为，页面能后退就后退，否则退出。

## 打包

需要 JDK 21+ 和 Android SDK（`platforms;android-36`、`build-tools;36.1.0`）。

```sh
export JAVA_HOME=<JDK 21 目录>
export ANDROID_HOME=/opt/android-sdk          # 默认就是这个
export GRADLE_USER_HOME=<可写目录>/gradle      # 家目录不可写时
export ANDROID_USER_HOME=<可写目录>/android    # 调试签名的 debug.keystore 放这里
pnpm install
pnpm --filter @friends-eye/android-shell apk
```

产出在 `apps/android-shell/release/`：`friends-eye-<版本>-android-debug.apk` 和 `.sha256`。

调试签名的钥匙在 `ANDROID_USER_HOME/debug.keystore`，换机器或删掉它再打的包签名不同，手机上要先卸载旧包才能装。
