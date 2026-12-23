import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PHOTO_SETTINGS } from "../src/config.js";
import { postPhoto as postPhotoDomain } from "../src/domain/photos.js";
import { jpegWithLocation, readJpegMetadata, SAMPLE_MAKE } from "./fixtures/exif.js";
import {
  buildTestApp,
  join as joinGroup,
  type Member,
  multipart,
  type SeededGroup,
  seedGroup,
  sendText,
  type TestApp,
  tick,
  uploadPhoto,
} from "./helpers.js";

let t: TestApp;
let group: SeededGroup;
let sample: Buffer;
beforeEach(async () => {
  t = buildTestApp();
  group = await seedGroup(t);
  sample = await jpegWithLocation();
});
afterEach(async () => {
  await t.close();
});

/** 照片目录下的全部文件（相对路径）。 */
function storedFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(path.slice(t.photoDir.length + 1));
    }
  };
  walk(t.photoDir);
  return out.sort();
}

function get(url: string, cookie?: string) {
  return t.app.inject({ method: "GET", url, ...(cookie ? { headers: { cookie } } : {}) });
}

function comment(
  photoId: string,
  cookie: string,
  text: string,
  extra: Record<string, string> = {},
  groupId = group.groupId,
) {
  return t.app.inject({
    method: "POST",
    url: `/api/groups/${groupId}/photos/${photoId}/comments`,
    headers: { cookie },
    payload: { text, ...extra },
  });
}

async function postPhoto(groupId: string, cookie: string, caption?: string): Promise<{ id: string; photoId: string }> {
  const response = await uploadPhoto(t, groupId, cookie, sample, caption ? { caption } : {});
  if (response.statusCode !== 201) throw new Error(`发照片失败：${response.body}`);
  const body = response.json();
  return { id: body.id, photoId: body.photo.id };
}

describe("样例图", () => {
  it("确实带定位：EXIF 里有 GPS 经纬度、机型和方向，还有带 GPS 的 XMP", async () => {
    const meta = readJpegMetadata(sample);
    expect(meta.appSegments.map((s) => s.id)).toEqual(expect.arrayContaining(["Exif", "http://ns.adobe.com/xap/1.0/"]));
    expect(meta.ifd0Tags).toEqual([0x010f, 0x0112, 0x8825]);
    expect(meta.gpsTags).toEqual([1, 2, 3, 4]);
    const seen = await sharp(sample).metadata();
    expect(seen.orientation).toBe(6);
    expect(seen.exif).toBeDefined();
    expect(seen.xmp?.toString()).toContain("GPSLatitude");
    expect(sample.includes(Buffer.from(SAMPLE_MAKE))).toBe(true);
  });
});

