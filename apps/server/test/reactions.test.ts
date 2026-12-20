import type { ReactionCount, ReactionTargetType } from "@friends-eye/shared";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReactionSettings } from "../src/config.js";
import {
  accept,
  buildTestApp,
  createInvite,
  join,
  type Member,
  type SeededGroup,
  seedGroup,
  sendText,
  type TestApp,
  tick,
  uploadPhoto,
} from "./helpers.js";

let t: TestApp;
let group: SeededGroup;
let owner: Member;
let friend: Member;
let third: Member;

async function setUp(reactionSettings: Partial<ReactionSettings> = {}): Promise<void> {
  t = buildTestApp({}, ":memory:", {}, reactionSettings);
  group = await seedGroup(t);
  owner = group.owner;
  tick(t);
  friend = await join(t, group.groupId, owner.cookie, "小满");
  tick(t);
  third = await join(t, group.groupId, owner.cookie, "阿琪");
  tick(t);
}

beforeEach(async () => {
  await setUp();
});
afterEach(async () => {
  await t.close();
});

const base = (groupId: string, type: ReactionTargetType, id: string) =>
  `/api/groups/${groupId}/reactions/${type}/${id}`;

function react(cookie: string, type: ReactionTargetType, id: string, emoji: string, groupId = group.groupId) {
  return t.app.inject({ method: "POST", url: base(groupId, type, id), headers: { cookie }, payload: { emoji } });
}

function withdraw(cookie: string, type: ReactionTargetType, id: string, emoji: string) {
  return t.app.inject({
    method: "POST",
    url: `${base(group.groupId, type, id)}/withdraw`,
    headers: { cookie },
    payload: { emoji },
  });
}

function removeEmoji(cookie: string, type: ReactionTargetType, id: string, emoji: string) {
  return t.app.inject({
    method: "POST",
    url: `${base(group.groupId, type, id)}/remove`,
    headers: { cookie },
    payload: { emoji },
  });
}

function setClosed(cookie: string, type: ReactionTargetType, id: string, closed: boolean) {
  return t.app.inject({
    method: "PUT",
    url: `${base(group.groupId, type, id)}/closed`,
    headers: { cookie },
    payload: { closed },
  });
}

function roster(cookie: string, type: ReactionTargetType, id: string, groupId = group.groupId) {
  return t.app.inject({ method: "GET", url: base(groupId, type, id), headers: { cookie } });
}

/** 回应条简写成 { 表情: 人数 }，方便比对。 */
function counts(body: { reactions: { counts: ReactionCount[] } }): Record<string, number> {
  return Object.fromEntries(body.reactions.counts.map((c) => [c.emoji, c.count]));
}

async function textMessage(cookie: string, text: string): Promise<string> {
  const response = await sendText(t, group.groupId, cookie, text);
  if (response.statusCode !== 201) throw new Error(`发消息失败：${response.body}`);
  return response.json().id;
}

async function photo(cookie: string, caption?: string): Promise<{ messageId: string; photoId: string }> {
  const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#336699" } })
    .jpeg()
    .toBuffer();
  const response = await uploadPhoto(t, group.groupId, cookie, image, caption ? { caption } : {});
  if (response.statusCode !== 201) throw new Error(`发照片失败：${response.body}`);
  const body = response.json();
  return { messageId: body.id, photoId: body.photo.id };
}

async function comment(cookie: string, photoId: string, text: string, extra: Record<string, unknown> = {}) {
  const response = await t.app.inject({
    method: "POST",
    url: `/api/groups/${group.groupId}/photos/${photoId}/comments`,
    headers: { cookie },
    payload: { text, ...extra },
  });
  if (response.statusCode !== 201) throw new Error(`评论失败：${response.body}`);
  return response.json().id as string;
}

function timeline(cookie: string) {
  return t.app.inject({ method: "GET", url: `/api/groups/${group.groupId}/messages`, headers: { cookie } });
}

