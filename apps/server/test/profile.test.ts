import { CHAT_API_PATHS, PROFILE_API_PATHS } from "@friends-eye/shared";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memberships, messages, photoComments } from "../src/db/schema.js";
import {
  accept,
  buildTestApp,
  createInvite,
  join,
  type Member,
  seedGroup,
  sendText,
  type TestApp,
  tick,
  uploadPhoto,
} from "./helpers.js";

/*
 * 场景照构想 02 节：深夜食堂群里有阿哲（建群）、小满、小鹿；小满另在 404 宿舍群，和阿琪一起。
 * 阿哲把自己的评论送给小满，小满决定收不收。
 */
let t: TestApp;
let food: string;
let dorm: string;
let azhe: Member;
let xiaoman: Member;
let xiaolu: Member;
let aqi: Member;
let image: Buffer;

beforeEach(async () => {
  t = buildTestApp();
  const seeded = await seedGroup(t, "深夜食堂", "阿哲");
  food = seeded.groupId;
  azhe = seeded.owner;
  tick(t);
  xiaoman = await join(t, food, azhe.cookie, "小满");
  tick(t);
  xiaolu = await join(t, food, azhe.cookie, "小鹿");
  tick(t);
  const dormGroup = await seedGroup(t, "404 宿舍", "阿琪");
  dorm = dormGroup.groupId;
  aqi = dormGroup.owner;
  const invite = await createInvite(t, dorm, aqi.cookie);
  const joined = await accept(t, { token: invite.token, code: invite.code }, xiaoman.cookie);
  if (joined.statusCode !== 200) throw new Error(`小满进 404 宿舍失败：${joined.body}`);
  tick(t);
  image = await sharp({ create: { width: 16, height: 12, channels: 3, background: "#886644" } })
    .jpeg()
    .toBuffer();
});
afterEach(async () => {
  await t.close();
});

function get(url: string, who: Member) {
  return t.app.inject({ method: "GET", url, headers: { cookie: who.cookie } });
}

function post(url: string, who: Member, payload?: Record<string, unknown>) {
  return t.app.inject({ method: "POST", url, headers: { cookie: who.cookie }, ...(payload ? { payload } : {}) });
}

function del(url: string, who: Member) {
  return t.app.inject({ method: "DELETE", url, headers: { cookie: who.cookie } });
}

function send(groupId: string, from: Member, to: Member, payload: Record<string, unknown>) {
  return post(PROFILE_API_PATHS.memberProfileEntries(groupId, to.userId), from, payload);
}

async function photoBy(who: Member, caption?: string): Promise<string> {
  const response = await uploadPhoto(t, food, who.cookie, image, caption ? { caption } : {});
  if (response.statusCode !== 201) throw new Error(`发照片失败：${response.body}`);
  tick(t);
  return response.json().photo.id;
}

async function commentBy(who: Member, photoId: string, text: string, replyTo?: string): Promise<string> {
  const response = await post(CHAT_API_PATHS.photoComments(food, photoId), who, {
    text,
    ...(replyTo ? { replyTo } : {}),
  });
  if (response.statusCode !== 201) throw new Error(`评论失败：${response.body}`);
  tick(t);
  return response.json().id;
}

async function textBy(who: Member, text: string): Promise<string> {
  const response = await sendText(t, food, who.cookie, text);
  if (response.statusCode !== 201) throw new Error(`发消息失败：${response.body}`);
  tick(t);
  return response.json().id;
}

/** 阿哲评论小满的照片，小鹿回复阿哲；阿哲把自己那条评论送给小满。 */
async function azheSendsHisComment(tag = "🍜 人形美食地图") {
  const photoId = await photoBy(xiaoman, "十点吃面吗？这家开到两点。");
  const commentId = await commentBy(azhe, photoId, "她每次都说随便吃，收藏夹里有 47 家面馆。");
  const replyId = await commentBy(xiaolu, photoId, "还按营业时间分好了组。", commentId);
  const sent = await send(food, azhe, xiaoman, { source: { kind: "comment", id: commentId }, tag });
  expect(sent.statusCode).toBe(201);
  tick(t);
  return { photoId, commentId, replyId, entryId: sent.json().id as string, sent: sent.json() };
}

