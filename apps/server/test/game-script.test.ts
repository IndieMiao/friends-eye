/**
 * 揭晓前的“演绎”（FEY-C-108）：判定结果带的剧情、兜底、协助者不指向玩家、按人数算的揭晓时长、揭晓前不透露。
 */
import { CHAT_API_PATHS, GAME_API_PATHS, GAME_DEFAULTS, type GameScript, type GameSnapshot } from "@friends-eye/shared";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { GameJudge, JudgeRequest, JudgeResult } from "../src/domain/game-judge.js";
import { type GameScenario, PLACEHOLDER_SCENARIOS } from "../src/domain/game-scenarios.js";
import {
  checkScript,
  FALLBACK_BEAT_LINE,
  fallbackScript,
  HELPER_FALLBACK_LINE,
  hideNicknamesFromHelper,
  planReveal,
} from "../src/domain/game-script.js";
import type { GameServiceOptions } from "../src/domain/game-service.js";
import { buildTestApp, join, type Member, seedGroup, type TestApp } from "./helpers.js";

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** 只出失物招领处一题（3 轮都是它，换个编号），道具是广播、标签纸、电话。 */
const LOST_FOUND = PLACEHOLDER_SCENARIOS[0] as GameScenario;
const SCENARIOS = [1, 2, 3].map((n) => ({ ...LOST_FOUND, id: `${LOST_FOUND.id}_${n}` }));
const STAGE = LOST_FOUND.stage;

const GOOD_BEATS = [
  { actor: "self", action: "use", prop: "label_tape", line: "贴上失物标签" },
  { actor: "self", action: "call", prop: "phone", line: "打给朋友" },
  { actor: "helper", action: "arrive", prop: null, line: "朋友赶来签字" },
];

/** 测试用裁判：答案里有“脱身”就脱身，否则被困；剧情按 script 给（不给就用合格的三拍）。 */
function scriptedJudge(script: (answer: string) => { beats?: unknown; finale?: unknown } | null = () => null) {
  const calls: string[] = [];
  const judge: GameJudge = {
    async judge({ answer }: JudgeRequest): Promise<JudgeResult> {
      calls.push(answer);
      const escaped = answer.includes("脱身");
      const custom = script(answer);
      return {
        verdict: escaped ? "escaped" : "stuck",
        reasonCode: escaped ? "RULE_SATISFIED" : "NO_CAUSAL_PATH",
        ending: escaped ? "柜台把你当失物还给了朋友。" : "门纹丝不动。",
        ...(custom ?? { beats: GOOD_BEATS, finale: escaped ? "carried_out" : "tagged_shelf" }),
      };
    },
  };
  return { judge, calls };
}

interface World {
  t: TestApp;
  groupId: string;
  host: Member;
  members: Member[];
}

async function world(extra: string[], options: Omit<GameServiceOptions, "db" | "now"> = {}): Promise<World> {
  t = buildTestApp({}, ":memory:", {}, {}, undefined, {
    judge: scriptedJudge().judge,
    env: { scenarios: { list: () => SCENARIOS } },
    ...options,
  });
  const { groupId, owner } = await seedGroup(t, "深夜食堂", "小乔");
  const members: Member[] = [];
  for (const nickname of extra) members.push(await join(t, groupId, owner.cookie, nickname));
  return { t, groupId, host: owner, members };
}

function request(w: World, method: "GET" | "POST", url: string, who: Member, payload?: Record<string, unknown>) {
  return w.t.app.inject({ method, url, headers: { cookie: who.cookie }, ...(payload ? { payload } : {}) });
}

async function snapshotOf(w: World, gameId: string, who: Member = w.host): Promise<GameSnapshot> {
  const response = await request(w, "GET", GAME_API_PATHS.game(w.groupId, gameId), who);
  expect(response.statusCode).toBe(200);
  return response.json();
}

/** 开一局：players 个成员（从 members 头上取）跟发起人一起报名。 */
async function startedGame(w: World, players = w.members.length): Promise<string> {
  const created = await request(w, "POST", GAME_API_PATHS.groupGame(w.groupId), w.host);
  const gameId = (created.json() as GameSnapshot).game?.id ?? "";
  for (const m of w.members.slice(0, players)) {
    expect((await request(w, "POST", GAME_API_PATHS.join(w.groupId, gameId), m)).statusCode).toBe(200);
  }
  expect((await request(w, "POST", GAME_API_PATHS.start(w.groupId, gameId), w.host)).statusCode).toBe(200);
  return gameId;
}

