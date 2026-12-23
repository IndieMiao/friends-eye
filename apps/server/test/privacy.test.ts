import {
  CHAT_API_PATHS,
  PRIVACY_API_PATHS,
  PROFILE_API_PATHS,
  REACTION_API_PATHS,
  type ReactionTargetType,
} from "@friends-eye/shared";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { earlierEntryShares, invites, reactions, reports } from "../src/db/schema.js";
import {
  buildTestApp,
  createInvite,
  join,
  type Member,
  seedGroup,
  sendText,
  sessionCookie,
  type TestApp,
  tick,
  uploadPhoto,
} from "./helpers.js";

/*
 * 深夜食堂群：阿哲（建群）、小满、小鹿、阿琪。场景照构想 04 节和交互稿 G3、H3、I1–I4。
 */
let t: TestApp;
let food: string;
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
  aqi = await join(t, food, azhe.cookie, "阿琪");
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
function put(url: string, who: Member, payload?: Record<string, unknown>) {
  return t.app.inject({ method: "PUT", url, headers: { cookie: who.cookie }, ...(payload ? { payload } : {}) });
}
function del(url: string, who: Member) {
  return t.app.inject({ method: "DELETE", url, headers: { cookie: who.cookie } });
}

const send = (from: Member, to: Member, payload: Record<string, unknown>) =>
  post(PROFILE_API_PATHS.memberProfileEntries(food, to.userId), from, payload);
const inbox = (who: Member) => get(PROFILE_API_PATHS.myInbox, who);
const myProfile = (who: Member) => get(PROFILE_API_PATHS.myProfile, who);
const sentList = (who: Member) => get(PROFILE_API_PATHS.sentEntries, who);
const memberProfile = (owner: Member, viewer: Member) =>
  get(PROFILE_API_PATHS.memberProfile(food, owner.userId), viewer);
const acceptIt = (entryId: string, who: Member) => post(PROFILE_API_PATHS.acceptEntry(entryId), who);
const timeline = (who: Member) => get(CHAT_API_PATHS.groupMessages(food), who);
const discussion = (photoId: string, who: Member) => get(CHAT_API_PATHS.photo(food, photoId), who);
const photoFile = (photoId: string, who: Member, variant: "full" | "thumb" = "full") =>
  get(CHAT_API_PATHS.photoImage(food, photoId, variant), who);
const react = (type: ReactionTargetType, id: string, who: Member, emoji: string) =>
  post(REACTION_API_PATHS.reactions(food, type, id), who, { emoji });
const roster = (type: ReactionTargetType, id: string, who: Member) =>
  get(REACTION_API_PATHS.reactions(food, type, id), who);
const notifications = (who: Member) => get("/api/notifications", who);
const report = (who: Member, target: Record<string, unknown>, reason = "offensive", note?: string) =>
  post(PRIVACY_API_PATHS.groupReports(food), who, { target, reason, ...(note ? { note } : {}) });

function ids(response: { json(): { entries: Array<{ id: string }> } }): string[] {
  return response.json().entries.map((e) => e.id);
}

async function textBy(who: Member, text: string): Promise<string> {
  const response = await sendText(t, food, who.cookie, text);
  if (response.statusCode !== 201) throw new Error(`发消息失败：${response.body}`);
  tick(t);
  return response.json().id;
}

