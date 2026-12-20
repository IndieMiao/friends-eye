import { GESTURE_API_PATHS, type GestureSettings, PRIVACY_API_PATHS } from "@friends-eye/shared";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_REACTION_SETTINGS, type ReactionSettings } from "../src/config.js";
import { gestureSettings } from "../src/db/schema.js";
import { getGestures } from "../src/domain/gestures.js";
import {
  accept,
  buildTestApp,
  createInvite,
  join,
  type Member,
  type SeededGroup,
  seedGroup,
  sessionCookie,
  type TestApp,
  tick,
} from "./helpers.js";

let t: TestApp;
let group: SeededGroup;
let other: SeededGroup;
let owner: Member;
let friend: Member;

async function setUp(reactionSettings: Partial<ReactionSettings> = {}): Promise<void> {
  t = buildTestApp({}, ":memory:", {}, reactionSettings);
  group = await seedGroup(t);
  owner = group.owner;
  tick(t);
  friend = await join(t, group.groupId, owner.cookie, "小满");
  tick(t);
  other = await seedGroup(t, "周末爬山", "阿琪");
  tick(t);
}

afterEach(async () => {
  await t.close();
});

function gestures(member: Member, groupId = group.groupId) {
  return t.app.inject({ method: "GET", url: GESTURE_API_PATHS.gestures(groupId), headers: { cookie: member.cookie } });
}

function setQuick(member: Member, emoji: unknown, groupId = group.groupId) {
  return t.app.inject({
    method: "PUT",
    url: GESTURE_API_PATHS.quickReaction(groupId),
    headers: { cookie: member.cookie },
    payload: { emoji },
  });
}

function hint(member: Member, event: string, groupId = group.groupId) {
  return t.app.inject({
    method: "POST",
    url: GESTURE_API_PATHS.longPressHint(groupId),
    headers: { cookie: member.cookie },
    payload: { event },
  });
}

async function body(response: Promise<{ statusCode: number; json: () => unknown; body: string }>) {
  const res = await response;
  if (res.statusCode !== 200) throw new Error(`请求失败 ${res.statusCode}：${res.body}`);
  return res.json() as GestureSettings;
}

async function createCodeword(member: Member, emoji: string, meaning: string): Promise<string> {
  const response = await t.app.inject({
    method: "POST",
    url: `/api/groups/${group.groupId}/codewords`,
    headers: { cookie: member.cookie },
    payload: { emoji, meaning },
  });
  if (response.statusCode !== 201) throw new Error(`建暗号失败：${response.body}`);
  return response.json().id;
}

const fresh = (limit = 2): GestureSettings => ({
  quickReaction: null,
  longPressHint: { shown: 0, limit, used: false, show: true },
});