describe("发照片", () => {
  it("成员发照片：存下的原图和缩略图都不含定位和任何元数据，方向已转正", async () => {
    const response = await uploadPhoto(t, group.groupId, group.owner.cookie, sample, { caption: " 面馆门头 " });
    expect(response.statusCode).toBe(201);
    const item = response.json();
    expect(item).toMatchObject({
      kind: "photo",
      groupId: group.groupId,
      author: { id: group.owner.userId, nickname: "阿哲" },
      photo: {
        groupId: group.groupId,
        caption: "面馆门头",
        // 样例是 64×32、方向 6，转正后是竖的 32×64。
        full: { width: 32, height: 64 },
        thumb: { width: 32, height: 64 },
        commentCount: 0,
      },
    });

    const photoId: string = item.photo.id;
    expect(storedFiles()).toEqual([
      `${photoId.slice(0, 2)}/${photoId}.full.jpg`,
      `${photoId.slice(0, 2)}/${photoId}.thumb.jpg`,
    ]);
    for (const variant of ["full", "thumb"]) {
      const stored = readFileSync(join(t.photoDir, photoId.slice(0, 2), `${photoId}.${variant}.jpg`));
      const meta = readJpegMetadata(stored);
      // 只允许 JFIF 的 APP0；没有 EXIF、XMP 等 APP1 段，也就没有 GPS。
      expect(meta.appSegments.filter((s) => s.marker !== 0xe0)).toEqual([]);
      expect(meta.gpsTags).toEqual([]);
      expect(stored.includes(Buffer.from("GPS"))).toBe(false);
      expect(stored.includes(Buffer.from(SAMPLE_MAKE))).toBe(false);
      const seen = await sharp(stored).metadata();
      expect(seen.format).toBe("jpeg");
      expect(seen.exif).toBeUndefined();
      expect(seen.xmp).toBeUndefined();
      expect(seen.orientation).toBeUndefined();
      expect([seen.width, seen.height]).toEqual([32, 64]);

      // 通过接口读出来的就是存下的这份。
      const served = await get(`/api/groups/${group.groupId}/photos/${photoId}/image/${variant}`, group.owner.cookie);
      expect(served.statusCode).toBe(200);
      expect(served.headers["content-type"]).toBe("image/jpeg");
      // 只许本机私有长期缓存，不许共享缓存存（FEY-C-91）。
      expect(served.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
      expect(served.rawPayload.equals(stored)).toBe(true);
    }
  });

  it("大图缩到长边 2560，缩略图长边 480；PNG 也收，存成 JPEG", async () => {
    const big = await sharp({ create: { width: 3000, height: 1500, channels: 4, background: "#33669980" } })
      .png()
      .toBuffer();
    const response = await uploadPhoto(t, group.groupId, group.owner.cookie, big);
    expect(response.statusCode).toBe(201);
    const { photo } = response.json();
    expect(photo.full).toEqual({ width: 2560, height: 1280 });
    expect(photo.thumb).toEqual({ width: 480, height: 240 });
    const served = await get(`/api/groups/${group.groupId}/photos/${photo.id}/image/thumb`, group.owner.cookie);
    expect((await sharp(served.rawPayload).metadata()).format).toBe("jpeg");
  });

  it("非成员发照片 403，不处理也不留文件；没登录 401", async () => {
    const other = await seedGroup(t, "404 宿舍", "小鹿");
    const response = await uploadPhoto(t, group.groupId, other.owner.cookie, sample);
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toBe("forbidden");
    expect((await uploadPhoto(t, group.groupId, null, sample)).statusCode).toBe(401);
    expect(storedFiles()).toEqual([]);
  });

  it("不是图片返回 415，超过大小上限返回 413，没带文件或带了别的字段返回 400", async () => {
    const notImage = await uploadPhoto(t, group.groupId, group.owner.cookie, Buffer.from("就是一段文字，不是图片"));
    expect(notImage.statusCode).toBe(415);
    expect(notImage.json().error).toBe("unsupported_image");

    const small = buildTestApp({}, ":memory:", { maxBytes: 1024 });
    try {
      const owner = await seedGroup(small);
      const big = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#808080" } })
        .jpeg({ quality: 100 })
        .toBuffer();
      expect(big.length).toBeGreaterThan(1024);
      const tooLarge = await uploadPhoto(small, owner.groupId, owner.owner.cookie, big);
      expect(tooLarge.statusCode).toBe(413);
      expect(tooLarge.json().error).toBe("photo_too_large");
    } finally {
      await small.close();
    }

    const noFile = multipart([{ name: "caption", value: "只有配文" }]);
    const noFileResponse = await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/photos`,
      payload: noFile.payload,
      headers: { ...noFile.headers, cookie: group.owner.cookie },
    });
    expect(noFileResponse.statusCode).toBe(400);

    const extra = await uploadPhoto(t, group.groupId, group.owner.cookie, sample, { groupId: "另一个群" });
    expect(extra.statusCode).toBe(400);

    const json = await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/photos`,
      headers: { cookie: group.owner.cookie },
      payload: { photo: "x" },
    });
    expect(json.statusCode).toBe(400);
    expect(storedFiles()).toEqual([]);
  });

  it("配文过长被拒绝；带同一个 clientId 重发只留一张", async () => {
    const long = await uploadPhoto(t, group.groupId, group.owner.cookie, sample, { caption: "字".repeat(501) });
    expect(long.statusCode).toBe(400);

    const first = await uploadPhoto(t, group.groupId, group.owner.cookie, sample, { clientId: "p-1" });
    expect(first.statusCode).toBe(201);
    const again = await uploadPhoto(t, group.groupId, group.owner.cookie, sample, { clientId: "p-1" });
    expect(again.statusCode).toBe(200);
    expect(again.json().photo.id).toBe(first.json().photo.id);
    expect(storedFiles()).toHaveLength(2);
  });

  it("文件写好后数据库写失败，刚写的文件会删掉，不留孤儿文件", async () => {
    const user = { id: group.owner.userId, nickname: "阿哲" };
    const failingClock = () => {
      throw new Error("模拟数据库写入失败");
    };
    await expect(
      postPhotoDomain(
        t.database.db,
        t.photoStore,
        group.groupId,
        user,
        { image: sample },
        DEFAULT_PHOTO_SETTINGS,
        failingClock,
      ),
    ).rejects.toThrow("模拟数据库写入失败");
    expect(storedFiles()).toEqual([]);
  });

  it("照片和文字在同一条时间线里按时间混排", async () => {
    await sendText(t, group.groupId, group.owner.cookie, "看这家");
    tick(t);
    await postPhoto(group.groupId, group.owner.cookie, "面馆门头");
    tick(t);
    await sendText(t, group.groupId, group.owner.cookie, "十点半见");
    const body = (await get(`/api/groups/${group.groupId}/messages`, group.owner.cookie)).json();
    expect(body.items.map((i: { kind: string }) => i.kind)).toEqual(["text", "photo", "text"]);
    expect(body.items[1].photo.caption).toBe("面馆门头");
  });
});