async function photoBy(who: Member, caption?: string): Promise<{ photoId: string; messageId: string }> {
  const response = await uploadPhoto(t, food, who.cookie, image, caption ? { caption } : {});
  if (response.statusCode !== 201) throw new Error(`发照片失败：${response.body}`);
  tick(t);
  return { photoId: response.json().photo.id, messageId: response.json().id };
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

/** 作者送一条给本人，本人收下。返回条目编号。 */
async function delivered(from: Member, to: Member, payload: Record<string, unknown>): Promise<string> {
  const sent = await send(from, to, payload);
  if (sent.statusCode !== 201) throw new Error(`送出失败：${sent.body}`);
  tick(t);
  const entryId = sent.json().id as string;
  expect((await acceptIt(entryId, to)).statusCode).toBe(200);
  tick(t);
  return entryId;
}

describe("拒收某人和关闭本群投稿：投稿人看到的完全一样", () => {
  /** 阿哲给小满投稿时拿到的全部结果：直接写、从消息送、按 clientId 重发，以及选人列表里小满那一行。 */
  async function whatAzheSees() {
    const messageId = await textBy(azhe, `她每次都说随便吃 ${Math.random()}`);
    const story = await send(azhe, xiaoman, { text: "大雨那天她带了三把伞", clientId: "retry-1" });
    const quote = await send(azhe, xiaoman, { source: { kind: "message", id: messageId } });
    const retry = await send(azhe, xiaoman, { text: "大雨那天她带了三把伞", clientId: "retry-1" });
    const recipients = await get(PRIVACY_API_PATHS.entryRecipients(food), azhe);
    const row = recipients.json().members.find((m: { user: { id: string } }) => m.user.id === xiaoman.userId);
    return {
      results: [story, quote, retry].map((r) => ({ status: r.statusCode, body: r.json() })),
      recipientRow: row,
      sent: sentList(azhe).then((r) => r.json()),
    };
  }

  it("拒收后，对方再投稿收到的结果、选人列表和关闭投稿时一模一样", async () => {
    // 先看关了投稿时阿哲看到什么。
    expect((await put(PRIVACY_API_PATHS.groupEntries(food), xiaoman, { entriesOpen: false })).json()).toEqual({
      group: { id: food, name: "深夜食堂" },
      entriesOpen: false,
      newMembersSeeEarlier: false,
    });
    const closed = await whatAzheSees();
    expect(closed.results[0]).toEqual({
      status: 403,
      body: { error: "entries_closed", message: "对方没有开放投稿" },
    });

    // 重新打开、改成只拒收阿哲。
    expect((await put(PRIVACY_API_PATHS.groupEntries(food), xiaoman, { entriesOpen: true })).statusCode).toBe(200);
    expect((await put(PRIVACY_API_PATHS.refusal(azhe.userId), xiaoman)).statusCode).toBe(204);
    const refused = await whatAzheSees();

    expect(refused.results).toEqual(closed.results);
    expect(refused.recipientRow).toEqual(closed.recipientRow);
    expect(refused.recipientRow).toEqual({ user: { id: xiaoman.userId, nickname: "小满" }, open: false });
    expect(await refused.sent).toEqual(await closed.sent);

    // 两人之间有屏蔽时也一样。
    expect((await del(PRIVACY_API_PATHS.refusal(azhe.userId), xiaoman)).statusCode).toBe(204);
    expect((await put(PRIVACY_API_PATHS.block(azhe.userId), xiaoman)).statusCode).toBe(204);
    const blocked = await whatAzheSees();
    expect(blocked.results).toEqual(closed.results);
    expect(blocked.recipientRow).toEqual(closed.recipientRow);
  });

  it("拒收只挡被拒收的人；关闭只挡这个群；恢复后又能投稿", async () => {
    expect((await put(PRIVACY_API_PATHS.refusal(azhe.userId), xiaoman)).statusCode).toBe(204);
    expect((await send(xiaolu, xiaoman, { text: "小鹿写的" })).statusCode).toBe(201);
    expect((await send(azhe, xiaolu, { text: "阿哲写给小鹿" })).statusCode).toBe(201);
    const recipients = (await get(PRIVACY_API_PATHS.entryRecipients(food), azhe)).json().members;
    expect(recipients).toEqual([
      { user: { id: xiaoman.userId, nickname: "小满" }, open: false },
      { user: { id: xiaolu.userId, nickname: "小鹿" }, open: true },
      { user: { id: aqi.userId, nickname: "阿琪" }, open: true },
    ]);
    expect((await del(PRIVACY_API_PATHS.refusal(azhe.userId), xiaoman)).statusCode).toBe(204);
    expect((await send(azhe, xiaoman, { text: "又能写了" })).statusCode).toBe(201);

    // 隐私设置只有本人读得到自己的。
    await put(PRIVACY_API_PATHS.groupEntries(food), xiaoman, { entriesOpen: false });
    await put(PRIVACY_API_PATHS.refusal(xiaolu.userId), xiaoman);
    expect((await get(PRIVACY_API_PATHS.privacy, xiaoman)).json()).toEqual({
      groups: [{ group: { id: food, name: "深夜食堂" }, entriesOpen: false, newMembersSeeEarlier: false }],
      refused: [{ id: xiaolu.userId, nickname: "小鹿" }],
      blocked: [],
    });
    expect((await get(PRIVACY_API_PATHS.privacy, xiaolu)).json()).toEqual({
      groups: [{ group: { id: food, name: "深夜食堂" }, entriesOpen: true, newMembersSeeEarlier: false }],
      refused: [],
      blocked: [],
    });
  });

  it("拒收时对方已送来的待收改成不收，作者那边仍是“等对方收下”", async () => {
    const sent = await send(azhe, xiaoman, { text: "大雨那天她带了三把伞" });
    expect(sent.statusCode).toBe(201);
    expect(ids(await inbox(xiaoman))).toEqual([sent.json().id]);
    expect((await put(PRIVACY_API_PATHS.refusal(azhe.userId), xiaoman)).statusCode).toBe(204);
    expect(ids(await inbox(xiaoman))).toEqual([]);
    expect((await sentList(azhe)).json().entries[0].status).toBe("waiting");
    expect((await acceptIt(sent.json().id, xiaoman)).statusCode).toBe(400);
  });

  it("只能拒收、屏蔽同群的人，不能对自己；关闭投稿只能改自己在的群", async () => {
    const other = await seedGroup(t, "404 宿舍", "老 K");
    expect((await put(PRIVACY_API_PATHS.refusal(other.owner.userId), xiaoman)).statusCode).toBe(403);
    expect((await put(PRIVACY_API_PATHS.block(other.owner.userId), xiaoman)).statusCode).toBe(403);
    expect((await put(PRIVACY_API_PATHS.refusal("no-such-user"), xiaoman)).statusCode).toBe(403);
    expect((await put(PRIVACY_API_PATHS.refusal(xiaoman.userId), xiaoman)).statusCode).toBe(400);
    expect((await put(PRIVACY_API_PATHS.block(xiaoman.userId), xiaoman)).statusCode).toBe(400);
    expect((await put(PRIVACY_API_PATHS.groupEntries(other.groupId), xiaoman, { entriesOpen: false })).statusCode).toBe(
      403,
    );
    expect((await get(PRIVACY_API_PATHS.entryRecipients(other.groupId), xiaoman)).statusCode).toBe(403);
  });
});

describe("屏蔽：两个人之间的私人往来立即切断", () => {
  it("屏蔽后双方互相看不到主页，两人之间的条目在各处下架；取消屏蔽后恢复", async () => {
    const fromAzhe = await delivered(azhe, xiaoman, { text: "大雨那天她带了三把伞", tag: "☂️ 带伞的人" });
    const fromLu = await delivered(xiaolu, xiaoman, { text: "她拍照很好看" });
    const toAzhe = await delivered(xiaoman, azhe, { text: "阿哲很会找店" });
    expect(ids(await memberProfile(xiaoman, aqi))).toEqual([fromLu, fromAzhe]);

    // 用同一个已登录的会话，屏蔽前后对比。
    expect((await memberProfile(xiaoman, azhe)).statusCode).toBe(200);
    expect((await put(PRIVACY_API_PATHS.block(azhe.userId), xiaoman)).statusCode).toBe(204);

    expect((await memberProfile(xiaoman, azhe)).statusCode).toBe(403);
    expect((await memberProfile(azhe, xiaoman)).statusCode).toBe(403);
    expect(ids(await memberProfile(xiaoman, aqi))).toEqual([fromLu]);
    expect(ids(await myProfile(xiaoman))).toEqual([fromLu]);
    expect(ids(await sentList(azhe))).toEqual([]);
    expect(ids(await memberProfile(azhe, aqi))).toEqual([]);
    expect(ids(await myProfile(azhe))).toEqual([]);
    expect((await post(PROFILE_API_PATHS.hideEntry(fromAzhe), xiaoman)).statusCode).toBe(403);
    expect((await get(PRIVACY_API_PATHS.privacy, xiaoman)).json().blocked).toEqual([
      { id: azhe.userId, nickname: "阿哲" },
    ]);
    // 被屏蔽的人举报条目也找不到它。
    expect((await report(aqi, { kind: "entry", id: fromAzhe })).statusCode).toBe(403);

    // 群聊不受影响：两人还在一个群里，照常读写。
    expect((await textBy(azhe, "今晚吃啥")).length).toBeGreaterThan(0);
    expect((await timeline(xiaoman)).statusCode).toBe(200);

    expect((await del(PRIVACY_API_PATHS.block(azhe.userId), xiaoman)).statusCode).toBe(204);
    expect(ids(await memberProfile(xiaoman, aqi))).toEqual([fromLu, fromAzhe]);
    expect(ids(await memberProfile(azhe, aqi))).toEqual([toAzhe]);
    expect((await memberProfile(xiaoman, azhe)).statusCode).toBe(200);
  });

  it("被屏蔽的人的回复、提及、表情不再通知对方，屏蔽前的也不再显示", async () => {
    const { photoId } = await photoBy(xiaoman, "门口的菜单");
    await commentBy(azhe, photoId, "这家我来过");
    expect((await react("photo", photoId, azhe, "🔥")).statusCode).toBe(201);
    tick(t);
    expect((await notifications(xiaoman)).json().unreadCount).toBe(2);

    expect((await put(PRIVACY_API_PATHS.block(azhe.userId), xiaoman)).statusCode).toBe(204);
    expect((await notifications(xiaoman)).json()).toMatchObject({ notifications: [], unreadCount: 0 });

    await commentBy(azhe, photoId, "再来一次");
    const mention = await post(CHAT_API_PATHS.groupMessages(food), azhe, {
      text: "@小满 @小鹿 走不走",
      mentions: [xiaoman.userId, xiaolu.userId],
    });
    expect(mention.statusCode).toBe(201);
    tick(t);
    expect((await react("photo", photoId, xiaolu, "🥢")).statusCode).toBe(201);
    tick(t);
    const after = (await notifications(xiaoman)).json();
    expect(after.notifications.map((n: { kind: string; actors: Array<{ id: string }> }) => [n.kind, n.actors])).toEqual(
      [["reactions", [{ id: xiaolu.userId, nickname: "小鹿" }]]],
    );
    // 小鹿没屏蔽谁，照常收到提及。
    expect((await notifications(xiaolu)).json().notifications[0]).toMatchObject({ kind: "mention" });
  });
});

describe("退群：该群的访问权立即收回", () => {
  it("退群后用原来的会话读不到群内容、照片文件、通知和主页条目，重新入群也不恢复", async () => {
    const { photoId } = await photoBy(azhe, "门口的菜单");
    const messageId = await textBy(azhe, "十点吃面");
    await commentBy(xiaoman, photoId, "我也要去");
    await delivered(xiaoman, xiaolu, { text: "小鹿最会挑店" });
    await delivered(xiaolu, xiaoman, { text: "小满带伞" });
    const invite = await createInvite(t, food, xiaoman.cookie);
    expect((await photoFile(photoId, xiaoman)).statusCode).toBe(200);
    expect((await notifications(azhe)).json().unreadCount).toBe(1);

    expect((await post(PRIVACY_API_PATHS.leaveGroup(food), xiaoman)).statusCode).toBe(204);

    // 同一个会话：
    expect((await timeline(xiaoman)).statusCode).toBe(403);
    expect((await get(CHAT_API_PATHS.photoFeed, xiaoman)).json().photos).toEqual([]);
    expect((await discussion(photoId, xiaoman)).statusCode).toBe(403);
    expect((await photoFile(photoId, xiaoman)).statusCode).toBe(403);
    expect((await photoFile(photoId, xiaoman, "thumb")).statusCode).toBe(403);
    expect((await react("message", messageId, xiaoman, "🔥")).statusCode).toBe(403);
    expect((await roster("photo", photoId, xiaoman)).statusCode).toBe(403);
    expect((await sendText(t, food, xiaoman.cookie, "还在吗")).statusCode).toBe(403);
    expect((await get(`/api/groups/${food}`, xiaoman)).statusCode).toBe(403);
    expect((await memberProfile(xiaolu, xiaoman)).statusCode).toBe(403);
    expect((await report(xiaoman, { kind: "group" })).statusCode).toBe(403);
    expect((await get("/api/groups", xiaoman)).json().groups).toEqual([]);
    // 她在这个群的主页条目两头都下架。
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect(ids(await sentList(xiaoman))).toEqual([]);
    expect(ids(await memberProfile(xiaolu, aqi))).toEqual([]);
    expect(ids(await sentList(xiaolu))).toEqual([]);
    // 她发出的邀请一起撤销，留下的人也读不到给她的通知。
    expect(
      t.database.db
        .select({ revokedAt: invites.revokedAt })
        .from(invites)
        .all()
        .some((row) => row.revokedAt !== null),
    ).toBe(true);
    const used = await t.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      payload: { token: invite.token, code: invite.code, nickname: "老 K" },
    });
    expect(used.json().error).toBe("invite_revoked");
    // 留下的人照常，看得到她的评论（群里的内容留在群里）。
    expect((await discussion(photoId, azhe)).json().threads).toHaveLength(1);
    expect(ids(await myProfile(xiaolu))).toEqual([]);

    // 重新入群：只看得到之后的内容，原来的主页条目不恢复。
    const again = await createInvite(t, food, azhe.cookie);
    const back = await t.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      headers: { cookie: xiaoman.cookie },
      payload: { token: again.token, code: again.code },
    });
    expect(back.statusCode).toBe(200);
    tick(t);
    expect((await timeline(xiaoman)).json().items).toEqual([]);
    expect((await photoFile(photoId, xiaoman)).statusCode).toBe(403);
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect(ids(await memberProfile(xiaolu, aqi))).toEqual([]);
  });

  it("不是成员退群返回 403", async () => {
    const other = await seedGroup(t, "404 宿舍", "老 K");
    expect((await post(PRIVACY_API_PATHS.leaveGroup(other.groupId), xiaoman)).statusCode).toBe(403);
    expect((await post(PRIVACY_API_PATHS.leaveGroup("no-such-group"), xiaoman)).statusCode).toBe(403);
  });
});