describe("双击用的表情", () => {
  it("没选过返回 null；选了以后换设备登录读到同一个，另一个群不受影响", async () => {
    await setUp();
    const otherFriend = await join(t, other.groupId, other.owner.cookie, "小满二号");
    // 小满也进第二个群。
    const invite = await createInvite(t, other.groupId, other.owner.cookie);
    expect((await accept(t, { token: invite.token, code: invite.code }, friend.cookie)).statusCode).toBe(200);

    expect(await body(gestures(friend))).toEqual(fresh());
    expect(await body(setQuick(friend, "😂"))).toEqual({ ...fresh(), quickReaction: "😂" });

    // 换一台手机：用恢复码登录，拿到新会话。
    const recovered = await t.app.inject({
      method: "POST",
      url: "/api/auth/recover",
      payload: { recoveryCode: friend.recoveryCode },
    });
    expect(recovered.statusCode).toBe(200);
    const phone2: Member = { ...friend, cookie: sessionCookie(recovered) };
    expect((await body(gestures(phone2))).quickReaction).toBe("😂");

    // 同一个人在另一个群没选过；在那个群改了也不影响原来的群。
    expect((await body(gestures(phone2, other.groupId))).quickReaction).toBeNull();
    expect((await body(setQuick(phone2, "🔥", other.groupId))).quickReaction).toBe("🔥");
    expect((await body(gestures(phone2))).quickReaction).toBe("😂");
    // 别人的设置互不影响。
    expect((await body(gestures(owner))).quickReaction).toBeNull();
    expect((await body(gestures(otherFriend, other.groupId))).quickReaction).toBeNull();
  });

  it("可以选带肤色、组合的系统表情和旗帜；传 null 回到默认", async () => {
    await setUp();
    for (const emoji of ["👍🏽", "👨‍👩‍👧", "🇨🇳", "❤️"]) {
      expect((await body(setQuick(friend, emoji))).quickReaction).toBe(emoji);
    }
    expect((await body(setQuick(friend, " 🎉 "))).quickReaction).toBe("🎉");
    expect((await body(setQuick(friend, null))).quickReaction).toBeNull();
    expect((await body(gestures(friend))).quickReaction).toBeNull();
  });

  it("选本群暗号：暗号被删后返回 null；暗号换了表情跟着换；同一个表情重新设成暗号也不复活", async () => {
    await setUp();
    const codewordId = await createCodeword(owner, "🫡", "收到");
    expect((await body(setQuick(friend, "🫡"))).quickReaction).toBe("🫡");

    // 暗号换了表情：选的是这个暗号，跟着换。
    const edited = await t.app.inject({
      method: "PUT",
      url: `/api/groups/${group.groupId}/codewords/${codewordId}`,
      headers: { cookie: owner.cookie },
      payload: { emoji: "🙋", meaning: "收到" },
    });
    expect(edited.statusCode).toBe(200);
    expect((await body(gestures(friend))).quickReaction).toBe("🙋");

    const deleted = await t.app.inject({
      method: "DELETE",
      url: `/api/groups/${group.groupId}/codewords/${codewordId}`,
      headers: { cookie: owner.cookie },
    });
    expect(deleted.statusCode).toBe(204);
    expect((await body(gestures(friend))).quickReaction).toBeNull();

    // 有人用同一个表情再建一个暗号，原来选的那个已经删了，仍是默认。
    await createCodeword(owner, "🙋", "我来");
    expect((await body(gestures(friend))).quickReaction).toBeNull();
  });

  it("选的是普通表情，后来这个表情被设成暗号又删掉，仍是原来的表情", async () => {
    await setUp();
    expect((await body(setQuick(friend, "🍜"))).quickReaction).toBe("🍜");
    const codewordId = await createCodeword(owner, "🍜", "吃面");
    await t.app.inject({
      method: "DELETE",
      url: `/api/groups/${group.groupId}/codewords/${codewordId}`,
      headers: { cookie: owner.cookie },
    });
    expect((await body(gestures(friend))).quickReaction).toBe("🍜");
  });

  it("不是一个系统表情的值被拒绝，已保存的设置不变", async () => {
    await setUp();
    await body(setQuick(friend, "👍"));
    for (const bad of ["", "   ", "好", "ok", "👍👍", "👍 ❤️", ":heart:", "1", "#", "‍", "a".repeat(65)]) {
      const response = await setQuick(friend, bad);
      expect(response.statusCode, `值 ${JSON.stringify(bad)}`).toBe(400);
      expect(response.json().error).toBe("invalid_input");
    }
    for (const bad of [42, true, ["👍"], { emoji: "👍" }]) {
      expect((await setQuick(friend, bad)).statusCode).toBe(400);
    }
    const missing = await t.app.inject({
      method: "PUT",
      url: GESTURE_API_PATHS.quickReaction(group.groupId),
      headers: { cookie: friend.cookie },
      payload: {},
    });
    expect(missing.statusCode).toBe(400);
    expect((await body(gestures(friend))).quickReaction).toBe("👍");
  });

  it("改双击表情不动新人提示的记录", async () => {
    await setUp();
    await body(hint(friend, "shown"));
    const after = await body(setQuick(friend, "🎉"));
    expect(after.longPressHint).toEqual({ shown: 1, limit: 2, used: false, show: true });
  });
});

