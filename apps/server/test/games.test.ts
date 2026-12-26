import {
  CHAT_API_PATHS,
  GAME_API_PATHS,
  GAME_DEFAULTS,
  type GameSnapshot,
  PRIVACY_API_PATHS,
} from "@friends-eye/shared";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { GameJudge, JudgeRequest, JudgeResult } from "../src/domain/game-judge.js";
import { createPlaceholderJudge, PLACEHOLDER_ENDINGS } from "../src/domain/game-judge.js";
import { PLACEHOLDER_SCENARIOS } from "../src/domain/game-scenarios.js";
import type { GameServiceOptions } from "../src/domain/game-service.js";
import { rankStandings, settleGame } from "../src/domain/games.js";
import { buildTestApp, join, type Member, seedGroup, type TestApp } from "./helpers.js";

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

async function world(extra: string[] = ["阿森", "阿禾"], options: Omit<GameServiceOptions, "db" | "now"> = {}) {
  t = buildTestApp({}, ":memory:", {}, {}, undefined, { judge: keywordJudge, ...options });
  const { groupId, owner } = await seedGroup(t, "深夜食堂", "小乔");
  const members: Member[] = [];
  for (const nickname of extra) members.push(await join(t, groupId, owner.cookie, nickname));
  return { t, groupId, host: owner, members } satisfies World;
}

function request(w: World, method: "GET" | "POST", url: string, who: Member, payload?: Record<string, unknown>) {
  return w.t.app.inject({ method, url, headers: { cookie: who.cookie }, ...(payload ? { payload } : {}) });
}

async function snapshotOf(w: World, gameId: string, who: Member): Promise<GameSnapshot> {
  const response = await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), who);
  expect(response.statusCode).toBe(200);
  return response.json();
}

async function create(w: World, who: Member = w.host): Promise<string> {
  const response = await request(w, "POST", GAME_API_PATHS.groupGame(w.groupId), who);
  expect([200, 201]).toContain(response.statusCode);
  return (response.json() as GameSnapshot).game?.id ?? "";
}

async function act(w: World, action: "join" | "leave" | "start" | "cancel" | "abort", gameId: string, who: Member) {
  return request(w, "POST", GAME_API_PATHS[action](w.groupId, gameId), who);
}

let requestSeq = 0;
async function answer(
  w: World,
  gameId: string,
  who: Member,
  body: { text?: string; skip?: boolean; requestId?: string },
) {
  const snap = await snapshotOf(w, gameId, who);
  const round = snap.game?.rounds.at(-1);
  return request(w, "POST", GAME_API_PATHS.answers(w.groupId, gameId), who, {
    roundId: round?.id,
    requestId: body.requestId ?? `req-${++requestSeq}`,
    ...(body.text !== undefined ? { text: body.text } : {}),
    ...(body.skip ? { skip: true } : {}),
  });
}

/** 拨时间再跑一次定时任务，等判定写完。 */
async function pass(w: World, seconds: number) {
  w.t.clock.now = new Date(w.t.clock.now.getTime() + seconds * 1000);
  w.t.games.tick();
  await w.t.games.idle();
}

/** 揭晓阶段到点的时间（演绎加总览，时长按上场人数算）。 */
async function revealDeadline(w: World, gameId: string): Promise<Date> {
  const snap = await snapshotOf(w, gameId, w.host);
  expect(snap.game?.phase).toBe("revealing");
  return new Date(snap.game?.deadlineAt ?? 0);
}

/** 拨到揭晓阶段的截止时间，进下一轮或结算。 */
async function passReveal(w: World, gameId: string) {
  w.t.clock.now = await revealDeadline(w, gameId);
  w.t.games.tick();
  await w.t.games.idle();
}

async function startedGame(w: World): Promise<string> {
  const gameId = await create(w);
  for (const m of w.members) expect((await act(w, "join", gameId, m)).statusCode).toBe(200);
  expect((await act(w, "start", gameId, w.host)).statusCode).toBe(200);
  return gameId;
}

