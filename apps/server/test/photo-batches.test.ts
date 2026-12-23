import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CHAT_DEFAULTS, type PhotoInfo } from "@friends-eye/shared";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildTestApp,
  join as joinGroup,
  type SeededGroup,
  seedGroup,
  sendBatch,
  stagePhoto,
  type TestApp,
  tick,
  uploadPhoto,
} from "./helpers.js";

let t: TestApp;
let group: SeededGroup;
beforeEach(async () => {
  t = buildTestApp();
  group = await seedGroup(t);
});
afterEach(async () => {
  await t.close();
});

/** 宽 width、高 20 的纯色图：用宽度认出是哪一张。 */
function image(width: number): Promise<Buffer> {
  return sharp({ create: { width, height: 20, channels: 3, background: "#808080" } })
    .jpeg()
    .toBuffer();
}

function storedFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(name);
    }
  };
  walk(t.photoDir);
  return out.sort();
}

function get(url: string, cookie?: string) {
  return t.app.inject({ method: "GET", url, ...(cookie ? { headers: { cookie } } : {}) });
}

/** 先传上去一张，返回上传编号。 */
async function stage(width: number, cookie = group.owner.cookie, groupId = group.groupId): Promise<string> {
  const response = await stagePhoto(t, groupId, cookie, await image(width));
  if (response.statusCode !== 201) throw new Error(`没传上：${response.body}`);
  return response.json().id;
}

const imageUrl = (photo: PhotoInfo, index: number, variant = "full") => {
  const id = photo.images[index]?.id as string;
  return id === photo.id
    ? `/api/groups/${photo.groupId}/photos/${photo.id}/image/${variant}`
    : `/api/groups/${photo.groupId}/photos/${photo.id}/images/${id}/${variant}`;
};