describe("读照片的权限", () => {
  it("非成员读照片文件、讨论和评论都是 403；照片不存在也是 403", async () => {
    const { photoId } = await postPhoto(group.groupId, group.owner.cookie);
    const other = await seedGroup(t, "404 宿舍", "小鹿");
    for (const url of [
      `/api/groups/${group.groupId}/photos/${photoId}`,
      `/api/groups/${group.groupId}/photos/${photoId}/image/full`,
      `/api/groups/${group.groupId}/photos/${photoId}/image/thumb`,
    ]) {
      const response = await get(url, other.owner.cookie);
      expect(response.statusCode).toBe(403);
      expect(response.json().error).toBe("forbidden");
      // 拒绝的返回不让任何缓存存。
      expect(response.headers["cache-control"]).toBe("no-store");
      const anonymous = await get(url);
      expect(anonymous.statusCode).toBe(401);
      expect(anonymous.headers["cache-control"]).toBe("no-store");
    }
    expect((await comment(photoId, other.owner.cookie, "路过")).statusCode).toBe(403);
    expect(
      (await get(`/api/groups/${group.groupId}/photos/00000000-0000-4000-8000-000000000000`, group.owner.cookie))
        .statusCode,
    ).toBe(403);
    expect(
      (await get(`/api/groups/${group.groupId}/photos/${photoId}/image/original`, group.owner.cookie)).statusCode,
    ).toBe(400);
  });

  it("照片必须属于地址里的群：同时在两个群的人，用另一个群的地址读写这张照片一律 403", async () => {
    const { photoId } = await postPhoto(group.groupId, group.owner.cookie, "深夜食堂的照片");
    // 阿哲也进 404 宿舍，两个群都是成员。
    const dorm = await seedGroup(t, "404 宿舍", "小鹿");
    const invite = await t.app.inject({
      method: "POST",
      url: `/api/groups/${dorm.groupId}/invites`,
      headers: { cookie: dorm.owner.cookie },
      payload: {},
    });
    const { token, code } = invite.json();
    const accepted = await t.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      headers: { cookie: group.owner.cookie },
      payload: { token, code },
    });
    expect(accepted.statusCode).toBe(200);

    for (const suffix of ["", "/image/full", "/image/thumb"]) {
      const crossed = await get(`/api/groups/${dorm.groupId}/photos/${photoId}${suffix}`, group.owner.cookie);
      expect(crossed.statusCode).toBe(403);
      expect(crossed.json().error).toBe("forbidden");
      // 用照片所属的群就能读到。
      expect(
        (await get(`/api/groups/${group.groupId}/photos/${photoId}${suffix}`, group.owner.cookie)).statusCode,
      ).toBe(200);
    }
    const crossedComment = await comment(photoId, group.owner.cookie, "串群", {}, dorm.groupId);
    expect(crossedComment.statusCode).toBe(403);
    expect(crossedComment.json().error).toBe("forbidden");
    expect((await get(`/api/groups/${group.groupId}/photos/${photoId}`, group.owner.cookie)).json().threads).toEqual(
      [],
    );
  });

  it("新成员看不到入群前的照片，也不能评论；入群后的照片能看能评", async () => {
    const before = await postPhoto(group.groupId, group.owner.cookie, "入群前");
    tick(t);
    const newcomer = await joinGroup(t, group.groupId, group.owner.cookie, "阿琪");
    tick(t);
    const after = await postPhoto(group.groupId, group.owner.cookie, "入群后");

    expect((await get(`/api/groups/${group.groupId}/photos/${before.photoId}`, newcomer.cookie)).statusCode).toBe(403);
    expect(
      (await get(`/api/groups/${group.groupId}/photos/${before.photoId}/image/full`, newcomer.cookie)).statusCode,
    ).toBe(403);
    expect((await comment(before.photoId, newcomer.cookie, "补一句")).statusCode).toBe(403);

    expect((await get(`/api/groups/${group.groupId}/photos/${after.photoId}`, newcomer.cookie)).statusCode).toBe(200);
    expect(
      (await get(`/api/groups/${group.groupId}/photos/${after.photoId}/image/thumb`, newcomer.cookie)).statusCode,
    ).toBe(200);
    expect((await comment(after.photoId, newcomer.cookie, "好吃吗")).statusCode).toBe(201);

    const feed = (await get("/api/photos", newcomer.cookie)).json();
    expect(feed.photos.map((p: { caption: string }) => p.caption)).toEqual(["入群后"]);
    const items = (await get(`/api/groups/${group.groupId}/messages`, newcomer.cookie)).json().items;
    expect(items.map((i: { photo?: { caption: string } }) => i.photo?.caption)).toEqual(["入群后"]);
  });
});

