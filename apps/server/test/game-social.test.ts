import {
  CHAT_API_PATHS,
  GAME_API_PATHS,
  type GameSnapshot,
  PRIVACY_API_PATHS,
  type TimelineItem,
} from "@friends-eye/shared";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { GameJudge } from "../src/domain/game-judge.js";
import { exportReports } from "../src/domain/reports.js";
import { buildTestApp, join, type Member, seedGroup, type TestApp } from "./helpers.js";

/*
 * 群活动「这关怎么过？」答案上的互动（FEY-C-105）：表情回应、本局笑点、引用到群聊、举报和隐藏。
 */

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** 测试用裁判：答案里有“脱身”就脱身，否则被困。 */
const keywordJudge: GameJudge = {
  async judge({ answer }) {
    return answer.includes("脱身")
      ? { verdict: "escaped", reasonCode: "RULE_SATISFIED", ending: `脱身：${answer}`.slice(0, 60) }
      : { verdict: "stuck", reasonCode: "NO_CAUSAL_PATH", ending: "门没开。" };
  },
};

interface World {
  t: TestApp;
  groupId: string;
  host: Member;
  members: Member[];
}

/** 小乔建群并发起；阿森、阿禾参赛；阿南只围观。 */
async function world(): Promise<World> {
  t = buildTestApp({}, ":memory:", {}, {}, undefined, { judge: keywordJudge });
  const { groupId, owner } = await seedGroup(t, "深夜食堂", "小乔");
  const members: Member[] = [];
  for (const nickname of ["阿森", "阿禾", "阿南"]) members.push(await join(t, groupId, owner.cookie, nickname));
  return { t, groupId, host: owner, members };
}

const who = (w: World, index: number) => w.members[index] as Member;

const count = (w: World, query: ReturnType<typeof sql>) => w.t.database.db.get<{ n: number }>(query)?.n ?? 0;

function request(w: World, method: "GET" | "POST", url: string, by: Member, payload?: Record<string, unknown>) {
  return w.t.app.inject({ method, url, headers: { cookie: by.cookie }, ...(payload ? { payload } : {}) });
}

async function snapshotOf(w: World, gameId: string, by: Member): Promise<GameSnapshot> {
  const response = await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), by);
  expect(response.statusCode).toBe(200);
  return response.json();
}

let requestSeq = 0;
async function answer(w: World, gameId: string, by: Member, text: string) {
  const snap = await snapshotOf(w, gameId, by);
  const round = snap.game?.rounds.at(-1);
  const response = await request(w, "POST", GAME_API_PATHS.answers(w.groupId, gameId), by, {
    roundId: round?.id,
    requestId: `req-${++requestSeq}`,
    text,
  });
  expect(response.statusCode).toBe(201);
}

/** 拨到揭晓阶段的截止时间，进下一轮或结算。 */
async function passReveal(w: World, gameId: string) {
  const snap = await snapshotOf(w, gameId, w.host);
  w.t.clock.now = new Date(snap.game?.deadlineAt ?? 0);
  w.t.games.tick();
  await w.t.games.idle();
}

/** 开一局，小乔、阿森、阿禾参赛，第 1 轮都交卷并揭晓。返回对局和第 1 轮各人的答案编号。 */
async function revealedRound(w: World, texts: [string, string, string] = ["脱身甲", "被困乙", "脱身丙"]) {
  const created = await request(w, "POST", GAME_API_PATHS.groupGame(w.groupId), w.host);
  const gameId = (created.json() as GameSnapshot).game?.id ?? "";
  for (const index of [0, 1]) await request(w, "POST", GAME_API_PATHS.join(w.groupId, gameId), who(w, index));
  await request(w, "POST", GAME_API_PATHS.start(w.groupId, gameId), w.host);
  await answer(w, gameId, w.host, texts[0]);
  await answer(w, gameId, who(w, 0), texts[1]);
  await answer(w, gameId, who(w, 1), texts[2]);
  await w.t.games.idle();
  const snap = await snapshotOf(w, gameId, w.host);
  const round = snap.game?.rounds[0];
  expect(round?.status).toBe("revealed");
  const idOf = (nickname: string) => round?.answers?.find((a) => a.user?.nickname === nickname)?.id ?? "";
  return { gameId, roundId: round?.id ?? "", qiao: idOf("小乔"), sen: idOf("阿森"), he: idOf("阿禾") };
}