describe("新成员能不能看到我入群前的主页条目：按群设置，默认不能（FEY-C-40）", () => {
  const setting = (who: Member, groupId = food) => get(PRIVACY_API_PATHS.groupEntries(groupId), who);
  const change = (who: Member, payload: Record<string, unknown>, groupId = food) =>
    put(PRIVACY_API_PATHS.groupEntries(groupId), who, payload);

  /** 老 K 入群前，小满主页上已经收下的三条：直接写的、从阿哲的消息送来的、从阿哲的照片送来的。 */
  async function earlyEntries() {
    const messageId = await textBy(azhe, "她每次都说随便吃");
    const { photoId } = await photoBy(azhe, "门口的菜单");
    const story = await delivered(xiaolu, xiaoman, { text: "大雨那天她带了三把伞" });
    const quote = await delivered(azhe, xiaoman, { source: { kind: "message", id: messageId } });
    const photo = await delivered(azhe, xiaoman, { source: { kind: "photo", id: photoId } });
    // 小鹿主页上也有一条入群前的，小鹿没打开。
    const forLu = await delivered(azhe, xiaolu, { text: "小鹿最会挑店" });
    return { messageId, photoId, story, quote, photo, forLu };
  }

  it("默认关：新成员看不到入群前的条目和照片条目的照片，和以前一样", async () => {
    const early = await earlyEntries();
    const laok = await join(t, food, azhe.cookie, "老 K");
    tick(t);
    const later = await delivered(aqi, xiaoman, { text: "老 K 来了之后写的" });

    expect((await setting(xiaoman)).json()).toEqual({
      group: { id: food, name: "深夜食堂" },
      entriesOpen: true,
      newMembersSeeEarlier: false,
    });
    expect(ids(await memberProfile(xiaoman, laok))).toEqual([later]);
    expect(ids(await memberProfile(xiaoman, xiaolu))).toEqual([later, early.photo, early.quote, early.story]);
    expect((await photoFile(early.photoId, laok)).statusCode).toBe(403);
    expect((await report(laok, { kind: "entry", id: early.story })).statusCode).toBe(403);
  });

  it("打开后这个群的新成员看得到我入群前的条目；群聊里入群前的消息、照片、评论、回应照旧看不到；关掉立即收回", async () => {
    const early = await earlyEntries();
    await commentBy(xiaolu, early.photoId, "我也想去");
    // 老 K 入群前送来、入群后才收下的，也算入群前的条目。
    const acceptedLater = await send(xiaolu, xiaoman, { text: "老 K 来之前写的，之后才收下" });
    tick(t);
    const laok = await join(t, food, azhe.cookie, "老 K");
    tick(t);

    const opened = await change(xiaoman, { newMembersSeeEarlier: true });
    expect(opened.statusCode).toBe(200);
    expect(opened.json()).toEqual({
      group: { id: food, name: "深夜食堂" },
      entriesOpen: true,
      newMembersSeeEarlier: true,
    });
    expect(ids(await memberProfile(xiaoman, laok))).toEqual([early.photo, early.quote, early.story]);
    expect((await acceptIt(acceptedLater.json().id, xiaoman)).statusCode).toBe(200);
    tick(t);
    const profile = (await memberProfile(xiaoman, laok)).json();
    expect(profile.entries.map((e: { id: string }) => e.id)).toEqual([
      acceptedLater.json().id,
      early.photo,
      early.quote,
      early.story,
    ]);
    expect(profile.entries[2]).toMatchObject({ text: "她每次都说随便吃", source: { kind: "message" } });
    // 照片条目的照片文件读得到，原图和缩略图都是。
    expect((await photoFile(early.photoId, laok)).statusCode).toBe(200);
    expect((await photoFile(early.photoId, laok, "thumb")).statusCode).toBe(200);
    // 条目能举报，群聊里的原消息还是不能。
    expect((await report(laok, { kind: "entry", id: early.quote })).statusCode).toBe(201);
    expect((await report(laok, { kind: "message", id: early.messageId })).statusCode).toBe(403);

    // 群聊里入群前的内容不受影响。
    expect((await timeline(laok)).json().items).toEqual([]);
    expect((await get(CHAT_API_PATHS.photoFeed, laok)).json().photos).toEqual([]);
    expect((await discussion(early.photoId, laok)).statusCode).toBe(403);
    expect((await roster("photo", early.photoId, laok)).statusCode).toBe(403);
    expect((await react("photo", early.photoId, laok, "🔥")).statusCode).toBe(403);
    expect((await react("message", early.messageId, laok, "🔥")).statusCode).toBe(403);
    expect((await post(CHAT_API_PATHS.photoComments(food, early.photoId), laok, { text: "补一句" })).statusCode).toBe(
      403,
    );
    // 别人的主页按别人的设置：小鹿没打开。
    expect(ids(await memberProfile(xiaolu, laok))).toEqual([]);
    // 隐藏的照旧谁都看不到。
    expect((await post(PROFILE_API_PATHS.hideEntry(early.story), xiaoman)).statusCode).toBe(200);
    expect(ids(await memberProfile(xiaoman, laok))).not.toContain(early.story);
    // 和本人之间有屏蔽：主页和照片条目的照片一起读不到。
    expect((await put(PRIVACY_API_PATHS.block(laok.userId), xiaoman)).statusCode).toBe(204);
    expect((await memberProfile(xiaoman, laok)).statusCode).toBe(403);
    expect((await photoFile(early.photoId, laok)).statusCode).toBe(403);
    expect((await del(PRIVACY_API_PATHS.block(laok.userId), xiaoman)).statusCode).toBe(204);
    expect((await photoFile(early.photoId, laok)).statusCode).toBe(200);

    // 关掉：立即收回，照片文件也读不到了。
    expect((await change(xiaoman, { newMembersSeeEarlier: false })).json().newMembersSeeEarlier).toBe(false);
    expect(ids(await memberProfile(xiaoman, laok))).toEqual([]);
    expect((await photoFile(early.photoId, laok)).statusCode).toBe(403);
    expect((await report(laok, { kind: "tag", id: early.photo })).statusCode).toBe(403);
  });

  it("每个群单独设置；只改带上的那一项；退群后这个群的设置删掉，重新入群按默认", async () => {
    const dorm = await seedGroup(t, "404 宿舍", "小七");
    const invite = await createInvite(t, dorm.groupId, dorm.owner.cookie);
    const joined = await t.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      headers: { cookie: xiaoman.cookie },
      payload: { token: invite.token, code: invite.code },
    });
    expect(joined.statusCode).toBe(200);
    tick(t);
    const inDorm = await post(PROFILE_API_PATHS.memberProfileEntries(dorm.groupId, xiaoman.userId), dorm.owner, {
      text: "宿舍里她最早起",
    });
    expect(inDorm.statusCode).toBe(201);
    tick(t);
    expect((await acceptIt(inDorm.json().id, xiaoman)).statusCode).toBe(200);
    tick(t);
    const early = await delivered(xiaolu, xiaoman, { text: "大雨那天她带了三把伞" });
    const dormNewcomer = await join(t, dorm.groupId, dorm.owner.cookie, "阿七");
    const foodNewcomer = await join(t, food, azhe.cookie, "老 K");
    tick(t);

    expect((await change(xiaoman, { newMembersSeeEarlier: true })).statusCode).toBe(200);
    expect(ids(await memberProfile(xiaoman, foodNewcomer))).toEqual([early]);
    expect(ids(await get(PROFILE_API_PATHS.memberProfile(dorm.groupId, xiaoman.userId), dormNewcomer))).toEqual([]);
    // 只改投稿开关，另一项不动；两项可以一起改。
    expect((await change(xiaoman, { entriesOpen: false })).json()).toMatchObject({
      entriesOpen: false,
      newMembersSeeEarlier: true,
    });
    expect((await change(xiaoman, { entriesOpen: true, newMembersSeeEarlier: true }, dorm.groupId)).json()).toEqual({
      group: { id: dorm.groupId, name: "404 宿舍" },
      entriesOpen: true,
      newMembersSeeEarlier: true,
    });
    expect((await get(PRIVACY_API_PATHS.privacy, xiaoman)).json().groups).toEqual([
      { group: { id: food, name: "深夜食堂" }, entriesOpen: false, newMembersSeeEarlier: true },
      { group: { id: dorm.groupId, name: "404 宿舍" }, entriesOpen: true, newMembersSeeEarlier: true },
    ]);
    // 别人的设置是别人的。
    expect((await setting(xiaolu)).json().newMembersSeeEarlier).toBe(false);

    // 退出 404 宿舍：这个群的设置删掉，深夜食堂的不动。
    expect((await post(PRIVACY_API_PATHS.leaveGroup(dorm.groupId), xiaoman)).statusCode).toBe(204);
    expect(
      t.database.db
        .select({ groupId: earlierEntryShares.groupId })
        .from(earlierEntryShares)
        .all()
        .map((row) => row.groupId),
    ).toEqual([food]);
    expect((await setting(xiaoman, dorm.groupId)).statusCode).toBe(403);
    const again = await createInvite(t, dorm.groupId, dorm.owner.cookie);
    const back = await t.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      headers: { cookie: xiaoman.cookie },
      payload: { token: again.token, code: again.code },
    });
    expect(back.statusCode).toBe(200);
    expect((await setting(xiaoman, dorm.groupId)).json()).toEqual({
      group: { id: dorm.groupId, name: "404 宿舍" },
      entriesOpen: true,
      newMembersSeeEarlier: false,
    });
  });

  it("不是群成员读写都是 403；不合法的请求是 400，已存的设置不变", async () => {
    const other = await seedGroup(t, "404 宿舍", "小七");
    for (const groupId of [other.groupId, "no-such-group"]) {
      expect((await setting(xiaoman, groupId)).statusCode).toBe(403);
      expect((await change(xiaoman, { newMembersSeeEarlier: true }, groupId)).statusCode).toBe(403);
    }
    expect((await change(other.owner, { newMembersSeeEarlier: false })).statusCode).toBe(403);
    expect(t.database.db.select().from(earlierEntryShares).all()).toEqual([]);
    const anonymous = await t.app.inject({ method: "GET", url: PRIVACY_API_PATHS.groupEntries(food) });
    expect(anonymous.statusCode).toBe(401);

    expect((await change(xiaoman, { newMembersSeeEarlier: true })).statusCode).toBe(200);
    const invalid: Array<Record<string, unknown> | undefined> = [
      undefined,
      {},
      { newMembersSeeEarlier: "false" },
      { newMembersSeeEarlier: 0 },
      { newMembersSeeEarlier: null },
      { newMembersSeeEarlier: [false] },
      { entriesOpen: "false" },
      { unknown: false },
    ];
    for (const payload of invalid) {
      const response = await put(PRIVACY_API_PATHS.groupEntries(food), xiaoman, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect((await setting(xiaoman)).json()).toMatchObject({ entriesOpen: true, newMembersSeeEarlier: true });
  });
});

