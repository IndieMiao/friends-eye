import type { ReactionCount, ReactionTargetType } from "@friends-eye/shared";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { ReactionSettings } from "../src/config.js";
import { dayIn, nextDayStart, type SuperReactionAllowance } from "../src/domain/super-reactions.js";
import {
  buildTestApp,
  join,
  type Member,
  type SeededGroup,
  seedGroup,
  sendText,
  sessionCookie,
  T0,
  type TestApp,
  tick,
} from "./helpers.js";

let t: TestApp;
let group: SeededGroup;
let owner: Member;
let friend: Member;
let third: Member;

/** 这里的用例默认打开每日次数限制（默认配置不限，FEY-C-85），要测不限时显式传 superReactionsLimited: false。 */
async function setUp(
  reactionSettings: Partial<ReactionSettings> = {},
  allowance?: SuperReactionAllowance,
): Promise<void> {
  t = buildTestApp({}, ":memory:", {}, { superReactionsLimited: true, ...reactionSettings }, allowance);
  group = await seedGroup(t);
  owner = group.owner;
  tick(t);
  friend = await join(t, group.groupId, owner.cookie, "小满");
  tick(t);
  third = await join(t, group.groupId, owner.cookie, "阿琪");
  tick(t);
}

afterEach(async () => {
  await t.close();
});

const base = (type: ReactionTargetType, id: string) => `/api/groups/${group.groupId}/reactions/${type}/${id}`;

function react(cookie: string, id: string, emoji: string) {
  return t.app.inject({ method: "POST", url: base("message", id), headers: { cookie }, payload: { emoji } });
}

function superReact(cookie: string, id: string, emoji: string, type: ReactionTargetType = "message") {
  return t.app.inject({ method: "POST", url: `${base(type, id)}/super`, headers: { cookie }, payload: { emoji } });
}

function quota(cookie: string) {
  return t.app.inject({ method: "GET", url: "/api/me/super-reactions", headers: { cookie } });
}

function post(cookie: string, id: string, action: "withdraw" | "remove", emoji: string) {
  return t.app.inject({
    method: "POST",
    url: `${base("message", id)}/${action}`,
    headers: { cookie },
    payload: { emoji },
  });
}

async function textMessage(cookie: string, text: string): Promise<string> {
  const response = await sendText(t, group.groupId, cookie, text);
  if (response.statusCode !== 201) throw new Error(`发消息失败：${response.body}`);
  return response.json().id;
}

function countOf(body: { reactions: { counts: ReactionCount[] } }, emoji: string): ReactionCount | undefined {
  return body.reactions.counts.find((c) => c.emoji === emoji);
}

/** T0 是北京时间 12 月 20 日 8 点；默认按北京时间 0 点恢复，就是 UTC 16 点。 */
const RESETS_AT = "2026-12-20T16:00:00.000Z";