function react(w: World, gameId: string, answerId: string, by: Member, emoji: string, active = true) {
  return request(w, "POST", GAME_API_PATHS.answerReactions(w.groupId, gameId, answerId), by, { emoji, active });
}

const answerIn = (snap: GameSnapshot, answerId: string) =>
  snap.game?.rounds.flatMap((r) => r.answers ?? []).find((a) => a.id === answerId);

const counts = (snap: GameSnapshot, answerId: string) =>
  Object.fromEntries((answerIn(snap, answerId)?.reactions ?? []).map((r) => [r.emoji, r.count]));

describe("答案上的表情回应", () => {
  it("用例 09：同一人点三种表情再撤回其中一个，各自计数，笑点只算一人，积分不变", async () => {
    const w = await world();
    const { gameId, sen } = await revealedRound(w);
    const before = await snapshotOf(w, gameId, w.host);
    const scoresBefore = before.game?.seats.map((s) => s.score);
    const nan = who(w, 2);
    for (const emoji of ["😂", "👏", "🤯"]) expect((await react(w, gameId, sen, nan, emoji)).statusCode).toBe(200);
    const undo = await react(w, gameId, sen, nan, "👏", false);
    expect(undo.statusCode).toBe(200);
    const mine: GameSnapshot = undo.json();
    expect(counts(mine, sen)).toEqual({ "😂": 1, "👏": 0, "🤯": 1, "❤️": 0 });
    expect(answerIn(mine, sen)?.reactions.map((r) => [r.emoji, r.mine])).toEqual([
      ["😂", true],
      ["👏", false],
      ["🤯", true],
      ["❤️", false],
    ]);
    // 别人看到的计数一样，只是不是自己点的。
    const others = await snapshotOf(w, gameId, w.host);
    expect(counts(others, sen)).toEqual({ "😂": 1, "👏": 0, "🤯": 1, "❤️": 0 });
    expect(answerIn(others, sen)?.reactions.every((r) => !r.mine)).toBe(true);
    // 重发同一个状态不多算。
    await react(w, gameId, sen, nan, "😂");
    expect(counts(await snapshotOf(w, gameId, w.host), sen)["😂"]).toBe(1);
    expect(others.game?.seats.map((s) => s.score)).toEqual(scoresBefore);
    // 打完三轮：笑点是阿森这份，只算阿南一人；分数不受回应影响。
    for (let round = 2; round <= 3; round++) {
      await passReveal(w, gameId);
      await answer(w, gameId, w.host, "脱身");
      await answer(w, gameId, who(w, 0), "被困");
      await answer(w, gameId, who(w, 1), "被困");
      await w.t.games.idle();
    }
    await passReveal(w, gameId);
    const report = (await snapshotOf(w, gameId, nan)).game?.report;
    expect(report?.highlight).toMatchObject({ answerId: sen, roundNo: 1, reactors: 1, text: "被困乙" });
    expect(report?.highlight?.user.nickname).toBe("阿森");
    expect(report?.standings.map((s) => [s.user.nickname, s.score])).toEqual([
      ["小乔", 3],
      ["阿禾", 1],
      ["阿森", 0],
    ]);
  });

  it("每次改动对局版本号加一；揭晓前、跳过的、别的群、不认识的表情都不行", async () => {
    const w = await world();
    const { gameId, sen, qiao } = await revealedRound(w);
    const revision = (await snapshotOf(w, gameId, w.host)).game?.revision ?? 0;
    const added: GameSnapshot = (await react(w, gameId, sen, w.host, "❤️")).json();
    expect(added.game?.revision).toBe(revision + 1);
    // 没变化时不加。
    const same: GameSnapshot = (await react(w, gameId, sen, w.host, "❤️")).json();
    expect(same.game?.revision).toBe(revision + 1);
    // 作者自己也可以贴。
    expect((await react(w, gameId, qiao, w.host, "😂")).statusCode).toBe(200);
    expect((await react(w, gameId, sen, w.host, "🎉")).statusCode).toBe(400);
    expect((await react(w, gameId, "nope", w.host, "😂")).statusCode).toBe(404);
    // 第 2 轮作答中：还没揭晓的答案拿不到编号，库里的编号也回应不了。
    await passReveal(w, gameId);
    await answer(w, gameId, w.host, "第二轮的脱身");
    const sealed = w.t.database.db.get<{ id: string }>(
      sql`select id from game_answers where text = '第二轮的脱身'`,
    )?.id;
    expect((await react(w, gameId, sealed ?? "", who(w, 2), "😂")).statusCode).toBe(404);
    // 不是群成员 403。
    const outsider = await seedGroup(w.t, "别的群", "路人");
    expect((await react(w, gameId, sen, outsider.owner, "😂")).statusCode).toBe(403);
  });

  it("笑点排除作者本人；结算后再回应不重排", async () => {
    const w = await world();
    const { gameId, qiao, he } = await revealedRound(w);
    // 小乔给自己贴满四个，不算；阿南给阿禾贴一个。
    for (const emoji of ["😂", "👏", "🤯", "❤️"]) await react(w, gameId, qiao, w.host, emoji);
    await react(w, gameId, he, who(w, 2), "😂");
    for (let round = 2; round <= 3; round++) {
      await passReveal(w, gameId);
      await answer(w, gameId, w.host, "被困");
      await answer(w, gameId, who(w, 0), "被困");
      await answer(w, gameId, who(w, 1), "被困");
      await w.t.games.idle();
    }
    await passReveal(w, gameId);
    const settled = await snapshotOf(w, gameId, w.host);
    expect(settled.game?.phase).toBe("settled");
    expect(settled.game?.report?.highlight?.answerId).toBe(he);
    // 结算后仍可回应，但战报的笑点不变。
    for (const index of [0, 2]) await react(w, gameId, qiao, who(w, index), "😂");
    const later = await snapshotOf(w, gameId, w.host);
    expect(counts(later, qiao)["😂"]).toBe(3);
    expect(later.game?.report?.highlight).toMatchObject({ answerId: he, reactors: 1 });
  });

  it("一局都没有回应时没有笑点", async () => {
    const quiet = await world();
    const second = await revealedRound(quiet);
    for (let round = 2; round <= 3; round++) {
      await passReveal(quiet, second.gameId);
      await answer(quiet, second.gameId, quiet.host, "被困");
      await answer(quiet, second.gameId, who(quiet, 0), "被困");
      await answer(quiet, second.gameId, who(quiet, 1), "被困");
      await quiet.t.games.idle();
    }
    await passReveal(quiet, second.gameId);
    expect((await snapshotOf(quiet, second.gameId, quiet.host)).game?.report?.highlight).toBeNull();
  });
});

