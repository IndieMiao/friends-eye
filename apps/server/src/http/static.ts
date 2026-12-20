import { createReadStream, existsSync, type Stats, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance, FastifyReply } from "fastify";

/**
 * 后端顺带提供手机端的构建产物（部署说明见 docs/deploy.md）：
 * - 有这个文件就原样返回；
 * - 没有、且路径最后一段不带扩展名（前端路由，比如 /groups/abc），回退到 index.html，刷新任意页面都能打开；
 * - /api 下的路径一律不碰，没有的接口照常 404。
 */

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

/** Vite 输出到 assets/ 的文件名带内容哈希，可以长期缓存；其余（index.html、sw.js、清单等）每次都要向服务器确认。 */
const IMMUTABLE = "public, max-age=31536000, immutable";
const REVALIDATE = "no-cache";

/**
 * 打包后的默认位置：后端包根目录下的 public/（编译后本文件在 dist/src/http/）。
 * 里面没有 index.html 就当没有前端，不提供静态文件（本机开发时前端由 Vite 提供）。
 */
export function defaultStaticDir(): string | undefined {
  for (const relative of ["../../public", "../../../public"]) {
    const candidate = fileURLToPath(new URL(relative, import.meta.url));
    if (existsSync(`${candidate}/index.html`)) return candidate;
  }
  return undefined;
}

function isApiPath(path: string): boolean {
  return path === "/api" || path.startsWith("/api/");
}

function fileStats(path: string): Stats | undefined {
  try {
    const stats = statSync(path);
    return stats.isFile() ? stats : undefined;
  } catch {
    return undefined;
  }
}

function sendFile(reply: FastifyReply, path: string, stats: Stats, cacheControl: string): FastifyReply {
  return reply
    .header("content-type", CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream")
    .header("content-length", stats.size)
    .header("cache-control", cacheControl)
    .header("x-content-type-options", "nosniff")
    .send(createReadStream(path));
}

/** 注册 GET /*：root 必须是含 index.html 的目录。 */
export function registerStaticFiles(app: FastifyInstance, root: string): void {
  const base = resolve(root);
  const index = resolve(base, "index.html");
  if (!fileStats(index)) throw new Error(`静态文件目录 ${base} 里没有 index.html`);

  app.get("/*", async (request, reply) => {
    const rawPath = request.url.split("?")[0] ?? "/";
    let path: string;
    try {
      path = decodeURIComponent(rawPath);
    } catch {
      return reply.callNotFound();
    }
    if (isApiPath(path) || path.includes("\0")) return reply.callNotFound();

    const target = resolve(base, `.${path}`);
    // 解析后跑到目录外（../）的一律不给。
    if (target !== base && !target.startsWith(base + sep)) return reply.callNotFound();
    const stats = fileStats(target);
    if (stats) {
      const immutable = target.startsWith(resolve(base, "assets") + sep);
      return sendFile(reply, target, stats, immutable ? IMMUTABLE : REVALIDATE);
    }
    // 带扩展名的是缺了的文件（比如旧版本的脚本），不要拿首页冒充。
    const last = path.split("/").pop() ?? "";
    if (extname(last) !== "") return reply.callNotFound();
    const indexStats = fileStats(index);
    if (!indexStats) return reply.callNotFound();
    return sendFile(reply, index, indexStats, REVALIDATE);
  });
}