describe("点表情和撤回", () => {
  it("同一人重复点同一表情只计一次，再点撤回；可以同时点多种", async () => {
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");

    const first = await react(friend.cookie, "message", messageId, "🔥");
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({
      target: { type: "message", id: messageId },
      reactions: { closed: false, counts: [{ emoji: "🔥", count: 1, mine: true, codeword: null, supers: [] }] },
    });
    const again = await react(friend.cookie, "message", messageId, "🔥");
    expect(again.statusCode).toBe(200);
    expect(counts(again.json())).toEqual({ "🔥": 1 });

    expect((await react(friend.cookie, "message", messageId, "😂")).statusCode).toBe(201);
    tick(t);
    expect((await react(third.cookie, "message", messageId, "🔥")).statusCode).toBe(201);
    // 带肤色和组合的表情也算一个表情。
    expect((await react(third.cookie, "message", messageId, "👍🏽")).statusCode).toBe(201);

    const items = (await timeline(owner.cookie)).json().items;
    expect(items[0].reactions).toEqual({
      closed: false,
      counts: [
        { emoji: "🔥", count: 2, mine: false, codeword: null, supers: [] },
        { emoji: "😂", count: 1, mine: false, codeword: null, supers: [] },
        { emoji: "👍🏽", count: 1, mine: false, codeword: null, supers: [] },
      ],
    });
    const friendView = (await timeline(friend.cookie)).json().items[0].reactions.counts;
    expect(friendView.map((c: ReactionCount) => [c.emoji, c.mine])).toEqual([
      ["🔥", true],
      ["😂", true],
      ["👍🏽", false],
    ]);

    const withdrawn = await withdraw(friend.cookie, "message", messageId, "🔥");
    expect(withdrawn.statusCode).toBe(200);
    // 回应条保留首次出现的顺序：小满的 🔥 撤回了，阿琪的 🔥 还在第一位。
    expect(withdrawn.json().reactions.counts.map((c: ReactionCount) => [c.emoji, c.count, c.mine])).toEqual([
      ["🔥", 1, false],
      ["😂", 1, true],
      ["👍🏽", 1, false],
    ]);
    // 撤回没点过的也是成功，重试不会出错。
    expect((await withdraw(friend.cookie, "message", messageId, "🔥")).statusCode).toBe(200);

    // 撤回之后可以再点。
    expect((await react(friend.cookie, "message", messageId, "🔥")).statusCode).toBe(201);
    expect(counts((await react(friend.cookie, "message", messageId, "🔥")).json())).toEqual({
      "🔥": 2,
      "😂": 1,
      "👍🏽": 1,
    });
  });

  it("不是表情、多个表情、空的都被拒绝", async () => {
    const messageId = await textMessage(owner.cookie, "hi");
    for (const emoji of ["a", "🔥🔥", " ", "算", "🔥a"]) {
      const response = await react(friend.cookie, "message", messageId, emoji);
      expect(response.statusCode, emoji).toBe(400);
      expect(response.json().error).toBe("invalid_input");
    }
    expect((await react(friend.cookie, "message", messageId, "🇨🇳")).statusCode).toBe(201);
    expect((await react(friend.cookie, "message", messageId, "1️⃣")).statusCode).toBe(201);
  });

  it("一个人在同一条内容上能同时点的表情种数有上限（可配置）", async () => {
    await t.close();
    await setUp({ reactionsPerUserPerTarget: 2 });
    const messageId = await textMessage(owner.cookie, "hi");
    expect((await react(friend.cookie, "message", messageId, "🔥")).statusCode).toBe(201);
    expect((await react(friend.cookie, "message", messageId, "😂")).statusCode).toBe(201);
    const third = await react(friend.cookie, "message", messageId, "👀");
    expect(third.statusCode).toBe(409);
    expect(third.json().error).toBe("reaction_limit");
    await withdraw(friend.cookie, "message", messageId, "😂");
    expect((await react(friend.cookie, "message", messageId, "👀")).statusCode).toBe(201);
  });
});