const count = (w: World, query: ReturnType<typeof sql>) => w.t.database.db.get<{ n: number }>(query)?.n ?? 0;

describe("发起和报名", () => {
  it("发起人自动报名，群里已有进行中的对局时再发起返回同一局，不再发邀请", async () => {
    const w = await world();
    const first = await request(w, "POST", GAME_API_PATHS.groupGame(w.groupId), w.host);
    expect(first.statusCode).toBe(201);
    const snap: GameSnapshot = first.json();
    expect(snap.game?.phase).toBe("recruiting");
    expect(snap.game?.seats.map((s) => s.user.nickname)).toEqual(["小乔"]);
    expect(snap.me?.role).toBe("host");
    expect(snap.game?.deadlineAt).toBe(new Date(w.t.clock.now.getTime() + 120_000).toISOString());

    const again = await request(w, "POST", GAME_API_PATHS.groupGame(w.groupId), w.members[0] as Member);
    expect(again.statusCode).toBe(200);
    expect((again.json() as GameSnapshot).game?.id).toBe(snap.game?.id);
    expect(count(w, sql`select count(*) as n from messages where notice = 'game_invite'`)).toBe(1);

    const current = await request(w, "GET", GAME_API_PATHS.groupGame(w.groupId), w.members[1] as Member);
    expect((current.json() as GameSnapshot).game?.id).toBe(snap.game?.id);
    expect((current.json() as GameSnapshot).me?.role).toBe("spectator");
  });

  it("邀请卡在时间线上是一条群活动消息，只带对局编号（FEY-C-101）", async () => {
    const w = await world();
    const gameId = await create(w);
    const timeline = await request(w, "GET", CHAT_API_PATHS.groupMessages(w.groupId), w.members[0] as Member);
    const items = timeline.json().items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "game", notice: "game_invite", gameId, author: { nickname: "小乔" } });
    expect(Object.keys(items[0]).sort()).toEqual(["author", "createdAt", "gameId", "groupId", "id", "kind", "notice"]);
  });

  it("不是群成员读不到也发起不了", async () => {
    const w = await world();
    const gameId = await create(w);
    const other = await seedGroup(w.t, "别的群", "路人");
    const outsider = other.owner;
    expect((await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), outsider)).statusCode).toBe(403);
    expect((await request(w, "POST", GAME_API_PATHS.groupGame(w.groupId), outsider)).statusCode).toBe(403);
    expect((await act(w, "join", gameId, outsider)).statusCode).toBe(403);
    // 换个群的地址读这一局也不行。
    expect((await request(w, "GET", GAME_API_PATHS.game(other.groupId, gameId), outsider)).statusCode).toBe(404);
  });

  it("用例 03：只有 1 人报名到期就过期；2 人报名到期自动开局", async () => {
    const w = await world();
    const lonely = await create(w);
    await pass(w, GAME_DEFAULTS.recruitSeconds);
    expect((await snapshotOf(w, lonely, w.host)).game?.phase).toBe("expired");

    // 过期释放了名额，可以再发起一局。
    const second = await create(w);
    expect(second).not.toBe(lonely);
    await act(w, "join", second, w.members[0] as Member);
    await pass(w, GAME_DEFAULTS.recruitSeconds - 1);
    expect((await snapshotOf(w, second, w.host)).game?.phase).toBe("recruiting");
    await pass(w, 1);
    const started = (await snapshotOf(w, second, w.host)).game;
    expect(started?.phase).toBe("answering");
    expect(started?.roundNo).toBe(1);
    expect(started?.rounds).toHaveLength(1);
  });

  it("到期不靠定时任务：下一次读快照时也会推进", async () => {
    const w = await world();
    const gameId = await create(w);
    w.t.clock.now = new Date(w.t.clock.now.getTime() + GAME_DEFAULTS.recruitSeconds * 1000);
    expect((await snapshotOf(w, gameId, w.host)).game?.phase).toBe("expired");
  });

  it("只有发起人能开始和取消，人不够不能开始", async () => {
    const w = await world();
    const gameId = await create(w);
    expect((await act(w, "start", gameId, w.host)).json().error).toBe("game_not_enough_players");
    await act(w, "join", gameId, w.members[0] as Member);
    expect((await act(w, "start", gameId, w.members[0] as Member)).json().error).toBe("game_not_host");
    expect((await act(w, "cancel", gameId, w.members[0] as Member)).json().error).toBe("game_not_host");
    expect((await act(w, "cancel", gameId, w.host)).statusCode).toBe(200);
    expect((await snapshotOf(w, gameId, w.host)).game?.phase).toBe("cancelled");
    expect((await act(w, "join", gameId, w.members[1] as Member)).json().error).toBe("game_phase");
  });

  it("发起人退出报名就按报名顺序移交，没人了就取消", async () => {
    const w = await world();
    const gameId = await create(w);
    await act(w, "join", gameId, w.members[0] as Member);
    await act(w, "join", gameId, w.members[1] as Member);
    await act(w, "leave", gameId, w.host);
    let snap = await snapshotOf(w, gameId, w.members[0] as Member);
    expect(snap.game?.host.nickname).toBe("阿森");
    expect(snap.me?.role).toBe("host");
    await act(w, "leave", gameId, w.members[0] as Member);
    await act(w, "leave", gameId, w.members[1] as Member);
    snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.phase).toBe("cancelled");
  });

  it("满 8 人后再报名返回人满，可以继续看", async () => {
    const w = await world(Array.from({ length: 8 }, (_, i) => `群友${i + 1}`));
    const gameId = await create(w);
    for (const m of w.members.slice(0, 7)) expect((await act(w, "join", gameId, m)).statusCode).toBe(200);
    const full = await act(w, "join", gameId, w.members[7] as Member);
    expect(full.statusCode).toBe(409);
    expect(full.json().error).toBe("game_full");
    expect((await snapshotOf(w, gameId, w.members[7] as Member)).me?.role).toBe("spectator");
  });
});