describe("每日次数", () => {
  it("每人每天 5 次，第 6 次被拒、剩 0 次；到第二天 0 点恢复", async () => {
    await setUp();
    expect((await quota(friend.cookie)).json()).toEqual({
      limit: 5,
      used: 0,
      remaining: 5,
      day: "2026-12-20",
      resetsAt: RESETS_AT,
    });
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await textMessage(owner.cookie, `第 ${i + 1} 条`));
    for (let i = 0; i < 5; i += 1) {
      const sent = await superReact(friend.cookie, ids[i] ?? "", "🔥");
      expect(sent.statusCode).toBe(201);
      expect(sent.json().quota).toMatchObject({ used: i + 1, remaining: 4 - i });
    }
    const refused = await superReact(friend.cookie, ids[5] ?? "", "🔥");
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({
      error: "super_reaction_limit",
      message: "今天的超级回应用完了",
      remaining: 0,
      resetsAt: RESETS_AT,
    });
    // 被拒的那次没有顺带点上普通回应。
    expect(
      (
        await t.app.inject({ method: "GET", url: base("message", ids[5] ?? ""), headers: { cookie: friend.cookie } })
      ).json().groups,
    ).toEqual([]);
    // 次数按人算：别人不受影响。
    expect((await superReact(third.cookie, ids[5] ?? "", "🔥")).statusCode).toBe(201);

    t.clock.now = new Date(Date.parse(RESETS_AT) - 1);
    expect((await quota(friend.cookie)).json()).toMatchObject({ remaining: 0, day: "2026-12-20" });
    expect((await superReact(friend.cookie, ids[5] ?? "", "🔥")).statusCode).toBe(409);
    t.clock.now = new Date(RESETS_AT);
    expect((await quota(friend.cookie)).json()).toEqual({
      limit: 5,
      used: 0,
      remaining: 5,
      day: "2026-12-21",
      resetsAt: "2026-12-21T16:00:00.000Z",
    });
    expect((await superReact(friend.cookie, ids[5] ?? "", "🔥")).statusCode).toBe(201);
  });

  it("关了次数限制（默认）：一直能发，次数为不限、照样记已用的", async () => {
    await setUp({ superReactionsLimited: false, superReactionsPerDay: 1 });
    expect((await quota(friend.cookie)).json()).toEqual({
      limit: null,
      used: 0,
      remaining: null,
      day: "2026-12-20",
      resetsAt: RESETS_AT,
    });
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1) ids.push(await textMessage(owner.cookie, `第 ${i + 1} 条`));
    for (const [index, id] of ids.entries()) {
      const sent = await superReact(friend.cookie, id, "🔥");
      expect(sent.statusCode).toBe(201);
      expect(sent.json().quota).toMatchObject({ limit: null, used: index + 1, remaining: null });
    }
    // 同一条再发原样返回，不多记。
    expect((await superReact(friend.cookie, ids[0] ?? "", "🔥")).statusCode).toBe(200);
    expect((await quota(friend.cookie)).json()).toMatchObject({ limit: null, used: 7, remaining: null });
  });

  it("每天的次数和恢复的时区可配置", async () => {
    await setUp({ superReactionsPerDay: 2, superReactionTimeZone: "America/New_York" });
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    expect((await superReact(friend.cookie, messageId, "🔥")).statusCode).toBe(201);
    expect((await superReact(friend.cookie, messageId, "😂")).statusCode).toBe(201);
    const refused = await superReact(friend.cookie, messageId, "🎉");
    expect(refused.statusCode).toBe(409);
    // 纽约时间 12 月 19 日晚上 7 点，第二天 0 点是 UTC 12 月 20 日 5 点。
    expect(refused.json()).toMatchObject({ remaining: 0, resetsAt: "2026-12-20T05:00:00.000Z" });
    expect((await quota(friend.cookie)).json()).toEqual({
      limit: 2,
      used: 2,
      remaining: 0,
      day: "2026-12-19",
      resetsAt: "2026-12-20T05:00:00.000Z",
    });
  });

  it("次数来源可以替换：按人给不同的次数", async () => {
    const limits = new Map<string, number>();
    await setUp({}, { dailyLimit: (_q, userId) => limits.get(userId) ?? 5 });
    limits.set(friend.userId, 1);
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    expect((await superReact(friend.cookie, messageId, "🔥")).json().quota).toMatchObject({ limit: 1, remaining: 0 });
    expect((await superReact(friend.cookie, messageId, "😂")).statusCode).toBe(409);
    expect((await quota(third.cookie)).json()).toMatchObject({ limit: 5, remaining: 5 });
  });

  it("提交失败或被拒不扣次数", async () => {
    await setUp();
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    // 不是表情、内容不存在、作者关了回应、作者移除了这个表情、种数到上限：都不扣。
    expect((await superReact(friend.cookie, messageId, "好")).statusCode).toBe(400);
    expect((await superReact(friend.cookie, "no-such-message", "🔥")).statusCode).toBe(403);
    expect((await post(owner.cookie, messageId, "remove", "🙈")).statusCode).toBe(200);
    expect((await superReact(friend.cookie, messageId, "🙈")).json().error).toBe("reaction_removed");
    await t.app.inject({
      method: "PUT",
      url: `${base("message", messageId)}/closed`,
      headers: { cookie: owner.cookie },
      payload: { closed: true },
    });
    expect((await superReact(friend.cookie, messageId, "🔥")).json().error).toBe("reactions_closed");
    expect((await t.app.inject({ method: "GET", url: "/api/me/super-reactions" })).statusCode).toBe(401);
    expect((await quota(friend.cookie)).json()).toMatchObject({ used: 0, remaining: 5 });

    await t.close();
    await setUp({ reactionsPerUserPerTarget: 1 });
    const other = await textMessage(owner.cookie, "明天呢？");
    await react(friend.cookie, other, "👍");
    expect((await superReact(friend.cookie, other, "🔥")).json().error).toBe("reaction_limit");
    expect((await quota(friend.cookie)).json()).toMatchObject({ used: 0, remaining: 5 });
  });

  it("同一条回应上重复提交只扣一次，重试拿到的是同一个超级回应", async () => {
    await setUp();
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    const first = await superReact(friend.cookie, messageId, "🔥");
    expect(first.statusCode).toBe(201);
    tick(t);
    const again = await superReact(friend.cookie, messageId, "🔥");
    expect(again.statusCode).toBe(200);
    expect(again.json().quota).toMatchObject({ used: 1, remaining: 4 });
    expect(countOf(again.json(), "🔥")?.supers).toEqual(countOf(first.json(), "🔥")?.supers);
  });
});