let seq = 0;
async function answer(w: World, gameId: string, who: Member, body: { text?: string; skip?: boolean }) {
  const round = (await snapshotOf(w, gameId, who)).game?.rounds.at(-1);
  return request(w, "POST", GAME_API_PATHS.answers(w.groupId, gameId), who, {
    roundId: round?.id,
    requestId: `req-${++seq}`,
    ...body,
  });
}

/** 本轮按 host、members 的顺序交卷（null 表示跳过），等判定写完。 */
async function playRound(w: World, gameId: string, texts: (string | null)[]) {
  const people = [w.host, ...w.members];
  for (const [i, text] of texts.entries()) {
    const response = await answer(w, gameId, people[i] as Member, text === null ? { skip: true } : { text });
    expect(response.statusCode).toBe(201);
  }
  await w.t.games.idle();
}

async function pass(w: World, seconds: number) {
  w.t.clock.now = new Date(w.t.clock.now.getTime() + seconds * 1000);
  w.t.games.tick();
  await w.t.games.idle();
}

const count = (w: World, query: ReturnType<typeof sql>) => w.t.database.db.get<{ n: number }>(query)?.n ?? 0;

// ---------------------------------------------------------------------------------------------

describe("剧情字段的检查和兜底（设计说明第 J 节）", () => {
  const ok = (beats: unknown, finale: unknown = "exit_door", verdict: "escaped" | "stuck" = "escaped") =>
    checkScript(beats, finale, verdict, STAGE);

  it("合格的 1–3 拍原样收下；大小写、首尾空白规整，prop 可以是本题道具、出口或 null", () => {
    expect(ok(GOOD_BEATS, "carried_out")).toEqual({
      script: { beats: GOOD_BEATS, finale: "carried_out" },
      fallback: false,
    });
    expect(ok([{ actor: " SELF ", action: "Walk_To", prop: "door", line: " 走向门口 " }], " Exit_Door ")).toEqual({
      script: { beats: [{ actor: "self", action: "walk_to", prop: "door", line: "走向门口" }], finale: "exit_door" },
      fallback: false,
    });
    expect(ok([{ actor: "self", action: "shout", line: "开门！" }]).script.beats[0]?.prop).toBeNull();
    expect(ok([{ actor: "helper", action: "give", prop: "radio", line: "递来广播" }]).fallback).toBe(false);
    expect(ok([{ actor: "self", action: "wait", prop: null, line: "一".repeat(12) }]).fallback).toBe(false);
    // 道具不区分大小写，存本题登记的写法；"null" 和空字符串当作不用道具。
    expect(ok([{ actor: "self", action: "push", prop: " Door ", line: "推门" }]).script.beats[0]?.prop).toBe("door");
    expect(ok([{ actor: "self", action: "use", prop: "Label_Tape", line: "贴标签" }]).script.beats[0]?.prop).toBe(
      "label_tape",
    );
    expect(ok([{ actor: "self", action: "wait", prop: "null", line: "等" }]).script.beats[0]?.prop).toBeNull();
  });

  it("不合格的一律整份换成兜底剧本：走向门口一拍，脱身是开门走出、被困是门不开", () => {
    expect(fallbackScript("escaped")).toEqual({
      beats: [{ actor: "self", action: "walk_to", prop: "door", line: FALLBACK_BEAT_LINE }],
      finale: "exit_door",
    });
    expect(fallbackScript("stuck").finale).toBe("door_refuse");
    const beat = { actor: "self", action: "use", prop: "radio", line: "打开广播" };
    const cases: [string, unknown, unknown, "escaped" | "stuck"][] = [
      ["没给剧情", undefined, undefined, "escaped"],
      ["beats 不是数组", "贴标签", "exit_door", "escaped"],
      ["0 拍", [], "exit_door", "escaped"],
      ["4 拍", [beat, beat, beat, beat], "exit_door", "escaped"],
      ["actor 指向别的玩家", [{ ...beat, actor: "阿森" }], "exit_door", "escaped"],
      ["arrive 给了 self", [{ ...beat, action: "arrive" }], "exit_door", "escaped"],
      ["动作表里没有的动作", [{ ...beat, action: "fly" }], "exit_door", "escaped"],
      ["本题没有的道具", [{ ...beat, prop: "rubber_duck" }], "exit_door", "escaped"],
      ["道具写成名称", [{ ...beat, prop: "广播" }], "exit_door", "escaped"],
      ["台词超过 12 个字", [{ ...beat, line: "一".repeat(13) }], "exit_door", "escaped"],
      ["台词为空", [{ ...beat, line: "  " }], "exit_door", "escaped"],
      ["台词带换行", [{ ...beat, line: "打开\n广播" }], "exit_door", "escaped"],
      ["台词带零宽字符", [{ ...beat, line: "打开\u200b广播" }], "exit_door", "escaped"],
      ["道具不是文字", [{ ...beat, prop: 3 }], "exit_door", "escaped"],
      ["台词没过内容检查", [{ ...beat, line: "加我 qq 12345678" }], "exit_door", "escaped"],
      ["台词不是文字", [{ ...beat, line: 12 }], "exit_door", "escaped"],
      ["脱身配了被困的结局", [beat], "door_refuse", "escaped"],
      ["被困配了脱身的结局", [beat], "exit_door", "stuck"],
      ["结局动画表里没有", [beat], "explode", "stuck"],
    ];
    for (const [name, beats, finale, verdict] of cases) {
      expect(checkScript(beats, finale, verdict, STAGE), name).toEqual({
        script: fallbackScript(verdict),
        fallback: true,
      });
    }
  });

  it("剧情不合格时脱身或被困、结局和分数照常，不重试、不作废，记一条兜底事件", async () => {
    const { judge, calls } = scriptedJudge(() => ({ beats: [{ actor: "阿禾", action: "fly" }], finale: "boom" }));
    const w = await world(["阿森"], { judge });
    const gameId = await startedGame(w);
    await playRound(w, gameId, ["我把自己贴成失物脱身", "我在原地等"]);
    const round = (await snapshotOf(w, gameId)).game?.rounds[0];
    expect(round?.status).toBe("revealed");
    expect(round?.answers?.map((a) => [a.verdict, a.ending, a.score, a.script])).toEqual([
      ["escaped", "柜台把你当失物还给了朋友。", 1, fallbackScript("escaped")],
      ["stuck", "门纹丝不动。", 0, fallbackScript("stuck")],
    ]);
    expect(calls).toHaveLength(2);
    expect(count(w, sql`select count(*) as n from game_events where kind = 'script_fallback' and code = '2'`)).toBe(1);
  });

  it("合格的剧情随判定写进对局，揭晓后原样下发", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    await playRound(w, gameId, ["我把自己贴成失物脱身", "我在原地等"]);
    const round = (await snapshotOf(w, gameId)).game?.rounds[0];
    expect(round?.scenario.stage).toEqual(STAGE);
    expect(round?.answers?.map((a) => a.script)).toEqual([
      { beats: GOOD_BEATS, finale: "carried_out" },
      { beats: GOOD_BEATS, finale: "tagged_shelf" },
    ]);
    expect(count(w, sql`select count(*) as n from game_events where kind = 'script_fallback'`)).toBe(0);
  });
});