describe("作答和揭晓", () => {
  it("用例 04：揭晓前任何人通过任何接口都拿不到别人的答案和判定", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // 判定卡住，好看判定中的快照。
    const slowJudge: GameJudge = {
      async judge(req: JudgeRequest): Promise<JudgeResult> {
        await gate;
        return keywordJudge.judge(req);
      },
    };
    const w = await world(["阿森", "阿禾", "阿南"], { judge: slowJudge });
    const spectator = w.members[2] as Member;
    const gameId = await create(w);
    await act(w, "join", gameId, w.members[0] as Member);
    await act(w, "join", gameId, w.members[1] as Member);
    await act(w, "start", gameId, w.host);

    const secret = "我把自己贴成失物然后脱身秘密甲";
    const mine = await answer(w, gameId, w.host, { text: secret });
    expect(mine.statusCode).toBe(201);
    expect(mine.json().receipt.text).toBe(secret);

    const viewers = [w.members[0] as Member, spectator];
    const leaks = async () => {
      const bodies: string[] = [];
      for (const who of viewers) {
        for (const url of [
          GAME_API_PATHS.game(w.groupId, gameId),
          GAME_API_PATHS.groupGame(w.groupId),
          CHAT_API_PATHS.groupMessages(w.groupId),
          "/api/notifications",
        ]) {
          bodies.push((await request(w, "GET", url, who)).body);
        }
      }
      return bodies.filter((b) => b.includes(secret) || b.includes("脱身：") || b.includes('"escaped"'));
    };

    expect(await leaks()).toEqual([]);
    const progress = await snapshotOf(w, gameId, spectator);
    expect(progress.game?.rounds[0]?.answeredCount).toBe(1);
    expect(progress.game?.rounds[0]?.answers).toBeNull();
    expect(progress.game?.seats.find((s) => s.user.nickname === "小乔")?.answered).toBe(true);
    expect(progress.me?.currentAnswer).toBeNull();

    await answer(w, gameId, w.members[0] as Member, { text: "我宣布自己下班了" });
    await answer(w, gameId, w.members[1] as Member, { skip: true });
    expect((await snapshotOf(w, gameId, spectator)).game?.phase).toBe("judging");
    expect(await leaks()).toEqual([]);
    // 判定中本人仍只看到自己的回执，没有判定。
    const own = await snapshotOf(w, gameId, w.host);
    expect(own.me?.currentAnswer?.text).toBe(secret);
    expect(JSON.stringify(own)).not.toContain("脱身：");

    release();
    await w.t.games.idle();
    const revealed = await snapshotOf(w, gameId, spectator);
    expect(revealed.game?.phase).toBe("revealing");
    const answers = revealed.game?.rounds[0]?.answers ?? [];
    expect(answers.map((a) => [a.user?.nickname, a.status, a.verdict, a.score])).toEqual([
      ["小乔", "submitted", "escaped", 1],
      ["阿森", "submitted", "stuck", 0],
      ["阿禾", "skipped", null, 0],
    ]);
    expect(answers[0]?.text).toBe(secret);

    // 事件里没有答案原文，也没有用户编号。
    const events = w.t.database.db.all<Record<string, unknown>>(sql`select * from game_events`);
    expect(events.length).toBeGreaterThan(0);
    const dump = JSON.stringify(events);
    expect(dump).not.toContain(secret);
    for (const m of [w.host, ...w.members]) expect(dump).not.toContain(m.userId);
  });

  it("用例 05：同一账号重复交卷只认第一份，重发原请求取回原回执，截止后也一样", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    const first = await answer(w, gameId, w.host, { text: "先交的脱身办法", requestId: "device-a-1" });
    expect(first.statusCode).toBe(201);

    // 另一台设备换了请求编号再交：不覆盖。
    const second = await answer(w, gameId, w.host, { text: "后交的办法", requestId: "device-b-1" });
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe("game_already_answered");

    // 原请求重发：200，回执和第一次一样。
    const replay = await answer(w, gameId, w.host, { text: "先交的脱身办法", requestId: "device-a-1" });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().receipt).toEqual(first.json().receipt);

    // 截止后：新请求被拒，原请求仍取回原回执。
    await pass(w, GAME_DEFAULTS.answerSeconds);
    const late = await answer(w, gameId, w.members[0] as Member, { text: "迟到的脱身" });
    expect(late.json().error).toBe("game_round_closed");
    const lateReplay = await answer(w, gameId, w.host, { text: "先交的脱身办法", requestId: "device-a-1" });
    expect(lateReplay.statusCode).toBe(200);
    expect(lateReplay.json().receipt).toEqual(first.json().receipt);

    const snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.phase).toBe("revealing");
    expect(snap.game?.rounds[0]?.answers?.map((a) => [a.user?.nickname, a.text, a.score])).toEqual([
      ["小乔", "先交的脱身办法", 1],
    ]);
    expect(snap.game?.seats.find((s) => s.user.nickname === "小乔")?.score).toBe(1);
    expect(count(w, sql`select count(*) as n from game_answers`)).toBe(1);
  });

  it("答案去首尾空白，空的、超过 80 字的、换行的不收；交卷和跳过二选一", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    expect((await answer(w, gameId, w.host, { text: "   " })).statusCode).toBe(400);
    expect((await answer(w, gameId, w.host, { text: "字".repeat(81) })).statusCode).toBe(400);
    expect((await answer(w, gameId, w.host, { text: "两\n行" })).statusCode).toBe(400);
    expect((await answer(w, gameId, w.host, { text: "办法", skip: true })).statusCode).toBe(400);
    const ok = await answer(w, gameId, w.host, { text: `  ${"字".repeat(80)}  ` });
    expect(ok.json().receipt.text).toBe("字".repeat(80));
  });

  it("旁观者不能交卷", async () => {
    const w = await world(["阿森", "阿南"]);
    const gameId = await create(w);
    await act(w, "join", gameId, w.members[0] as Member);
    await act(w, "start", gameId, w.host);
    const response = await answer(w, gameId, w.members[1] as Member, { text: "我也想玩" });
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toBe("game_not_player");
  });

  it("全员提前交卷立即判定；发起人离线后服务端照样推进三轮直到结算", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    await answer(w, gameId, w.host, { text: "脱身一" });
    await answer(w, gameId, w.members[0] as Member, { text: "被困一" });
    await w.t.games.idle();
    expect((await snapshotOf(w, gameId, w.host)).game?.phase).toBe("revealing");
    // 之后发起人不再操作，只有阿森在交；没交的到点按没交算。
    await passReveal(w, gameId);
    let snap = await snapshotOf(w, gameId, w.members[0] as Member);
    expect([snap.game?.phase, snap.game?.roundNo]).toEqual(["answering", 2]);
    await answer(w, gameId, w.members[0] as Member, { text: "脱身二" });
    await pass(w, GAME_DEFAULTS.answerSeconds);
    await passReveal(w, gameId);
    await answer(w, gameId, w.members[0] as Member, { text: "脱身三" });
    await pass(w, GAME_DEFAULTS.answerSeconds);
    await passReveal(w, gameId);
    snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.phase).toBe("settled");
    expect(snap.game?.rounds.map((r) => r.scenario.id)).toHaveLength(3);
    expect(new Set(snap.game?.rounds.map((r) => r.scenario.id)).size).toBe(3);
    expect(snap.game?.report?.outcome).toBe("champions");
    expect(snap.game?.report?.champions.map((c) => c.nickname)).toEqual(["阿森"]);
    expect(snap.game?.report?.standings.map((s) => [s.user.nickname, s.score])).toEqual([
      ["阿森", 2],
      ["小乔", 1],
    ]);
  });

  it("本轮没人交出有效答案：跳过判定、不计分；连续两轮这样就提前结束，没有有效成绩", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    await answer(w, gameId, w.host, { skip: true });
    await answer(w, gameId, w.members[0] as Member, { skip: true });
    let snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.rounds[0]?.status).toBe("void");
    expect(snap.game?.rounds[0]?.voidReason).toBe("no_answers");
    await pass(w, GAME_DEFAULTS.revealSeconds);
    await pass(w, GAME_DEFAULTS.answerSeconds);
    await pass(w, GAME_DEFAULTS.revealSeconds);
    snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.phase).toBe("settled");
    expect(snap.game?.rounds).toHaveLength(2);
    expect(snap.game?.report?.outcome).toBe("no_result");
    expect(snap.game?.report?.champions).toEqual([]);
  });

  it("判定出错或结果不合格：重试一次仍不行就整轮作废，谁都不加分", async () => {
    let calls = 0;
    const badJudge: GameJudge = {
      async judge() {
        calls++;
        return { verdict: "escaped", reasonCode: "NO_CAUSAL_PATH", ending: "组合不合法" } as unknown as JudgeResult;
      },
    };
    const w = await world(["阿森"], { judge: badJudge });
    const gameId = await startedGame(w);
    await answer(w, gameId, w.host, { text: "脱身" });
    await answer(w, gameId, w.members[0] as Member, { text: "脱身" });
    await w.t.games.idle();
    const snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.rounds[0]?.status).toBe("void");
    expect(snap.game?.rounds[0]?.voidReason).toBe("judge_offline");
    expect(snap.game?.rounds[0]?.answers).toBeNull();
    expect(snap.game?.seats.map((s) => s.score)).toEqual([0, 0]);
    // 两份答案一样，只判一份：一次加一次重试。
    expect(calls).toBe(2);
  });

  it("判定超时整轮作废，之后才到的结果改不了成绩", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hangingJudge: GameJudge = {
      async judge(req) {
        await gate;
        return keywordJudge.judge(req);
      },
    };
    const w = await world(["阿森"], { judge: hangingJudge });
    const gameId = await startedGame(w);
    await answer(w, gameId, w.host, { text: "脱身" });
    await answer(w, gameId, w.members[0] as Member, { text: "脱身" });
    w.t.clock.now = new Date(w.t.clock.now.getTime() + GAME_DEFAULTS.judgeSeconds * 1000);
    w.t.games.tick();
    let snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.rounds[0]?.voidReason).toBe("judge_offline");
    release();
    await w.t.games.idle();
    snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.rounds[0]?.status).toBe("void");
    expect(snap.game?.seats.map((s) => s.score)).toEqual([0, 0]);
    expect(count(w, sql`select count(*) as n from game_answers where verdict is not null`)).toBe(0);
  });

  it("占位裁判：结局是固定文字，随机脱身或被困", async () => {
    const results = await Promise.all(
      [0.1, 0.9].map((value) =>
        createPlaceholderJudge(() => value).judge({
          scenario: PLACEHOLDER_SCENARIOS[0] as (typeof PLACEHOLDER_SCENARIOS)[number],
          answer: "随便",
          signal: new AbortController().signal,
        }),
      ),
    );
    expect(results.map((r) => [r.verdict, r.ending])).toEqual([
      ["escaped", PLACEHOLDER_ENDINGS.escaped],
      ["stuck", PLACEHOLDER_ENDINGS.stuck],
    ]);
  });
});