describe("超级回应和普通计数", () => {
  it("计入这个表情的计数；之前点过的计数不变、仍只计一次", async () => {
    await setUp();
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    await react(friend.cookie, messageId, "🔥");
    tick(t);
    const sent = await superReact(friend.cookie, messageId, "🔥");
    expect(sent.statusCode).toBe(201);
    expect(countOf(sent.json(), "🔥")).toMatchObject({ count: 1, mine: true });
    tick(t);
    const byThird = await superReact(third.cookie, messageId, "🔥");
    expect(countOf(byThird.json(), "🔥")).toMatchObject({ count: 2, mine: true });
    // 发完以后再点普通的也不多计。
    expect((await react(third.cookie, messageId, "🔥")).statusCode).toBe(200);
    expect(countOf((await react(owner.cookie, messageId, "🔥")).json(), "🔥")).toMatchObject({ count: 3 });
  });

  it("撤回后计数和超级回应标记一起去掉，次数不退；再点回来是普通回应", async () => {
    await setUp();
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    await superReact(friend.cookie, messageId, "🔥");
    await superReact(third.cookie, messageId, "🔥");
    const withdrawn = (await post(friend.cookie, messageId, "withdraw", "🔥")).json();
    expect(countOf(withdrawn, "🔥")).toMatchObject({ count: 1, mine: false });
    expect(countOf(withdrawn, "🔥")?.supers.map((s) => s.user.nickname)).toEqual(["阿琪"]);
    expect((await quota(friend.cookie)).json()).toMatchObject({ used: 1, remaining: 4 });

    const back = (await react(friend.cookie, messageId, "🔥")).json();
    expect(countOf(back, "🔥")).toMatchObject({ count: 2, mine: true });
    expect(countOf(back, "🔥")?.supers.map((s) => s.user.nickname)).toEqual(["阿琪"]);
    // 撤回之后再发一次超级回应，算新的一次。
    expect((await superReact(friend.cookie, messageId, "🔥")).json().quota).toMatchObject({ used: 2 });

    // 作者移除这个表情：所有人的回应和超级回应标记都去掉。
    const removed = (await post(owner.cookie, messageId, "remove", "🔥")).json();
    expect(countOf(removed, "🔥")).toBeUndefined();
    expect((await quota(third.cookie)).json()).toMatchObject({ used: 1 });
  });
});