describe("协助者不指向玩家（V-182 第 a 条）", () => {
  it("helper 那一拍的台词里出现本局任何玩家的昵称，换成“朋友赶来”；作答本人的台词和不在局里的名字不动", async () => {
    const { judge } = scriptedJudge(() => ({
      beats: [
        { actor: "self", action: "call", prop: "phone", line: "打给阿森" },
        { actor: "helper", action: "arrive", prop: null, line: "阿森赶来签字" },
        { actor: "helper", action: "give", prop: "label_tape", line: "老王递来标签" },
      ],
      finale: "carried_out",
    }));
    const w = await world(["阿森", "阿禾"], { judge });
    const gameId = await startedGame(w);
    await playRound(w, gameId, ["打给阿森来认领我脱身", "我在原地等", null]);
    const answers = (await snapshotOf(w, gameId)).game?.rounds[0]?.answers ?? [];
    expect(answers[0]?.script?.beats.map((b) => [b.actor, b.line])).toEqual([
      ["self", "打给阿森"],
      ["helper", HELPER_FALLBACK_LINE],
      ["helper", "老王递来标签"],
    ]);
    expect(count(w, sql`select count(*) as n from game_events where kind = 'helper_line_replaced'`)).toBe(1);
  });

  it("中途退出的人也算本局玩家", async () => {
    const { judge } = scriptedJudge(() => ({
      beats: [{ actor: "helper", action: "arrive", prop: null, line: "阿禾赶来" }],
      finale: "carried_out",
    }));
    const w = await world(["阿森", "阿禾"], { judge });
    const gameId = await startedGame(w);
    expect((await request(w, "POST", GAME_API_PATHS.leave(w.groupId, gameId), w.members[1] as Member)).statusCode).toBe(
      200,
    );
    await playRound(w, gameId, ["打给阿禾来认领我脱身", "我也这样脱身"]);
    const answers = (await snapshotOf(w, gameId)).game?.rounds[0]?.answers ?? [];
    expect(answers.filter((a) => a.status === "submitted").map((a) => a.script?.beats[0]?.line)).toEqual([
      HELPER_FALLBACK_LINE,
      HELPER_FALLBACK_LINE,
    ]);
  });

  it("昵称按全角半角、大小写、空白和零宽字符规整后比", () => {
    const script: GameScript = {
      beats: [
        { actor: "helper", action: "arrive", prop: null, line: "ＡＢＣ赶来" },
        { actor: "helper", action: "wait", prop: null, line: "小\u200b乔等着" },
        { actor: "helper", action: "push", prop: "door", line: "推开门" },
      ],
      finale: "exit_door",
    };
    const { script: out, replaced } = hideNicknamesFromHelper(script, ["abc", "小 乔", ""]);
    expect(out.beats.map((b) => b.line)).toEqual([HELPER_FALLBACK_LINE, HELPER_FALLBACK_LINE, "推开门"]);
    expect(replaced).toBe(2);
    // 没有要换的就原样返回。
    expect(hideNicknamesFromHelper(script, ["阿森"]).script).toBe(script);
  });
});

