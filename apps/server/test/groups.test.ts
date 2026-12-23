import { GROUP_NAME_MAX_LENGTH } from "@friends-eye/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { groupCodes, groups } from "../src/db/schema.js";
import {
  accept,
  buildTestApp,
  createInvite,
  join,
  seedGroup,
  sendText,
  sessionCookie,
  type TestApp,
  tick,
  wrongCode,
} from "./helpers.js";

let t: TestApp;
beforeEach(() => {
  t = buildTestApp();
});
afterEach(async () => {
  await t.close();
});

describe("凭建群码建群", () => {
  it("种子用户凭码建群成功，拿到会话和恢复码", async () => {
    const response = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: t.groupCode(), name: " 深夜食堂 ", nickname: "阿哲" },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.group.name).toBe("深夜食堂");
    expect(body.user.nickname).toBe("阿哲");
    expect(body.recoveryCode).toMatch(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);
    const setCookie = String(response.headers["set-cookie"]);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");

    const me = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie: sessionCookie(response) } });
    expect(me.json()).toEqual({ id: body.user.id, nickname: "阿哲" });
  });

  it("建群码用过即失效", async () => {
    const code = t.groupCode();
    const first = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: code, name: "一群", nickname: "甲" },
    });
    expect(first.statusCode).toBe(201);
    const second = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: code, name: "二群", nickname: "乙" },
    });
    expect(second.statusCode).toBe(410);
    expect(second.json().error).toBe("group_code_used_up");
  });

  it("建群码输入时大小写和连字符不影响", async () => {
    const code = t.groupCode().toLowerCase().replace(/-/g, " ");
    const response = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: code, name: "一群", nickname: "甲" },
    });
    expect(response.statusCode).toBe(201);
  });

  it("建群码可设多次使用，用满后失效", async () => {
    const code = t.groupCode({ maxUses: 2 });
    const statuses: number[] = [];
    for (const name of ["一群", "二群", "三群"]) {
      const response = await t.app.inject({
        method: "POST",
        url: "/api/groups",
        payload: { groupCode: code, name, nickname: "甲" },
      });
      statuses.push(response.statusCode);
    }
    expect(statuses).toEqual([201, 201, 410]);
  });

  it("错误或过期的建群码失败并说明原因", async () => {
    const wrong = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: "AAAA-BBBB-CCCC", name: "一群", nickname: "甲" },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe("group_code_invalid");

    const code = t.groupCode({ ttlDays: 1 });
    t.clock.now = new Date(t.clock.now.getTime() + 24 * 60 * 60 * 1000);
    const expired = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: code, name: "一群", nickname: "甲" },
    });
    expect(expired.statusCode).toBe(410);
    expect(expired.json().error).toBe("group_code_expired");
  });

  it("未登录建群必须设昵称；群名不能为空", async () => {
    const noNickname = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: t.groupCode(), name: "一群" },
    });
    expect(noNickname.statusCode).toBe(400);
    const emptyName = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: t.groupCode(), name: "   ", nickname: "甲" },
    });
    expect(emptyName.statusCode).toBe(400);
  });

  it("已登录的人凭码再建一个群，不新建账号", async () => {
    const { owner } = await seedGroup(t);
    const response = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      headers: { cookie: owner.cookie },
      payload: { groupCode: t.groupCode(), name: "二群" },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().user.id).toBe(owner.userId);
    expect(response.json().recoveryCode).toBeUndefined();
    const groups = await t.app.inject({ method: "GET", url: "/api/groups", headers: { cookie: owner.cookie } });
    expect(groups.json().groups.map((g: { name: string }) => g.name)).toEqual(["深夜食堂", "二群"]);
  });
});