describe("取回应时看得出超级回应", () => {
  it("回应条、时间线和名单里带谁发的、什么时候发的", async () => {
    await setUp();
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    await react(friend.cookie, messageId, "🔥");
    tick(t, 5000);
    const thirdAt = t.clock.now.toISOString();
    const sent = (await superReact(third.cookie, messageId, "🔥")).json();
    tick(t, 5000);
    const friendAt = t.clock.now.toISOString();
    await superReact(friend.cookie, messageId, "🔥");
    await react(owner.cookie, messageId, "😂");

    const thirdSuper = countOf(sent, "🔥")?.supers[0];
    // 自己发的算看过。
    expect(thirdSuper).toEqual({
      id: expect.any(String),
      user: { id: third.userId, nickname: "阿琪" },
      sentAt: thirdAt,
      seen: true,
    });

    const timeline = await t.app.inject({
      method: "GET",
      url: `/api/groups/${group.groupId}/messages`,
      headers: { cookie: owner.cookie },
    });
    const item = timeline.json().items.find((i: { id: string }) => i.id === messageId);
    expect(item.reactions.counts).toEqual([
      {
        emoji: "🔥",
        count: 2,
        mine: false,
        codeword: null,
        // 小满先点了普通的、后来才发超级回应，按发出的先后排在阿琪后面。
        supers: [
          { ...thirdSuper, seen: false },
          { id: expect.any(String), user: { id: friend.userId, nickname: "小满" }, sentAt: friendAt, seen: false },
        ],
      },
      { emoji: "😂", count: 1, mine: true, codeword: null, supers: [] },
    ]);

    const roster = (
      await t.app.inject({ method: "GET", url: base("message", messageId), headers: { cookie: owner.cookie } })
    ).json();
    expect(
      roster.groups[0].users.map((u: { user: { nickname: string }; superSentAt: string | null }) => [
        u.user.nickname,
        u.superSentAt,
      ]),
    ).toEqual([
      ["小满", friendAt],
      ["阿琪", thirdAt],
    ]);
    expect(roster.groups[1].users[0].superSentAt).toBeNull();
    expect(roster.groups[0].supers).toHaveLength(2);
  });

  it("照片和评论上也能发；没点过的超级回应给作者发回应通知", async () => {
    await setUp();
    const messageId = await textMessage(owner.cookie, "十点吃面吗？");
    await superReact(friend.cookie, messageId, "🔥");
    const notes = await t.app.inject({ method: "GET", url: "/api/notifications", headers: { cookie: owner.cookie } });
    expect(notes.json().notifications).toMatchObject([{ kind: "reactions", emojis: ["🔥"] }]);
    expect((await superReact(friend.cookie, "no-such-photo", "🔥", "photo")).statusCode).toBe(403);
  });
});

