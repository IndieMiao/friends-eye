import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { PHOTO_CACHE_NAME, PHOTO_URL_PATTERN } from "./src/state/photoCache.js";
import { THEME_BACKGROUND } from "./src/theme/theme.js";

/** 后端地址，开发和预览时 /api 请求转发到这里。 */
const apiTarget = process.env.FEY_API_TARGET ?? "http://127.0.0.1:3000";
const proxy = { "/api": { target: apiTarget, changeOrigin: false } };
/** 打进安卓壳（apps/android-shell，FEY-C-82 实验）时不要 Service Worker，产物放 dist-native。 */
const nativeShell = process.env.FEY_NATIVE_SHELL === "1";

export default defineConfig({
  plugins: [
    react(),
    {
      // index.html 的 theme-color 只能写字面量，统一取 theme.ts 的值。
      name: "fey-theme-color",
      transformIndexHtml: (html) => html.replaceAll("%FEY_THEME_BACKGROUND%", THEME_BACKGROUND),
    },
    VitePWA({
      disable: nativeShell,
      registerType: "autoUpdate",
      includeAssets: ["apple-touch-icon.png"],
      manifest: {
        name: "朋友眼里的我",
        short_name: "朋友眼里的我",
        lang: "zh-CN",
        start_url: "/",
        display: "standalone",
        background_color: THEME_BACKGROUND,
        theme_color: THEME_BACKGROUND,
        icons: [
          { src: "pwa-192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // 接口请求不回退到首页；除了下面的照片文件，一律走网络，不进 Service Worker 缓存。
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // 照片文件长期存在本机（FEY-C-91）：有就直接用，不设条数和超期，只在设置里手动清理（src/state/photoCache.ts）。
            urlPattern: PHOTO_URL_PATTERN,
            handler: "CacheFirst",
            options: {
              cacheName: PHOTO_CACHE_NAME,
              // 只存成功读到的；没登录、无权访问的返回不存。
              cacheableResponse: { statuses: [200] },
              // 下载时绕过浏览器自己的缓存，照片只存在这一处，清理后再看就真的重新下载。
              fetchOptions: { cache: "no-store" },
            },
          },
        ],
        // Noto 动态表情的播放器按需下载（FEY-C-38），不进离线预缓存；素材 noto/*.json 本来就不在预缓存的类型里。
        globIgnores: ["**/node_modules/**/*", "**/lottie_light_canvas-*.js"],
      },
    }),
  ],
  resolve: {
    alias: {
      "@friends-eye/shared": fileURLToPath(new URL("../../packages/shared/src/index.ts", import.meta.url)),
    },
  },
  build: nativeShell ? { outDir: "dist-native" } : {},
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true, proxy },
});