describe("建群码开关（FEY_GROUP_CODE_REQUIRED）", () => {
  let off: TestApp;
  beforeEach(() => {
    off = buildTestApp({ groupCodeRequired: false });
  });
  afterEach(async () => {
    await off.close();
  });

  it("不用登录就能读到建群要不要码：默认要，关掉后不要", async () => {
    const on = await t.app.inject({ method: "GET", url: "/api/group-creation" });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toEqual({ groupCodeRequired: true });
    const offResponse = await off.app.inject({ method: "GET", url: "/api/group-creation" });
    expect(offResponse.json()).toEqual({ groupCodeRequired: false });
  });

  it("默认要建群码：不带码或码为空都建不了群", async () => {
    const missing = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { name: "一群", nickname: "甲" },
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error).toBe("invalid_input");
    const blank = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: " - ", name: "一群", nickname: "甲" },
    });
    expect(blank.statusCode).toBe(400);
    expect(blank.json().error).toBe("group_code_invalid");
    expect(t.database.db.select().from(groups).all()).toEqual([]);
  });

  it("关掉后不填建群码也能建群，新账号照样拿到会话和恢复码", async () => {
    const response = await off.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { name: " 深夜食堂 ", nickname: "阿哲" },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.group.name).toBe("深夜食堂");
    expect(body.recoveryCode).toMatch(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);
    const row = off.database.db.select().from(groups).where(eq(groups.id, body.group.id)).get();
    expect(row?.groupCodeId).toBeNull();
    const me = await off.app.inject({ method: "GET", url: "/api/me", headers: { cookie: sessionCookie(response) } });
    expect(me.json().nickname).toBe("阿哲");
  });

  it("关掉后带了码也不查、不扣用量；群名和昵称照常校验", async () => {
    const code = off.groupCode();
    const withWrong = await off.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: "AAAA-BBBB-CCCC", name: "一群", nickname: "甲" },
    });
    expect(withWrong.statusCode).toBe(201);
    const withReal = await off.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode: code, name: "二群", nickname: "乙" },
    });
    expect(withReal.statusCode).toBe(201);
    expect(off.database.db.select({ usedCount: groupCodes.usedCount }).from(groupCodes).all()).toEqual([
      { usedCount: 0 },
    ]);
    const noNickname = await off.app.inject({ method: "POST", url: "/api/groups", payload: { name: "三群" } });
    expect(noNickname.statusCode).toBe(400);
    const emptyName = await off.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { name: "  ", nickname: "丙" },
    });
    expect(emptyName.statusCode).toBe(400);
  });

  it("关掉后进群仍要邀请链接和内测码", async () => {
    const created = await off.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { name: "一群", nickname: "甲" },
    });
    const groupId = created.json().group.id;
    const invite = await createInvite(off, groupId, sessionCookie(created));
    const noToken = await accept(off, { code: invite.code, nickname: "乙" });
    expect(noToken.statusCode).toBe(400);
    const noCode = await accept(off, { token: invite.token, nickname: "乙" });
    expect(noCode.statusCode).toBe(400);
    const wrong = await accept(off, { token: invite.token, code: wrongCode(invite.code), nickname: "乙" });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error).toBe("wrong_code");
    const right = await accept(off, { token: invite.token, code: invite.code, nickname: "乙" });
    expect(right.statusCode).toBe(200);
  });
});