const inbox = (who: Member) => get(PROFILE_API_PATHS.myInbox, who);
const myProfile = (who: Member) => get(PROFILE_API_PATHS.myProfile, who);
const sentList = (who: Member) => get(PROFILE_API_PATHS.sentEntries, who);
const memberProfile = (groupId: string, owner: Member, viewer: Member) =>
  get(PROFILE_API_PATHS.memberProfile(groupId, owner.userId), viewer);
const acceptIt = (entryId: string, who: Member) => post(PROFILE_API_PATHS.acceptEntry(entryId), who);

/** 把 printRoutes 的树还原成完整路径和方法：每深一层缩进 4 个字符，子节点的路径接在父节点后面。 */
function allRoutes(tree: string): Array<{ path: string; methods: string[] }> {
  const stack: string[] = [];
  const routes: Array<{ path: string; methods: string[] }> = [];
  for (const line of tree.split("\n")) {
    const match = line.match(/^([\s│├└─]*)(\S+) \(([A-Z, ]+)\)$/);
    if (!match) continue;
    const depth = [...(match[1] ?? "")].length / 4;
    stack.length = depth;
    const path = `${stack.join("")}${match[2]}`;
    stack.push(match[2] ?? "");
    routes.push({ path, methods: (match[3] ?? "").split(", ") });
  }
  return routes;
}

function ids(response: { json(): { entries: Array<{ id: string }> } }): string[] {
  return response.json().entries.map((e) => e.id);
}