async function quote(w: World, by: Member, ref: { gameId: string; answerId: string }, text: string, clientId?: string) {
  return request(w, "POST", CHAT_API_PATHS.groupMessages(w.groupId), by, {
    text,
    gameQuote: ref,
    ...(clientId ? { clientId } : {}),
  });
}

async function timeline(w: World, by: Member): Promise<TimelineItem[]> {
  const response = await request(w, "GET", CHAT_API_PATHS.groupMessages(w.groupId), by);
  expect(response.statusCode).toBe(200);
  return response.json().items;
}

describe("引用到群聊", () => {
  it("发出后群里能看到题名、被引用的答案、结局和补的一句话，带着回到那一轮的编号", async () => {
    const w = await world();
    const { gameId, roundId, sen } = await revealedRound(w);
    const nan = who(w, 2);
    const sent = await quote(w, nan, { gameId, answerId: sen }, "明天打卡机也这么问你", "q-1");
    expect(sent.statusCode).toBe(201);
    const items = await timeline(w, who(w, 1));
    const item = items.find((i) => i.kind === "text" && i.text === "明天打卡机也这么问你");
    expect(item?.kind === "text" ? item.gameQuote : null).toEqual({
      gameId,
      roundId,
      roundNo: 1,
      answerId: sen,
      title: expect.any(String),
      hidden: false,
      expired: false,
      author: { id: who(w, 0).userId, nickname: "阿森" },
      text: "被困乙",
      verdict: "stuck",
      ending: "门没开。",
    });
    // 重发同一个 clientId 不再发一条。
    expect((await quote(w, nan, { gameId, answerId: sen }, "明天打卡机也这么问你", "q-1")).statusCode).toBe(200);
    expect(count(w, sql`select count(*) as n from messages where game_answer_id is not null`)).toBe(1);
    // 消息里只存答案编号，不存副本。
    expect(count(w, sql`select count(*) as n from messages where text like '%被困乙%'`)).toBe(0);
    // 普通消息没有引用。
    const plain = items.find((i) => i.kind === "text" && i.text !== "明天打卡机也这么问你");
    expect(plain === undefined || !("gameQuote" in plain)).toBe(true);
  });

  it("没揭晓、跳过的、别的群的答案都引用不了，消息也不发", async () => {
    const w = await world();
    const { gameId, sen } = await revealedRound(w);
    await passReveal(w, gameId);
    await answer(w, gameId, w.host, "第二轮的脱身");
    const sealed =
      w.t.database.db.get<{ id: string }>(sql`select id from game_answers where text = '第二轮的脱身'`)?.id ?? "";
    expect((await quote(w, who(w, 2), { gameId, answerId: sealed }, "偷看")).statusCode).toBe(404);
    expect((await quote(w, who(w, 2), { gameId: "other", answerId: sen }, "错局")).statusCode).toBe(404);
    expect(count(w, sql`select count(*) as n from messages where kind = 'text' and notice is null`)).toBe(0);
  });
});