describe("作者撤回：表情、评论和主页条目一起下架", () => {
  it("撤回文字消息：时间线留占位，回应、通知、由它送出的主页条目一起下架", async () => {
    const messageId = await textBy(azhe, "她每次都说随便吃，收藏夹里有 47 家面馆。");
    expect((await react("message", messageId, xiaoman, "🥢")).statusCode).toBe(201);
    tick(t);
    const entryId = await delivered(azhe, xiaoman, { source: { kind: "message", id: messageId }, tag: "🍜 美食地图" });
    expect(ids(await memberProfile(xiaoman, aqi))).toEqual([entryId]);
    expect((await notifications(azhe)).json().unreadCount).toBe(1);

    // 只有作者能撤回。
    expect((await post(PRIVACY_API_PATHS.withdrawMessage(food, messageId), xiaoman)).statusCode).toBe(403);
    const withdrawn = await post(PRIVACY_API_PATHS.withdrawMessage(food, messageId), azhe);
    expect(withdrawn.statusCode).toBe(200);
    expect(withdrawn.json()).toEqual({
      kind: "withdrawn",
      id: messageId,
      groupId: food,
      author: { id: azhe.userId, nickname: "阿哲" },
      createdAt: expect.any(String),
      was: "text",
      withdrawnBy: "author",
    });
    // 重试不出错。
    expect((await post(PRIVACY_API_PATHS.withdrawMessage(food, messageId), azhe)).json()).toEqual(withdrawn.json());

    const items = (await timeline(xiaolu)).json().items;
    expect(items).toEqual([withdrawn.json()]);
    expect(JSON.stringify(items)).not.toContain("47 家面馆");
    expect((await roster("message", messageId, xiaoman)).statusCode).toBe(403);
    expect((await react("message", messageId, xiaolu, "🔥")).statusCode).toBe(403);
    expect((await notifications(azhe)).json()).toMatchObject({ notifications: [], unreadCount: 0 });
    expect(ids(await memberProfile(xiaoman, aqi))).toEqual([]);
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect(ids(await sentList(azhe))).toEqual([]);
    expect((await report(xiaoman, { kind: "message", id: messageId })).statusCode).toBe(403);
    expect((await send(azhe, xiaolu, { source: { kind: "message", id: messageId } })).statusCode).toBe(403);
  });

  it("撤回评论：讨论留占位，下面的回复和它们的回应、主页条目一起下架", async () => {
    const { photoId } = await photoBy(xiaoman, "门口的菜单");
    const comment = await commentBy(azhe, photoId, "她每次都说随便吃");
    const reply = await commentBy(xiaolu, photoId, "还按营业时间分好了组", comment);
    const replyToReply = await commentBy(aqi, photoId, "真的假的", reply);
    const other = await commentBy(aqi, photoId, "这家开到两点");
    expect((await react("comment", reply, xiaoman, "😂")).statusCode).toBe(201);
    tick(t);
    await delivered(azhe, xiaoman, { source: { kind: "comment", id: comment } });
    await delivered(xiaolu, xiaoman, { source: { kind: "comment", id: reply } });

    expect((await post(PRIVACY_API_PATHS.withdrawComment(food, photoId, comment), xiaoman)).statusCode).toBe(403);
    const withdrawn = await post(PRIVACY_API_PATHS.withdrawComment(food, photoId, comment), azhe);
    expect(withdrawn.statusCode).toBe(200);
    expect(withdrawn.json()).toMatchObject({ id: comment, text: null, withdrawn: true, reactions: { counts: [] } });

    const body = (await discussion(photoId, xiaolu)).json();
    expect(body.photo.commentCount).toBe(1);
    expect(
      body.threads.map((th: { id: string; withdrawn: boolean; replies: unknown[] }) => [
        th.id,
        th.withdrawn,
        th.replies,
      ]),
    ).toEqual([
      [comment, true, []],
      [other, false, []],
    ]);
    expect(JSON.stringify(body)).not.toContain("随便吃");
    expect(JSON.stringify(body)).not.toContain("营业时间");
    expect((await roster("comment", reply, xiaoman)).statusCode).toBe(403);
    expect((await roster("comment", replyToReply, xiaoman)).statusCode).toBe(403);
    expect(
      (await post(CHAT_API_PATHS.photoComments(food, photoId), aqi, { text: "回一下", replyTo: comment })).statusCode,
    ).toBe(400);
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    // 别人回复小满照片的通知只剩阿琪那条直接评论的。
    const replies = (await notifications(xiaoman))
      .json()
      .notifications.filter((n: { kind: string }) => n.kind === "reply");
    expect(replies.map((n: { target: { id: string } }) => n.target.id)).toEqual([other]);
  });

  it("撤回照片：照片文件从磁盘删掉，评论、回应、主页条目一起下架", async () => {
    const { photoId, messageId } = await photoBy(azhe, "蹲在门口看菜单");
    const comment = await commentBy(xiaolu, photoId, "好看");
    expect((await react("photo", photoId, xiaoman, "📸")).statusCode).toBe(201);
    tick(t);
    await delivered(azhe, xiaoman, { source: { kind: "photo", id: photoId } });
    await delivered(xiaolu, xiaoman, { source: { kind: "comment", id: comment } });
    expect(await t.photoStore.read(photoId, "full")).not.toBeNull();

    expect((await post(PRIVACY_API_PATHS.withdrawPhoto(food, photoId), xiaolu)).statusCode).toBe(403);
    const withdrawn = await post(PRIVACY_API_PATHS.withdrawPhoto(food, photoId), azhe);
    expect(withdrawn.json()).toMatchObject({ kind: "withdrawn", id: messageId, was: "photo", withdrawnBy: "author" });

    expect(await t.photoStore.read(photoId, "full")).toBeNull();
    expect(await t.photoStore.read(photoId, "thumb")).toBeNull();
    for (const variant of ["full", "thumb"] as const) {
      const file = await photoFile(photoId, xiaoman, variant);
      expect(file.statusCode).toBe(403);
      expect(file.headers["cache-control"]).toBe("no-store");
    }
    expect((await discussion(photoId, xiaoman)).statusCode).toBe(403);
    expect((await get(CHAT_API_PATHS.photoFeed, xiaoman)).json().photos).toEqual([]);
    expect((await roster("photo", photoId, xiaoman)).statusCode).toBe(403);
    expect((await roster("comment", comment, xiaoman)).statusCode).toBe(403);
    expect((await post(CHAT_API_PATHS.photoComments(food, photoId), aqi, { text: "还在吗" })).statusCode).toBe(403);
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect(ids(await memberProfile(xiaoman, aqi))).toEqual([]);
    expect((await timeline(xiaolu)).json().items.map((i: { kind: string }) => i.kind)).toEqual(["withdrawn"]);
    expect((await notifications(azhe)).json().unreadCount).toBe(0);
  });

  it("用撤回消息的接口撤回照片消息也删文件；退群后不能撤回", async () => {
    const { photoId, messageId } = await photoBy(xiaoman, "阳台");
    expect((await post(PRIVACY_API_PATHS.withdrawMessage(food, messageId), xiaoman)).statusCode).toBe(200);
    expect(await t.photoStore.read(photoId, "full")).toBeNull();

    const messageId2 = await textBy(xiaoman, "我先走了");
    await post(PRIVACY_API_PATHS.leaveGroup(food), xiaoman);
    expect((await post(PRIVACY_API_PATHS.withdrawMessage(food, messageId2), xiaoman)).statusCode).toBe(403);
  });
});