describe("照片、评论、回复各自计数，名单按表情分组", () => {
  it("给回复点表情不增加原图的计数；能按表情分组取回应者名单", async () => {
    const { messageId, photoId } = await photo(owner.cookie, "面馆门头");
    const commentId = await comment(friend.cookie, photoId, "这家开到两点");
    tick(t);
    const replyId = await comment(third.cookie, photoId, "还按营业时间分好了组", { replyTo: commentId });

    await react(friend.cookie, "photo", photoId, "🔥");
    tick(t);
    await react(third.cookie, "photo", photoId, "🔥");
    await react(third.cookie, "photo", photoId, "😂");
    await react(owner.cookie, "comment", commentId, "👍");
    await react(owner.cookie, "comment", replyId, "😂");
    await react(friend.cookie, "comment", replyId, "😂");

    // 时间线上的照片卡只算照片本身的回应。
    const items = (await timeline(owner.cookie)).json().items;
    const card = items.find((i: { id: string }) => i.id === messageId);
    expect(counts(card.photo)).toEqual({ "🔥": 2, "😂": 1 });

    const discussion = (
      await t.app.inject({
        method: "GET",
        url: `/api/groups/${group.groupId}/photos/${photoId}`,
        headers: { cookie: owner.cookie },
      })
    ).json();
    expect(counts(discussion.photo)).toEqual({ "🔥": 2, "😂": 1 });
    expect(counts(discussion.threads[0])).toEqual({ "👍": 1 });
    expect(counts(discussion.threads[0].replies[0])).toEqual({ "😂": 2 });
    expect(discussion.threads[0].replies[0].reactions.counts[0].mine).toBe(true);

    // 照片流里的照片也带回应条。
    const feed = (await t.app.inject({ method: "GET", url: "/api/photos", headers: { cookie: friend.cookie } })).json();
    expect(counts(feed.photos[0])).toEqual({ "🔥": 2, "😂": 1 });
    expect(feed.photos[0].reactions.counts[0].mine).toBe(true);

    const list = await roster(owner.cookie, "photo", photoId);
    expect(list.statusCode).toBe(200);
    const body = list.json();
    expect(body.target).toEqual({ type: "photo", id: photoId });
    expect(body.closed).toBe(false);
    expect(body.canManage).toBe(true);
    expect(body.removedEmojis).toEqual([]);
    expect(
      body.groups.map((g: { emoji: string; count: number; users: Array<{ user: { nickname: string } }> }) => [
        g.emoji,
        g.count,
        g.users.map((u) => u.user.nickname),
      ]),
    ).toEqual([
      ["🔥", 2, ["小满", "阿琪"]],
      ["😂", 1, ["阿琪"]],
    ]);
    expect((await roster(friend.cookie, "photo", photoId)).json().canManage).toBe(false);

    const replyRoster = (await roster(friend.cookie, "comment", replyId)).json();
    expect(replyRoster.groups).toHaveLength(1);
    expect(replyRoster.groups[0]).toMatchObject({ emoji: "😂", count: 2, mine: true });
  });

  it("照片卡的回应挂在照片上：拿照片消息当 message 点表情被拒绝", async () => {
    const { messageId } = await photo(owner.cookie);
    const response = await react(friend.cookie, "message", messageId, "🔥");
    expect(response.statusCode).toBe(400);
  });
});

describe("权限", () => {
  it("非成员、群不对、入群前的内容都是 403；没登录 401", async () => {
    const messageId = await textMessage(owner.cookie, "入群前说的");
    const { photoId } = await photo(owner.cookie);
    const commentId = await comment(owner.cookie, photoId, "入群前的评论");
    tick(t);
    const newcomer = await join(t, group.groupId, owner.cookie, "阿青");
    const outsider = await seedGroup(t, "404 宿舍", "小鹿");
    const invite = await createInvite(t, outsider.groupId, outsider.owner.cookie);
    expect((await accept(t, { token: invite.token, code: invite.code }, friend.cookie)).statusCode).toBe(200);

    for (const [type, id] of [
      ["message", messageId],
      ["photo", photoId],
      ["comment", commentId],
    ] as Array<[ReactionTargetType, string]>) {
      for (const cookie of [newcomer.cookie, outsider.owner.cookie]) {
        expect((await react(cookie, type, id, "🔥")).statusCode).toBe(403);
        expect((await roster(cookie, type, id)).statusCode).toBe(403);
      }
      // 内容存在，但地址里的群不对：同时在两个群的人（小满）用另一个群的地址也是 403。
      expect((await react(friend.cookie, type, id, "🔥", outsider.groupId)).statusCode).toBe(403);
      expect((await roster(friend.cookie, type, id, outsider.groupId)).statusCode).toBe(403);
      expect((await roster(friend.cookie, type, id)).statusCode).toBe(200);
    }
    expect((await react(friend.cookie, "message", "00000000-0000-4000-8000-000000000000", "🔥")).statusCode).toBe(403);

    const anonymous = await t.app.inject({
      method: "POST",
      url: base(group.groupId, "message", messageId),
      payload: { emoji: "🔥" },
    });
    expect(anonymous.statusCode).toBe(401);
    const badType = await t.app.inject({
      method: "POST",
      url: base(group.groupId, "video" as ReactionTargetType, messageId),
      headers: { cookie: friend.cookie },
      payload: { emoji: "🔥" },
    });
    expect(badType.statusCode).toBe(400);
  });
});