describe("举报和隐藏", () => {
  it("用例 10：隐藏后面板、旧引用、战报都拿不到正文；离群的账号读不到；分数不变", async () => {
    const w = await world();
    const { gameId, sen, he } = await revealedRound(w);
    const nan = who(w, 2);
    await react(w, gameId, sen, nan, "😂");
    await react(w, gameId, sen, w.host, "👏");
    expect((await quote(w, nan, { gameId, answerId: sen }, "笑死")).statusCode).toBe(201);
    const scores = (await snapshotOf(w, gameId, w.host)).game?.seats.map((s) => s.score);
    // 只有群创建者能隐藏。
    expect((await request(w, "POST", GAME_API_PATHS.answerHide(w.groupId, gameId, sen), nan)).statusCode).toBe(403);
    expect((await snapshotOf(w, gameId, nan)).me?.moderator).toBe(false);
    expect((await snapshotOf(w, gameId, w.host)).me?.moderator).toBe(true);
    const hidden = await request(w, "POST", GAME_API_PATHS.answerHide(w.groupId, gameId, sen), w.host);
    expect(hidden.statusCode).toBe(200);
    // 再点一次不算错。
    expect((await request(w, "POST", GAME_API_PATHS.answerHide(w.groupId, gameId, sen), w.host)).statusCode).toBe(200);

    for (const viewer of [w.host, ...w.members]) {
      const snap = await snapshotOf(w, gameId, viewer);
      const shown = answerIn(snap, sen);
      expect(shown).toMatchObject({ hidden: true, text: null, ending: null, script: null, reactions: [] });
      expect(JSON.stringify(snap)).not.toContain("被困乙");
      expect(snap.game?.seats.map((s) => s.score)).toEqual(scores);
    }
    // 旧引用只剩占位。
    const items = await timeline(w, who(w, 1));
    const quoted = items.find((i) => i.kind === "text" && i.text === "笑死");
    expect(quoted?.kind === "text" ? quoted.gameQuote : null).toMatchObject({
      hidden: true,
      author: null,
      text: null,
      ending: null,
      verdict: null,
    });
    expect(JSON.stringify(items)).not.toContain("被困乙");
    // 隐藏后不能再回应、引用。
    expect((await react(w, gameId, sen, nan, "❤️")).statusCode).toBe(409);
    expect((await quote(w, nan, { gameId, answerId: sen }, "再引用")).statusCode).toBe(409);
    // 别的答案不受影响。
    expect(answerIn(await snapshotOf(w, gameId, nan), he)?.text).toBe("脱身丙");
    // 已离群的账号读不到对局、时间线，也就拿不到原文。
    expect((await request(w, "POST", PRIVACY_API_PATHS.leaveGroup(w.groupId), nan)).statusCode).toBe(204);
    expect((await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), nan)).statusCode).toBe(403);
    expect((await request(w, "GET", CHAT_API_PATHS.groupMessages(w.groupId), nan)).statusCode).toBe(403);
  });

  it("笑点被隐藏后战报不再给出笑点", async () => {
    const w = await world();
    const { gameId, sen } = await revealedRound(w);
    await react(w, gameId, sen, who(w, 2), "😂");
    for (let round = 2; round <= 3; round++) {
      await passReveal(w, gameId);
      await answer(w, gameId, w.host, "被困");
      await answer(w, gameId, who(w, 0), "被困");
      await answer(w, gameId, who(w, 1), "被困");
      await w.t.games.idle();
    }
    await passReveal(w, gameId);
    expect((await snapshotOf(w, gameId, w.host)).game?.report?.highlight?.answerId).toBe(sen);
    await request(w, "POST", GAME_API_PATHS.answerHide(w.groupId, gameId, sen), w.host);
    const report = (await snapshotOf(w, gameId, who(w, 2))).game?.report;
    expect(report?.highlight).toBeNull();
    expect(report?.outcome).toBe("champions");
  });

  it("举报答案或 AI 结局：同一人同一处只记一次；不能举报自己的答案；运营者导出里有原文", async () => {
    const w = await world();
    const { gameId, sen, qiao } = await revealedRound(w);
    const nan = who(w, 2);
    const report = (answerId: string, by: Member, part: string) =>
      request(w, "POST", GAME_API_PATHS.answerReports(w.groupId, gameId, answerId), by, { part });
    const first = await report(sen, nan, "answer");
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual({ reported: true });
    expect((await report(sen, nan, "answer")).statusCode).toBe(200);
    expect((await report(sen, nan, "ending")).statusCode).toBe(201);
    expect((await report(qiao, w.host, "answer")).statusCode).toBe(400);
    expect((await report(qiao, w.host, "ending")).statusCode).toBe(201);
    expect((await report(sen, nan, "other")).statusCode).toBe(400);
    const exported = exportReports(w.t.database.db).filter((r) => r.targetKind.startsWith("game_"));
    expect(
      exported.map((r) => [r.targetKind, r.reporter.nickname, r.reportedUser?.nickname ?? null, r.snapshot]),
    ).toEqual([
      ["game_answer", "阿南", "阿森", "被困乙"],
      ["game_ending", "阿南", null, "门没开。"],
      ["game_ending", "小乔", null, "脱身：脱身甲"],
    ]);
    expect(exported.every((r) => r.reason === null && r.targetId !== "")).toBe(true);
  });
});