describe("成员只能读到自己所在群的数据", () => {
  it("读别的群、别的群的邀请和欢迎语都返回无权限", async () => {
    const a = await seedGroup(t, "一群", "甲");
    const b = await seedGroup(t, "二群", "乙");
    const bFriend = await join(t, b.groupId, b.owner.cookie, "丙");
    const bInvite = await createInvite(t, b.groupId, b.owner.cookie);
    const cookie = a.owner.cookie;

    const attempts = [
      { method: "GET" as const, url: `/api/groups/${b.groupId}` },
      { method: "GET" as const, url: `/api/groups/${b.groupId}/welcome` },
      { method: "GET" as const, url: `/api/groups/${b.groupId}/invites` },
      { method: "POST" as const, url: `/api/groups/${b.groupId}/invites`, payload: {} },
      { method: "POST" as const, url: `/api/groups/${b.groupId}/invites/${bInvite.id}/revoke` },
    ];
    for (const attempt of attempts) {
      const response = await t.app.inject({ ...attempt, headers: { cookie } });
      expect(response.statusCode, `${attempt.method} ${attempt.url}`).toBe(403);
      expect(response.json()).toEqual({ error: "forbidden", message: "无权访问" });
      expect(response.body).not.toContain("二群");
      expect(response.body).not.toContain("丙");
    }

    // 自己群里的数据照常能读，且只看到本群成员。
    const own = await t.app.inject({ method: "GET", url: `/api/groups/${a.groupId}`, headers: { cookie } });
    expect(own.statusCode).toBe(200);
    expect(own.json().members.map((m: { nickname: string }) => m.nickname)).toEqual(["甲"]);
    const mine = await t.app.inject({ method: "GET", url: "/api/groups", headers: { cookie } });
    expect(mine.json().groups).toEqual([{ id: a.groupId, name: "一群" }]);

    // 别的群的成员也读不到一群。
    const reverse = await t.app.inject({
      method: "GET",
      url: `/api/groups/${a.groupId}`,
      headers: { cookie: bFriend.cookie },
    });
    expect(reverse.statusCode).toBe(403);
  });

  it("不存在的群和别人的群返回同样的无权限，不暴露群是否存在", async () => {
    const a = await seedGroup(t);
    const response = await t.app.inject({
      method: "GET",
      url: "/api/groups/00000000-0000-0000-0000-000000000000",
      headers: { cookie: a.owner.cookie },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toBe("forbidden");
  });

  it("没登录读群数据返回 401", async () => {
    const a = await seedGroup(t);
    for (const url of ["/api/groups", `/api/groups/${a.groupId}`, `/api/groups/${a.groupId}/invites`, "/api/me"]) {
      const response = await t.app.inject({ method: "GET", url });
      expect(response.statusCode, url).toBe(401);
    }
  });

  it("成员只能撤销自己发出的邀请，也只能看到自己发出的", async () => {
    const a = await seedGroup(t);
    const friend = await join(t, a.groupId, a.owner.cookie, "小满");
    const ownerInvite = await createInvite(t, a.groupId, a.owner.cookie);
    const revoke = await t.app.inject({
      method: "POST",
      url: `/api/groups/${a.groupId}/invites/${ownerInvite.id}/revoke`,
      headers: { cookie: friend.cookie },
    });
    expect(revoke.statusCode).toBe(403);
    const list = await t.app.inject({
      method: "GET",
      url: `/api/groups/${a.groupId}/invites`,
      headers: { cookie: friend.cookie },
    });
    expect(list.json().invites).toEqual([]);
  });

  it("接口返回一律不缓存", async () => {
    const a = await seedGroup(t);
    const response = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie: a.owner.cookie } });
    expect(response.headers["cache-control"]).toBe("no-store");
  });
});