describe("送到主页只带入作者本人的原话", () => {
  it("从自己的评论送：只带出这条评论的文字，所在的照片和别人的回复都不带上", async () => {
    const { commentId, sent } = await azheSendsHisComment();
    expect(sent).toEqual({
      id: expect.any(String),
      kind: "quote",
      group: { id: food, name: "深夜食堂" },
      author: { id: azhe.userId, nickname: "阿哲" },
      text: "她每次都说随便吃，收藏夹里有 47 家面馆。",
      photo: null,
      source: { kind: "comment", id: commentId },
      tag: "🍜 人形美食地图",
      createdAt: expect.any(String),
      recipient: { id: xiaoman.userId, nickname: "小满" },
      status: "waiting",
    });
    const pending = (await inbox(xiaoman)).json().entries;
    expect(pending).toHaveLength(1);
    const serialized = JSON.stringify(pending);
    expect(serialized).not.toContain("还按营业时间分好了组");
    expect(serialized).not.toContain("十点吃面吗");
    expect(pending[0].photo).toBeNull();
  });

  it("从自己的回复、文字消息、照片送都可以；照片条目带自己的照片和配文", async () => {
    const photoId = await photoBy(xiaolu, "蹲在门口看菜单");
    const commentId = await commentBy(azhe, photoId, "这是她第三次来");
    const replyId = await commentBy(xiaolu, photoId, "每次都点同一碗", commentId);
    const messageId = await textBy(xiaolu, "小满今天又把伞借给我了");

    const fromReply = await send(food, xiaolu, xiaoman, { source: { kind: "comment", id: replyId } });
    expect(fromReply.statusCode).toBe(201);
    expect(fromReply.json()).toMatchObject({ kind: "quote", text: "每次都点同一碗", photo: null });

    const fromMessage = await send(food, xiaolu, xiaoman, { source: { kind: "message", id: messageId } });
    expect(fromMessage.statusCode).toBe(201);
    expect(fromMessage.json()).toMatchObject({ kind: "quote", text: "小满今天又把伞借给我了" });

    const fromPhoto = await send(food, xiaolu, xiaoman, {
      source: { kind: "photo", id: photoId },
      tag: "📸 全员摄影师",
    });
    expect(fromPhoto.statusCode).toBe(201);
    expect(fromPhoto.json()).toMatchObject({
      kind: "photo",
      text: "蹲在门口看菜单",
      photo: { id: photoId, full: { width: 16, height: 12 }, thumb: { width: 16, height: 12 } },
      source: { kind: "photo", id: photoId },
    });
    // 照片条目里不带照片下的评论。
    expect(JSON.stringify(fromPhoto.json())).not.toContain("这是她第三次来");

    const story = await send(food, xiaolu, xiaoman, { text: "大雨那天她带了三把伞，刚好接上晚归的我们。" });
    expect(story.statusCode).toBe(201);
    expect(story.json()).toMatchObject({ kind: "story", source: null, photo: null, tag: null });
  });

  it("别人的评论、消息、照片都不能送；送别人的内容和送不存在的内容一样是 403", async () => {
    const photoId = await photoBy(xiaoman, "小满的原照");
    const theirComment = await commentBy(xiaolu, photoId, "小鹿说的话");
    const theirMessage = await textBy(xiaolu, "小鹿的消息");
    for (const source of [
      { kind: "comment", id: theirComment },
      { kind: "message", id: theirMessage },
      { kind: "photo", id: photoId },
      { kind: "comment", id: "00000000-0000-4000-8000-000000000000" },
    ]) {
      const response = await send(food, azhe, xiaoman, { source });
      expect(response.statusCode, JSON.stringify(source)).toBe(403);
      expect(response.json().error).toBe("forbidden");
    }
    // 小满自己的照片送给自己也不行。
    const toSelf = await send(food, xiaoman, xiaoman, { source: { kind: "photo", id: photoId } });
    expect(toSelf.statusCode).toBe(400);
    expect((await inbox(xiaoman)).json().entries).toEqual([]);
    expect((await sentList(azhe)).json().entries).toEqual([]);
  });

  it("照片消息要按照片送；别的群里的内容不能借这个群的地址送", async () => {
    const photoId = await photoBy(azhe, "面馆门头");
    const photoMessage = (await get(CHAT_API_PATHS.groupMessages(food), azhe))
      .json()
      .items.find((i: { kind: string }) => i.kind === "photo").id;
    expect((await send(food, azhe, xiaoman, { source: { kind: "message", id: photoMessage } })).statusCode).toBe(403);
    expect((await send(food, azhe, xiaoman, { source: { kind: "photo", id: photoId } })).statusCode).toBe(201);

    // 小满在 404 宿舍发的消息，不能用深夜食堂的地址送给小鹿（也就扩大不了可见范围）。
    const dormMessage = await sendText(t, dorm, xiaoman.cookie, "宿舍里的话");
    const response = await send(food, xiaoman, xiaolu, { source: { kind: "message", id: dormMessage.json().id } });
    expect(response.statusCode).toBe(403);
  });

  it("不能写给自己；只能写给同群的人；不是群成员不能写", async () => {
    const self = await send(food, azhe, azhe, { text: "我自己是个好人" });
    expect(self.statusCode).toBe(400);
    expect(self.json().error).toBe("invalid_input");
    // 阿琪和阿哲不同群。
    expect((await send(food, azhe, aqi, { text: "你好" })).statusCode).toBe(403);
    expect((await send(food, aqi, xiaoman, { text: "你好" })).statusCode).toBe(403);
    expect((await send(dorm, azhe, xiaoman, { text: "你好" })).statusCode).toBe(403);
    // 没登录。
    const anonymous = await t.app.inject({
      method: "POST",
      url: PROFILE_API_PATHS.memberProfileEntries(food, xiaoman.userId),
      payload: { text: "你好" },
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it("对方入群前的内容不能送给他", async () => {
    const early = await textBy(azhe, "很早以前的话");
    const newcomer = await join(t, food, azhe.cookie, "老 K");
    tick(t);
    const response = await send(food, azhe, newcomer, { source: { kind: "message", id: early } });
    expect(response.statusCode).toBe(400);
    const later = await textBy(azhe, "老 K 来了之后说的");
    expect((await send(food, azhe, newcomer, { source: { kind: "message", id: later } })).statusCode).toBe(201);
  });

  it("格式检查：text 和 source 二选一，标签单行、有长度上限", async () => {
    const messageId = await textBy(azhe, "一句话");
    for (const payload of [
      {},
      { text: "写一条", source: { kind: "message", id: messageId } },
      { text: "   " },
      { text: "字".repeat(1001) },
      { text: "写一条", tag: "字".repeat(21) },
      { text: "写一条", tag: "两行\n标签" },
      { source: { kind: "video", id: messageId } },
    ]) {
      const response = await send(food, azhe, xiaoman, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await send(food, azhe, xiaoman, { text: "字".repeat(1000), tag: "  " })).json().tag).toBeNull();
  });

  it("带同一个 clientId 重发、同一条内容再送同一个人，都只算一条", async () => {
    const first = await send(food, azhe, xiaoman, { text: "第一次", clientId: "s-1" });
    expect(first.statusCode).toBe(201);
    const again = await send(food, azhe, xiaoman, { text: "第一次", clientId: "s-1" });
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
    expect((await send(food, azhe, xiaolu, { text: "换个人", clientId: "s-1" })).statusCode).toBe(400);

    const messageId = await textBy(azhe, "送两次");
    const a = await send(food, azhe, xiaoman, { source: { kind: "message", id: messageId } });
    const b = await send(food, azhe, xiaoman, { source: { kind: "message", id: messageId }, tag: "换个标签" });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(200);
    expect(b.json().id).toBe(a.json().id);
    expect((await inbox(xiaoman)).json().entries).toHaveLength(2);
  });
});

describe("收下前只有作者和本人能读，收下后只有同群成员能看到", () => {
  it("待收只在本人的待收和作者的“我送出的”里；别人看主页、看待收都看不到", async () => {
    const { entryId } = await azheSendsHisComment();
    expect(ids(await inbox(xiaoman))).toEqual([entryId]);
    expect((await myProfile(xiaoman)).json()).toMatchObject({ pendingCount: 1, entries: [] });
    expect(ids(await sentList(azhe))).toEqual([entryId]);

    for (const viewer of [xiaolu, azhe, xiaoman]) {
      expect(ids(await memberProfile(food, xiaoman, viewer))).toEqual([]);
    }
    expect(ids(await memberProfile(dorm, xiaoman, aqi))).toEqual([]);
    expect(ids(await inbox(xiaolu))).toEqual([]);
    expect(ids(await sentList(xiaolu))).toEqual([]);
    // 别人不能替小满收下，作者也不能自己收下。
    for (const who of [xiaolu, azhe, aqi]) {
      const response = await acceptIt(entryId, who);
      expect(response.statusCode).toBe(403);
    }
  });

  it("收下后同群成员在这个群的视角能看到；另一个群的朋友看不到；不同群的人读不了这个群的主页", async () => {
    const { entryId } = await azheSendsHisComment();
    const accepted = await acceptIt(entryId, xiaoman);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      id: entryId,
      hidden: false,
      text: "她每次都说随便吃，收藏夹里有 47 家面馆。",
    });

    const seen = await memberProfile(food, xiaoman, xiaolu);
    expect(seen.statusCode).toBe(200);
    expect(seen.json()).toMatchObject({
      user: { id: xiaoman.userId, nickname: "小满" },
      group: { id: food, name: "深夜食堂" },
      entries: [{ id: entryId, author: { nickname: "阿哲" }, tag: "🍜 人形美食地图" }],
    });
    // 阿琪只和小满同在 404 宿舍：从宿舍视角看不到深夜食堂的条目，深夜食堂的视角读不了。
    expect(ids(await memberProfile(dorm, xiaoman, aqi))).toEqual([]);
    const outsider = await memberProfile(food, xiaoman, aqi);
    expect(outsider.statusCode).toBe(403);
    expect(outsider.json().error).toBe("forbidden");
    // 本人不在地址里的群，也是 403。
    expect((await memberProfile(dorm, xiaolu, aqi)).statusCode).toBe(403);
    // 本人在私人视图里看得到全部。
    expect((await myProfile(xiaoman)).json()).toMatchObject({
      pendingCount: 0,
      entries: [{ id: entryId, hidden: false }],
    });
    expect((await sentList(azhe)).json().entries[0].status).toBe("shown");
    // 没登录。
    const anonymous = await t.app.inject({ method: "GET", url: PROFILE_API_PATHS.memberProfile(food, xiaoman.userId) });
    expect(anonymous.statusCode).toBe(401);
  });

  it("新成员看不到原内容发在他入群前的条目，入群后的照常能看到", async () => {
    const early = await azheSendsHisComment();
    await acceptIt(early.entryId, xiaoman);
    tick(t);
    const newcomer = await join(t, food, azhe.cookie, "老 K");
    tick(t);
    const story = await send(food, xiaolu, xiaoman, { text: "老 K 来了之后写的" });
    await acceptIt(story.json().id, xiaoman);

    expect(ids(await memberProfile(food, xiaoman, newcomer))).toEqual([story.json().id]);
    expect(ids(await memberProfile(food, xiaoman, xiaolu))).toEqual([story.json().id, early.entryId]);
  });

  it("作者或本人不在这个群里了，条目在各处都读不到", async () => {
    const { entryId } = await azheSendsHisComment();
    await acceptIt(entryId, xiaoman);
    const story = await send(food, xiaolu, xiaoman, { text: "小鹿写的" });
    await acceptIt(story.json().id, xiaoman);

    t.database.db
      .delete(memberships)
      .where(and(eq(memberships.groupId, food), eq(memberships.userId, azhe.userId)))
      .run();
    expect(ids(await memberProfile(food, xiaoman, xiaolu))).toEqual([story.json().id]);
    expect(ids(await myProfile(xiaoman))).toEqual([story.json().id]);
    expect(ids(await sentList(azhe))).toEqual([]);

    t.database.db
      .delete(memberships)
      .where(and(eq(memberships.groupId, food), eq(memberships.userId, xiaoman.userId)))
      .run();
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect(ids(await sentList(xiaolu))).toEqual([]);
  });
});

describe("作者删除或撤回原内容，主页条目一起下架", () => {
  /** 一条待收、一条已收下，都在所有读取路径上读得到。 */
  async function twoEntries() {
    const photoId = await photoBy(azhe, "阿哲拍的面馆");
    const commentId = await commentBy(azhe, photoId, "阿哲的评论");
    const messageId = await textBy(azhe, "阿哲的消息");
    const fromComment = (await send(food, azhe, xiaoman, { source: { kind: "comment", id: commentId } })).json().id;
    const fromMessage = (await send(food, azhe, xiaoman, { source: { kind: "message", id: messageId } })).json().id;
    const fromPhoto = (await send(food, azhe, xiaoman, { source: { kind: "photo", id: photoId } })).json().id;
    await acceptIt(fromComment, xiaoman);
    await acceptIt(fromPhoto, xiaoman);
    return { photoId, commentId, messageId, fromComment, fromMessage, fromPhoto };
  }

  async function visibleEverywhere() {
    return {
      inbox: ids(await inbox(xiaoman)).sort(),
      mine: ids(await myProfile(xiaoman)).sort(),
      visitor: ids(await memberProfile(food, xiaoman, xiaolu)).sort(),
      sent: ids(await sentList(azhe)).sort(),
    };
  }

  it("撤回评论：由它送出的条目在待收、私人视图、访客视图、我送出的里都读不到，也不能再操作", async () => {
    const e = await twoEntries();
    t.database.db
      .update(photoComments)
      .set({ withdrawnAt: t.clock.now })
      .where(eq(photoComments.id, e.commentId))
      .run();
    const after = await visibleEverywhere();
    expect(after.mine).toEqual([e.fromPhoto]);
    expect(after.visitor).toEqual([e.fromPhoto]);
    expect(after.sent).toEqual([e.fromMessage, e.fromPhoto].sort());
    expect((await post(PROFILE_API_PATHS.hideEntry(e.fromComment), xiaoman)).statusCode).toBe(403);
    // 撤回了的评论不能再送。
    expect((await send(food, azhe, xiaolu, { source: { kind: "comment", id: e.commentId } })).statusCode).toBe(403);
  });

  it("撤回消息：待收里那条也下架，不能再收下", async () => {
    const e = await twoEntries();
    t.database.db.update(messages).set({ withdrawnAt: t.clock.now }).where(eq(messages.id, e.messageId)).run();
    expect((await visibleEverywhere()).inbox).toEqual([]);
    expect((await acceptIt(e.fromMessage, xiaoman)).statusCode).toBe(403);
    expect(ids(await sentList(azhe))).not.toContain(e.fromMessage);
  });

  it("撤回照片：照片条目和照片下评论送出的条目一起下架", async () => {
    const e = await twoEntries();
    t.database.db.update(messages).set({ withdrawnAt: t.clock.now }).where(eq(messages.photoId, e.photoId)).run();
    expect(await visibleEverywhere()).toEqual({ inbox: [e.fromMessage], mine: [], visitor: [], sent: [e.fromMessage] });
  });

  it("原内容被删掉时，条目跟着删掉", async () => {
    const e = await twoEntries();
    t.database.db.delete(messages).where(eq(messages.id, e.messageId)).run();
    expect((await visibleEverywhere()).inbox).toEqual([]);
    const sqlite = (t.database.db as unknown as { $client: import("better-sqlite3").Database }).$client;
    expect(sqlite.prepare("select count(*) as n from profile_entries where id = ?").get(e.fromMessage)).toEqual({
      n: 0,
    });
  });

  it("作者撤回自己送出的条目：待收的和已收下的都下架；别人撤不了", async () => {
    const e = await twoEntries();
    expect((await del(PROFILE_API_PATHS.withdrawSentEntry(e.fromComment), xiaoman)).statusCode).toBe(403);
    expect((await del(PROFILE_API_PATHS.withdrawSentEntry(e.fromComment), xiaolu)).statusCode).toBe(403);
    expect((await del(PROFILE_API_PATHS.withdrawSentEntry(e.fromComment), azhe)).statusCode).toBe(204);
    expect((await del(PROFILE_API_PATHS.withdrawSentEntry(e.fromMessage), azhe)).statusCode).toBe(204);
    expect(await visibleEverywhere()).toEqual({
      inbox: [],
      mine: [e.fromPhoto],
      visitor: [e.fromPhoto],
      sent: [e.fromPhoto],
    });
    expect((await del(PROFILE_API_PATHS.withdrawSentEntry(e.fromComment), azhe)).statusCode).toBe(403);
  });
});

describe("本人能不收、隐藏、移除，但不能改写朋友的原话", () => {
  it("不收：从待收去掉，作者那边仍是“等对方收下”", async () => {
    const { entryId } = await azheSendsHisComment();
    expect((await post(PROFILE_API_PATHS.declineEntry(entryId), xiaoman)).statusCode).toBe(204);
    expect(ids(await inbox(xiaoman))).toEqual([]);
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect((await sentList(azhe)).json().entries[0]).toMatchObject({ id: entryId, status: "waiting" });
    expect((await acceptIt(entryId, xiaoman)).statusCode).toBe(400);
  });

  it("隐藏后只有本人在私人视图里看得到，可以恢复；移除后都看不到", async () => {
    const { entryId } = await azheSendsHisComment();
    await acceptIt(entryId, xiaoman);
    const hidden = await post(PROFILE_API_PATHS.hideEntry(entryId), xiaoman);
    expect(hidden.statusCode).toBe(200);
    expect(hidden.json().hidden).toBe(true);
    expect(ids(await memberProfile(food, xiaoman, xiaolu))).toEqual([]);
    expect(ids(await memberProfile(food, xiaoman, azhe))).toEqual([]);
    expect((await myProfile(xiaoman)).json().entries).toMatchObject([{ id: entryId, hidden: true }]);
    expect((await sentList(azhe)).json().entries[0].status).toBe("not_shown");

    const shown = await post(PROFILE_API_PATHS.unhideEntry(entryId), xiaoman);
    expect(shown.json().hidden).toBe(false);
    expect(ids(await memberProfile(food, xiaoman, xiaolu))).toEqual([entryId]);

    expect((await del(PROFILE_API_PATHS.removeEntry(entryId), xiaoman)).statusCode).toBe(204);
    expect(ids(await memberProfile(food, xiaoman, xiaolu))).toEqual([]);
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect((await sentList(azhe)).json().entries[0].status).toBe("not_shown");
    // 移除后不能再恢复或收下。
    expect((await post(PROFILE_API_PATHS.unhideEntry(entryId), xiaoman)).statusCode).toBe(400);
    expect((await acceptIt(entryId, xiaoman)).statusCode).toBe(400);
  });

  it("没收下的不能隐藏或移除；别人不能替本人隐藏、移除", async () => {
    const { entryId } = await azheSendsHisComment();
    expect((await post(PROFILE_API_PATHS.hideEntry(entryId), xiaoman)).statusCode).toBe(400);
    expect((await del(PROFILE_API_PATHS.removeEntry(entryId), xiaoman)).statusCode).toBe(400);
    await acceptIt(entryId, xiaoman);
    for (const who of [azhe, xiaolu]) {
      expect((await post(PROFILE_API_PATHS.hideEntry(entryId), who)).statusCode).toBe(403);
      expect((await del(PROFILE_API_PATHS.removeEntry(entryId), who)).statusCode).toBe(403);
    }
    expect(ids(await memberProfile(food, xiaoman, xiaolu))).toEqual([entryId]);
  });

  it("收下、隐藏时带的改写内容一律不收；条目没有改写接口，原话不变", async () => {
    const { entryId } = await azheSendsHisComment();
    const rewrite = { text: "改成我想听的", tag: "🌟 万人迷" };
    expect((await post(PROFILE_API_PATHS.acceptEntry(entryId), xiaoman, rewrite)).statusCode).toBe(200);
    expect((await post(PROFILE_API_PATHS.hideEntry(entryId), xiaoman, rewrite)).statusCode).toBe(200);
    for (const method of ["PUT", "PATCH"] as const) {
      for (const url of [
        PROFILE_API_PATHS.removeEntry(entryId),
        PROFILE_API_PATHS.acceptEntry(entryId),
        PROFILE_API_PATHS.withdrawSentEntry(entryId),
      ]) {
        const response = await t.app.inject({ method, url, headers: { cookie: xiaoman.cookie }, payload: rewrite });
        expect(response.statusCode, `${method} ${url}`).toBe(404);
      }
    }
    const entry = (await myProfile(xiaoman)).json().entries[0];
    expect(entry).toMatchObject({ text: "她每次都说随便吃，收藏夹里有 47 家面馆。", tag: "🍜 人形美食地图" });
  });
});

describe("本人没有自填简介、标签的接口", () => {
  it("给自己的主页写简介、标签、条目的请求都没有对应接口", async () => {
    const attempts: Array<{ method: "POST" | "PUT" | "PATCH"; url: string }> = [];
    for (const method of ["POST", "PUT", "PATCH"] as const) {
      for (const url of [
        PROFILE_API_PATHS.myProfile,
        `${PROFILE_API_PATHS.myProfile}/bio`,
        `${PROFILE_API_PATHS.myProfile}/tags`,
        `${PROFILE_API_PATHS.myProfile}/entries`,
        "/api/me",
      ]) {
        attempts.push({ method, url });
      }
    }
    for (const { method, url } of attempts) {
      const response = await t.app.inject({
        method,
        url,
        headers: { cookie: xiaoman.cookie },
        payload: { bio: "我是个有趣的人", tag: "🌟 万人迷", text: "自己夸自己" },
      });
      expect(response.statusCode, `${method} ${url}`).toBe(404);
    }
    // 用写给朋友的接口写给自己也不行（直接写和从自己的内容送都一样）。
    const messageId = await sendText(t, food, xiaoman.cookie, "我自己说的话");
    expect((await send(food, xiaoman, xiaoman, { text: "自己夸自己", tag: "🌟 万人迷" })).statusCode).toBe(400);
    expect(
      (await send(food, xiaoman, xiaoman, { source: { kind: "message", id: messageId.json().id } })).statusCode,
    ).toBe(400);
    expect((await myProfile(xiaoman)).json()).toMatchObject({ pendingCount: 0, entries: [] });
  });

  it("“我”下面能写的接口只有收下、不收、隐藏、恢复、移除和撤回自己送出的", async () => {
    await t.app.ready();
    const writes = allRoutes(t.app.printRoutes({ commonPrefix: false }))
      .filter((route) => route.path.startsWith("/api/me"))
      .flatMap((route) => route.methods.filter((m) => m !== "GET" && m !== "HEAD").map((m) => `${m} ${route.path}`))
      .sort();
    expect(writes).toEqual(
      [
        "POST /api/me/profile/inbox/:entryId/accept",
        "POST /api/me/profile/inbox/:entryId/decline",
        "POST /api/me/profile/entries/:entryId/hide",
        "POST /api/me/profile/entries/:entryId/unhide",
        "DELETE /api/me/profile/entries/:entryId",
        "DELETE /api/me/sent-entries/:entryId",
      ].sort(),
    );
  });
});

describe("邀请上的首条印象（FEY-C-22，交互稿 v2 A5）", () => {
  it("进群时作为邀请人写的一条送到新人的待收；收下后出现在主页，跳过就留在待收", async () => {
    const invite = await createInvite(t, food, azhe.cookie, { impression: "每次聚餐都是她找的店，从没踩过雷。" });
    const joined = await accept(t, { token: invite.token, code: invite.code, nickname: "老K" });
    expect(joined.statusCode).toBe(200);
    const entryId = joined.json().impressionEntryId as string;
    expect(entryId).toEqual(expect.any(String));
    const laok: Member = {
      cookie: joined.headers["set-cookie"]?.toString().split(";")[0] ?? "",
      userId: joined.json().user.id,
      recoveryCode: "",
    };
    tick(t);

    // 跳过：留在待收，主页上还没有；作者那边是“等对方收下”。
    const pending = (await inbox(laok)).json().entries;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      id: entryId,
      kind: "story",
      author: { id: azhe.userId, nickname: "阿哲" },
      group: { id: food, name: "深夜食堂" },
      text: "每次聚餐都是她找的店，从没踩过雷。",
      source: null,
      tag: null,
    });
    expect((await myProfile(laok)).json()).toMatchObject({ pendingCount: 1, entries: [] });
    expect(ids(await memberProfile(food, laok, azhe))).toEqual([]);
    expect((await sentList(azhe)).json().entries[0]).toMatchObject({ id: entryId, status: "waiting" });

    // 收下：出现在主页，同群的人（入群在送出之前）看得到。
    expect((await acceptIt(entryId, laok)).statusCode).toBe(200);
    expect(ids(await myProfile(laok))).toEqual([entryId]);
    expect(ids(await memberProfile(food, laok, xiaolu))).toEqual([entryId]);
    expect(ids(await inbox(laok))).toEqual([]);
  });

  it("没写印象、或者新人不收邀请人的投稿时不送", async () => {
    const plain = await createInvite(t, food, azhe.cookie);
    const joined = await accept(t, { token: plain.token, code: plain.code, nickname: "老K" });
    expect(joined.json().impressionEntryId).toBeNull();

    // 小满拒收了阿琪，再被阿琪邀请进一个新群时，阿琪的印象不进她的待收。
    expect(
      (
        await t.app.inject({
          method: "PUT",
          url: `/api/privacy/refusals/${aqi.userId}`,
          headers: { cookie: xiaoman.cookie },
        })
      ).statusCode,
    ).toBeLessThan(300);
    const created = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      headers: { cookie: aqi.cookie },
      payload: { groupCode: t.groupCode(), name: "周三羽毛球" },
    });
    expect(created.statusCode).toBe(201);
    const third = created.json().group.id as string;
    const withImpression = await createInvite(t, third, aqi.cookie, { impression: "球拍比人先到" });
    const refused = await accept(t, { token: withImpression.token, code: withImpression.code }, xiaoman.cookie);
    expect(refused.statusCode).toBe(200);
    expect(refused.json()).toMatchObject({ impression: "球拍比人先到", impressionEntryId: null });
    expect(ids(await inbox(xiaoman))).toEqual([]);
  });
});
