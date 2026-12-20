import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { CODE_ALPHABET, newInviteCode, newRecoveryCode } from "../src/domain/secrets.js";
import { accept, buildTestApp, createInvite, seedGroup, sessionCookie, type TestApp, tokenOf } from "./helpers.js";

let t: TestApp;
afterEach(async () => {
  await t.close();
});

/** 把全库所有表的所有值拼成一段文字，用来查有没有明文。 */
function dumpDatabase(test: TestApp): string {
  const tables = test.database.db.all<{ name: string }>(
    sql`select name from sqlite_master where type = 'table' and name not like 'sqlite_%'`,
  );
  return tables.map(({ name }) => JSON.stringify(test.database.db.all(sql.raw(`select * from "${name}"`)))).join("\n");
}

describe("令牌和码不以明文入库、不写进日志", () => {
  it("走完建群、邀请、加入、恢复、转移后，库和日志里都找不到任何令牌或码的明文", async () => {
    t = buildTestApp();
    const groupCode = t.groupCode();
    const created = await t.app.inject({
      method: "POST",
      url: "/api/groups",
      payload: { groupCode, name: "深夜食堂", nickname: "阿哲" },
    });
    const owner = created.json();
    const ownerCookie = sessionCookie(created);
    const invite = await createInvite(t, owner.group.id, ownerCookie, { impression: "印象" });
    await accept(t, { token: invite.token, code: "222222", nickname: "小满" });
    const joined = await accept(t, { token: invite.token, code: invite.code, nickname: "小满" });
    const friendCookie = sessionCookie(joined);
    const recovered = await t.app.inject({
      method: "POST",
      url: "/api/auth/recover",
      payload: { recoveryCode: joined.json().recoveryCode },
    });
    const transfer = await t.app.inject({
      method: "POST",
      url: "/api/auth/transfer-codes",
      headers: { cookie: ownerCookie },
    });
    const transferred = await t.app.inject({
      method: "POST",
      url: "/api/auth/transfer",
      payload: { code: transfer.json().code },
    });

    const secrets = [
      groupCode,
      groupCode.replace(/-/g, ""),
      owner.recoveryCode,
      owner.recoveryCode.replace(/-/g, ""),
      tokenOf(ownerCookie),
      invite.token,
      invite.code,
      joined.json().recoveryCode.replace(/-/g, ""),
      tokenOf(friendCookie),
      recovered.json().recoveryCode.replace(/-/g, ""),
      tokenOf(sessionCookie(recovered)),
      transfer.json().code.replace(/-/g, ""),
      tokenOf(sessionCookie(transferred)),
    ];
    const dump = dumpDatabase(t);
    const logs = t.logs.join("\n");
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of secrets) {
      expect(dump, `库里出现明文 ${secret}`).not.toContain(secret);
      expect(logs, `日志里出现明文 ${secret}`).not.toContain(secret);
    }
  });
});

describe("随机码", () => {
  it("只用 32 个不易看错的字符", () => {
    expect(CODE_ALPHABET).toHaveLength(32);
    expect(new Set(CODE_ALPHABET).size).toBe(32);
    expect(CODE_ALPHABET).not.toMatch(/[01IO]/);
  });

  it("每次生成都不同", () => {
    const invites = new Set(Array.from({ length: 200 }, () => newInviteCode()));
    const recovery = new Set(Array.from({ length: 200 }, () => newRecoveryCode()));
    expect(invites.size).toBeGreaterThan(195);
    expect(recovery.size).toBe(200);
  });
});

describe("邀请预览不需要登录也不种 Cookie", () => {
  it("预览和其它群成员数据无关", async () => {
    t = buildTestApp();
    const { groupId, owner } = await seedGroup(t);
    const invite = await createInvite(t, groupId, owner.cookie);
    const response = await t.app.inject({
      method: "POST",
      url: "/api/invites/preview",
      payload: { token: invite.token },
    });
    expect(Object.keys(response.json()).sort()).toEqual(["groupName", "inviterNickname"]);
  });
});
