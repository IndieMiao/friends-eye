import type { PhotoImageInfo } from "@friends-eye/shared";
import { asc, eq, inArray } from "drizzle-orm";
import { photoImages } from "../db/schema.js";
import type { Q } from "./accounts.js";

/**
 * 一批照片（FEY-C-87）里第二张起的几张，按发出时的顺序；第一张就是照片本身，不在这里。
 * 升级前的单张照片没有记录，得到空列表。
 */
export function loadBatchImages(q: Q, photoIds: readonly string[]): (photoId: string) => PhotoImageInfo[] {
  const byPhoto = new Map<string, PhotoImageInfo[]>();
  if (photoIds.length > 0) {
    const rows = q
      .select({
        id: photoImages.id,
        photoId: photoImages.photoId,
        width: photoImages.width,
        height: photoImages.height,
        thumbWidth: photoImages.thumbWidth,
        thumbHeight: photoImages.thumbHeight,
      })
      .from(photoImages)
      .where(inArray(photoImages.photoId, [...new Set(photoIds)]))
      .orderBy(asc(photoImages.photoId), asc(photoImages.position))
      .all();
    for (const row of rows) {
      if (row.photoId === null) continue;
      const list = byPhoto.get(row.photoId) ?? [];
      list.push({
        id: row.id,
        full: { width: row.width, height: row.height },
        thumb: { width: row.thumbWidth, height: row.thumbHeight },
      });
      byPhoto.set(row.photoId, list);
    }
  }
  return (photoId) => byPhoto.get(photoId) ?? [];
}

/** 一批里全部照片文件的编号（含第一张）：撤回、移除时一起从磁盘删掉。 */
export function batchFileIds(q: Q, photoId: string): string[] {
  const rows = q.select({ id: photoImages.id }).from(photoImages).where(eq(photoImages.photoId, photoId)).all();
  return [photoId, ...rows.map((row) => row.id)];
}