describe("揭晓时长按人数算（设计说明第 S.1 节）", () => {
  it("每人 6/5/4 秒：开场 2 + 每人 × 人数 + 谢幕 1，3 人演 21 秒、4 人 27 秒、8 人 35 秒；7–8 人只演前 2 拍", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`);
    const performance = (n: number) => {
      const plan = planReveal(GAME_DEFAULTS, ids(n));
      return [plan.turnSeconds, plan.maxBeats, plan.openingSeconds + plan.turnSeconds * n + plan.closingSeconds];
    };
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(performance)).toEqual([
      [6, 3, 9],
      [6, 3, 15],
      [6, 3, 21],
      [6, 3, 27],
      [5, 3, 28],
      [5, 3, 33],
      [4, 2, 31],
      [4, 2, 35],
    ]);
    expect(planReveal(GAME_DEFAULTS, ids(3)).overviewSeconds).toBe(10);
  });

  it("3 人一轮：演绎 21 秒后进总览，再 10 秒由服务端推进到下一轮；出场顺序和时间表写进快照，所有人一样", async () => {
    const w = await world(["阿森", "阿禾", "阿南"]);
    const gameId = await startedGame(w, 2);
    await playRound(w, gameId, ["脱身甲", "被困乙", "脱身丙"]);
    const revealedAt = w.t.clock.now;
    const snap = await snapshotOf(w, gameId);
    const round = snap.game?.rounds[0];
    const ids = round?.answers?.map((a) => a.id) ?? [];
    expect(round?.reveal).toEqual({
      startAt: revealedAt.toISOString(),
      openingSeconds: 2,
      order: expect.arrayContaining(ids),
      turnSeconds: 6,
      maxBeats: 3,
      closingSeconds: 1,
      overviewAt: new Date(revealedAt.getTime() + 21_000).toISOString(),
    });
    expect(round?.reveal?.order).toHaveLength(3);
    expect(snap.game?.deadlineAt).toBe(new Date(revealedAt.getTime() + 31_000).toISOString());
    // 旁观者看到的时间表一样。
    const spectator = await snapshotOf(w, gameId, w.members[2] as Member);
    expect(spectator.me?.role).toBe("spectator");
    expect(spectator.game?.rounds[0]?.reveal).toEqual(round?.reveal);

    await pass(w, 30);
    expect((await snapshotOf(w, gameId)).game?.phase).toBe("revealing");
    await pass(w, 1);
    const next = (await snapshotOf(w, gameId)).game;
    expect([next?.phase, next?.roundNo]).toEqual(["answering", 2]);
  });

  it("8 人一轮演 35 秒、每人 4 秒、只演 2 拍；跳过的人不上场，按上场人数算", async () => {
    const w = await world(Array.from({ length: 7 }, (_, i) => `群友${i + 1}`));
    const gameId = await startedGame(w);
    await playRound(
      w,
      gameId,
      Array.from({ length: 8 }, (_, i) => `办法${i + 1}`),
    );
    let snap = await snapshotOf(w, gameId);
    let reveal = snap.game?.rounds[0]?.reveal;
    expect([reveal?.order.length, reveal?.turnSeconds, reveal?.maxBeats]).toEqual([8, 4, 2]);
    const start = new Date(reveal?.startAt ?? 0).getTime();
    expect(new Date(reveal?.overviewAt ?? 0).getTime() - start).toBe(35_000);
    expect(new Date(snap.game?.deadlineAt ?? 0).getTime() - start).toBe(45_000);

    // 下一轮 5 人交、3 人跳过：按 5 人每人 5 秒。
    await pass(w, 45);
    await playRound(w, gameId, ["甲", "乙", "丙", "丁", "戊", null, null, null]);
    snap = await snapshotOf(w, gameId);
    const round = snap.game?.rounds[1];
    reveal = round?.reveal;
    expect([reveal?.order.length, reveal?.turnSeconds, reveal?.maxBeats]).toEqual([5, 5, 3]);
    const skipped = round?.answers?.filter((a) => a.status === "skipped") ?? [];
    expect(skipped).toHaveLength(3);
    for (const a of skipped) {
      expect(a.script).toBeNull();
      expect(reveal?.order).not.toContain(a.id);
    }
    expect(new Date(snap.game?.deadlineAt ?? 0).getTime() - new Date(reveal?.startAt ?? 0).getTime()).toBe(
      (2 + 5 * 5 + 1 + 10) * 1000,
    );
  });

  it("出场顺序由服务端随机排（按座位顺序打乱）", async () => {
    const orders: string[] = [];
    for (const value of [0.1, 0.9]) {
      const w = await world(["阿森", "阿禾"], { env: { scenarios: { list: () => SCENARIOS }, random: () => value } });
      const gameId = await startedGame(w);
      await playRound(w, gameId, ["甲", "乙", "丙"]);
      const round = (await snapshotOf(w, gameId)).game?.rounds[0];
      const bySeat = new Map(round?.answers?.map((a) => [a.id, a.user?.nickname]));
      orders.push((round?.reveal?.order ?? []).map((id) => bySeat.get(id)).join(","));
      await t?.close();
      t = undefined;
    }
    expect(orders).toEqual(["阿森,阿禾,小乔", "小乔,阿森,阿禾"]);
  });

  it("作废的轮次没有演绎，揭晓时长照旧", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    await playRound(w, gameId, [null, null]);
    const snap = await snapshotOf(w, gameId);
    expect(snap.game?.rounds[0]?.status).toBe("void");
    expect(snap.game?.rounds[0]?.reveal).toBeNull();
    expect(snap.game?.deadlineAt).toBe(
      new Date(w.t.clock.now.getTime() + GAME_DEFAULTS.revealSeconds * 1000).toISOString(),
    );
  });

  it("升级前开的局：规则里没有演绎的几项按默认值补上，照样按人数排演绎", async () => {
    const w = await world(["阿森"]);
    const gameId = await startedGame(w);
    const { revealOpeningSeconds, revealTurns, revealClosingSeconds, revealOverviewSeconds, ...old } = GAME_DEFAULTS;
    w.t.database.db.run(sql`update games set rules = ${JSON.stringify(old)} where id = ${gameId}`);
    await playRound(w, gameId, ["脱身", "被困"]);
    const snap = await snapshotOf(w, gameId);
    expect(snap.game?.rules).toMatchObject({ revealOpeningSeconds: 2, revealOverviewSeconds: 10 });
    expect(snap.game?.rounds[0]?.reveal?.turnSeconds).toBe(6);
    expect(new Date(snap.game?.deadlineAt ?? 0).getTime() - w.t.clock.now.getTime()).toBe((2 + 6 * 2 + 1 + 10) * 1000);
  });

  it("开局时存了舞台：题库之后改了道具，判定和剧情仍按开局时的舞台（FEY-C-110）", async () => {
    const stages: unknown[] = [];
    const inner = scriptedJudge();
    let bank: readonly GameScenario[] = SCENARIOS;
    const w = await world(["阿森"], {
      env: { scenarios: { list: () => bank } },
      judge: {
        async judge(req) {
          stages.push(req.scenario.stage);
          return inner.judge.judge(req);
        },
      },
    });
    const gameId = await startedGame(w);
    // 开局后题库里这几道题（同一版本）换了舞台：原来的标签纸、电话都没了。
    const changed = { id: "changed", props: [{ id: "rope", name: "绳子" }], exits: ["window"] };
    bank = SCENARIOS.map((s) => ({ ...s, stage: changed }));
    await playRound(w, gameId, ["脱身", "被困"]);
    expect(stages).toEqual([STAGE, STAGE]);
    const round = (await snapshotOf(w, gameId)).game?.rounds[0];
    expect(round?.scenario.stage).toEqual(STAGE);
    // 剧情里的标签纸、电话是开局时舞台上的道具，照样保留，不换兜底。
    for (const a of round?.answers ?? []) {
      expect(a.script?.beats.map((b) => b.prop)).toEqual(["label_tape", "phone", null]);
    }
  });

  it("升级前开的轮次没存舞台：即使题库里这题现在有道具，裁判也只拿到出口，引用道具的剧情换兜底", async () => {
    const stages: unknown[] = [];
    const inner = scriptedJudge();
    const w = await world(["阿森"], {
      judge: {
        async judge(req) {
          stages.push(req.scenario.stage);
          return inner.judge.judge(req);
        },
      },
    });
    const gameId = await startedGame(w);
    w.t.database.db.run(sql`update game_rounds set scenario_stage = null where game_id = ${gameId}`);
    await playRound(w, gameId, ["脱身", "被困"]);
    expect(stages).toEqual([
      { id: "", props: [], exits: ["door"] },
      { id: "", props: [], exits: ["door"] },
    ]);
    const round = (await snapshotOf(w, gameId)).game?.rounds[0];
    expect(round?.scenario.stage).toBeNull();
    expect(round?.answers?.map((a) => a.script)).toEqual([fallbackScript("escaped"), fallbackScript("stuck")]);
  });
});

describe("揭晓前不透露剧情", () => {
  it("判定中任何接口都拿不到剧情和出场顺序；揭晓后参赛者和旁观者都拿得到，而且一样", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const secretLine = "暗号甲贴标签";
    const inner = scriptedJudge(() => ({
      beats: [{ actor: "self", action: "use", prop: "label_tape", line: secretLine }],
      finale: "carried_out",
    }));
    const slow: GameJudge = {
      async judge(req) {
        await gate;
        return inner.judge.judge(req);
      },
    };
    const w = await world(["阿森", "阿禾"], { judge: slow });
    const gameId = await startedGame(w, 1);
    const spectator = w.members[1] as Member;
    await answer(w, gameId, w.host, { text: "我贴标签脱身" });
    await answer(w, gameId, w.members[0] as Member, { text: "我等着" });
    expect((await snapshotOf(w, gameId)).game?.phase).toBe("judging");

    const bodies = async () => {
      const out: string[] = [];
      for (const who of [w.host, w.members[0] as Member, spectator]) {
        for (const url of [
          GAME_API_PATHS.game(w.groupId, gameId),
          GAME_API_PATHS.groupGame(w.groupId),
          CHAT_API_PATHS.groupMessages(w.groupId),
          "/api/notifications",
        ]) {
          out.push((await request(w, "GET", url, who)).body);
        }
      }
      return out;
    };
    for (const body of await bodies()) {
      expect(body).not.toContain(secretLine);
      expect(body).not.toContain('"script"');
      expect(body).not.toContain('"beats"');
      expect(body).not.toContain('"order"');
    }
    expect(count(w, sql`select count(*) as n from game_answers where script is not null`)).toBe(0);

    release();
    await w.t.games.idle();
    const player = await snapshotOf(w, gameId, w.members[0] as Member);
    const watcher = await snapshotOf(w, gameId, spectator);
    expect(watcher.me?.role).toBe("spectator");
    expect(player.game?.rounds[0]?.answers?.[0]?.script?.beats[0]?.line).toBe(secretLine);
    expect(watcher.game?.rounds).toEqual(player.game?.rounds);
  });
});
