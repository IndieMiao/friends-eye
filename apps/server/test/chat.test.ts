import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildTestApp, join, type SeededGroup, seedGroup, sendText, type TestApp, tick } from "./helpers.js";

let t: TestApp;
let group: SeededGroup;
beforeEach(async () => {
  t = buildTestApp();
  group = await seedGroup(t);
});
afterEach(async () => {
  await t.close();
});

function timeline(groupId: string, cookie: string, query = "") {
  return t.app.inject({ method: "GET", url: `/api/groups/${groupId}/messages${query}`, headers: { cookie } });
}

describe("文字消息", () => {
  it("成员发的文字，同群其他成员能在时间线上读到", async () => {
    tick(t);
    const friend = await join(t, group.groupId, group.owner.cookie, "小满");
    tick(t);
    const sent = await sendText(t, group.groupId, group.owner.cookie, "  十点吃面吗？\n这家开到两点。 ");
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({
      kind: "text",
      groupId: group.groupId,
      author: { id: group.owner.userId, nickname: "阿哲" },
      text: "十点吃面吗？\n这家开到两点。",
    });
    tick(t);
    expect((await sendText(t, group.groupId, friend.cookie, "我十点半才下班")).statusCode).toBe(201);

    const response = await timeline(group.groupId, friend.cookie);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.hasMore).toBe(false);
    expect(body.items.map((i: { text: string }) => i.text)).toEqual(["十点吃面吗？\n这家开到两点。", "我十点半才下班"]);
    expect(body.items[1].author).toEqual({ id: friend.userId, nickname: "小满" });
  });

  it("非成员读写时间线都返回 403，没登录返回 401", async () => {
    const other = await seedGroup(t, "404 宿舍", "小鹿");
    expect((await sendText(t, group.groupId, group.owner.cookie, "只在本群")).statusCode).toBe(201);

    const write = await sendText(t, group.groupId, other.owner.cookie, "闯进来");
    expect(write.statusCode).toBe(403);
    expect(write.json().error).toBe("forbidden");
    const read = await timeline(group.groupId, other.owner.cookie);
    expect(read.statusCode).toBe(403);
    expect(read.json().error).toBe("forbidden");

    // 群不存在和不是成员一样是 403，不暴露群是否存在。
    expect((await timeline("00000000-0000-4000-8000-000000000000", other.owner.cookie)).statusCode).toBe(403);

    const anonymous = await t.app.inject({ method: "GET", url: `/api/groups/${group.groupId}/messages` });
    expect(anonymous.statusCode).toBe(401);
    const anonymousWrite = await t.app.inject({
      method: "POST",
      url: `/api/groups/${group.groupId}/messages`,
      payload: { text: "hi" },
    });
    expect(anonymousWrite.statusCode).toBe(401);

    // 闯入者的那条没有写进去。
    expect((await timeline(group.groupId, group.owner.cookie)).json().items).toHaveLength(1);
  });

  it("空消息、超长消息、控制字符被拒绝", async () => {
    for (const text of ["   ", "字".repeat(2001), "响铃\u0007"]) {
      const response = await sendText(t, group.groupId, group.owner.cookie, text);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe("invalid_input");
    }
    expect((await sendText(t, group.groupId, group.owner.cookie, "字".repeat(2000))).statusCode).toBe(201);
  });

  it("带同一个 clientId 重发只算一条，返回第一次那条", async () => {
    const first = await sendText(t, group.groupId, group.owner.cookie, "那就十点半", "c-1");
    expect(first.statusCode).toBe(201);
    const again = await sendText(t, group.groupId, group.owner.cookie, "那就十点半", "c-1");
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
    expect((await timeline(group.groupId, group.owner.cookie)).json().items).toHaveLength(1);

    const other = await seedGroup(t, "404 宿舍", "小鹿");
    const badClientId = await t.app.inject({
      method: "POST",
      url: `/api/groups/${other.groupId}/messages`,
      headers: { cookie: other.owner.cookie },
      payload: { text: "x", clientId: "有空格 的" },
    });
    expect(badClientId.statusCode).toBe(400);
  });
});

describe("新成员看不到入群前的内容", () => {
  it("入群前的消息读不到，入群后的能读到", async () => {
    await sendText(t, group.groupId, group.owner.cookie, "入群前说的悄悄话");
    tick(t);
    const newcomer = await join(t, group.groupId, group.owner.cookie, "阿琪");
    tick(t);
    await sendText(t, group.groupId, group.owner.cookie, "欢迎阿琪");

    const mine = (await timeline(group.groupId, newcomer.cookie)).json();
    expect(mine.items.map((i: { text: string }) => i.text)).toEqual(["欢迎阿琪"]);
    expect(mine.hasMore).toBe(false);

    // 老成员两条都看得到。
    expect((await timeline(group.groupId, group.owner.cookie)).json().items).toHaveLength(2);
  });

  it("不能拿入群前那条消息当翻页位置往回翻", async () => {
    const early = (await sendText(t, group.groupId, group.owner.cookie, "早先的")).json();
    tick(t);
    const newcomer = await join(t, group.groupId, group.owner.cookie, "阿琪");
    const response = await timeline(group.groupId, newcomer.cookie, `?after=${early.id}`);
    expect(response.statusCode).toBe(400);
  });
});

describe("时间线翻页", () => {
  it("默认读最新一页；before 往前翻，after 取新发的；同一毫秒按发出顺序", async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) {
      // 第 3、4 条放在同一毫秒。
      if (i !== 4) tick(t);
      ids.push((await sendText(t, group.groupId, group.owner.cookie, `第${i}条`)).json().id);
    }
    const texts = (body: { items: Array<{ text: string }> }) => body.items.map((i) => i.text);

    const latest = (await timeline(group.groupId, group.owner.cookie, "?limit=2")).json();
    expect(texts(latest)).toEqual(["第4条", "第5条"]);
    expect(latest.hasMore).toBe(true);

    const older = (await timeline(group.groupId, group.owner.cookie, `?limit=2&before=${ids[3]}`)).json();
    expect(texts(older)).toEqual(["第2条", "第3条"]);
    expect(older.hasMore).toBe(true);

    const oldest = (await timeline(group.groupId, group.owner.cookie, `?limit=2&before=${ids[1]}`)).json();
    expect(texts(oldest)).toEqual(["第1条"]);
    expect(oldest.hasMore).toBe(false);

    const newer = (await timeline(group.groupId, group.owner.cookie, `?limit=2&after=${ids[1]}`)).json();
    expect(texts(newer)).toEqual(["第3条", "第4条"]);
    expect(newer.hasMore).toBe(true);

    const none = (await timeline(group.groupId, group.owner.cookie, `?after=${ids[4]}`)).json();
    expect(none).toEqual({ items: [], hasMore: false });
  });

  it("before 和 after 不能同时带，limit 有上限，别的群的消息不能当游标", async () => {
    const id = (await sendText(t, group.groupId, group.owner.cookie, "一")).json().id;
    expect((await timeline(group.groupId, group.owner.cookie, `?before=${id}&after=${id}`)).statusCode).toBe(400);
    expect((await timeline(group.groupId, group.owner.cookie, "?limit=101")).statusCode).toBe(400);
    expect((await timeline(group.groupId, group.owner.cookie, "?limit=0")).statusCode).toBe(400);

    const other = await seedGroup(t, "404 宿舍", "小鹿");
    expect((await timeline(other.groupId, other.owner.cookie, `?before=${id}`)).statusCode).toBe(400);
  });
});
