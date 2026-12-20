import { afterEach, describe, expect, it } from "vitest";
import {
  accept,
  buildTestApp,
  createInvite,
  seedGroup,
  sessionCookie,
  T0,
  type TestApp,
  wrongCode,
} from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;

let t: TestApp;
afterEach(async () => {
  await t.close();
});

function preview(token: string) {
  return t.app.inject({ method: "POST", url: "/api/invites/preview", payload: { token } });
}

describe("生成邀请", () => {
  it("默认用 1 次、3 天过期，令牌 128 位，内测码 6 位", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    expect(invite.maxUses).toBe(1);
    expect(new Date(invite.expiresAt).getTime()).toBe(T0.getTime() + 3 * DAY);
    expect(invite.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(invite.linkPath).toBe(`/i/${invite.token}`);
    expect(invite.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
  });

  it("邀请人可设次数和天数，超出上限被拒", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie, { maxUses: 3, ttlDays: 7 });
    expect(invite.maxUses).toBe(3);
    expect(new Date(invite.expiresAt).getTime()).toBe(T0.getTime() + 7 * DAY);
    for (const payload of [{ maxUses: 0 }, { maxUses: 21 }, { ttlDays: 31 }, { ttlDays: 0 }]) {
      const response = await t.app.inject({
        method: "POST",
        url: `/api/groups/${groupId}/invites`,
        headers: { cookie: owner.cookie },
        payload,
      });
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
    }
  });

  it("默认次数和天数可通过配置改", async () => {
    t = buildTestApp({ inviteMaxUses: 2, inviteTtlDays: 5 });
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    expect(invite.maxUses).toBe(2);
    expect(new Date(invite.expiresAt).getTime()).toBe(T0.getTime() + 5 * DAY);
  });
});

describe("打开邀请链接", () => {
  it("只返回邀请人昵称和群名，不返回群里任何内容和印象", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t, "深夜食堂", "阿哲");
    const invite = await createInvite(t, groupId, owner.cookie, { impression: "每次聚餐都是她找的店" });
    const response = await preview(invite.token);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ inviterNickname: "阿哲", groupName: "深夜食堂" });
    expect(response.body).not.toContain("聚餐");
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("无效、用过、过期、被撤销的链接返回明确原因", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);

    const missing = await preview("no-such-token");
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe("invite_not_found");

    const used = await createInvite(t, groupId, owner.cookie);
    expect((await accept(t, { token: used.token, code: used.code, nickname: "小满" })).statusCode).toBe(200);
    expect((await preview(used.token)).json().error).toBe("invite_used_up");

    const revoked = await createInvite(t, groupId, owner.cookie);
    await t.app.inject({
      method: "POST",
      url: `/api/groups/${groupId}/invites/${revoked.id}/revoke`,
      headers: { cookie: owner.cookie },
    });
    expect((await preview(revoked.token)).json().error).toBe("invite_revoked");

    const expiring = await createInvite(t, groupId, owner.cookie);
    t.clock.now = new Date(T0.getTime() + 3 * DAY);
    const expired = await preview(expiring.token);
    expect(expired.statusCode).toBe(410);
    expect(expired.json().error).toBe("invite_expired");
  });
});

