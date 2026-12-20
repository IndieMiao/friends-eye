import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PhotoVariant } from "@friends-eye/shared";

/** 照片文件的存取接口；以后要换对象存储只换实现（FEY-C-2 方案 2.5）。 */
export interface PhotoStore {
  /** 写入一张照片的全部规格；任何一份写失败都不留下半张。 */
  save(photoId: string, files: Record<PhotoVariant, Buffer>): Promise<void>;
  /** 读出某个规格；文件不存在时返回 null。 */
  read(photoId: string, variant: PhotoVariant): Promise<Buffer | null>;
  /** 删除一张照片的全部规格；不存在也不报错。 */
  remove(photoId: string): Promise<void>;
}

const VARIANTS: readonly PhotoVariant[] = ["full", "thumb"];
/** 照片编号是 randomUUID，只接受这个格式，拼路径前先挡住 ../ 一类的输入。 */
const PHOTO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assertPhotoId(photoId: string): void {
  if (!PHOTO_ID.test(photoId)) throw new Error(`照片编号格式不对：${photoId}`);
}

/**
 * 本机磁盘实现：存在 `<根目录>/<编号前两位>/<编号>.<规格>.jpg`。
 * 先写临时文件再改名，读的人不会读到写了一半的文件。
 */
export class LocalDiskPhotoStore implements PhotoStore {
  constructor(readonly root: string) {}

  private dir(photoId: string): string {
    return join(this.root, photoId.slice(0, 2));
  }

  private path(photoId: string, variant: PhotoVariant): string {
    return join(this.dir(photoId), `${photoId}.${variant}.jpg`);
  }

  async save(photoId: string, files: Record<PhotoVariant, Buffer>): Promise<void> {
    assertPhotoId(photoId);
    await mkdir(this.dir(photoId), { recursive: true, mode: 0o700 });
    try {
      for (const variant of VARIANTS) {
        const target = this.path(photoId, variant);
        const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
        try {
          await writeFile(temp, files[variant], { mode: 0o600, flag: "wx" });
          await rename(temp, target);
        } finally {
          await rm(temp, { force: true });
        }
      }
    } catch (error) {
      await this.remove(photoId);
      throw error;
    }
  }

  async read(photoId: string, variant: PhotoVariant): Promise<Buffer | null> {
    assertPhotoId(photoId);
    try {
      return await readFile(this.path(photoId, variant));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async remove(photoId: string): Promise<void> {
    assertPhotoId(photoId);
    await Promise.all(VARIANTS.map((variant) => rm(this.path(photoId, variant), { force: true })));
  }
}
