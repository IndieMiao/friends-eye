import type { CapacitorConfig } from "@capacitor/cli";

/**
 * 安卓壳（FEY-C-82 实验）：网页文件打进安装包，页面的网址就是测试服的域名，
 * 所以 /api 请求、登录 Cookie 和邀请链接都和浏览器里一样是同源的；
 * /api/ 开头的请求由 MainActivity 放行到真正的测试服，其余从包里读。
 */
const serverHost = process.env.FEY_SERVER_HOST ?? "fey-test.gensen.cn";

const config: CapacitorConfig = {
  appId: "cn.gensen.friendseye.dev",
  appName: "朋友眼里的我",
  webDir: "../mobile/dist-native",
  backgroundColor: "#ffffff",
  server: { androidScheme: "https", hostname: serverHost },
  android: { webContentsDebuggingEnabled: true },
  plugins: {
    SystemBars: { style: "LIGHT", initialViewportFitValueHint: "cover" },
  },
};

export default config;