describe("退出和离群", () => {
  it("开局后退出：本轮没交的按跳过，之后只旁观，保留分数，不参与冠军评选；人不够两人就提前结束", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    await answer(w, gameId, w.host, { text: "脱身" });
    await answer(w, gameId, w.members[0] as Member, { text: "脱身" });
    await w.t.games.idle();
    await passReveal(w, gameId);
    expect((await act(w, "leave", gameId, w.members[0] as Member)).statusCode).toBe(200);
    let snap = await snapshotOf(w, gameId, w.members[0] as Member);
    expect(snap.me?.role).toBe("spectator");
    expect(snap.me?.seatStatus).toBe("quit");
    // 只剩发起人在座：本轮发起人交了就揭晓，揭晓后因为不够两人提前结束。
    await answer(w, gameId, w.host, { text: "被困" });
    await w.t.games.idle();
    await passReveal(w, gameId);
    snap = await snapshotOf(w, gameId, w.host);
    expect(snap.game?.phase).toBe("settled");
    expect(snap.game?.report?.outcome).toBe("unfinished");
    expect(snap.game?.report?.champions).toEqual([]);
    expect(snap.game?.report?.standings.map((s) => [s.user.nickname, s.score, s.quit])).toEqual([
      ["小乔", 1, false],
      ["阿森", 1, true],
    ]);
    expect(snap.game?.rounds[1]?.answers?.map((a) => [a.user?.nickname, a.status])).toEqual([
      ["小乔", "submitted"],
      ["阿森", "skipped"],
    ]);
  });

  it("离群：没揭晓的答案撤回，离群后读不到这局", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowJudge: GameJudge = {
      async judge(req) {
        await gate;
        return keywordJudge.judge(req);
      },
    };
    const w = await world(["阿森", "阿禾"], { judge: slowJudge });
    const gameId = await startedGame(w);
    const leaver = w.members[1] as Member;
    await answer(w, gameId, w.host, { text: "脱身甲" });
    await answer(w, gameId, w.members[0] as Member, { text: "被困乙" });
    await answer(w, gameId, leaver, { text: "离群前写的脱身丙" });
    expect((await request(w, "POST", PRIVACY_API_PATHS.leaveGroup(w.groupId), leaver)).statusCode).toBe(204);
    expect((await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), leaver)).statusCode).toBe(403);
    release();
    await w.t.games.idle();
    const snap = await snapshotOf(w, gameId, w.host);
    const answers = snap.game?.rounds[0]?.answers ?? [];
    expect(answers.map((a) => a.user?.nickname)).toEqual(["小乔", "阿森"]);
    expect(JSON.stringify(snap)).not.toContain("离群前写的脱身丙");
    expect(snap.game?.seats.find((s) => s.user.nickname === "阿禾")?.status).toBe("left_group");
    expect(count(w, sql`select count(*) as n from game_answers where text like '%离群前%'`)).toBe(0);
  });

  it("离群后剩下的人都交了，本轮不等截止直接判定", async () => {
    const w = await world(["阿森", "阿禾"]);
    const gameId = await startedGame(w);
    await answer(w, gameId, w.host, { text: "脱身" });
    await answer(w, gameId, w.members[0] as Member, { text: "被困" });
    await request(w, "POST", PRIVACY_API_PATHS.leaveGroup(w.groupId), w.members[1] as Member);
    await w.t.games.idle();
    expect((await snapshotOf(w, gameId, w.host)).game?.phase).toBe("revealing");
  });

  it("报名期离群就去掉报名", async () => {
    const w = await world(["阿森"]);
    const gameId = await create(w);
    await act(w, "join", gameId, w.members[0] as Member);
    await request(w, "POST", PRIVACY_API_PATHS.leaveGroup(w.groupId), w.members[0] as Member);
    expect((await snapshotOf(w, gameId, w.host)).game?.seats.map((s) => s.user.nickname)).toEqual(["小乔"]);
  });

  it("群创建者可以中止进行中的对局，别人不行", async () => {
    const w = await world(["阿森"]);
    const gameId = await create(w, w.members[0] as Member);
    await act(w, "join", gameId, w.host);
    expect((await act(w, "abort", gameId, w.members[0] as Member)).json().error).toBe("game_not_host");
    expect((await act(w, "abort", gameId, w.host)).statusCode).toBe(200);
    expect((await snapshotOf(w, gameId, w.host)).game?.phase).toBe("aborted");
  });
});