/** 把第 1 轮已揭晓的这局再打两轮直到结算（回应不影响计分）。 */
async function settle(w: World, gameId: string) {
  for (let round = 2; round <= 3; round++) {
    await passReveal(w, gameId);
    await answer(w, gameId, w.host, "被困");
    await answer(w, gameId, who(w, 0), "被困");
    await answer(w, gameId, who(w, 1), "被困");
    await w.t.games.idle();
  }
  await passReveal(w, gameId);
}

const expiresAtOf = (w: World, gameId: string) =>
  w.t.database.db.get<{ n: number | null }>(sql`select expires_at as n from games where id = ${gameId}`)?.n ?? null;

const quoteIn = (items: TimelineItem[], text: string) => {
  const item = items.find((i) => i.kind === "text" && i.text === text);
  return item?.kind === "text" ? item.gameQuote : undefined;
};

describe("过期和被隐藏的答案统一不外露（FEY-C-111）", () => {
  it("对局过了回看期，群聊里的引用小卡只剩题名和占位，不给作者、原文和结局；回看期内照常", async () => {
    const w = await world();
    const { gameId, sen } = await revealedRound(w);
    expect((await quote(w, who(w, 2), { gameId, answerId: sen }, "笑死")).statusCode).toBe(201);
    await settle(w, gameId);
    const expiresAt = expiresAtOf(w, gameId);
    expect(expiresAt).not.toBeNull();

    // 回看期最后一刻：引用、快照都照常，分数不变。
    w.t.clock.now = new Date((expiresAt ?? 0) - 1);
    const inside = quoteIn(await timeline(w, who(w, 1)), "笑死");
    expect(inside).toMatchObject({
      hidden: false,
      expired: false,
      author: { id: who(w, 0).userId, nickname: "阿森" },
      text: "被困乙",
      verdict: "stuck",
      ending: "门没开。",
    });
    const snap = await snapshotOf(w, gameId, who(w, 1));
    expect(answerIn(snap, sen)).toMatchObject({ user: { nickname: "阿森" }, text: "被困乙", hidden: false });
    expect(snap.game?.report?.standings.map((s) => [s.user.nickname, s.score])).toEqual([
      ["小乔", 1],
      ["阿禾", 1],
      ["阿森", 0],
    ]);

    // 到了回看期：面板 404，引用小卡也只剩占位。
    w.t.clock.now = new Date(expiresAt ?? 0);
    expect((await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), who(w, 1))).statusCode).toBe(404);
    for (const viewer of [w.host, ...w.members]) {
      const items = await timeline(w, viewer);
      expect(quoteIn(items, "笑死")).toEqual({
        gameId,
        roundId: expect.any(String),
        roundNo: 1,
        answerId: sen,
        title: expect.any(String),
        hidden: false,
        expired: true,
        author: null,
        text: null,
        verdict: null,
        ending: null,
      });
      expect(JSON.stringify(items)).not.toContain("被困乙");
      expect(JSON.stringify(items)).not.toContain("门没开。");
    }
    // 过了回看期也不能再引用。
    expect((await quote(w, who(w, 2), { gameId, answerId: sen }, "再引用")).statusCode).toBe(404);
  });

  it("被隐藏的答案在快照里不带作者，排在本轮其余答案后面；引用小卡、战报也拿不到作者和正文；分数不变", async () => {
    const w = await world();
    const { gameId, sen, qiao, he } = await revealedRound(w);
    const nan = who(w, 2);
    await react(w, gameId, sen, nan, "😂");
    expect((await quote(w, nan, { gameId, answerId: sen }, "笑死")).statusCode).toBe(201);
    await settle(w, gameId);
    const before = (await snapshotOf(w, gameId, w.host)).game;
    expect(before?.report?.highlight?.answerId).toBe(sen);
    // 隐藏前按座位：小乔、阿森、阿禾。
    expect(before?.rounds[0]?.answers?.map((a) => a.id)).toEqual([qiao, sen, he]);

    expect((await request(w, "POST", GAME_API_PATHS.answerHide(w.groupId, gameId, sen), w.host)).statusCode).toBe(200);
    const senId = who(w, 0).userId;
    for (const viewer of [w.host, ...w.members]) {
      const game = (await snapshotOf(w, gameId, viewer)).game;
      const answers = game?.rounds[0]?.answers ?? [];
      // 没被隐藏的按座位在前，被隐藏的在后，不带作者。
      expect(answers.map((a) => a.id)).toEqual([qiao, he, sen]);
      const hidden = answerIn({ serverTime: "", game: game ?? null, me: null }, sen);
      expect(hidden).toMatchObject({ user: null, hidden: true, text: null, ending: null, script: null, reactions: [] });
      expect(JSON.stringify(hidden)).not.toContain(senId);
      expect(JSON.stringify(hidden)).not.toContain("阿森");
      // 战报：笑点不再给出，排名和分数照旧。
      expect(game?.report?.highlight).toBeNull();
      expect(game?.report?.standings).toEqual(before?.report?.standings);
      expect(game?.seats.map((s) => s.score)).toEqual(before?.seats.map((s) => s.score));
      expect(JSON.stringify(game)).not.toContain("被困乙");
      // 引用小卡：只剩题名和占位。
      const items = await timeline(w, viewer);
      expect(quoteIn(items, "笑死")).toMatchObject({ hidden: true, expired: false, author: null, text: null });
      expect(JSON.stringify(items)).not.toContain("被困乙");
    }
    // 别的答案照常带作者和正文。
    const after = (await snapshotOf(w, gameId, nan)).game;
    const firstRound = { serverTime: "", game: after ?? null, me: null };
    expect(answerIn(firstRound, he)).toMatchObject({ user: { nickname: "阿禾" }, text: "脱身丙", hidden: false });
    expect(answerIn(firstRound, qiao)).toMatchObject({ user: { nickname: "小乔" }, text: "脱身甲" });
  });
});