describe("被拍的人请求移除群里的原图", () => {
  it("照片送到了她主页：请求后原图从群里和关联主页条目中一起下架，文件删掉", async () => {
    const { photoId, messageId } = await photoBy(azhe, "蹲在门口看菜单");
    const comment = await commentBy(xiaolu, photoId, "她蹲着好认真");
    // 送到小满主页，她只是隐藏也删不了群里的原图。
    const entryId = await delivered(azhe, xiaoman, { source: { kind: "photo", id: photoId } });
    await delivered(xiaolu, aqi, { source: { kind: "comment", id: comment } });
    await post(PROFILE_API_PATHS.hideEntry(entryId), xiaoman);
    expect((await photoFile(photoId, xiaolu)).statusCode).toBe(200);

    const removed = await post(PRIVACY_API_PATHS.photoRemovalRequest(food, photoId), xiaoman);
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ status: "removed" });

    expect(await t.photoStore.read(photoId, "full")).toBeNull();
    expect((await photoFile(photoId, xiaolu)).statusCode).toBe(403);
    expect((await discussion(photoId, azhe)).statusCode).toBe(403);
    expect((await timeline(xiaolu)).json().items).toEqual([
      expect.objectContaining({ kind: "withdrawn", id: messageId, was: "photo", withdrawnBy: "subject" }),
    ]);
    expect(ids(await myProfile(xiaoman))).toEqual([]);
    expect(ids(await sentList(azhe))).toEqual([]);
    expect(ids(await myProfile(aqi))).toEqual([]);
  });

  it("不是被拍的人：记一条“未经同意拍我”的举报交给运营者，照片不动；作者自己要用撤回", async () => {
    const { photoId } = await photoBy(azhe, "阳台");
    const response = await post(PRIVACY_API_PATHS.photoRemovalRequest(food, photoId), xiaolu);
    expect(response.json()).toEqual({ status: "reported" });
    expect((await photoFile(photoId, xiaoman)).statusCode).toBe(200);
    expect((await get(PRIVACY_API_PATHS.myReports, xiaolu)).json().reports).toEqual([
      expect.objectContaining({ targetKind: "photo", reason: "unconsented_photo", note: "请求移除群里的原图" }),
    ]);
    expect((await post(PRIVACY_API_PATHS.photoRemovalRequest(food, photoId), azhe)).statusCode).toBe(400);
    const outsider = await seedGroup(t, "404 宿舍", "老 K");
    expect((await post(PRIVACY_API_PATHS.photoRemovalRequest(food, photoId), outsider.owner)).statusCode).toBe(403);
  });
});