describe("作者管理自己内容的回应", () => {
  it("作者能关闭回应，非作者不能；关闭后不显示、不能再点，重新打开后恢复", async () => {
    const messageId = await textMessage(owner.cookie, "今天谁生日来着");
    await react(friend.cookie, "message", messageId, "🎂");
    await react(third.cookie, "message", messageId, "🎂");

    const denied = await setClosed(friend.cookie, "message", messageId, true);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe("forbidden");

    const closed = await setClosed(owner.cookie, "message", messageId, true);
    expect(closed.statusCode).toBe(200);
    expect(closed.json().reactions).toEqual({ closed: true, counts: [] });
    expect((await timeline(third.cookie)).json().items[0].reactions).toEqual({ closed: true, counts: [] });
    const blocked = await react(third.cookie, "message", messageId, "🎉");
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toBe("reactions_closed");
    expect((await roster(third.cookie, "message", messageId)).json()).toMatchObject({ closed: true, groups: [] });
    // 关闭期间自己的仍可以撤回。
    expect((await withdraw(friend.cookie, "message", messageId, "🎂")).statusCode).toBe(200);
    // 重复关闭不出错。
    expect((await setClosed(owner.cookie, "message", messageId, true)).statusCode).toBe(200);

    await react(third.cookie, "message", messageId, "🎉").then((r) => expect(r.statusCode).toBe(409));
    // 重新打开后，关闭前还挂着的回应照旧显示（小满关闭期间撤回了，只剩阿琪的）。
    const reopened = await setClosed(owner.cookie, "message", messageId, false);
    expect(reopened.json().reactions).toEqual({
      closed: false,
      counts: [{ emoji: "🎂", count: 1, mine: false, codeword: null, supers: [] }],
    });
    expect((await roster(friend.cookie, "message", messageId)).json().groups[0].users).toHaveLength(1);
    expect((await react(third.cookie, "message", messageId, "🎉")).statusCode).toBe(201);
  });

  it("作者能移除某个表情，非作者不能；移除后这个表情不能再点，别的表情不受影响", async () => {
    const { photoId } = await photo(friend.cookie);
    const commentId = await comment(friend.cookie, photoId, "我的评论");
    await react(owner.cookie, "comment", commentId, "🤡");
    await react(third.cookie, "comment", commentId, "🤡");
    await react(third.cookie, "comment", commentId, "👍");

    expect((await removeEmoji(owner.cookie, "comment", commentId, "🤡")).statusCode).toBe(403);
    expect((await removeEmoji(third.cookie, "comment", commentId, "🤡")).statusCode).toBe(403);

    const removed = await removeEmoji(friend.cookie, "comment", commentId, "🤡");
    expect(removed.statusCode).toBe(200);
    expect(counts(removed.json())).toEqual({ "👍": 1 });
    const again = await react(owner.cookie, "comment", commentId, "🤡");
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("reaction_removed");
    expect((await roster(third.cookie, "comment", commentId)).json()).toMatchObject({
      removedEmojis: ["🤡"],
      canManage: false,
    });

    // 作者给自己的照片关回应，不影响照片下的评论。
    expect((await setClosed(friend.cookie, "photo", photoId, true)).statusCode).toBe(200);
    expect((await react(third.cookie, "comment", commentId, "😂")).statusCode).toBe(201);
  });
});

function codewords(cookie: string) {
  return t.app.inject({ method: "GET", url: `/api/groups/${group.groupId}/codewords`, headers: { cookie } });
}

function createCodeword(cookie: string, payload: Record<string, unknown>) {
  return t.app.inject({
    method: "POST",
    url: `/api/groups/${group.groupId}/codewords`,
    headers: { cookie },
    payload,
  });
}

function updateCodeword(cookie: string, id: string, payload: Record<string, unknown>) {
  return t.app.inject({
    method: "PUT",
    url: `/api/groups/${group.groupId}/codewords/${id}`,
    headers: { cookie },
    payload,
  });
}