describe("新人长按提示", () => {
  it("默认显示 2 次后不再提示，之后再报 shown 也不加", async () => {
    await setUp();
    expect((await body(gestures(friend))).longPressHint).toEqual({ shown: 0, limit: 2, used: false, show: true });
    expect((await body(hint(friend, "shown"))).longPressHint).toEqual({ shown: 1, limit: 2, used: false, show: true });
    expect((await body(hint(friend, "shown"))).longPressHint).toEqual({
      shown: 2,
      limit: 2,
      used: false,
      show: false,
    });
    expect((await body(hint(friend, "shown"))).longPressHint).toEqual({
      shown: 2,
      limit: 2,
      used: false,
      show: false,
    });
    expect((await body(gestures(friend))).longPressHint.show).toBe(false);
  });

  it("用长按回应过之后不再提示，也不再计显示次数", async () => {
    await setUp();
    await body(hint(friend, "shown"));
    expect((await body(hint(friend, "used"))).longPressHint).toEqual({ shown: 1, limit: 2, used: true, show: false });
    expect((await body(hint(friend, "used"))).longPressHint).toEqual({ shown: 1, limit: 2, used: true, show: false });
    expect((await body(hint(friend, "shown"))).longPressHint).toEqual({ shown: 1, limit: 2, used: true, show: false });
    // 第一次进群前就用长按回应过，也不再提示。
    expect((await body(hint(owner, "used"))).longPressHint).toEqual({ shown: 0, limit: 2, used: true, show: false });
  });

  it("每人每群各算各的，换设备读到同样的次数", async () => {
    await setUp();
    const invite = await createInvite(t, other.groupId, other.owner.cookie);
    expect((await accept(t, { token: invite.token, code: invite.code }, friend.cookie)).statusCode).toBe(200);
    await body(hint(friend, "shown"));
    await body(hint(friend, "shown"));
    expect((await body(gestures(friend, other.groupId))).longPressHint.show).toBe(true);
    expect((await body(gestures(owner))).longPressHint.shown).toBe(0);

    const recovered = await t.app.inject({
      method: "POST",
      url: "/api/auth/recover",
      payload: { recoveryCode: friend.recoveryCode },
    });
    const phone2: Member = { ...friend, cookie: sessionCookie(recovered) };
    expect((await body(gestures(phone2))).longPressHint).toEqual({ shown: 2, limit: 2, used: false, show: false });
  });

  it("上限可配置；调小上限后已显示的次数按新上限封顶", async () => {
    await setUp({ longPressHintLimit: 3 });
    expect(await body(gestures(friend))).toEqual(fresh(3));
    for (let i = 1; i <= 3; i += 1) await body(hint(friend, "shown"));
    expect((await body(gestures(friend))).longPressHint).toEqual({ shown: 3, limit: 3, used: false, show: false });
    await body(hint(owner, "shown"));

    // 同一份数据，上限改成 1：记过 3 次的按 1 封顶，记过 1 次的也到了上限。
    const lowered = { ...DEFAULT_REACTION_SETTINGS, longPressHintLimit: 1 };
    expect(getGestures(t.database.db, group.groupId, friend.userId, lowered).longPressHint).toEqual({
      shown: 1,
      limit: 1,
      used: false,
      show: false,
    });
    expect(getGestures(t.database.db, group.groupId, owner.userId, lowered).longPressHint.show).toBe(false);
  });

  it("不认识的事件被拒绝，记录不变", async () => {
    await setUp();
    await body(hint(friend, "shown"));
    for (const bad of ["", "dismissed", "SHOWN", 1, null]) {
      expect((await hint(friend, bad as string)).statusCode).toBe(400);
    }
    expect((await body(gestures(friend))).longPressHint.shown).toBe(1);
  });

  it("退群后重新入群按新人算：提示次数和双击表情都重来", async () => {
    await setUp();
    await body(setQuick(friend, "🎉"));
    await body(hint(friend, "shown"));
    await body(hint(friend, "used"));
    const left = await t.app.inject({
      method: "POST",
      url: PRIVACY_API_PATHS.leaveGroup(group.groupId),
      headers: { cookie: friend.cookie },
    });
    expect(left.statusCode).toBe(204);
    const invite = await createInvite(t, group.groupId, owner.cookie);
    expect((await accept(t, { token: invite.token, code: invite.code }, friend.cookie)).statusCode).toBe(200);
    expect(await body(gestures(friend))).toEqual(fresh());
  });
});

describe("权限", () => {
  it("不是这个群的成员读写都 403，和群不存在一样；不写任何记录", async () => {
    await setUp();
    const outsider = other.owner;
    for (const groupId of [group.groupId, "no-such-group"]) {
      for (const response of [
        await gestures(outsider, groupId),
        await setQuick(outsider, "👍", groupId),
        await setQuick(outsider, null, groupId),
        await setQuick(outsider, "不是表情", groupId),
        await hint(outsider, "shown", groupId),
        await hint(outsider, "used", groupId),
      ]) {
        expect(response.statusCode).toBe(403);
        expect(response.json().error).toBe("forbidden");
      }
    }
    expect(t.database.db.select().from(gestureSettings).all()).toEqual([]);
  });

  it("退群后用原来的会话读写都 403", async () => {
    await setUp();
    await body(setQuick(friend, "🎉"));
    await t.app.inject({
      method: "POST",
      url: PRIVACY_API_PATHS.leaveGroup(group.groupId),
      headers: { cookie: friend.cookie },
    });
    expect((await gestures(friend)).statusCode).toBe(403);
    expect((await setQuick(friend, "👍")).statusCode).toBe(403);
    expect((await hint(friend, "shown")).statusCode).toBe(403);
  });

  it("没登录 401", async () => {
    await setUp();
    const anonymous = await t.app.inject({ method: "GET", url: GESTURE_API_PATHS.gestures(group.groupId) });
    expect(anonymous.statusCode).toBe(401);
    const put = await t.app.inject({
      method: "PUT",
      url: GESTURE_API_PATHS.quickReaction(group.groupId),
      payload: { emoji: "👍" },
    });
    expect(put.statusCode).toBe(401);
    const post = await t.app.inject({
      method: "POST",
      url: GESTURE_API_PATHS.longPressHint(group.groupId),
      payload: { event: "shown" },
    });
    expect(post.statusCode).toBe(401);
  });
});
