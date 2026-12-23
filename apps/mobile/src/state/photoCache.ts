/**
 * 照片缓存（FEY-C-91）：看过的照片文件由 Service Worker 存进 Cache Storage 的 PHOTO_CACHE_NAME，
 * 之后再显示、关掉再打开都直接从本机读，不再下载。不设超期，不自动清理，退出登录也不清，
 * 只在“设置 › 清理照片缓存”里手动清（所有者在 FEY-C-83 定的）。规则在 vite.config.ts 的 runtimeCaching。
 * 本文件不引用别的模块：vite.config.ts 也从这里取缓存名和地址规则。
 */

/** 照片文件存在哪个缓存里。 */
export const PHOTO_CACHE_NAME = "fey-photos";

/** 照片文件的地址（CHAT_API_PATHS.photoImage）：原图和缩略图都存，讨论、评论等接口不存。 */
export const PHOTO_URL_PATTERN = /\/api\/groups\/[^/?#]+\/photos\/[^/?#]+\/image\/(?:full|thumb)$/;

/** 这个浏览器能不能统计和清理照片缓存（没有 Cache Storage 时设置里不显示这一项）。 */
export function photoCacheSupported(): boolean {
  return typeof window !== "undefined" && "caches" in window;
}

/** 照片缓存一共占了多少字节；按返回头的 content-length 算，没有时读出来量。 */
export async function photoCacheBytes(): Promise<number> {
  if (!(await caches.has(PHOTO_CACHE_NAME))) return 0;
  const cache = await caches.open(PHOTO_CACHE_NAME);
  let total = 0;
  for (const request of await cache.keys()) {
    const response = await cache.match(request);
    if (!response) continue;
    const length = Number(response.headers.get("content-length"));
    total += Number.isFinite(length) && length > 0 ? length : (await response.blob()).size;
  }
  return total;
}

/** 清掉全部照片缓存；之后再看照片会重新下载、重新存。 */
export async function clearPhotoCache(): Promise<void> {
  await caches.delete(PHOTO_CACHE_NAME);
}

/** 占用大小的写法：0 KB、512 KB、12.3 MB、1.2 GB。 */
export function formatBytes(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 1024) return `${bytes > 0 ? Math.max(1, Math.round(kb)) : 0} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/**
 * 向浏览器申请持久存储，空间紧张时尽量不把照片缓存清掉。浏览器不支持、已经是持久的或不批准都照常用。
 * 启动时调一次；Chrome、Safari 按自己的规则直接批准或不批准，Firefox 会弹一次询问。
 */
export async function requestPersistentStorage(): Promise<void> {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  if (!storage?.persist || !storage.persisted) return;
  try {
    if (!(await storage.persisted())) await storage.persist();
  } catch {
    // 申请不到不影响缓存本身。
  }
}