describe("本群暗号", () => {
  it("成员能新建暗号，每群最多 6 个；同一个表情不能重复", async () => {
    const created = await createCodeword(owner.cookie, {
      emoji: "🥢",
      meaning: " 算我一个 ",
      description: "约饭时点它报名",
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      emoji: "🥢",
      meaning: "算我一个",
      description: "约饭时点它报名",
      createdBy: { id: owner.userId, nickname: "阿哲" },
      updatedBy: { id: owner.userId, nickname: "阿哲" },
      useCount: 0,
    });

    const taken = await createCodeword(friend.cookie, { emoji: "🥢", meaning: "帮我带饭" });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toBe("codeword_taken");

    for (const emoji of ["🌙", "🔥", "🍜", "🎲", "🛏️"]) {
      expect((await createCodeword(friend.cookie, { emoji, meaning: "暗号" })).statusCode).toBe(201);
    }
    const seventh = await createCodeword(third.cookie, { emoji: "🎂", meaning: "生日" });
    expect(seventh.statusCode).toBe(409);
    expect(seventh.json().error).toBe("codeword_limit");

    const list = (await codewords(third.cookie)).json();
    expect(list.limit).toBe(6);
    expect(list.editableBy).toBe("member");
    expect(list.canEdit).toBe(true);
    expect(list.codewords.map((c: { emoji: string }) => c.emoji)).toEqual(["🥢", "🌙", "🔥", "🍜", "🎲", "🛏️"]);

    // 删掉一个就能再加。
    const removed = await t.app.inject({
      method: "DELETE",
      url: `/api/groups/${group.groupId}/codewords/${list.codewords[1].id}`,
      headers: { cookie: third.cookie },
    });
    expect(removed.statusCode).toBe(204);
    expect((await createCodeword(third.cookie, { emoji: "🎂", meaning: "生日" })).statusCode).toBe(201);
  });

  it("暗号上限可配置；含义最多 12 个字、不能空，表情必须是一个系统表情；非成员 403", async () => {
    await t.close();
    await setUp({ codewordLimit: 1 });
    expect((await createCodeword(owner.cookie, { emoji: "🥢", meaning: "字".repeat(13) })).statusCode).toBe(400);
    expect((await createCodeword(owner.cookie, { emoji: "🥢", meaning: "  " })).statusCode).toBe(400);
    expect((await createCodeword(owner.cookie, { emoji: "筷", meaning: "算我一个" })).statusCode).toBe(400);
    expect((await createCodeword(owner.cookie, { emoji: "🥢", meaning: "字".repeat(12) })).statusCode).toBe(201);
    const second = await createCodeword(owner.cookie, { emoji: "🌙", meaning: "今晚通宵" });
    expect(second.json().error).toBe("codeword_limit");
    expect((await codewords(owner.cookie)).json().limit).toBe(1);

    const outsider = await seedGroup(t, "404 宿舍", "小鹿");
    expect((await codewords(outsider.owner.cookie)).statusCode).toBe(403);
    expect((await createCodeword(outsider.owner.cookie, { emoji: "🌙", meaning: "x" })).statusCode).toBe(403);
  });

  it("配置成只有建群的人能改时，其他成员只能看", async () => {
    await t.close();
    await setUp({ codewordEditors: "creator" });
    const denied = await createCodeword(friend.cookie, { emoji: "🥢", meaning: "算我一个" });
    expect(denied.statusCode).toBe(403);
    const created = await createCodeword(owner.cookie, { emoji: "🥢", meaning: "算我一个" });
    expect(created.statusCode).toBe(201);
    expect((await updateCodeword(friend.cookie, created.json().id, { emoji: "🥢", meaning: "x" })).statusCode).toBe(
      403,
    );
    const list = (await codewords(friend.cookie)).json();
    expect(list).toMatchObject({ editableBy: "creator", canEdit: false });
    expect(list.codewords).toHaveLength(1);
  });

  it("点暗号表情时记下当时的含义；修改释义后，历史消息上显示的仍是当时的释义", async () => {
    const codeword = (
      await createCodeword(owner.cookie, { emoji: "🥢", meaning: "算我一个", description: "约饭报名" })
    ).json();
    const before = await textMessage(owner.cookie, "周五吃火锅？");
    const reacted = await react(friend.cookie, "message", before, "🥢");
    const oldMeaning = {
      codewordId: codeword.id,
      versionId: codeword.versionId,
      meaning: "算我一个",
      description: "约饭报名",
    };
    expect(reacted.json().reactions.counts[0].codeword).toEqual(oldMeaning);

    tick(t);
    const updated = await updateCodeword(third.cookie, codeword.id, { emoji: "🥢", meaning: "帮我带饭" });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      id: codeword.id,
      meaning: "帮我带饭",
      description: null,
      updatedBy: { nickname: "阿琪" },
      useCount: 1,
    });
    expect(updated.json().versionId).not.toBe(codeword.versionId);
    const newMeaning = {
      codewordId: codeword.id,
      versionId: updated.json().versionId,
      meaning: "帮我带饭",
      description: null,
    };

    // 改之后再在老消息上点：这条消息上的暗号仍显示原意，名单里每个人显示自己点的时候的含义。
    await react(third.cookie, "message", before, "🥢");
    const items = (await timeline(owner.cookie)).json().items;
    expect(items[0].reactions.counts).toEqual([
      { emoji: "🥢", count: 2, mine: false, codeword: oldMeaning, supers: [] },
    ]);
    const list = (await roster(owner.cookie, "message", before)).json();
    expect(list.groups[0].codeword).toEqual(oldMeaning);
    expect(list.groups[0].users.map((u: { codeword: unknown }) => u.codeword)).toEqual([oldMeaning, newMeaning]);

    // 第一个按旧含义点的人撤回了，这条消息上的暗号仍显示原意。
    await withdraw(friend.cookie, "message", before, "🥢");
    expect((await timeline(owner.cookie)).json().items[0].reactions.counts).toEqual([
      { emoji: "🥢", count: 1, mine: false, codeword: oldMeaning, supers: [] },
    ]);

    // 改之后的新消息用新含义。
    const after = await textMessage(owner.cookie, "周六呢？");
    expect((await react(friend.cookie, "message", after, "🥢")).json().reactions.counts[0].codeword).toEqual(
      newMeaning,
    );

    // 内容没变就不记新版本。
    const same = await updateCodeword(third.cookie, codeword.id, { emoji: "🥢", meaning: "帮我带饭" });
    expect(same.json().versionId).toBe(newMeaning.versionId);

    // 删掉暗号后：历史回应仍显示当时的含义，之后再点就是普通表情。
    const deleted = await t.app.inject({
      method: "DELETE",
      url: `/api/groups/${group.groupId}/codewords/${codeword.id}`,
      headers: { cookie: owner.cookie },
    });
    expect(deleted.statusCode).toBe(204);
    expect((await codewords(owner.cookie)).json().codewords).toEqual([]);
    expect((await roster(owner.cookie, "message", before)).json().groups[0].codeword).toEqual(oldMeaning);
    const plain = await textMessage(owner.cookie, "周日？");
    expect((await react(friend.cookie, "message", plain, "🥢")).json().reactions.counts[0].codeword).toBeNull();
    // 删掉的暗号不能再改。
    expect((await updateCodeword(owner.cookie, codeword.id, { emoji: "🥢", meaning: "x" })).statusCode).toBe(404);
  });

  it("改暗号的表情：之后点新表情才算暗号，旧表情变回普通表情；不能改成别的暗号已用的表情", async () => {
    const chopsticks = (await createCodeword(owner.cookie, { emoji: "🥢", meaning: "算我一个" })).json();
    await createCodeword(owner.cookie, { emoji: "🌙", meaning: "今晚通宵" });
    expect((await updateCodeword(owner.cookie, chopsticks.id, { emoji: "🌙", meaning: "x" })).statusCode).toBe(409);
    const changed = await updateCodeword(owner.cookie, chopsticks.id, { emoji: "🍚", meaning: "算我一个" });
    expect(changed.json().emoji).toBe("🍚");

    const messageId = await textMessage(owner.cookie, "吃饭");
    const state = (await react(friend.cookie, "message", messageId, "🥢")).json();
    expect(state.reactions.counts[0].codeword).toBeNull();
    const rice = (await react(friend.cookie, "message", messageId, "🍚")).json();
    expect(rice.reactions.counts[1].codeword).toMatchObject({ codewordId: chopsticks.id, meaning: "算我一个" });
  });
});

