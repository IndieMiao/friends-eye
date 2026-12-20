import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import type { AccountSettings } from "../src/config.js";
import { groupPulls } from "../src/db/schema.js";
import {
  accept,
  buildTestApp,
  join,
  type Member,
  type SeededGroup,
  seedGroup,
  sendText,
  T0,
  type TestApp,
  tick,
  uploadPhoto,
} from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
const PHONE = "13812345678";

let t: TestApp;
afterEach(async () => {
  await t.close();
});

function get(url: string, cookie: string) {
  return t.app.inject({ method: "GET", url, headers: { cookie } });
}

function post(url: string, cookie: string, payload?: unknown) {
  return t.app.inject({
    method: "POST",
    url,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
}

/** 已登录的人凭邀请再进一个群。 */
async function joinAs(groupId: string, inviterCookie: string, member: Member): Promise<void> {
  const created = await post(`/api/groups/${groupId}/invites`, inviterCookie, {});
  const { token, code } = created.json();
  const response = await accept(t, { token, code }, member.cookie);
  if (response.statusCode !== 200) throw new Error(`入群失败：${response.body}`);
}

function setClock(ms: number): void {
  t.clock.now = new Date(ms);
}

describe("通讯录邀请", () => {
  let group: SeededGroup;

  async function setUp(overrides: Partial<AccountSettings> = {}): Promise<void> {
    t = buildTestApp(overrides);
    group = await seedGroup(t);
  }

  function batch(payload: unknown, cookie = group.owner.cookie) {
    return post(`/api/groups/${group.groupId}/contact-invites`, cookie, payload);
  }

  it("挑了几个人就生成几份，每份 1 次、3 天，各自带链接和内测码，不带印象", async () => {
    await setUp();
    const response = await batch({ count: 3 });
    expect(response.statusCode).toBe(201);
    const { invites } = response.json();
    expect(invites).toHaveLength(3);
    expect(new Set(invites.map((i: { token: string }) => i.token)).size).toBe(3);
    for (const created of invites) {
      expect(created.linkPath).toBe(`/i/${created.token}`);
      expect(created.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
      expect(created.invite).toMatchObject({
        maxUses: 1,
        usedCount: 0,
        status: "active",
        impression: null,
        source: "contacts",
        expiresAt: new Date(T0.getTime() + 3 * DAY).toISOString(),
      });
    }
    const mine = (await get(`/api/groups/${group.groupId}/invites`, group.owner.cookie)).json().invites;
    expect(mine.map((i: { source: string }) => i.source)).toEqual(["contacts", "contacts", "contacts"]);
    // 单独生成的一份照旧记成链接邀请。
    const single = await post(`/api/groups/${group.groupId}/invites`, group.owner.cookie, {});
    expect(single.json().invite.source).toBe("link");
  });

  it("一次最多 10 份，0 份和小数被拒，一份也不生成", async () => {
    await setUp();
    expect((await batch({ count: 10 })).statusCode).toBe(201);
    for (const count of [11, 0, -1, 1.5]) {
      const response = await batch({ count });
      expect(response.statusCode, String(count)).toBe(400);
    }
    const mine = (await get(`/api/groups/${group.groupId}/invites`, group.owner.cookie)).json().invites;
    expect(mine).toHaveLength(10);
  });

  it("份数上限、每份次数和有效天数都能通过配置改", async () => {
    await setUp({ contactInviteBatchLimit: 2, contactInviteMaxUses: 2, contactInviteTtlDays: 5 });
    expect((await batch({ count: 3 })).statusCode).toBe(400);
    const { invites } = (await batch({ count: 2 })).json();
    expect(invites[0].invite).toMatchObject({
      maxUses: 2,
      expiresAt: new Date(T0.getTime() + 5 * DAY).toISOString(),
    });
  });

  it("请求里带名字或号码整个被拒；服务器、数据库和日志里都查不到号码和名字", async () => {
    await setUp();
    for (const payload of [
      { count: 1, phone: PHONE },
      { count: 1, phones: [PHONE] },
      { count: 1, contacts: [{ name: "表姐", tel: PHONE }] },
      { count: 1, name: "表姐" },
    ]) {
      const response = await batch(payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
    const { invites } = (await batch({ count: 2 })).json();
    const joined = await accept(t, { token: invites[0].token, code: invites[0].code, nickname: "小满" });
    expect(joined.statusCode).toBe(200);
    expect(t.logs.join("")).not.toContain(PHONE);

    const tables = t.database.db.all<{ name: string }>(
      sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`,
    );
    expect(tables.length).toBeGreaterThan(10);
    for (const { name } of tables) {
      const columns = t.database.db.all<{ name: string }>(sql.raw(`pragma table_info(${name})`));
      for (const column of columns) expect(column.name, name).not.toMatch(/phone|tel|mobile|contact_name/i);
      const dump = JSON.stringify(t.database.db.all(sql.raw(`select * from ${name}`)));
      expect(dump, name).not.toContain(PHONE);
      expect(dump, name).not.toContain("表姐");
    }
  });

  it("每份只能用一次、3 天后失效；发起人能撤销，别人撤不了", async () => {
    await setUp();
    const friend = await join(t, group.groupId, group.owner.cookie, "小满");
    const { invites } = (await batch({ count: 3 })).json();
    const [first, second, third] = invites;

    expect((await accept(t, { token: first.token, code: first.code, nickname: "阿琪" })).statusCode).toBe(200);
    const reused = await accept(t, { token: first.token, code: first.code, nickname: "阿青" });
    expect(reused.statusCode).toBe(410);
    expect(reused.json().error).toBe("invite_used_up");

    const revokeUrl = (id: string) => `/api/groups/${group.groupId}/invites/${id}/revoke`;
    expect((await post(revokeUrl(second.invite.id), friend.cookie)).statusCode).toBe(403);
    const revoked = await post(revokeUrl(second.invite.id), group.owner.cookie);
    expect(revoked.json().status).toBe("revoked");
    const afterRevoke = await accept(t, { token: second.token, code: second.code, nickname: "阿青" });
    expect(afterRevoke.json().error).toBe("invite_revoked");

    setClock(T0.getTime() + 3 * DAY);
    const expired = await accept(t, { token: third.token, code: third.code, nickname: "阿青" });
    expect(expired.statusCode).toBe(410);
    expect(expired.json().error).toBe("invite_expired");
  });

  it("不是群成员不能生成；没登录 401", async () => {
    await setUp();
    const outsider = await seedGroup(t, "404 宿舍", "小鹿");
    expect((await batch({ count: 1 }, outsider.owner.cookie)).statusCode).toBe(403);
    const anonymous = await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/contact-invites`,
      payload: { count: 1 },
    });
    expect(anonymous.statusCode).toBe(401);
  });
});

/**
 * 两个群：深夜食堂（阿哲建，小满、阿琪）和 404 宿舍（小鹿建，阿哲、阿青）。
 * 阿哲的好友是小满、阿琪（深夜食堂）和小鹿、阿青（404 宿舍）。
 */
interface World {
  dinner: SeededGroup;
  dorm: SeededGroup;
  azhe: Member;
  xiaoman: Member;
  aqi: Member;
  xiaolu: Member;
  aqing: Member;
}

async function world(overrides: Partial<AccountSettings> = {}): Promise<World> {
  t = buildTestApp(overrides);
  const dinner = await seedGroup(t, "深夜食堂", "阿哲");
  tick(t);
  const xiaoman = await join(t, dinner.groupId, dinner.owner.cookie, "小满");
  tick(t);
  const aqi = await join(t, dinner.groupId, dinner.owner.cookie, "阿琪");
  tick(t);
  const dorm = await seedGroup(t, "404 宿舍", "小鹿");
  tick(t);
  await joinAs(dorm.groupId, dorm.owner.cookie, dinner.owner);
  tick(t);
  const aqing = await join(t, dorm.groupId, dorm.owner.cookie, "阿青");
  tick(t);
  return { dinner, dorm, azhe: dinner.owner, xiaoman, aqi, xiaolu: dorm.owner, aqing };
}

type FriendsBody = { total: number; groups: Array<{ group: { name: string }; friends: Array<{ nickname: string }> }> };

/** 好友列表简写成 { 群名: [昵称] }。 */
async function friendsOf(member: Member): Promise<{ total: number; groups: Record<string, string[]> }> {
  const response = await get("/api/friends", member.cookie);
  expect(response.statusCode).toBe(200);
  const body = response.json() as FriendsBody;
  return {
    total: body.total,
    groups: Object.fromEntries(body.groups.map((g) => [g.group.name, g.friends.map((f) => f.nickname)])),
  };
}

describe("好友列表", () => {
  it("只返回和我同群的人，按群分组，顺序同群聊列表；同在两个群的人两组各出现一次", async () => {
    const w = await world();
    await joinAs(w.dorm.groupId, w.dorm.owner.cookie, w.xiaoman);
    const response = await get("/api/friends", w.azhe.cookie);
    expect(response.json().groups.map((g: { group: { id: string } }) => g.group.id)).toEqual([
      w.dinner.groupId,
      w.dorm.groupId,
    ]);
    expect(await friendsOf(w.azhe)).toEqual({
      total: 4,
      groups: { 深夜食堂: ["小满", "阿琪"], "404 宿舍": ["小鹿", "阿青", "小满"] },
    });
    // 阿琪只在深夜食堂，看不到 404 宿舍的人。
    expect(await friendsOf(w.aqi)).toEqual({ total: 2, groups: { 深夜食堂: ["阿哲", "小满"] } });
  });

  it("对方退群后立刻不再出现在那一组；新人入群后立刻出现", async () => {
    const w = await world();
    expect((await post(`/api/groups/${w.dinner.groupId}/leave`, w.aqi.cookie)).statusCode).toBe(204);
    expect((await friendsOf(w.azhe)).groups.深夜食堂).toEqual(["小满"]);
    expect((await friendsOf(w.aqi)).total).toBe(0);
    await join(t, w.dinner.groupId, w.azhe.cookie, "老周");
    expect((await friendsOf(w.azhe)).groups.深夜食堂).toEqual(["小满", "老周"]);
  });

  it("我屏蔽的人从所有分组消失，取消屏蔽后回来；屏蔽我的人在我这里照样列着", async () => {
    const w = await world();
    await joinAs(w.dorm.groupId, w.dorm.owner.cookie, w.xiaoman);
    expect(
      (
        await t.app.inject({
          method: "PUT",
          url: `/api/privacy/blocks/${w.xiaoman.userId}`,
          headers: { cookie: w.azhe.cookie },
        })
      ).statusCode,
    ).toBe(204);
    expect(await friendsOf(w.azhe)).toEqual({
      total: 3,
      groups: { 深夜食堂: ["阿琪"], "404 宿舍": ["小鹿", "阿青"] },
    });
    expect((await friendsOf(w.xiaoman)).groups.深夜食堂).toContain("阿哲");
    await t.app.inject({
      method: "DELETE",
      url: `/api/privacy/blocks/${w.xiaoman.userId}`,
      headers: { cookie: w.azhe.cookie },
    });
    expect((await friendsOf(w.azhe)).total).toBe(4);
  });

  it("群里只有自己时没有好友；没登录 401", async () => {
    t = buildTestApp();
    const alone = await seedGroup(t);
    expect((await get("/api/friends", alone.owner.cookie)).json()).toEqual({ total: 0, groups: [] });
    expect((await t.app.inject({ method: "GET", url: "/api/friends" })).statusCode).toBe(401);
  });

  it("没有搜人和加好友的接口", async () => {
    const w = await world();
    const routes = t.app.printRoutes({ commonPrefix: false });
    expect(routes).not.toMatch(/search|friend-requests|friendships|users\//i);
    expect(routes).not.toMatch(/friends\//);
    expect((await post("/api/friends", w.azhe.cookie, { userId: w.xiaolu.userId })).statusCode).toBe(404);
    expect((await get(`/api/friends/${w.xiaolu.userId}`, w.azhe.cookie)).statusCode).toBe(404);
    expect((await get("/api/users/search?q=小", w.azhe.cookie)).statusCode).toBe(404);
    // 查询参数被忽略，返回的照样只是同群的人。
    expect((await get("/api/friends?q=小鹿&nickname=小鹿", w.aqi.cookie)).json().total).toBe(2);
  });
});

const candidatesUrl = (groupId: string) => `/api/groups/${groupId}/pull-candidates`;
const pullsUrl = (groupId: string) => `/api/groups/${groupId}/pulls`;

async function candidates(groupId: string, member: Member): Promise<Record<string, boolean>> {
  const response = await get(candidatesUrl(groupId), member.cookie);
  expect(response.statusCode).toBe(200);
  return Object.fromEntries(
    response
      .json()
      .candidates.map((c: { user: { nickname: string }; invited: boolean }) => [c.user.nickname, c.invited]),
  );
}

function pull(groupId: string, member: Member, users: Member[]) {
  return post(pullsUrl(groupId), member.cookie, { userIds: users.map((u) => u.userId) });
}

async function incoming(member: Member): Promise<Array<{ id: string; group: { name: string }; expiresAt: string }>> {
  const response = await get("/api/pulls", member.cookie);
  expect(response.statusCode).toBe(200);
  return response.json().pulls;
}

function pullIdsInDb(inviteeId: string): string[] {
  return t.database.db
    .select({ id: groupPulls.id })
    .from(groupPulls)
    .where(eq(groupPulls.inviteeId, inviteeId))
    .orderBy(groupPulls.createdAt, sql`rowid`)
    .all()
    .map((row) => row.id);
}

describe("拉人进群", () => {
  it("从好友里挑不在群里的人；对方同意才成为成员，卡片只露拉人的人、群名和人数", async () => {
    const w = await world();
    expect(await candidates(w.dinner.groupId, w.azhe)).toEqual({ 小鹿: false, 阿青: false });
    expect(await candidates(w.dinner.groupId, w.xiaoman)).toEqual({});

    const sent = await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    expect(sent.statusCode).toBe(201);
    expect(sent.json().candidates).toEqual([
      { user: { id: w.xiaolu.userId, nickname: "小鹿" }, invited: true },
      { user: { id: w.aqing.userId, nickname: "阿青" }, invited: false },
    ]);
    // 别的成员看到的也是已邀请，不会重复拉。
    await joinAs(w.dorm.groupId, w.dorm.owner.cookie, w.xiaoman);
    expect(await candidates(w.dinner.groupId, w.xiaoman)).toEqual({ 小鹿: true, 阿青: false });
    expect((await pull(w.dinner.groupId, w.xiaoman, [w.xiaolu])).statusCode).toBe(201);
    expect(pullIdsInDb(w.xiaolu.userId)).toHaveLength(1);

    // 还没同意：不是成员。
    expect((await get(`/api/groups/${w.dinner.groupId}`, w.xiaolu.cookie)).statusCode).toBe(403);
    const cards = await get("/api/pulls", w.xiaolu.cookie);
    expect(cards.json().pulls).toEqual([
      {
        id: expect.any(String),
        group: { id: w.dinner.groupId, name: "深夜食堂" },
        memberCount: 3,
        inviter: { id: w.azhe.userId, nickname: "阿哲" },
        createdAt: t.clock.now.toISOString(),
        expiresAt: new Date(t.clock.now.getTime() + 7 * DAY).toISOString(),
      },
    ]);
    expect(cards.body).not.toContain("阿琪");
    expect(await incoming(w.aqing)).toEqual([]);

    tick(t);
    const pullId = cards.json().pulls[0].id;
    const accepted = await post(`/api/pulls/${pullId}/accept`, w.xiaolu.cookie);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toEqual({
      group: { id: w.dinner.groupId, name: "深夜食堂" },
      inviter: { id: w.azhe.userId, nickname: "阿哲" },
    });
    const detail = (await get(`/api/groups/${w.dinner.groupId}`, w.xiaolu.cookie)).json();
    expect(detail.members.map((m: { nickname: string }) => m.nickname)).toEqual(["阿哲", "小满", "阿琪", "小鹿"]);
    expect(detail.members.at(-1).joinedAt).toBe(t.clock.now.toISOString());
    expect((await get(`/api/groups/${w.dinner.groupId}/welcome`, w.xiaolu.cookie)).json()).toEqual({
      via: "pull",
      inviterNickname: "阿哲",
      impression: null,
    });
    expect(await incoming(w.xiaolu)).toEqual([]);
    // 重试同意原样成功，不重复入群。
    expect((await post(`/api/pulls/${pullId}/accept`, w.xiaolu.cookie)).statusCode).toBe(200);
    expect((await get(`/api/groups/${w.dinner.groupId}`, w.xiaolu.cookie)).json().members).toHaveLength(4);
    expect(await candidates(w.dinner.groupId, w.azhe)).toEqual({ 阿青: false });
  });

  it("不是好友不能拉，有一个不是就一个也不发；不能拉自己；不是成员 403", async () => {
    const w = await world();
    const outsider = await seedGroup(t, "周三羽毛球", "老周");
    const mixed = await pull(w.dinner.groupId, w.azhe, [w.xiaolu, outsider.owner]);
    expect(mixed.statusCode).toBe(403);
    expect(pullIdsInDb(w.xiaolu.userId)).toEqual([]);
    expect((await pull(w.dinner.groupId, w.xiaoman, [w.xiaolu])).statusCode).toBe(403);
    expect((await pull(w.dinner.groupId, w.azhe, [w.azhe])).statusCode).toBe(400);
    expect((await pull(w.dinner.groupId, w.azhe, [])).statusCode).toBe(400);
    expect((await pull(w.dinner.groupId, w.xiaolu, [w.aqing])).statusCode).toBe(403);
    expect((await get(candidatesUrl(w.dinner.groupId), w.xiaolu.cookie)).statusCode).toBe(403);
    // 已在群里的人跳过，不算错。
    expect((await pull(w.dinner.groupId, w.azhe, [w.xiaoman])).statusCode).toBe(201);
    expect(pullIdsInDb(w.xiaoman.userId)).toEqual([]);
  });

  it("拒绝和过期对拉人的人看起来一样：有效期内都是已邀请，7 天后都变回可选，也没有通知", async () => {
    const w = await world();
    const sent = await pull(w.dinner.groupId, w.azhe, [w.xiaolu, w.aqing]);
    const [declinedCard] = await incoming(w.xiaolu);
    expect(declinedCard).toBeDefined();
    tick(t);
    const declined = await post(`/api/pulls/${declinedCard?.id}/decline`, w.xiaolu.cookie);
    expect(declined.statusCode).toBe(204);
    expect(await incoming(w.xiaolu)).toEqual([]);
    // 重试拒绝也成功。
    expect((await post(`/api/pulls/${declinedCard?.id}/decline`, w.xiaolu.cookie)).statusCode).toBe(204);

    const afterDecline = await get(candidatesUrl(w.dinner.groupId), w.azhe.cookie);
    expect(afterDecline.json()).toEqual(sent.json());
    expect(await candidates(w.dinner.groupId, w.azhe)).toEqual({ 小鹿: true, 阿青: true });

    setClock(T0.getTime() + 7 * DAY + 60_000);
    expect(await candidates(w.dinner.groupId, w.azhe)).toEqual({ 小鹿: false, 阿青: false });
    expect(await incoming(w.aqing)).toEqual([]);
    expect((await get("/api/notifications", w.azhe.cookie)).json().notifications).toEqual([]);
  });

  it("过期的邀请点同意返回已失效，不入群", async () => {
    const w = await world();
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    const [card] = await incoming(w.xiaolu);
    setClock(new Date(card?.expiresAt ?? 0).getTime());
    const response = await post(`/api/pulls/${card?.id}/accept`, w.xiaolu.cookie);
    expect(response.statusCode).toBe(410);
    expect(response.json().error).toBe("pull_invalid");
    expect((await get(`/api/groups/${w.dinner.groupId}`, w.xiaolu.cookie)).statusCode).toBe(403);
  });

  it("被拒后同一个群 30 天内再拉同一个人不会送达，过了 30 天又能送到；别的群不受影响", async () => {
    const w = await world();
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    const [first] = await incoming(w.xiaolu);
    await post(`/api/pulls/${first?.id}/decline`, w.xiaolu.cookie);

    setClock(T0.getTime() + 8 * DAY);
    const again = await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    expect(again.statusCode).toBe(201);
    expect(await candidates(w.dinner.groupId, w.azhe)).toMatchObject({ 小鹿: true });
    expect(await incoming(w.xiaolu)).toEqual([]);
    // 没送到的那次，被拉的人拿编号也同意不了。
    const hidden = pullIdsInDb(w.xiaolu.userId).at(-1) as string;
    expect((await post(`/api/pulls/${hidden}/accept`, w.xiaolu.cookie)).statusCode).toBe(404);
    expect((await post(`/api/pulls/${hidden}/decline`, w.xiaolu.cookie)).statusCode).toBe(404);

    // 另一个群拉他照常送到。
    const created = await post("/api/groups", w.azhe.cookie, { groupCode: t.groupCode(), name: "周三羽毛球" });
    expect(created.statusCode).toBe(201);
    await pull(created.json().group.id, w.azhe, [w.xiaolu]);
    expect((await incoming(w.xiaolu)).map((card) => card.group.name)).toEqual(["周三羽毛球"]);

    setClock(T0.getTime() + 31 * DAY);
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    expect((await incoming(w.xiaolu)).map((card) => card.group.name)).toEqual(["深夜食堂"]);
  });

  it("被拉的人屏蔽了拉人的人：收不到卡片，拉人的人那边照样显示已邀请；送到后再屏蔽，卡片消失、同意不了", async () => {
    const w = await world();
    const block = (by: Member, target: Member) =>
      t.app.inject({ method: "PUT", url: `/api/privacy/blocks/${target.userId}`, headers: { cookie: by.cookie } });
    expect((await block(w.xiaolu, w.azhe)).statusCode).toBe(204);
    expect(await candidates(w.dinner.groupId, w.azhe)).toEqual({ 小鹿: false, 阿青: false });
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu, w.aqing]);
    expect(await candidates(w.dinner.groupId, w.azhe)).toEqual({ 小鹿: true, 阿青: true });
    expect(await incoming(w.xiaolu)).toEqual([]);

    const [card] = await incoming(w.aqing);
    expect((await block(w.aqing, w.azhe)).statusCode).toBe(204);
    expect(await incoming(w.aqing)).toEqual([]);
    const response = await post(`/api/pulls/${card?.id}/accept`, w.aqing.cookie);
    expect(response.statusCode).toBe(410);
    expect(await candidates(w.dinner.groupId, w.azhe)).toEqual({ 小鹿: true, 阿青: true });
  });

  it("拉人的人退群后，没回复的邀请失效", async () => {
    const w = await world();
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    const [card] = await incoming(w.xiaolu);
    expect((await post(`/api/groups/${w.dinner.groupId}/leave`, w.azhe.cookie)).statusCode).toBe(204);
    expect(await incoming(w.xiaolu)).toEqual([]);
    expect((await post(`/api/pulls/${card?.id}/accept`, w.xiaolu.cookie)).json().error).toBe("pull_invalid");
  });

  it("别人的邀请同意、拒绝不了；已经凭链接入群的再点同意返回已在群里", async () => {
    const w = await world();
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    const [card] = await incoming(w.xiaolu);
    expect((await post(`/api/pulls/${card?.id}/accept`, w.aqing.cookie)).statusCode).toBe(404);
    expect((await post(`/api/pulls/${card?.id}/decline`, w.aqing.cookie)).statusCode).toBe(404);
    expect((await post("/api/pulls/no-such-pull/accept", w.xiaolu.cookie)).statusCode).toBe(404);
    await joinAs(w.dinner.groupId, w.xiaoman.cookie, w.xiaolu);
    expect(await incoming(w.xiaolu)).toEqual([]);
    const response = await post(`/api/pulls/${card?.id}/accept`, w.xiaolu.cookie);
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe("already_member");
  });

  it("每个成员都能拉人；配置成只有建群的人能拉时，其他成员 403", async () => {
    let w = await world();
    await joinAs(w.dorm.groupId, w.dorm.owner.cookie, w.xiaoman);
    expect((await pull(w.dinner.groupId, w.xiaoman, [w.xiaolu])).statusCode).toBe(201);
    await t.close();

    w = await world({ pullInviters: "creator" });
    await joinAs(w.dorm.groupId, w.dorm.owner.cookie, w.xiaoman);
    expect((await pull(w.dinner.groupId, w.xiaoman, [w.xiaolu])).statusCode).toBe(403);
    expect((await get(candidatesUrl(w.dinner.groupId), w.xiaoman.cookie)).statusCode).toBe(403);
    expect((await pull(w.dinner.groupId, w.azhe, [w.xiaolu])).statusCode).toBe(201);
  });

  it("有效天数和拒绝后的冷却天数都能通过配置改", async () => {
    const w = await world({ pullInviteTtlDays: 2, pullDeclineCooldownDays: 3 });
    const start = t.clock.now.getTime();
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    const [card] = await incoming(w.xiaolu);
    expect(card).toMatchObject({ expiresAt: new Date(start + 2 * DAY).toISOString() });
    await post(`/api/pulls/${card?.id}/decline`, w.xiaolu.cookie);

    setClock(start + 2 * DAY);
    expect(await candidates(w.dinner.groupId, w.azhe)).toMatchObject({ 小鹿: false });
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    expect(await incoming(w.xiaolu)).toEqual([]);

    setClock(start + 4 * DAY);
    await pull(w.dinner.groupId, w.azhe, [w.xiaolu]);
    expect(await incoming(w.xiaolu)).toHaveLength(1);
  });
});

describe("被拉进群的新成员看不到入群前的内容", () => {
  it("入群前的消息、照片、评论和回应都读不到，入群后的照常能看", async () => {
    const w = await world();
    const group = w.dinner.groupId;
    const before = await sendText(t, group, w.azhe.cookie, "入群前说的悄悄话");
    const messageId = before.json().id as string;
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#336699" } })
      .jpeg()
      .toBuffer();
    const photo = await uploadPhoto(t, group, w.xiaoman.cookie, image, { caption: "入群前的照片" });
    const photoId = photo.json().photo.id as string;
    const comment = await post(`/api/groups/${group}/photos/${photoId}/comments`, w.aqi.cookie, {
      text: "入群前的评论",
    });
    const commentId = comment.json().id as string;
    for (const [type, id] of [
      ["message", messageId],
      ["photo", photoId],
      ["comment", commentId],
    ]) {
      expect(
        (await post(`/api/groups/${group}/reactions/${type}/${id}`, w.xiaoman.cookie, { emoji: "🔥" })).statusCode,
      ).toBe(201);
    }
    tick(t);

    await pull(group, w.azhe, [w.xiaolu]);
    const [card] = await incoming(w.xiaolu);
    expect((await post(`/api/pulls/${card?.id}/accept`, w.xiaolu.cookie)).statusCode).toBe(200);
    tick(t);
    const after = await sendText(t, group, w.azhe.cookie, "欢迎小鹿");
    expect(after.statusCode).toBe(201);

    const timeline = await get(`/api/groups/${group}/messages`, w.xiaolu.cookie);
    expect(timeline.statusCode).toBe(200);
    expect(timeline.json().items.map((item: { text?: string }) => item.text)).toEqual(["欢迎小鹿"]);
    expect(timeline.body).not.toContain("入群前");

    expect((await get(`/api/groups/${group}/photos/${photoId}`, w.xiaolu.cookie)).statusCode).toBe(403);
    expect((await get(`/api/groups/${group}/photos/${photoId}/image/full`, w.xiaolu.cookie)).statusCode).toBe(403);
    expect((await get(`/api/groups/${group}/photos/${photoId}/image/thumb`, w.xiaolu.cookie)).statusCode).toBe(403);
    const feed = await get("/api/photos", w.xiaolu.cookie);
    expect(feed.json().photos).toEqual([]);
    expect(
      (await post(`/api/groups/${group}/photos/${photoId}/comments`, w.xiaolu.cookie, { text: "补一句" })).statusCode,
    ).toBe(403);

    for (const [type, id] of [
      ["message", messageId],
      ["photo", photoId],
      ["comment", commentId],
    ]) {
      expect((await get(`/api/groups/${group}/reactions/${type}/${id}`, w.xiaolu.cookie)).statusCode).toBe(403);
      expect(
        (await post(`/api/groups/${group}/reactions/${type}/${id}`, w.xiaolu.cookie, { emoji: "😂" })).statusCode,
      ).toBe(403);
    }
    const newMessageId = after.json().id as string;
    expect((await get(`/api/groups/${group}/reactions/message/${newMessageId}`, w.xiaolu.cookie)).statusCode).toBe(200);
    expect((await get("/api/notifications", w.xiaolu.cookie)).json().notifications).toEqual([]);

    // 同一时刻的老成员照常能看到入群前的内容。
    expect((await get(`/api/groups/${group}/photos/${photoId}`, w.aqi.cookie)).statusCode).toBe(200);
  });
});