describe("计分和结算", () => {
  it("用例 11：分数 2、1、2 时两人并列第一；全员 0 分时没有冠军", () => {
    const seats = [
      { userId: "xiaoqiao", seatNo: 1, quit: false },
      { userId: "asen", seatNo: 2, quit: false },
      { userId: "ahe", seatNo: 3, quit: false },
    ];
    const tied = rankStandings(
      seats,
      new Map([
        ["xiaoqiao", 2],
        ["asen", 1],
        ["ahe", 2],
      ]),
      3,
      false,
    );
    expect(tied.outcome).toBe("champions");
    expect(tied.championIds).toEqual(["xiaoqiao", "ahe"]);
    expect(tied.standings.map((s) => s.userId)).toEqual(["xiaoqiao", "ahe", "asen"]);

    const zero = rankStandings(seats, new Map(), 3, false);
    expect(zero.outcome).toBe("all_stuck");
    expect(zero.championIds).toEqual([]);
  });

  it("用例 11（整局）：三轮打出 2、1、2，两人并列第一", async () => {
    const w = await world();
    const gameId = await startedGame(w);
    const [asen, ahe] = w.members as [Member, Member];
    const plays: [string, string, string][] = [
      ["脱身", "被困", "脱身"],
      ["被困", "脱身", "被困"],
      ["脱身", "被困", "脱身"],
    ];
    for (const [i, [q, s, h]] of plays.entries()) {
      if (i > 0) await passReveal(w, gameId);
      await answer(w, gameId, w.host, { text: q });
      await answer(w, gameId, asen, { text: s });
      await answer(w, gameId, ahe, { text: h });
      await w.t.games.idle();
    }
    await passReveal(w, gameId);
    const report = (await snapshotOf(w, gameId, asen)).game?.report;
    expect(report?.outcome).toBe("champions");
    expect(report?.champions.map((c) => c.nickname)).toEqual(["小乔", "阿禾"]);
    expect(report?.standings.map((s) => [s.user.nickname, s.score])).toEqual([
      ["小乔", 2],
      ["阿禾", 2],
      ["阿森", 1],
    ]);
  });

  it("用例 11（整局）：全员每轮都被困，显示全员被困，没有冠军", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    for (let round = 0; round < 3; round++) {
      if (round > 0) await passReveal(w, gameId);
      await answer(w, gameId, w.host, { text: "被困" });
      await answer(w, gameId, w.members[0] as Member, { text: "还是被困" });
      await w.t.games.idle();
    }
    await passReveal(w, gameId);
    const report = (await snapshotOf(w, gameId, w.host)).game?.report;
    expect(report?.outcome).toBe("all_stuck");
    expect(report?.champions).toEqual([]);
  });

  it("用例 12：结算重复触发战报只有一份，一局最多两条系统消息；再来一局只自动加入发起人", async () => {
    const w = await world(["阿森", "阿南"]);
    const gameId = await create(w);
    await act(w, "join", gameId, w.members[0] as Member);
    await act(w, "start", gameId, w.host);
    for (let round = 0; round < 3; round++) {
      if (round > 0) await passReveal(w, gameId);
      await answer(w, gameId, w.host, { text: "脱身" });
      await answer(w, gameId, w.members[0] as Member, { text: "被困" });
      await w.t.games.idle();
    }
    // 最后一轮揭晓到点：定时任务、读快照、直接调结算，各来几次。
    w.t.clock.now = await revealDeadline(w, gameId);
    w.t.games.tick();
    w.t.games.tick();
    await snapshotOf(w, gameId, w.host);
    const db = w.t.database.db;
    for (let i = 0; i < 3; i++) {
      expect(db.transaction((tx) => settleGame(tx, w.t.games.env, gameId, "completed", w.t.clock.now))).toBeNull();
    }
    expect(count(w, sql`select count(*) as n from game_reports where game_id = ${gameId}`)).toBe(1);
    expect(count(w, sql`select count(*) as n from messages where text = ${gameId} and notice is not null`)).toBe(2);
    expect(count(w, sql`select count(*) as n from messages where notice = 'game_report'`)).toBe(1);
    // 时间线上就是这两条：原来的报名卡和最新位置的战报，都只带对局编号。
    const timeline = await request(w, "GET", CHAT_API_PATHS.groupMessages(w.groupId), w.members[1] as Member);
    expect(
      (timeline.json().items as { kind: string; notice?: string; gameId?: string }[]).map((item) => [
        item.kind,
        item.notice,
        item.gameId,
      ]),
    ).toEqual([
      ["game", "game_invite", gameId],
      ["game", "game_report", gameId],
    ]);
    const scores = db.all<{ score: number }>(
      sql`select sum(score) as score from game_answers group by user_id order by score desc`,
    );
    expect(scores.map((s) => s.score)).toEqual([3, 0]);

    // 旁观者点再来一局：新局、新编号，只有他自己在座。
    const rematch = await request(w, "POST", GAME_API_PATHS.groupGame(w.groupId), w.members[1] as Member);
    expect(rematch.statusCode).toBe(201);
    const next: GameSnapshot = rematch.json();
    expect(next.game?.id).not.toBe(gameId);
    expect(next.game?.seats.map((s) => s.user.nickname)).toEqual(["阿南"]);
    expect(next.game?.host.nickname).toBe("阿南");
    // 上一局的战报还能回看，七天后就看不到了。
    expect((await snapshotOf(w, gameId, w.host)).game?.report?.outcome).toBe("champions");
    w.t.clock.now = new Date(w.t.clock.now.getTime() + GAME_DEFAULTS.reportRetentionDays * 24 * 3600 * 1000);
    expect((await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), w.host)).statusCode).toBe(404);
  });

  it("选题避开本群最近两局用过的题", async () => {
    const w = await world(["阿森"]);
    const used: string[][] = [];
    for (let game = 0; game < 2; game++) {
      const gameId = await startedGame(w);
      for (let round = 0; round < 3; round++) {
        if (round > 0) await passReveal(w, gameId);
        await answer(w, gameId, w.host, { skip: true });
        await answer(w, gameId, w.members[0] as Member, { text: "脱身" });
        await w.t.games.idle();
      }
      await passReveal(w, gameId);
      const snap = await snapshotOf(w, gameId, w.host);
      expect(snap.game?.phase).toBe("settled");
      used.push(snap.game?.rounds.map((r) => r.scenario.id) ?? []);
    }
    // 占位题一共 6 道，前两局正好用完不重复。
    expect(new Set(used.flat()).size).toBe(6);
  });
});