function notifications(cookie: string, query = "") {
  return t.app.inject({ method: "GET", url: `/api/notifications${query}`, headers: { cookie } });
}

describe("通知", () => {
  it("同一条内容的多个回应合并成一条通知，文字回复和提及单独通知", async () => {
    const { photoId } = await photo(owner.cookie, "面馆门头");
    await react(friend.cookie, "photo", photoId, "🔥");
    tick(t);
    await react(friend.cookie, "photo", photoId, "😂");
    tick(t);
    await react(third.cookie, "photo", photoId, "🔥");
    // 自己给自己点不通知。
    await react(owner.cookie, "photo", photoId, "👀");
    tick(t);
    const commentId = await comment(friend.cookie, photoId, "这家开到两点");
    tick(t);
    const replyId = await comment(third.cookie, photoId, "@阿哲 一起去", {
      replyTo: commentId,
      mentions: [owner.userId],
    });
    tick(t);
    const messageId = (
      await t.app.inject({
        method: "POST",
        url: `/api/groups/${group.groupId}/messages`,
        headers: { cookie: friend.cookie },
        payload: { text: "@阿哲 @阿琪 十点见", mentions: [owner.userId, third.userId, friend.userId] },
      })
    ).json().id;

    const response = await notifications(owner.cookie);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.unreadCount).toBe(4);
    expect(body.hasMore).toBe(false);
    expect(
      body.notifications.map((n: { kind: string; target: { type: string; id: string } }) => [n.kind, n.target]),
    ).toEqual([
      ["mention", { type: "message", id: messageId }],
      ["mention", { type: "comment", id: replyId }],
      ["reply", { type: "comment", id: commentId }],
      ["reactions", { type: "photo", id: photoId }],
    ]);
    const merged = body.notifications[3];
    expect(merged).toMatchObject({
      group: { id: group.groupId, name: "深夜食堂" },
      photoId,
      excerpt: "面馆门头",
      actors: [
        { id: third.userId, nickname: "阿琪" },
        { id: friend.userId, nickname: "小满" },
      ],
      actorCount: 2,
      emojis: ["🔥", "😂"],
      read: false,
    });
    expect(body.notifications[2]).toMatchObject({
      photoId,
      excerpt: "这家开到两点",
      actors: [{ id: friend.userId, nickname: "小满" }],
      actorCount: 1,
      emojis: [],
    });
    expect(body.notifications[0]).toMatchObject({ photoId: null, excerpt: "@阿哲 @阿琪 十点见" });

    // 小满被阿琪回复了评论（回复通知），阿琪在消息里被提到；提到自己的不通知。
    const friendKinds = (await notifications(friend.cookie)).json().notifications.map((n: { kind: string }) => n.kind);
    expect(friendKinds).toEqual(["reply"]);
    const thirdKinds = (await notifications(third.cookie)).json().notifications.map((n: { kind: string }) => n.kind);
    expect(thirdKinds).toEqual(["mention"]);
  });

  it("读过之后的新回应另起一条；回应全撤回后未读的那条消失；关闭回应后不再通知", async () => {
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    await react(friend.cookie, "message", messageId, "🔥");
    const first = (await notifications(owner.cookie)).json();
    expect(first.unreadCount).toBe(1);
    tick(t);

    const read = await t.app.inject({
      method: "POST",
      url: "/api/notifications/read",
      headers: { cookie: owner.cookie },
      payload: { ids: [first.notifications[0].id] },
    });
    expect(read.json()).toEqual({ unreadCount: 0 });

    tick(t);
    await react(third.cookie, "message", messageId, "😂");
    const second = (await notifications(owner.cookie)).json();
    expect(second.unreadCount).toBe(1);
    expect(second.notifications.map((n: { read: boolean; emojis: string[] }) => [n.read, n.emojis])).toEqual([
      [false, ["😂"]],
      [true, ["🔥"]],
    ]);

    await withdraw(third.cookie, "message", messageId, "😂");
    const third2 = (await notifications(owner.cookie)).json();
    expect(third2.unreadCount).toBe(0);
    expect(third2.notifications).toHaveLength(1);

    tick(t);
    await react(third.cookie, "message", messageId, "👍");
    expect((await notifications(owner.cookie)).json().unreadCount).toBe(1);
    await setClosed(owner.cookie, "message", messageId, true);
    const closed = (await notifications(owner.cookie)).json();
    expect(closed.unreadCount).toBe(0);
    expect(closed.notifications).toEqual([]);

    // 不带 ids 全部标为已读。
    const other = await textMessage(owner.cookie, "x");
    await react(friend.cookie, "message", other, "🔥");
    const all = await t.app.inject({
      method: "POST",
      url: "/api/notifications/read",
      headers: { cookie: owner.cookie },
      payload: {},
    });
    expect(all.json()).toEqual({ unreadCount: 0 });
  });

  it("提到不在群里的人不通知；只能看自己的通知；翻页", async () => {
    const outsider = await seedGroup(t, "404 宿舍", "小鹿");
    await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/messages`,
      headers: { cookie: friend.cookie },
      payload: { text: "@小鹿", mentions: [outsider.owner.userId, "no-such-user"] },
    });
    expect((await notifications(outsider.owner.cookie)).json()).toEqual({
      notifications: [],
      unreadCount: 0,
      hasMore: false,
      nextCursor: null,
    });

    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      tick(t);
      const id = await textMessage(owner.cookie, `第${i}条`);
      ids.push(id);
      await react(friend.cookie, "message", id, "🔥");
    }
    const page1 = (await notifications(owner.cookie, "?limit=2")).json();
    expect(page1.hasMore).toBe(true);
    expect(page1.notifications.map((n: { excerpt: string }) => n.excerpt)).toEqual(["第2条", "第1条"]);
    const page2 = (await notifications(owner.cookie, `?limit=2&before=${page1.nextCursor}`)).json();
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();
    expect(page2.notifications.map((n: { excerpt: string }) => n.excerpt)).toEqual(["第0条"]);

    // 游标格式不对是 400；别人的通知标不成已读。
    expect((await notifications(owner.cookie, `?before=${page1.notifications[0].id}`)).statusCode).toBe(400);
    const markOthers = await t.app.inject({
      method: "POST",
      url: "/api/notifications/read",
      headers: { cookie: friend.cookie },
      payload: { ids: [page1.notifications[0].id] },
    });
    expect(markOthers.statusCode).toBe(200);
    expect((await notifications(owner.cookie)).json().unreadCount).toBe(3);
    expect((await t.app.inject({ method: "GET", url: "/api/notifications" })).statusCode).toBe(401);
  });

  it("评论自己的照片、回复自己的评论不通知；直接评论照片通知照片作者", async () => {
    const { photoId } = await photo(owner.cookie);
    const mine = await comment(owner.cookie, photoId, "自己先说一句");
    await comment(owner.cookie, photoId, "再补一句", { replyTo: mine });
    expect((await notifications(owner.cookie)).json().notifications).toEqual([]);
    await comment(friend.cookie, photoId, "好看");
    const list = (await notifications(owner.cookie)).json().notifications;
    expect(list.map((n: { kind: string; excerpt: string }) => [n.kind, n.excerpt])).toEqual([["reply", "好看"]]);
  });

  it("提到入群晚于照片的人不通知：评论跟着照片走，他们看不到", async () => {
    const { photoId } = await photo(owner.cookie, "入群前的照片");
    tick(t);
    const newcomer = await join(t, group.groupId, owner.cookie, "阿青");
    tick(t);
    await comment(friend.cookie, photoId, "只有老成员看得到的评论", { mentions: [newcomer.userId, third.userId] });
    expect((await notifications(newcomer.cookie)).json()).toMatchObject({ notifications: [], unreadCount: 0 });
    expect((await notifications(third.cookie)).json().notifications).toHaveLength(1);

    // 入群后发的消息里提到新人，照常通知。
    await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/messages`,
      headers: { cookie: friend.cookie },
      payload: { text: "@阿青 欢迎", mentions: [newcomer.userId] },
    });
    const list = (await notifications(newcomer.cookie)).json();
    expect(list.notifications.map((n: { kind: string; excerpt: string }) => [n.kind, n.excerpt])).toEqual([
      ["mention", "@阿青 欢迎"],
    ]);
  });

  it("回复某人时又提到同一个人，只收到一条回复通知", async () => {
    const { photoId } = await photo(owner.cookie);
    const commentId = await comment(friend.cookie, photoId, "这家开到两点");
    await comment(third.cookie, photoId, "@小满 真的？", { replyTo: commentId, mentions: [friend.userId] });
    const kinds = (await notifications(friend.cookie)).json().notifications.map((n: { kind: string }) => n.kind);
    expect(kinds).toEqual(["reply"]);
  });

  it("读掉的同一毫秒里点的回应只算在下一条通知里", async () => {
    const messageId = await textMessage(owner.cookie, "x");
    await react(friend.cookie, "message", messageId, "🔥");
    tick(t);
    await t.app.inject({
      method: "POST",
      url: "/api/notifications/read",
      headers: { cookie: owner.cookie },
      payload: {},
    });
    await react(third.cookie, "message", messageId, "😂");
    const list = (await notifications(owner.cookie)).json().notifications;
    expect(list.map((n: { read: boolean; emojis: string[] }) => [n.read, n.emojis])).toEqual([
      [false, ["😂"]],
      [true, ["🔥"]],
    ]);
  });

  it("显示不出来的通知跳过后接着往下取，凑满一页；翻页位置不受后来的合并和删除影响", async () => {
    const messages: string[] = [];
    for (let i = 0; i < 5; i++) {
      tick(t);
      const id = await textMessage(owner.cookie, `第${i}条`);
      messages.push(id);
      await react(friend.cookie, "message", id, "🔥");
    }
    await t.app.inject({
      method: "POST",
      url: "/api/notifications/read",
      headers: { cookie: owner.cookie },
      payload: {},
    });
    // 最新的三条通知里的回应都撤回了：已读的通知不删，但显示不出来。
    for (const id of messages.slice(2)) await withdraw(friend.cookie, "message", id, "🔥");

    const page1 = (await notifications(owner.cookie, "?limit=1")).json();
    expect(page1.notifications.map((n: { excerpt: string }) => n.excerpt)).toEqual(["第1条"]);
    expect(page1.hasMore).toBe(true);
    const page2 = (await notifications(owner.cookie, `?limit=1&before=${page1.nextCursor}`)).json();
    expect(page2.notifications.map((n: { excerpt: string }) => n.excerpt)).toEqual(["第0条"]);
    expect(page2).toMatchObject({ hasMore: false, nextCursor: null, unreadCount: 0 });

    // 第 1 条又收到新回应，另起一条未读通知排到最前；拿着旧游标往下翻不会重复，也不会报错。
    tick(t);
    await react(third.cookie, "message", messages[1] as string, "😂");
    const again = (await notifications(owner.cookie, `?limit=1&before=${page1.nextCursor}`)).json();
    expect(again.notifications.map((n: { excerpt: string }) => n.excerpt)).toEqual(["第0条"]);
    const top = (await notifications(owner.cookie, "?limit=1")).json();
    expect(top.notifications[0]).toMatchObject({ excerpt: "第1条", read: false, emojis: ["😂"] });
    expect(top.unreadCount).toBe(1);
  });

  it("内容撤回后，指向它的通知不再显示（撤回入口在 FEY-C-23，这里直接改库）", async () => {
    const messageId = await textMessage(owner.cookie, "说错了");
    await react(friend.cookie, "message", messageId, "🔥");
    const { photoId } = await photo(owner.cookie);
    const commentId = await comment(friend.cookie, photoId, "要撤回的评论");
    expect((await notifications(owner.cookie)).json().unreadCount).toBe(2);

    const sqlite = (t.database.db as unknown as { $client: import("better-sqlite3").Database }).$client;
    sqlite.prepare("update messages set withdrawn_at = 1 where id = ?").run(messageId);
    sqlite.prepare("update photo_comments set withdrawn_at = 1 where id = ?").run(commentId);
    expect((await notifications(owner.cookie)).json()).toMatchObject({ notifications: [], unreadCount: 0 });
  });
});
