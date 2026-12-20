import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocalDiskPhotoStore } from "../src/storage/photo-store.js";

const ID = "0a1b2c3d-1111-4222-8333-444455556666";
let root: string;
let store: LocalDiskPhotoStore;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fey-store-"));
  store = new LocalDiskPhotoStore(root);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("本机磁盘照片存储", () => {
  it("按编号前两位分目录存两份规格，能读回、能删掉，不留临时文件", async () => {
    await store.save(ID, { full: Buffer.from("full"), thumb: Buffer.from("thumb") });
    expect(readdirSync(join(root, "0a")).sort()).toEqual([`${ID}.full.jpg`, `${ID}.thumb.jpg`]);
    expect((await store.read(ID, "full"))?.toString()).toBe("full");
    expect((await store.read(ID, "thumb"))?.toString()).toBe("thumb");
    await store.remove(ID);
    expect(readdirSync(join(root, "0a"))).toEqual([]);
    expect(await store.read(ID, "full")).toBeNull();
    await expect(store.remove(ID)).resolves.toBeUndefined();
  });

  it("编号不是 UUID 格式时拒绝，挡住拼出目录外的路径", async () => {
    for (const bad of ["../../etc/passwd", "a/b", "", `${ID}/..`]) {
      await expect(store.read(bad, "full")).rejects.toThrow(/格式不对/);
      await expect(store.save(bad, { full: Buffer.from(""), thumb: Buffer.from("") })).rejects.toThrow(/格式不对/);
    }
  });
});