describe("接受邀请", () => {
  it("凭链接和码、设昵称加入；接受后才看到印象，拿到一次性恢复码", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t, "深夜食堂", "阿哲");
    const invite = await createInvite(t, groupId, owner.cookie, { impression: "每次聚餐都是她找的店，从没踩过雷。" });

    const response = await accept(t, { token: invite.token, code: invite.code.toLowerCase(), nickname: "小满" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.group).toEqual({ id: groupId, name: "深夜食堂" });
    expect(body.inviterNickname).toBe("阿哲");
    expect(body.impression).toBe("每次聚餐都是她找的店，从没踩过雷。");
    expect(body.recoveryCode).toMatch(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);

    const cookie = sessionCookie(response);
    const welcome = await t.app.inject({ method: "GET", url: `/api/groups/${groupId}/welcome`, headers: { cookie } });
    expect(welcome.json()).toEqual({
      via: "invite",
      inviterNickname: "阿哲",
      impression: "每次聚餐都是她找的店，从没踩过雷。",
    });
    const detail = await t.app.inject({ method: "GET", url: `/api/groups/${groupId}`, headers: { cookie } });
    expect(detail.json().members.map((m: { nickname: string }) => m.nickname)).toEqual(["阿哲", "小满"]);

    // 邀请人在“我发出的”里看到已用完。
    const list = await t.app.inject({
      method: "GET",
      url: `/api/groups/${groupId}/invites`,
      headers: { cookie: owner.cookie },
    });
    expect(list.json().invites[0]).toMatchObject({ id: invite.id, status: "used_up", usedCount: 1 });
  });

  it("链接用过、过期或被撤销后加入失败，并返回明确原因", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);

    const used = await createInvite(t, groupId, owner.cookie);
    expect((await accept(t, { token: used.token, code: used.code, nickname: "甲" })).statusCode).toBe(200);
    const usedAgain = await accept(t, { token: used.token, code: used.code, nickname: "乙" });
    expect(usedAgain.statusCode).toBe(410);
    expect(usedAgain.json()).toMatchObject({ error: "invite_used_up", message: "这个邀请已经被用过了" });

    const revoked = await createInvite(t, groupId, owner.cookie);
    const revoke = await t.app.inject({
      method: "POST",
      url: `/api/groups/${groupId}/invites/${revoked.id}/revoke`,
      headers: { cookie: owner.cookie },
    });
    expect(revoke.json().status).toBe("revoked");
    const afterRevoke = await accept(t, { token: revoked.token, code: revoked.code, nickname: "丙" });
    expect(afterRevoke.statusCode).toBe(410);
    expect(afterRevoke.json()).toMatchObject({ error: "invite_revoked", message: "这个邀请已被邀请人撤销" });

    const expiring = await createInvite(t, groupId, owner.cookie);
    t.clock.now = new Date(T0.getTime() + 3 * DAY - 1);
    const stillValid = await createInvite(t, groupId, owner.cookie);
    t.clock.now = new Date(T0.getTime() + 3 * DAY);
    const expired = await accept(t, { token: expiring.token, code: expiring.code, nickname: "丁" });
    expect(expired.statusCode).toBe(410);
    expect(expired.json()).toMatchObject({ error: "invite_expired", message: "这个邀请已过期" });
    expect((await accept(t, { token: stillValid.token, code: stillValid.code, nickname: "戊" })).statusCode).toBe(200);

    const missing = await accept(t, { token: "nope", code: "ABCDEF", nickname: "己" });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe("invite_not_found");
  });

  it("可用多次的邀请用满为止", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie, { maxUses: 2 });
    const results = [];
    for (const nickname of ["甲", "乙", "丙"]) {
      results.push((await accept(t, { token: invite.token, code: invite.code, nickname })).statusCode);
    }
    expect(results).toEqual([200, 200, 410]);
  });

  it("已在群里的人再接受邀请返回 409，不占用次数", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    const response = await accept(t, { token: invite.token, code: invite.code }, owner.cookie);
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe("already_member");
    expect((await accept(t, { token: invite.token, code: invite.code, nickname: "小满" })).statusCode).toBe(200);
  });

  it("已登录的人接受别的群的邀请，用原账号加入，不再发恢复码", async () => {
    t = buildTestApp();
    const a = await seedGroup(t, "一群", "甲");
    const b = await seedGroup(t, "二群", "乙");
    const invite = await createInvite(t, b.groupId, b.owner.cookie);
    const response = await accept(t, { token: invite.token, code: invite.code }, a.owner.cookie);
    expect(response.statusCode).toBe(200);
    expect(response.json().user.id).toBe(a.owner.userId);
    expect(response.json().recoveryCode).toBeUndefined();
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("未登录接受邀请必须设昵称", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    const response = await accept(t, { token: invite.token, code: invite.code });
    expect(response.statusCode).toBe(400);
    expect((await accept(t, { token: invite.token, code: invite.code, nickname: "小满" })).statusCode).toBe(200);
  });
});

describe("内测码错误次数锁定", () => {
  it("同一张邀请连续输错 5 次后锁定，之后输对也进不来", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    const bad = wrongCode(invite.code);
    for (let left = 4; left >= 1; left--) {
      const response = await accept(t, { token: invite.token, code: bad, nickname: "小满" });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: "wrong_code", attemptsLeft: left });
    }
    const fifth = await accept(t, { token: invite.token, code: bad, nickname: "小满" });
    expect(fifth.statusCode).toBe(423);
    expect(fifth.json().error).toBe("invite_locked");

    const correct = await accept(t, { token: invite.token, code: invite.code, nickname: "小满" });
    expect(correct.statusCode).toBe(423);
    expect((await preview(invite.token)).json().error).toBe("invite_locked");
    const list = await t.app.inject({
      method: "GET",
      url: `/api/groups/${groupId}/invites`,
      headers: { cookie: owner.cookie },
    });
    expect(list.json().invites[0].status).toBe("locked");
  });

  it("上限可配置；输对后错误次数清零（连续才算）", async () => {
    t = buildTestApp({ inviteCodeMaxAttempts: 2 });
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie, { maxUses: 2 });
    const bad = wrongCode(invite.code);
    expect((await accept(t, { token: invite.token, code: bad, nickname: "甲" })).json().attemptsLeft).toBe(1);
    expect((await accept(t, { token: invite.token, code: invite.code, nickname: "甲" })).statusCode).toBe(200);
    expect((await accept(t, { token: invite.token, code: bad, nickname: "乙" })).json().attemptsLeft).toBe(1);
    expect((await accept(t, { token: invite.token, code: bad, nickname: "乙" })).statusCode).toBe(423);
  });

  it("同一 IP 试码太频繁返回 429", async () => {
    t = buildTestApp({ codeAttemptsPerWindow: 3, codeAttemptWindowMinutes: 10 });
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie, { maxUses: 5 });
    const bad = wrongCode(invite.code);
    // 建群已用掉 1 次额度。
    expect((await accept(t, { token: invite.token, code: bad, nickname: "甲" })).statusCode).toBe(400);
    expect((await accept(t, { token: invite.token, code: bad, nickname: "甲" })).statusCode).toBe(400);
    const limited = await accept(t, { token: invite.token, code: invite.code, nickname: "甲" });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error).toBe("rate_limited");
    t.clock.now = new Date(t.clock.now.getTime() + 10 * 60 * 1000);
    expect((await accept(t, { token: invite.token, code: invite.code, nickname: "甲" })).statusCode).toBe(200);
  });
});