describe("举报：标签、照片、文字、表情各自单独记，导出给运营者", () => {
  it("每种对象都落在它本身：照片、配文、消息、评论、回应、条目、标签、印象、成员、群", async () => {
    const { photoId } = await photoBy(azhe, "这家开到两点");
    const messageId = await textBy(azhe, "随便吃");
    const comment = await commentBy(azhe, photoId, "收藏夹里有 47 家");
    expect((await react("photo", photoId, azhe, "🥢")).statusCode).toBe(201);
    tick(t);
    const entryId = await delivered(azhe, xiaoman, { text: "大雨那天她带了三把伞", tag: "🍜 人形美食地图" });

    const cases: Array<[Record<string, unknown>, string, string | null]> = [
      [{ kind: "photo", id: photoId }, photoId, null],
      [{ kind: "caption", id: photoId }, photoId, "这家开到两点"],
      [{ kind: "message", id: messageId }, messageId, "随便吃"],
      [{ kind: "comment", id: comment }, comment, "收藏夹里有 47 家"],
      [{ kind: "entry", id: entryId }, entryId, "大雨那天她带了三把伞"],
      [{ kind: "tag", id: entryId }, entryId, "🍜 人形美食地图"],
      [{ kind: "member", id: azhe.userId }, azhe.userId, "阿哲"],
      [{ kind: "group" }, food, "深夜食堂"],
    ];
    for (const [target] of cases) {
      const response = await report(xiaolu, target);
      expect(response.statusCode, JSON.stringify(target)).toBe(201);
      tick(t);
    }
    const reaction = await report(xiaolu, {
      kind: "reaction",
      targetType: "photo",
      id: photoId,
      emoji: "🥢",
      userId: azhe.userId,
    });
    expect(reaction.statusCode).toBe(201);
    // 首条印象：小鹿凭阿哲的邀请入群，这张邀请没写印象。
    expect((await report(xiaolu, { kind: "impression" })).statusCode).toBe(400);

    const rows = t.database.db.select().from(reports).all();
    const reactionRow = t.database.db.select({ id: reactions.id }).from(reactions).get();
    expect(rows.map((r) => [r.targetKind, r.targetId, r.snapshot, r.reportedUserId])).toEqual([
      ...cases.map(([target, id, snapshot]) => [
        target.kind,
        id,
        snapshot,
        target.kind === "group" ? null : azhe.userId,
      ]),
      ["reaction", reactionRow?.id, "🥢", azhe.userId],
    ]);

    // 同一个人再举报同一对象：不重复记，返回原来那条。
    const again = await report(xiaolu, { kind: "photo", id: photoId }, "other");
    expect(again.statusCode).toBe(200);
    expect(again.json().reason).toBe("offensive");
    // 照片和配文是两个对象；别人举报同一张照片另记一条。
    expect((await report(aqi, { kind: "photo", id: photoId })).statusCode).toBe(201);
  });

  it("首条印象落在入群用的那张邀请和写印象的邀请人身上，不是群（C-24#2）", async () => {
    const invite = await createInvite(t, food, xiaoman.cookie, { impression: "她每次都说随便吃" });
    const response = await t.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      payload: { token: invite.token, code: invite.code, nickname: "老 K" },
    });
    const laok: Member = { cookie: sessionCookie(response), userId: response.json().user.id, recoveryCode: "" };
    const created = await report(laok, { kind: "impression" }, "harassment", "不认识她");
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({
      id: expect.any(String),
      group: { id: food, name: "深夜食堂" },
      targetKind: "impression",
      reason: "harassment",
      note: "不认识她",
      excerpt: "她每次都说随便吃",
      createdAt: expect.any(String),
      status: "received",
    });
    const row = t.database.db.select().from(reports).get();
    expect(row).toMatchObject({ targetId: invite.id, reportedUserId: xiaoman.userId, groupId: food });
  });

  it("只能举报自己看得到的；不能举报自己；被举报的人读不到举报", async () => {
    const { photoId } = await photoBy(azhe);
    const messageId = await textBy(azhe, "随便吃");
    expect((await report(azhe, { kind: "message", id: messageId })).statusCode).toBe(400);
    expect((await report(xiaolu, { kind: "caption", id: photoId })).statusCode).toBe(400);
    expect((await report(xiaolu, { kind: "message", id: "nope" })).statusCode).toBe(403);
    expect((await report(xiaolu, { kind: "photo" })).statusCode).toBe(400);
    expect((await report(xiaolu, { kind: "video", id: photoId })).statusCode).toBe(400);
    expect((await report(xiaolu, { kind: "photo", id: photoId }, "boring")).statusCode).toBe(400);
    expect(
      (await report(xiaolu, { kind: "reaction", targetType: "photo", id: photoId, emoji: "🔥", userId: aqi.userId }))
        .statusCode,
    ).toBe(403);
    // 待收的条目只有本人能举报。
    const pending = await send(azhe, xiaoman, { text: "大雨那天", tag: "☂️" });
    expect((await report(xiaolu, { kind: "tag", id: pending.json().id })).statusCode).toBe(403);
    expect((await report(xiaoman, { kind: "tag", id: pending.json().id })).statusCode).toBe(201);
    // 新人看不到入群前的内容，也就举报不了。
    const newcomer = await join(t, food, azhe.cookie, "老 K");
    expect((await report(newcomer, { kind: "message", id: messageId })).statusCode).toBe(403);
    // 别的群的人在自己群的地址下举报不到。
    const outsider = await seedGroup(t, "404 宿舍", "小七");
    expect(
      (
        await post(PRIVACY_API_PATHS.groupReports(outsider.groupId), outsider.owner, {
          target: { kind: "message", id: messageId },
          reason: "other",
        })
      ).statusCode,
    ).toBe(403);

    expect((await report(xiaolu, { kind: "message", id: messageId })).statusCode).toBe(201);
    expect((await get(PRIVACY_API_PATHS.myReports, azhe)).json().reports).toEqual([]);
    expect((await get(PRIVACY_API_PATHS.myReports, xiaolu)).json().reports).toHaveLength(1);
    // 没有别的读举报的接口。
    for (const url of ["/api/reports", `/api/groups/${food}/reports`, "/api/reports/export"]) {
      expect((await get(url, azhe)).statusCode, url).toBe(404);
    }
  });

  it("导出给运营者的记录：谁在哪个群举报了什么、被举报的是谁、举报时看到的文字，可按时间筛", async () => {
    const messageId = await textBy(azhe, "随便吃");
    expect((await report(xiaolu, { kind: "message", id: messageId }, "offensive", "起哄")).statusCode).toBe(201);
    tick(t, 60_000);
    expect((await report(aqi, { kind: "member", id: azhe.userId }, "harassment")).statusCode).toBe(201);
    // 原内容撤回后，举报时看到的文字仍在。
    await post(PRIVACY_API_PATHS.withdrawMessage(food, messageId), azhe);

    const { exportReports } = await import("../src/domain/reports.js");
    const all = exportReports(t.database.db);
    expect(all).toEqual([
      {
        id: expect.any(String),
        createdAt: expect.any(String),
        reason: "offensive",
        note: "起哄",
        targetKind: "message",
        targetId: messageId,
        group: { id: food, name: "深夜食堂" },
        reporter: { id: xiaolu.userId, nickname: "小鹿" },
        reportedUser: { id: azhe.userId, nickname: "阿哲" },
        snapshot: "随便吃",
      },
      expect.objectContaining({ targetKind: "member", reporter: { id: aqi.userId, nickname: "阿琪" } }),
    ]);
    expect(exportReports(t.database.db, { since: t.clock.now })).toHaveLength(1);
  });
});