describe("一批照片（FEY-C-87）", () => {
  it("先逐张传上去，再按选定的顺序一起发出：整批是一张照片卡，聊天、照片墙、讨论读到的是同一批", async () => {
    const a = await stage(40);
    const b = await stage(50);
    const c = await stage(60);
    const response = await sendBatch(t, group.groupId, group.owner.cookie, [b, c, a], {
      caption: " 一桌菜 ",
      clientId: "batch-1",
    });
    expect(response.statusCode).toBe(201);
    const item = response.json();
    const photo: PhotoInfo = item.photo;
    // 第一张就是照片本身：编号、宽高都是它的；配文、回应、评论算在整批上。
    expect(photo.id).toBe(b);
    expect(photo.caption).toBe("一桌菜");
    expect(photo.full).toEqual({ width: 50, height: 20 });
    expect(photo.images.map((one) => one.id)).toEqual([b, c, a]);
    expect(photo.images.map((one) => one.full.width)).toEqual([50, 60, 40]);

    for (const [index, width] of [50, 60, 40].entries()) {
      for (const variant of ["full", "thumb"]) {
        const served = await get(imageUrl(photo, index, variant), group.owner.cookie);
        expect(served.statusCode).toBe(200);
        expect(served.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
        expect((await sharp(served.rawPayload).metadata()).width).toBe(width);
      }
    }

    tick(t);
    const friend = await joinGroup(t, group.groupId, group.owner.cookie, "小满");
    const timeline = (await get(`/api/groups/${group.groupId}/messages`, group.owner.cookie)).json();
    expect(timeline.items.find((one: { kind: string }) => one.kind === "photo").photo.images).toEqual(photo.images);
    const feed = (await get("/api/photos", group.owner.cookie)).json();
    expect(feed.photos[0].images).toEqual(photo.images);
    const discussion = (await get(`/api/groups/${group.groupId}/photos/${b}`, group.owner.cookie)).json();
    expect(discussion.photo.images).toEqual(photo.images);
    // 入群前发的这批，新成员一张都读不到。
    expect((await get(imageUrl(photo, 1), friend.cookie)).statusCode).toBe(403);

    // 同一个 clientId 重发：返回第一次发出的那批，不重复发。
    const again = await sendBatch(t, group.groupId, group.owner.cookie, [b, c, a], { clientId: "batch-1" });
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(item.id);
    expect(storedFiles()).toHaveLength(6);
  });

  it("升级前的单张照片按一批一张读出", async () => {
    const response = await uploadPhoto(t, group.groupId, group.owner.cookie, await image(30));
    const { photo } = response.json();
    expect(photo.images).toEqual([{ id: photo.id, full: photo.full, thumb: photo.thumb }]);
  });

  it("张数、重复和格式不对时拒绝；用不了的上传编号写明是哪几个，整批都不发", async () => {
    const a = await stage(40);
    const b = await stage(50);
    expect((await sendBatch(t, group.groupId, group.owner.cookie, [])).statusCode).toBe(400);
    const ten = Array.from({ length: CHAT_DEFAULTS.photoBatchMax + 1 }, () => a);
    expect((await sendBatch(t, group.groupId, group.owner.cookie, ten)).statusCode).toBe(400);
    const twice = await sendBatch(t, group.groupId, group.owner.cookie, [a, a]);
    expect(twice.statusCode).toBe(400);
    expect(twice.json().message).toBe("同一张照片放了两次");
    const long = await sendBatch(t, group.groupId, group.owner.cookie, [a], { caption: "字".repeat(501) });
    expect(long.statusCode).toBe(400);

    // 别人传的、别的群传的、不存在的都算找不到。
    const friend = await joinGroup(t, group.groupId, group.owner.cookie, "小满");
    const theirs = await stage(60, friend.cookie);
    const other = await seedGroup(t, "404 宿舍", "小鹿");
    const elsewhere = await stage(70, other.owner.cookie, other.groupId);
    const unknown = "00000000-0000-4000-8000-000000000000";
    const missing = await sendBatch(t, group.groupId, group.owner.cookie, [a, theirs, b, elsewhere, unknown]);
    expect(missing.statusCode).toBe(409);
    expect(missing.json()).toMatchObject({
      error: "photo_upload_missing",
      missingUploads: [theirs, elsewhere, unknown],
    });
    expect((await get(`/api/groups/${group.groupId}/messages`, group.owner.cookie)).json().items).toEqual([]);

    // 发出去过的不能再用在另一批里。
    expect((await sendBatch(t, group.groupId, group.owner.cookie, [a, b])).statusCode).toBe(201);
    const reused = await sendBatch(t, group.groupId, group.owner.cookie, [b]);
    expect(reused.statusCode).toBe(409);
    expect(reused.json().missingUploads).toEqual([b]);
  });

  it("先传那一步只收照片文件；不是成员 403、没登录 401，都不留文件", async () => {
    const other = await seedGroup(t, "404 宿舍", "小鹿");
    expect((await stagePhoto(t, group.groupId, other.owner.cookie, await image(40))).statusCode).toBe(403);
    expect((await stagePhoto(t, group.groupId, null, await image(40))).statusCode).toBe(401);
    const withCaption = await stagePhoto(t, group.groupId, group.owner.cookie, await image(40), { caption: "配文" });
    expect(withCaption.statusCode).toBe(400);
    const notImage = await stagePhoto(t, group.groupId, group.owner.cookie, Buffer.from("不是图片"));
    expect(notImage.statusCode).toBe(415);
    expect(storedFiles()).toEqual([]);
  });

  it("传上去一天还没发出的算过期：发不出去，下一次上传时连文件一起清掉", async () => {
    const old = await stage(40);
    tick(t, CHAT_DEFAULTS.photoUploadTtlMs + 1000);
    const missing = await sendBatch(t, group.groupId, group.owner.cookie, [old]);
    expect(missing.statusCode).toBe(409);
    expect(missing.json().missingUploads).toEqual([old]);
    const fresh = await stage(50);
    expect(storedFiles()).toEqual([`${fresh}.full.jpg`, `${fresh}.thumb.jpg`]);
  });

  it("一个人同时留着的没发出的照片有上限", async () => {
    const one = await image(40);
    for (let index = 0; index < CHAT_DEFAULTS.photoUploadPendingMax; index += 1) {
      expect((await stagePhoto(t, group.groupId, group.owner.cookie, one)).statusCode).toBe(201);
    }
    const over = await stagePhoto(t, group.groupId, group.owner.cookie, one);
    expect(over.statusCode).toBe(429);
    expect(over.json().error).toBe("rate_limited");
  });

  it("批里的照片只能用它所在那一批的地址读；撤回整批时文件全部删掉", async () => {
    const a = await stage(40);
    const b = await stage(50);
    const first = (await sendBatch(t, group.groupId, group.owner.cookie, [a, b])).json().photo as PhotoInfo;
    const c = await stage(60);
    const d = await stage(70);
    const second = (await sendBatch(t, group.groupId, group.owner.cookie, [c, d])).json().photo as PhotoInfo;
    const pending = await stage(80);
    // 别的批里的、还没发出的，都不能当作这一批里的照片来读。
    for (const id of [d, pending]) {
      const response = await get(
        `/api/groups/${group.groupId}/photos/${first.id}/images/${id}/full`,
        group.owner.cookie,
      );
      expect(response.statusCode).toBe(403);
    }
    const outsider = await seedGroup(t, "404 宿舍", "小鹿");
    expect((await get(imageUrl(first, 1), outsider.owner.cookie)).statusCode).toBe(403);

    const withdrawn = await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/photos/${first.id}/withdraw`,
      headers: { cookie: group.owner.cookie },
    });
    expect(withdrawn.statusCode).toBe(200);
    expect((await get(imageUrl(first, 1), group.owner.cookie)).statusCode).toBe(403);
    expect(storedFiles()).toEqual([c, d, pending].flatMap((id) => [`${id}.full.jpg`, `${id}.thumb.jpg`]).sort());
    expect(readFileSync(join(t.photoDir, d.slice(0, 2), `${d}.full.jpg`)).length).toBeGreaterThan(0);
    expect(second.images).toHaveLength(2);
  });
});