describe("改群名（FEY-C-88）", () => {
  const rename = (groupId: string, cookie: string | null, name: unknown) =>
    t.app.inject({
      method: "PUT",
      url: `/api/groups/${groupId}/name`,
      ...(cookie ? { headers: { cookie } } : {}),
      payload: { name },
    });
  const timeline = (groupId: string, cookie: string) =>
    t.app.inject({ method: "GET", url: `/api/groups/${groupId}/messages`, headers: { cookie } });
  const myGroups = (cookie: string) => t.app.inject({ method: "GET", url: "/api/groups", headers: { cookie } });

  it("群里任何成员都能改，群名和群聊列表跟着变，群里多一条改名提示", async () => {
    const { groupId, owner } = await seedGroup(t);
    const xiaoman = await join(t, groupId, owner.cookie, "小满");
    tick(t);
    const response = await rename(groupId, xiaoman.cookie, "  周末爬山  ");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: groupId, name: "周末爬山" });
    expect(response.json().members).toHaveLength(2);

    const detail = await t.app.inject({
      method: "GET",
      url: `/api/groups/${groupId}`,
      headers: { cookie: owner.cookie },
    });
    expect(detail.json().name).toBe("周末爬山");
    expect((await myGroups(owner.cookie)).json().groups).toEqual([{ id: groupId, name: "周末爬山" }]);

    const items = (await timeline(groupId, owner.cookie)).json().items;
    expect(items).toEqual([
      {
        kind: "notice",
        id: expect.any(String),
        groupId,
        author: { id: xiaoman.userId, nickname: "小满" },
        createdAt: t.clock.now.toISOString(),
        notice: "group_renamed",
        name: "周末爬山",
      },
    ]);
  });

  it("改成和现在一样的名字不算改，不出提示", async () => {
    const { groupId, owner } = await seedGroup(t, "深夜食堂");
    const response = await rename(groupId, owner.cookie, " 深夜食堂 ");
    expect(response.statusCode).toBe(200);
    expect((await timeline(groupId, owner.cookie)).json().items).toEqual([]);
  });

  it("空名字、超长、换行和控制字符都拒绝并说明原因，群名不变", async () => {
    const { groupId, owner } = await seedGroup(t, "深夜食堂");
    const cases: [unknown, string][] = [
      ["   ", "群名不能为空"],
      ["一".repeat(GROUP_NAME_MAX_LENGTH + 1), `群名最多 ${GROUP_NAME_MAX_LENGTH} 个字`],
      ["第一行\n第二行", "群名不能换行"],
      ["坏\u0007字", "群名里有不能显示的字符"],
    ];
    for (const [name, message] of cases) {
      const response = await rename(groupId, owner.cookie, name);
      expect(response.statusCode, String(name)).toBe(400);
      expect(response.json()).toEqual({ error: "invalid_input", message });
    }
    // 按字符计：20 个表情（每个两个 UTF-16 单位）可以。
    expect((await rename(groupId, owner.cookie, "🍜".repeat(GROUP_NAME_MAX_LENGTH))).statusCode).toBe(200);
    expect(
      (
        await t.app.inject({
          method: "PUT",
          url: `/api/groups/${groupId}/name`,
          headers: { cookie: owner.cookie },
          payload: {},
        })
      ).statusCode,
    ).toBe(400);
  });

  it("不是本群成员的人、退了群的人、不存在的群都改不了（403），没登录 401", async () => {
    const food = await seedGroup(t, "深夜食堂", "阿哲");
    const other = await seedGroup(t, "别的群", "老K");
    const xiaoman = await join(t, food.groupId, food.owner.cookie, "小满");

    expect((await rename(food.groupId, other.owner.cookie, "被改了")).statusCode).toBe(403);
    expect((await rename("nope", food.owner.cookie, "被改了")).statusCode).toBe(403);
    expect((await rename(food.groupId, null, "被改了")).statusCode).toBe(401);

    const left = await t.app.inject({
      method: "POST",
      url: `/api/groups/${food.groupId}/leave`,
      headers: { cookie: xiaoman.cookie },
    });
    expect(left.statusCode).toBeLessThan(300);
    expect((await rename(food.groupId, xiaoman.cookie, "被改了")).statusCode).toBe(403);

    const detail = await t.app.inject({
      method: "GET",
      url: `/api/groups/${food.groupId}`,
      headers: { cookie: food.owner.cookie },
    });
    expect(detail.json().name).toBe("深夜食堂");
    expect((await timeline(food.groupId, food.owner.cookie)).json().items).toEqual([]);
  });

  it("改名提示不能回应、举报、撤回，也不能写进主页", async () => {
    const { groupId, owner } = await seedGroup(t);
    const xiaoman = await join(t, groupId, owner.cookie, "小满");
    tick(t);
    await rename(groupId, owner.cookie, "周末爬山");
    const [notice] = (await timeline(groupId, owner.cookie)).json().items;
    const post = (url: string, cookie: string, payload: Record<string, unknown>) =>
      t.app.inject({ method: "POST", url, headers: { cookie }, payload });

    const reacted = await post(`/api/groups/${groupId}/reactions/message/${notice.id}`, xiaoman.cookie, {
      emoji: "👍",
    });
    expect(reacted.statusCode).toBe(400);
    const reported = await post(`/api/groups/${groupId}/reports`, xiaoman.cookie, {
      target: { kind: "message", id: notice.id },
      reason: "offensive",
    });
    expect(reported.statusCode).toBe(400);
    const withdrawn = await post(`/api/groups/${groupId}/messages/${notice.id}/withdraw`, owner.cookie, {});
    expect(withdrawn.statusCode).toBe(403);
    const contributed = await post(`/api/groups/${groupId}/members/${xiaoman.userId}/profile/entries`, owner.cookie, {
      source: { kind: "message", id: notice.id },
    });
    expect(contributed.statusCode).toBeGreaterThanOrEqual(400);

    const items = (await timeline(groupId, xiaoman.cookie)).json().items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "notice", name: "周末爬山" });
  });

  it("改名提示和消息一起按时间排，入群前的改名新人看不到", async () => {
    const { groupId, owner } = await seedGroup(t);
    await rename(groupId, owner.cookie, "一改");
    tick(t);
    const xiaoman = await join(t, groupId, owner.cookie, "小满");
    tick(t);
    await sendText(t, groupId, owner.cookie, "大家好");
    tick(t);
    await rename(groupId, xiaoman.cookie, "二改");
    const kinds = (await timeline(groupId, xiaoman.cookie))
      .json()
      .items.map((item: { kind: string; name?: string }) =>
        item.kind === "notice" ? `notice:${item.name}` : item.kind,
      );
    expect(kinds).toEqual(["text", "notice:二改"]);
    const ownerKinds = (await timeline(groupId, owner.cookie)).json().items.map((item: { kind: string }) => item.kind);
    expect(ownerKinds).toEqual(["notice", "text", "notice"]);
  });
});