describe("照片讨论", () => {
  let photoId: string;
  let friend: Member;
  let third: Member;
  beforeEach(async () => {
    tick(t);
    friend = await joinGroup(t, group.groupId, group.owner.cookie, "小满");
    third = await joinGroup(t, group.groupId, group.owner.cookie, "小鹿");
    tick(t);
    photoId = (await postPhoto(group.groupId, friend.cookie, "十点吃面吗？")).photoId;
  });

  it("评论和回复读出完整的讨论树，每条回复写明回的是哪一条", async () => {
    tick(t);
    const top = (await comment(photoId, group.owner.cookie, "她每次都说随便吃")).json();
    tick(t);
    const second = (await comment(photoId, friend.cookie, "这家开到两点")).json();
    tick(t);
    const reply = await comment(photoId, third.cookie, "还按营业时间分好了组", { replyTo: top.id });
    expect(reply.statusCode).toBe(201);
    expect(reply.json()).toMatchObject({
      parentId: top.id,
      replyTo: { commentId: top.id, author: { id: group.owner.userId, nickname: "阿哲" } },
    });
    tick(t);
    const replyToReply = (
      await comment(photoId, group.owner.cookie, "真的，上次还给我发了表格", { replyTo: reply.json().id })
    ).json();

    const discussion = (await get(`/api/groups/${group.groupId}/photos/${photoId}`, third.cookie)).json();
    expect(discussion.photo).toMatchObject({
      id: photoId,
      caption: "十点吃面吗？",
      author: { nickname: "小满" },
      group: { id: group.groupId, name: "深夜食堂" },
      commentCount: 4,
    });
    expect(discussion.threads).toHaveLength(2);
    const [first, next] = discussion.threads;
    expect(first).toMatchObject({ id: top.id, text: "她每次都说随便吃", parentId: null, replyTo: null });
    expect(first.replies).toEqual([
      expect.objectContaining({
        text: "还按营业时间分好了组",
        parentId: top.id,
        replyTo: { commentId: top.id, author: { id: group.owner.userId, nickname: "阿哲" } },
      }),
      expect.objectContaining({
        id: replyToReply.id,
        text: "真的，上次还给我发了表格",
        parentId: reply.json().id,
        replyTo: { commentId: reply.json().id, author: { id: third.userId, nickname: "小鹿" } },
      }),
    ]);
    expect(next).toMatchObject({ id: second.id, replies: [] });

    // 时间线上的照片卡只带评论数。
    const items = (await get(`/api/groups/${group.groupId}/messages`, friend.cookie)).json().items;
    expect(items.find((i: { kind: string }) => i.kind === "photo").photo.commentCount).toBe(4);
  });

  it("不能回复别的照片下的评论；空评论被拒绝；clientId 重发只算一条", async () => {
    const otherPhoto = (await postPhoto(group.groupId, group.owner.cookie)).photoId;
    const elsewhere = (await comment(otherPhoto, group.owner.cookie, "另一张")).json();
    const crossed = await comment(photoId, friend.cookie, "串了", { replyTo: elsewhere.id });
    expect(crossed.statusCode).toBe(400);
    expect((await comment(photoId, friend.cookie, "  ")).statusCode).toBe(400);

    const first = await comment(photoId, friend.cookie, "好", { clientId: "c-9" });
    const again = await comment(photoId, friend.cookie, "好", { clientId: "c-9" });
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
    expect((await get(`/api/groups/${group.groupId}/photos/${photoId}`, friend.cookie)).json().threads).toHaveLength(1);
  });
});