describe("看过没有跟着账号存（FEY-C-37）", () => {
  const seenPath = () => `/api/groups/${group.groupId}/super-reactions/seen`;

  function markSeen(cookie: string, payload: unknown, groupId = group.groupId) {
    return t.app.inject({
      method: "POST",
      url: `/api/groups/${groupId}/super-reactions/seen`,
      headers: { cookie },
      payload: payload as Record<string, unknown>,
    });
  }

  function askSeen(cookie: string, query: string, groupId = group.groupId) {
    return t.app.inject({
      method: "GET",
      url: `/api/groups/${groupId}/super-reactions/seen${query}`,
      headers: { cookie },
    });
  }

  async function superOn(cookie: string, text: string): Promise<{ messageId: string; superId: string }> {
    const messageId = await textMessage(owner.cookie, text);
    const sent = (await superReact(cookie, messageId, "🔥")).json();
    const superId = countOf(sent, "🔥")?.supers[0]?.id;
    if (!superId) throw new Error("没发出超级回应");
    return { messageId, superId };
  }

  async function timelineSupers(cookie: string, messageId: string) {
    const timeline = await t.app.inject({
      method: "GET",
      url: `/api/groups/${group.groupId}/messages`,
      headers: { cookie },
    });
    const item = timeline.json().items.find((i: { id: string }) => i.id === messageId);
    return item.reactions.counts[0].supers.map((mark: { seen: boolean }) => mark.seen);
  }

  function viewRows(): number {
    return t.database.db.get<{ n: number }>(sql`select count(*) as n from super_reaction_views`)?.n ?? 0;
  }

  it("记下看过以后，同一账号换台设备登录，回应条和名单里都是看过；别人没看过，发的人算看过", async () => {
    await setUp();
    const { messageId, superId } = await superOn(friend.cookie, "十点吃面吗？");
    expect(await timelineSupers(third.cookie, messageId)).toEqual([false]);
    expect(await timelineSupers(friend.cookie, messageId)).toEqual([true]);

    const marked = await markSeen(third.cookie, { ids: [superId, superId] });
    expect(marked.statusCode).toBe(200);
    expect(marked.json()).toEqual({ seen: [superId] });
    // 重提不重复记。
    expect((await markSeen(third.cookie, { ids: [superId] })).json()).toEqual({ seen: [superId] });
    expect(viewRows()).toBe(1);

    // 换一台设备：用恢复码重新登录，拿到新的会话。
    const recovered = await t.app.inject({
      method: "POST",
      url: "/api/auth/recover",
      payload: { recoveryCode: third.recoveryCode },
    });
    const otherDevice = sessionCookie(recovered);
    expect(await timelineSupers(otherDevice, messageId)).toEqual([true]);
    const roster = (
      await t.app.inject({ method: "GET", url: base("message", messageId), headers: { cookie: otherDevice } })
    ).json();
    expect(roster.groups[0].supers[0].seen).toBe(true);
    expect((await askSeen(otherDevice, `?ids=${superId},no-such`)).json()).toEqual({ seen: [superId] });

    expect(await timelineSupers(owner.cookie, messageId)).toEqual([false]);
    expect((await askSeen(owner.cookie, `?ids=${superId}`)).json()).toEqual({ seen: [] });
    expect((await askSeen(friend.cookie, `?ids=${superId}`)).json()).toEqual({ seen: [superId] });
  });

  it("不是群成员读写都 403；没登录 401", async () => {
    await setUp();
    const { superId } = await superOn(friend.cookie, "十点吃面吗？");
    const outsider = await seedGroup(t, "二群", "路人");
    expect((await markSeen(outsider.owner.cookie, { ids: [superId] })).statusCode).toBe(403);
    expect((await askSeen(outsider.owner.cookie, `?ids=${superId}`)).statusCode).toBe(403);
    expect((await markSeen(third.cookie, { ids: [superId] }, "no-such-group")).statusCode).toBe(403);
    expect(viewRows()).toBe(0);
    expect((await t.app.inject({ method: "GET", url: `${seenPath()}?ids=${superId}` })).statusCode).toBe(401);
  });

  it("非法请求 400，已存的记录不变", async () => {
    await setUp();
    const { superId } = await superOn(friend.cookie, "十点吃面吗？");
    const { superId: second } = await superOn(friend.cookie, "明天呢？");
    await markSeen(third.cookie, { ids: [superId] });
    // 别的群里的超级回应。
    const other = await seedGroup(t, "二群", "路人");
    const otherMessage = (await sendText(t, other.groupId, other.owner.cookie, "嗨")).json().id;
    const otherSuper = (
      await t.app.inject({
        method: "POST",
        url: `/api/groups/${other.groupId}/reactions/message/${otherMessage}/super`,
        headers: { cookie: other.owner.cookie },
        payload: { emoji: "🔥" },
      })
    ).json().reactions.counts[0].supers[0].id;

    const bad: unknown[] = [
      {},
      { ids: [] },
      { ids: "abc" },
      { ids: [1] },
      { ids: [""] },
      { ids: ["x".repeat(65)] },
      { ids: Array.from({ length: 101 }, (_, i) => `s${i}`) },
      // 有一个不认识就一条都不记。
      { ids: [second, "no-such"] },
      { ids: [second, otherSuper] },
    ];
    for (const payload of bad) {
      const response = await markSeen(third.cookie, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    for (const query of ["", "?ids=", "?ids=a,,b", `?ids=${"x".repeat(65)}`]) {
      expect((await askSeen(third.cookie, query)).statusCode, query).toBe(400);
    }
    const many = Array.from({ length: 101 }, (_, i) => `s${i}`).join(",");
    expect((await askSeen(third.cookie, `?ids=${many}`)).statusCode).toBe(400);
    expect((await askSeen(third.cookie, `?ids=${superId},${second}`)).json()).toEqual({ seen: [superId] });
    expect(viewRows()).toBe(1);
  });

  it("每人只留最近若干条、若干天内的", async () => {
    await setUp({ superSeenPerUser: 2, superSeenDays: 30 });
    const ids: string[] = [];
    for (const text of ["一", "二", "三"]) ids.push((await superOn(friend.cookie, text)).superId);
    for (const id of ids) {
      await markSeen(third.cookie, { ids: [id] });
      tick(t);
    }
    expect((await askSeen(third.cookie, `?ids=${ids.join(",")}`)).json()).toEqual({ seen: ids.slice(1) });
    // 小满的记录不受阿琪的影响。
    await markSeen(owner.cookie, { ids: [ids[0]] });
    tick(t, 31 * 24 * 60 * 60 * 1000);
    const { superId: late } = await superOn(friend.cookie, "四");
    await markSeen(third.cookie, { ids: [late] });
    expect((await askSeen(third.cookie, `?ids=${[...ids, late].join(",")}`)).json()).toEqual({ seen: [late] });
    expect((await askSeen(owner.cookie, `?ids=${ids[0]}`)).json()).toEqual({ seen: [ids[0]] });
  });

  it("退群时删掉我在这个群的记录", async () => {
    await setUp();
    const { superId } = await superOn(friend.cookie, "十点吃面吗？");
    await markSeen(third.cookie, { ids: [superId] });
    await markSeen(owner.cookie, { ids: [superId] });
    const left = await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/leave`,
      headers: { cookie: third.cookie },
    });
    expect(left.statusCode).toBe(204);
    expect(viewRows()).toBe(1);
    expect((await askSeen(third.cookie, `?ids=${superId}`)).statusCode).toBe(403);
  });
});

describe("次数按时区的日期", () => {
  it("按时区算哪一天、下一天 0 点；夏令时切换当天也对", () => {
    expect(dayIn("Asia/Shanghai", T0)).toBe("2026-12-20");
    expect(dayIn("Asia/Shanghai", new Date("2026-12-19T15:59:59.999Z"))).toBe("2026-12-19");
    expect(nextDayStart("Asia/Shanghai", "2026-12-20").toISOString()).toBe(RESETS_AT);
    expect(nextDayStart("Asia/Shanghai", "2026-12-31").toISOString()).toBe("2026-12-31T16:00:00.000Z");
    // 纽约 2026 年 3 月 8 日凌晨 2 点进入夏令时、11 月 1 日凌晨 2 点退出。
    expect(nextDayStart("America/New_York", "2026-03-07").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(nextDayStart("America/New_York", "2026-03-08").toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(nextDayStart("America/New_York", "2026-10-31").toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(nextDayStart("America/New_York", "2026-11-01").toISOString()).toBe("2026-11-02T05:00:00.000Z");
    expect(nextDayStart("UTC", "2026-02-28").toISOString()).toBe("2026-03-01T00:00:00.000Z");
  });
});