describe("照片流", () => {
  it("按时间从新到旧列出本人所在各群的照片，标明所属群；不在的群不出现", async () => {
    const dorm = await seedGroup(t, "404 宿舍", "小鹿");
    const stranger = await seedGroup(t, "周三羽毛球", "阿杰");
    // 阿哲也进 404 宿舍。
    tick(t);
    const invite = await t.app.inject({
      method: "POST",
      url: `/api/groups/${dorm.groupId}/invites`,
      headers: { cookie: dorm.owner.cookie },
      payload: {},
    });
    const { token, code } = invite.json();
    const accepted = await t.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      headers: { cookie: group.owner.cookie },
      payload: { token, code },
    });
    expect(accepted.statusCode).toBe(200);

    tick(t);
    await postPhoto(group.groupId, group.owner.cookie, "面馆门头");
    tick(t);
    await postPhoto(stranger.groupId, stranger.owner.cookie, "球场");
    tick(t);
    await postPhoto(dorm.groupId, dorm.owner.cookie, "宿舍阳台");

    const response = await get("/api/photos", group.owner.cookie);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.hasMore).toBe(false);
    expect(body.photos.map((p: { caption: string; group: { name: string } }) => [p.caption, p.group.name])).toEqual([
      ["宿舍阳台", "404 宿舍"],
      ["面馆门头", "深夜食堂"],
    ]);
    expect(body.photos[0]).toMatchObject({
      groupId: dorm.groupId,
      group: { id: dorm.groupId },
      author: { nickname: "小鹿" },
    });

    expect((await get("/api/photos")).statusCode).toBe(401);
  });

  it("用 before 往前翻", async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 3; i++) {
      tick(t);
      ids.push((await postPhoto(group.groupId, group.owner.cookie, `第${i}张`)).photoId);
    }
    const first = (await get("/api/photos?limit=2", group.owner.cookie)).json();
    expect(first.photos.map((p: { caption: string }) => p.caption)).toEqual(["第3张", "第2张"]);
    expect(first.hasMore).toBe(true);
    const rest = (await get(`/api/photos?limit=2&before=${ids[1]}`, group.owner.cookie)).json();
    expect(rest.photos.map((p: { caption: string }) => p.caption)).toEqual(["第1张"]);
    expect(rest.hasMore).toBe(false);

    const outsider = await seedGroup(t, "404 宿舍", "小鹿");
    expect((await get(`/api/photos?before=${ids[1]}`, outsider.owner.cookie)).statusCode).toBe(400);
  });
});
