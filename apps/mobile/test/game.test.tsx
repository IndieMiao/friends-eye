import {
  GAME_ANSWER_REACTIONS,
  GAME_DEFAULTS,
  type GameMe,
  type GameRevealedAnswer,
  type GameRoundInfo,
  type GameSeat,
  type GameSnapshot,
  type GameState,
  type GameTimelineItem,
  type TextTimelineItem,
} from "@friends-eye/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App.js";
import { burstVisible, burstWords, cueAt, typedLength } from "../src/pages/gameReveal.js";
import { planBlocking, type StageActor } from "../src/pages/gameStage.js";
import { stageActors } from "../src/pages/gameStageView.js";
import { durationRangeText, durationText, gameSeconds } from "../src/pages/gameText.js";
import { draftKeys, readDraft, writeDraft } from "../src/state/drafts.js";
import { acceptSnapshot, GAME_PANEL_POLL_MS, resetGameStore } from "../src/state/game.js";
import { resetGroupReactions } from "../src/state/groupReactions.js";
import { resetOutbox } from "../src/state/outbox.js";
import { fakeServer, type Reply } from "./fakeServer.js";

const XIAOQIAO = { id: "u1", nickname: "小乔" };
const ASEN = { id: "u2", nickname: "阿森" };
const AHE = { id: "u3", nickname: "阿禾" };
const ANAN = { id: "u4", nickname: "阿南" };

const RULES = (({ reportRetentionDays: _r, recentGamesToAvoid: _a, ...rules }) => rules)(GAME_DEFAULTS);

const GROUP: Reply = {
  body: {
    id: "g1",
    name: "三点半下午茶",
    createdAt: "2026-12-20T13:00:00.000Z",
    members: [XIAOQIAO, ASEN, AHE, ANAN].map((user) => ({ ...user, joinedAt: "2026-12-20T13:00:00.000Z" })),
  },
};

const iso = (offsetSeconds: number) => new Date(Date.now() + offsetSeconds * 1000).toISOString();

function seat(user: typeof XIAOQIAO, seatNo: number, answered = false): GameSeat {
  return { user, seatNo, status: "joined", score: 0, answered };
}

const SCENARIO = {
  id: "placeholder_lost_found",
  version: 1,
  title: "失物招领处",
  prompt: "午夜，你被锁在一间会说话的失物招领处。你怎么办？",
  stage: {
    id: "lost_found",
    props: [
      { id: "radio", name: "广播" },
      { id: "label_tape", name: "标签纸" },
      { id: "phone", name: "电话" },
    ],
    exits: ["door"],
  },
};

function round(patch: Partial<GameRoundInfo> = {}): GameRoundInfo {
  return {
    id: "r1",
    roundNo: 1,
    scenario: SCENARIO,
    status: "answering",
    voidReason: null,
    startedAt: iso(-10),
    revealedAt: null,
    answeredCount: 0,
    answers: null,
    reveal: null,
    ...patch,
  };
}

function game(patch: Partial<GameState> = {}): GameState {
  return {
    id: "game1",
    groupId: "g1",
    host: XIAOQIAO,
    phase: "recruiting",
    roundNo: 0,
    rules: RULES,
    deadlineAt: iso(112),
    revision: 1,
    createdAt: iso(-8),
    startedAt: null,
    endedAt: null,
    seats: [seat(XIAOQIAO, 1)],
    rounds: [],
    report: null,
    ...patch,
  };
}

function snap(state: GameState | null, me: GameSnapshot["me"] = null): GameSnapshot {
  return { serverTime: new Date().toISOString(), game: state, me };
}

const SPECTATOR: GameMe = { role: "spectator", seatStatus: null, currentAnswer: null, moderator: false };
const PLAYER: GameMe = { role: "player", seatStatus: "joined", currentAnswer: null, moderator: false };

const INVITE: GameTimelineItem = {
  kind: "game",
  id: "m1",
  groupId: "g1",
  author: XIAOQIAO,
  createdAt: "2026-12-20T13:10:00.000Z",
  notice: "game_invite",
  gameId: "game1",
};

function timeline(...items: unknown[]): Reply {
  return { body: { items, hasMore: false } };
}

function openGroup() {
  window.history.replaceState(null, "", "/groups/g1");
  return render(<App />);
}

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.scrollBy = vi.fn();
  window.localStorage.clear();
  resetOutbox();
  resetGroupReactions();
  resetGameStore();
  // jsdom 没有 canvas：舞台什么都不画，只留读屏说明。
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 20));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("整局时长（FEY-C-101：不再写“约 4 分钟”）", () => {
  it("按人数算实际时长：3 人约 4 分半，8 人约 5 分钟；不知道人数时写范围", () => {
    expect(gameSeconds(RULES, 3)).toBe(264);
    expect(gameSeconds(RULES, 8)).toBe(306);
    expect(durationText(RULES, 3)).toBe("3 轮约 4 分半");
    expect(durationText(RULES, 8)).toBe("3 轮约 5 分钟");
    expect(durationRangeText(RULES)).toBe("3 轮约 4–5 分钟");
    expect(durationRangeText(RULES, 3)).toBe("3 轮约 4 分半–5 分钟");
    expect(durationRangeText(RULES, 8)).toBe("3 轮约 5 分钟");
  });
});

describe("演绎时间表和剧本（方案 A）", () => {
  const answers: GameRevealedAnswer[] = [
    {
      id: "a1",
      user: XIAOQIAO,
      status: "submitted",
      text: "我给自己贴上「阿森丢失的队友」，再打电话叫他来领。",
      verdict: "escaped",
      ending: "阿森签了字。",
      score: 1,
      hidden: false,
      reactions: [],
      script: {
        beats: [
          { actor: "self", action: "use", prop: "label_tape", line: "贴上标签" },
          { actor: "helper", action: "arrive", prop: null, line: "阿森赶来签字" },
        ],
        finale: "exit_door",
      },
    },
    {
      id: "a2",
      user: ASEN,
      status: "submitted",
      text: "广播说我下班了。",
      verdict: "stuck",
      ending: "门祝你下班愉快。",
      score: 0,
      hidden: false,
      reactions: [],
      script: {
        beats: [{ actor: "self", action: "use", prop: "radio", line: "广播：我下班了" }],
        finale: "door_refuse",
      },
    },
  ];
  const revealed = round({
    status: "revealed",
    answers,
    reveal: {
      startAt: "2026-12-20T13:20:00.000Z",
      openingSeconds: 2,
      order: ["a2", "a1"],
      turnSeconds: 6,
      maxBeats: 3,
      closingSeconds: 1,
      overviewAt: "2026-12-20T13:20:15.000Z",
    },
  });

  it("按服务端排好的出场顺序算当前这一拍：开场 2 秒、每人 6 秒、谢幕 1 秒，之后是总览", () => {
    expect(cueAt(revealed, 1).part).toBe("opening");
    const first = cueAt(revealed, 3);
    expect(first.part === "turn" && [first.index, first.answer.id]).toEqual([0, "a2"]);
    const second = cueAt(revealed, 9.5);
    expect(second.part === "turn" && [second.index, second.answer.id, second.local]).toEqual([1, "a1", 1.5]);
    expect(cueAt(revealed, 14.5).part).toBe("closing");
    expect(cueAt(revealed, 15).part).toBe("overview");
  });

  it("协助者那一拍不出现任何在座玩家的名字，换成“朋友赶来”", () => {
    const actors = stageActors(revealed, [seat(XIAOQIAO, 1), seat(ASEN, 2)], "u1");
    const lines = actors.flatMap((actor) => actor.script.beats.filter((beat) => beat.actor === "helper"));
    expect(lines.map((beat) => beat.line)).toEqual(["朋友赶来"]);
    // 纸片小人的头是玩家的头像：首字 + 头像色（自己用主色）
    expect(actors.map((actor) => [actor.initial, actor.tone])).toEqual([
      ["阿", expect.stringMatching(/^--color-avatar-[1-5]$/)],
      ["小", "--color-avatar-me"],
    ]);
  });

  it("念办法逐字出现；外号气泡沿弧线依次弹出，同屏最多 4 个", () => {
    expect(typedLength("一二三四五六", 0.5, 6)).toBe(0);
    expect(typedLength("一二三四五六", 6 * 0.37, 6)).toBe(6);
    expect(burstWords("小禾、禾苗、睡神、路痴、话痨、夜猫")).toHaveLength(6);
    expect(burstWords("打给阿森")).toEqual([]);
    // 带逗号的普通台词、两段的不拆
    expect(burstWords("喂，开门")).toEqual([]);
    expect(burstWords("先敲门，再大喊救命，然后等着")).toEqual([]);
    for (let k = 0; k < 3; k += 0.05) expect(burstVisible(8, k).length).toBeLessThanOrEqual(4);
    expect(burstVisible(8, 1.9)).toEqual([4, 5, 6, 7]);
  });
});

describe("舞台走位不叠人（V-187）", () => {
  const actor = (key: string, finale: StageActor["script"]["finale"], prop: string | null = "door"): StageActor => ({
    key,
    initial: key,
    tone: "--color-avatar-1",
    verdict: ["exit_door", "carried_out", "slip_out", "disguise_walk"].includes(finale) ? "escaped" : "stuck",
    script: { beats: [{ actor: "self", action: "walk_to", prop, line: "走向门口" }], finale },
  });

  it("被困留在台上的人让开门口、彼此错开；后上场的人走位避开他们", () => {
    const actors = [
      actor("笼", "caged"),
      actor("出", "exit_door"),
      actor("睡", "fall_asleep"),
      actor("挡", "door_refuse"),
      actor("回", "loop_back"),
      actor("再", "exit_door"),
      actor("柜", "caged", "radio"),
      actor("又", "caged", "radio"),
    ];
    const plan = planBlocking(actors, SCENARIO.stage.props);
    const rests = plan.flatMap((item) => (item.rest ? [item.rest] : []));
    expect(rests).toHaveLength(6);
    // 留下的人不站在门口（门口 318，留两个身位），彼此不叠；睡倒的是横躺着的，半宽 36
    const half = (index: number) => (actors[index]?.script.finale === "fall_asleep" ? 36 : 15);
    const taken = plan.flatMap((item, index) => (item.rest ? [{ ...item.rest, half: half(index) }] : []));
    for (const rest of rests) expect(rest.x).toBeLessThanOrEqual(318 - 60);
    const bows = plan.flatMap((item) => (item.bow ? [{ ...item.bow, half: 15 }] : []));
    expect(bows).toHaveLength(2);
    const all = [...taken, ...bows];
    for (const [i, a] of all.entries())
      for (const b of all.slice(i + 1))
        expect(Math.abs(a.x - b.x) >= a.half + b.half || Math.abs(a.y - b.y) >= 40, JSON.stringify([a, b])).toBe(true);
    // 后上场的人每一拍站的位置都不和已经留下的人叠在一起
    plan.forEach((item, index) => {
      const earlier = plan.slice(0, index).flatMap((other) => (other.rest ? [other.rest] : []));
      for (const point of item.path)
        for (const rest of earlier)
          expect(Math.abs(point.x - rest.x) >= 30 || Math.abs(point.y - rest.y) >= 40, `${actors[index]?.key}`).toBe(
            true,
          );
    });
    // 脱身的人仍然走到门口出门
    expect(plan[1]?.path.at(-1)).toEqual({ x: 318, y: 272 });
    expect(plan[5]?.path.at(-1)).toEqual({ x: 318, y: 272 });
  });
});

describe("快照按版本号收", () => {
  it("晚到的旧版本丢掉，同一局的新版本替换", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ANAN },
      "GET /api/groups/g1/messages": timeline(INVITE),
      "GET /api/groups/g1/game": {
        body: snap(game({ revision: 5, seats: [seat(XIAOQIAO, 1), seat(ASEN, 2)] }), SPECTATOR),
      },
      "GET /api/groups/g1/games/game1": {
        body: snap(game({ revision: 5, seats: [seat(XIAOQIAO, 1), seat(ASEN, 2)] }), SPECTATOR),
      },
    });
    openGroup();
    const card = await screen.findByRole("region", { name: "这关怎么过？" });
    await within(card).findByText(/已加入 2\/8 人/);
    act(() => acceptSnapshot("g1", snap(game({ revision: 3 }), SPECTATOR)));
    expect(within(card).getByText(/已加入 2\/8 人/)).toBeTruthy();
    act(() =>
      acceptSnapshot(
        "g1",
        snap(game({ revision: 6, seats: [seat(XIAOQIAO, 1), seat(ASEN, 2), seat(AHE, 3)] }), SPECTATOR),
      ),
    );
    expect(within(card).getByText(/已加入 3\/8 人/)).toBeTruthy();
    expect(within(card).getByText(/3 轮约 4 分半/)).toBeTruthy();
    expect(card.textContent).not.toContain("约 4 分钟");
  });
});

describe("发起和报名（W01–W09）", () => {
  it("输入栏“＋”→ 群活动 → 预览 → 发到群里：群里出现报名卡，发起人自动报名", async () => {
    let created = false;
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: XIAOQIAO },
      "GET /api/groups/g1/messages": () => (created ? timeline(INVITE) : timeline()),
      "GET /api/groups/g1/messages?after=m1": timeline(),
      "GET /api/groups/g1/game": () => ({
        body: snap(created ? game() : null, created ? { ...PLAYER, role: "host" } : null),
      }),
      "POST /api/groups/g1/game": () => {
        created = true;
        return { status: 201, body: snap(game(), { ...PLAYER, role: "host" }) };
      },
    });
    openGroup();
    await screen.findByText("没有消息");
    fireEvent.click(button("群活动"));
    const entry = await screen.findByRole("dialog", { name: "群活动" });
    const row = within(entry).getByRole("button", { name: /这关怎么过？/ });
    expect(row.textContent).toContain("2–8 人 · 3 轮约 4–5 分钟");
    fireEvent.click(row);
    const preview = await screen.findByRole("dialog", { name: "这关怎么过？" });
    expect(preview.textContent).toContain("3 轮约 4–5 分钟");
    expect(preview.textContent).not.toContain("约 4 分钟");
    fireEvent.click(within(preview).getByRole("button", { name: "发到群里" }));
    const card = await screen.findByRole("region", { name: "这关怎么过？" });
    expect(server.calls.filter((call) => call.key === "POST /api/groups/g1/game")).toHaveLength(1);
    expect(within(card).getByText("报名中")).toBeTruthy();
    expect(within(card).getByText(/已加入 1\/8 人 · 还差 1 人/)).toBeTruthy();
    // 报名卡写的是从已加入人数到满员的实际时长范围，不再写“约 4 分钟”
    expect(within(card).getByText(/3 轮约 4–5 分钟 · \d:\d\d 后截止报名/)).toBeTruthy();
    // 发起人：取消 ｜ 开始（满 2 人才可点）
    expect(within(card).getByRole("button", { name: "开始" }).hasAttribute("disabled")).toBe(true);
    expect(within(card).getByRole("button", { name: "取消" })).toBeTruthy();
  });

  it("旁观者点“加入游戏”：提交中写“正在加入…”，加入后变成“退出报名 / 等待开始”", async () => {
    let resolveJoin: (value: Reply) => void = () => {};
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ASEN },
      "GET /api/groups/g1/messages": timeline(INVITE),
      "GET /api/groups/g1/game": { body: snap(game(), SPECTATOR) },
      "GET /api/groups/g1/games/game1": { body: snap(game(), SPECTATOR) },
    });
    const joined = snap(game({ revision: 2, seats: [seat(XIAOQIAO, 1), seat(ASEN, 2)] }), PLAYER);
    openGroup();
    const card = await screen.findByRole("region", { name: "这关怎么过？" });
    await within(card).findByRole("button", { name: "加入游戏" });
    const pending = new Promise<Reply>((resolve) => {
      resolveJoin = resolve;
    });
    const original = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url) === "/api/groups/g1/games/game1/join") {
        const reply = await pending;
        return new Response(JSON.stringify(reply === "network" ? {} : reply.body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return original ? original(url, init) : new Response("{}", { status: 404 });
    });
    fireEvent.click(within(card).getByRole("button", { name: "加入游戏" }));
    expect(await within(card).findByRole("button", { name: "正在加入…" })).toBeTruthy();
    await act(async () => resolveJoin({ body: joined }));
    expect(await within(card).findByRole("button", { name: "退出报名" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "等待开始" }).hasAttribute("disabled")).toBe(true);
    expect(within(card).getByText(/已加入 2\/8 人/)).toBeTruthy();
  });
});

describe("作答（W10–W16b、E01）", () => {
  const answering = (answered = false) =>
    game({
      phase: "answering",
      roundNo: 1,
      revision: 4,
      deadlineAt: iso(44),
      startedAt: iso(-60),
      seats: [seat(XIAOQIAO, 1), seat(ASEN, 2, answered), seat(AHE, 3)],
      rounds: [round()],
    });
  const routes = (extra: Record<string, unknown> = {}) => ({
    "GET /api/groups/g1": GROUP,
    "GET /api/me": { body: ASEN },
    "GET /api/groups/g1/messages": timeline(INVITE),
    "GET /api/groups/g1/game": { body: snap(answering(), PLAYER) },
    "GET /api/groups/g1/games/game1": { body: snap(answering(), PLAYER) },
    ...extra,
  });

  it("收起面板保留本轮答题草稿，群聊输入框草稿不变；第一次交卷先确认，交卷后只有自己看到答案", async () => {
    writeDraft(draftKeys.message("g1"), "等我一下，正在想");
    const server = fakeServer(
      routes({
        "POST /api/groups/g1/games/game1/answers": (body: Record<string, unknown> | undefined) => ({
          status: 201,
          body: {
            receipt: { roundId: "r1", status: "submitted", text: body?.text, submittedAt: iso(0) },
            snapshot: snap(answering(true), {
              ...PLAYER,
              currentAnswer: { roundId: "r1", status: "submitted", text: String(body?.text), submittedAt: iso(0) },
            }),
          },
        }),
      }) as never,
    );
    openGroup();
    // 活动条：第 1/3 轮 · 倒计时 · 未交卷
    const bar = await screen.findByRole("button", { name: /这关怎么过？ · 第 1\/3 轮/ });
    expect(bar.textContent).toContain("未交卷");
    fireEvent.click(bar);
    const panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    expect(within(panel).getByText("第 1/3 轮 · 作答中")).toBeTruthy();
    expect(within(panel).getByRole("timer").textContent).toMatch(/0:4\d/);
    const box = within(panel).getByLabelText("写下你的办法") as HTMLTextAreaElement;
    expect(box.maxLength).toBe(80);
    fireEvent.change(box, { target: { value: "把自己登记成失物\n再打电话" } });
    expect(box.value).toBe("把自己登记成失物再打电话");
    expect(within(panel).getByText("12/80")).toBeTruthy();
    // 收起回群聊：草稿两份各自留着
    fireEvent.click(within(panel).getByRole("button", { name: "收起" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "这关怎么过？" })).toBeNull());
    expect((screen.getByLabelText("发消息") as HTMLInputElement).value).toBe("等我一下，正在想");
    fireEvent.click(screen.getByRole("button", { name: /这关怎么过？ · 第 1\/3 轮/ }));
    const again = await screen.findByRole("dialog", { name: "这关怎么过？" });
    expect((within(again).getByLabelText("写下你的办法") as HTMLTextAreaElement).value).toBe(
      "把自己登记成失物再打电话",
    );
    // 本局第一次交卷：先确认
    fireEvent.click(within(again).getByRole("button", { name: "交卷" }));
    const confirm = await screen.findByRole("dialog", { name: "交卷后不能修改" });
    expect(server.calls.some((call) => call.key.startsWith("POST /api/groups/g1/games/game1/answers"))).toBe(false);
    fireEvent.click(within(confirm).getByRole("button", { name: "交卷" }));
    await within(again).findByText("我的答案 · 揭晓前只有我能看到");
    const sent = server.calls.find((call) => call.key === "POST /api/groups/g1/games/game1/answers");
    expect(sent?.body).toMatchObject({ roundId: "r1", text: "把自己登记成失物再打电话" });
    expect(String(sent?.body?.requestId)).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(within(again).getByText("已交卷")).toBeTruthy();
    expect(readDraft(draftKeys.game("game1", "r1"))).toBeNull();
    expect(readDraft(draftKeys.message("g1"))).toBe("等我一下，正在想");
  });

  it("交卷断网：面板里提示“没交上，网络断了”，草稿留着，按钮变“重新交卷”，重发用同一个请求编号", async () => {
    const replies: Reply[] = [
      "network",
      {
        status: 201,
        body: {
          receipt: { roundId: "r1", status: "submitted", text: "走正门", submittedAt: iso(0) },
          snapshot: snap(answering(true), {
            ...PLAYER,
            currentAnswer: { roundId: "r1", status: "submitted", text: "走正门", submittedAt: iso(0) },
          }),
        },
      },
    ];
    const server = fakeServer(routes({ "POST /api/groups/g1/games/game1/answers": replies }) as never);
    act(() => acceptSnapshot("g1", snap(answering(), PLAYER)));
    openGroup();
    fireEvent.click(await screen.findByRole("button", { name: /这关怎么过？ · 第 1\/3 轮/ }));
    const panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    fireEvent.change(within(panel).getByLabelText("写下你的办法"), { target: { value: "走正门" } });
    fireEvent.click(within(panel).getByRole("button", { name: "交卷" }));
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "交卷后不能修改" })).getByRole("button", { name: "交卷" }),
    );
    expect(await within(panel).findByText("没交上，网络断了")).toBeTruthy();
    expect((within(panel).getByLabelText("写下你的办法") as HTMLTextAreaElement).value).toBe("走正门");
    fireEvent.click(within(panel).getByRole("button", { name: "重新交卷" }));
    await within(panel).findByText("我的答案 · 揭晓前只有我能看到");
    const posts = server.calls.filter((call) => call.key === "POST /api/groups/g1/games/game1/answers");
    expect(posts).toHaveLength(2);
    expect(posts[1]?.body?.requestId).toBe(posts[0]?.body?.requestId);
  });

  it("面板开着时约 2 秒读一次快照，收起就停", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const server = fakeServer(routes() as never);
      openGroup();
      fireEvent.click(await screen.findByRole("button", { name: /这关怎么过？ · 第 1\/3 轮/ }));
      const panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
      const reads = () => server.calls.filter((call) => call.key === "GET /api/groups/g1/games/game1").length;
      // 打开面板马上读一次实时状态
      await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(1));
      const before = reads();
      await act(async () => {
        vi.advanceTimersByTime(GAME_PANEL_POLL_MS * 3);
      });
      expect(reads() - before).toBe(3);
      fireEvent.click(within(panel).getByRole("button", { name: "收起" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "这关怎么过？" })).toBeNull());
      const closed = reads();
      await act(async () => {
        vi.advanceTimersByTime(GAME_PANEL_POLL_MS * 3);
      });
      expect(reads()).toBe(closed);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("演绎和揭晓（W17–W18、A02–A12）", () => {
  const answers: GameRevealedAnswer[] = [
    {
      id: "a1",
      user: XIAOQIAO,
      status: "submitted",
      text: "我给自己贴上标签，再打电话叫他来领。",
      verdict: "escaped",
      ending: "阿森签了字。",
      score: 1,
      hidden: false,
      reactions: [],
      script: { beats: [{ actor: "helper", action: "arrive", prop: null, line: "阿森赶来签字" }], finale: "exit_door" },
    },
    {
      id: "a2",
      user: ASEN,
      status: "submitted",
      text: "广播说我下班了。",
      verdict: "stuck",
      ending: "门祝你下班愉快。",
      score: 0,
      hidden: false,
      reactions: [],
      script: {
        beats: [{ actor: "self", action: "use", prop: "radio", line: "广播：我下班了" }],
        finale: "door_refuse",
      },
    },
  ];
  /** 演绎开始了 at 秒（服务端时间）。 */
  const revealing = (at: number) =>
    game({
      phase: "revealing",
      roundNo: 1,
      revision: 9,
      deadlineAt: iso(-at + 25),
      seats: [seat(XIAOQIAO, 1), seat(ASEN, 2), seat(AHE, 3)],
      rounds: [
        round({
          status: "revealed",
          revealedAt: iso(-at),
          answeredCount: 2,
          answers,
          reveal: {
            startAt: iso(-at),
            openingSeconds: 2,
            order: ["a1", "a2"],
            turnSeconds: 6,
            maxBeats: 3,
            closingSeconds: 1,
            overviewAt: iso(-at + 15),
          },
        }),
      ],
    });

  it("重开面板直接接上当前这一拍；“看全部结果”只对自己生效，进总览，超时的标“超时”", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ANAN },
      "GET /api/groups/g1/messages": timeline(INVITE),
      "GET /api/groups/g1/game": { body: snap(revealing(9), SPECTATOR) },
      "GET /api/groups/g1/games/game1": { body: snap(revealing(9), SPECTATOR) },
    });
    openGroup();
    fireEvent.click(await screen.findByRole("button", { name: /这关怎么过？ · 第 1\/3 轮/ }));
    const panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    // 开场 2 + 每人 6：第 9 秒是第 2 位阿森
    expect(within(panel).getByText("第 1/3 轮 · 演绎 2/2")).toBeTruthy();
    expect(within(panel).getByRole("img", { name: "第 1 轮演绎" })).toBeTruthy();
    // 演绎中只看舞台，轮次切换条到总览再出现
    expect(within(panel).queryByRole("group", { name: "轮次" })).toBeNull();
    const caption = panel.querySelector(".game-turn") as HTMLElement;
    expect(within(caption).getByText("阿森")).toBeTruthy();
    // 念办法的框不是输入框，也没有光标
    expect(caption.querySelector("input, textarea, [contenteditable]")).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "看全部结果" }));
    expect(await within(panel).findByText("第 1/3 轮 · 揭晓")).toBeTruthy();
    const cards = panel.querySelectorAll(".game-answer-card");
    expect([...cards].map((card) => card.textContent)).toEqual([
      expect.stringContaining("小乔脱身 +1我给自己贴上标签"),
      expect.stringContaining("阿森被困广播说我下班了。"),
      expect.stringContaining("阿禾超时"),
    ]);
    expect(within(panel).getByRole("button", { name: /重看演绎/ })).toBeTruthy();
  });
});

describe("结算（W22、W23）", () => {
  it("结算后面板先看总分：结论、名次、每轮 ✓ ✗ –；群里的战报可以“再来一局”", async () => {
    const settledGame = game({
      phase: "settled",
      roundNo: 3,
      revision: 30,
      deadlineAt: null,
      endedAt: iso(-1),
      seats: [
        { ...seat(XIAOQIAO, 1), score: 2 },
        { ...seat(ASEN, 2), score: 1 },
      ],
      rounds: [1, 2, 3].map((roundNo) =>
        round({
          id: `r${roundNo}`,
          roundNo,
          status: "revealed",
          revealedAt: iso(-100 + roundNo * 20),
          answers: [
            {
              id: `q${roundNo}`,
              user: XIAOQIAO,
              status: "submitted",
              text: "办法",
              verdict: roundNo === 2 ? "stuck" : "escaped",
              ending: "结局",
              script: null,
              score: roundNo === 2 ? 0 : 1,
              hidden: false,
              reactions: [],
            },
            ...(roundNo === 3
              ? []
              : [
                  {
                    id: `s${roundNo}`,
                    user: ASEN,
                    status: roundNo === 1 ? ("skipped" as const) : ("submitted" as const),
                    text: roundNo === 1 ? null : "走正门",
                    verdict: roundNo === 1 ? null : ("escaped" as const),
                    ending: roundNo === 1 ? null : "门开了",
                    script: null,
                    score: roundNo === 1 ? 0 : 1,
                    hidden: false,
                    reactions: [],
                  },
                ]),
          ],
        }),
      ),
      report: {
        outcome: "champions",
        champions: [XIAOQIAO],
        standings: [
          { user: XIAOQIAO, seatNo: 1, score: 2, quit: false },
          { user: ASEN, seatNo: 2, score: 1, quit: false },
        ],
        createdAt: iso(-1),
        highlight: null,
      },
    });
    const server = fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ANAN },
      "GET /api/groups/g1/messages": timeline(INVITE, { ...INVITE, id: "m2", notice: "game_report" }),
      "GET /api/groups/g1/game": { body: snap(null, null) },
      "GET /api/groups/g1/games/game1": { body: snap(settledGame, SPECTATOR) },
      "POST /api/groups/g1/game": {
        status: 201,
        body: snap(game({ id: "game2", host: ANAN, seats: [seat(ANAN, 1)] }), { ...PLAYER, role: "host" }),
      },
    });
    openGroup();
    const report = await screen.findByRole("region", { name: "战报" });
    expect(within(report).getByText("小乔获胜")).toBeTruthy();
    expect(report.textContent).toContain("小乔 2 分");
    fireEvent.click(within(report).getByRole("button", { name: "看完整战报" }));
    const panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    expect(within(panel).getByRole("button", { name: "总分", pressed: true })).toBeTruthy();
    expect(within(panel).getByText("小乔获胜")).toBeTruthy();
    const rows = within(panel).getAllByRole("listitem");
    expect(
      rows.map((row) => [...row.querySelectorAll(".game-mark")].map((mark) => mark.getAttribute("data-mark"))),
    ).toEqual([
      ["escaped", "stuck", "escaped"],
      ["none", "escaped", "none"],
    ]);
    fireEvent.click(within(panel).getByRole("button", { name: "再来一局" }));
    await waitFor(() => expect(server.calls.some((call) => call.key === "POST /api/groups/g1/game")).toBe(true));
  });
});

describe("已结束的对局、卡片变高（V-186、V-187）", () => {
  const cancelled = game({ phase: "cancelled", revision: 4, deadlineAt: null, endedAt: iso(-5) });
  const routes = () => ({
    "GET /api/groups/g1": GROUP,
    "GET /api/me": { body: ANAN },
    "GET /api/groups/g1/messages": timeline(INVITE),
    "GET /api/groups/g1/game": { body: snap(null, null) },
    "GET /api/groups/g1/games/game1": { body: snap(cancelled, SPECTATOR) },
  });

  it("面板打开的是已经结束的一局：读到以后不再每 2 秒轮询", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const server = fakeServer(routes() as never);
      openGroup();
      const card = await screen.findByRole("region", { name: "这关怎么过？" });
      await within(card).findByText("已取消");
      fireEvent.click(within(card).getByRole("button", { name: "打开这关怎么过？" }));
      const panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
      expect(within(panel).getAllByText("小乔取消了这局").length).toBeGreaterThan(0);
      const reads = () => server.calls.filter((call) => call.key === "GET /api/groups/g1/games/game1").length;
      const before = reads();
      await act(async () => {
        vi.advanceTimersByTime(GAME_PANEL_POLL_MS * 5);
      });
      expect(reads()).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it("停在最下面时，群活动卡片读到快照变高了也接着滚到最下面；往上翻着的不动", async () => {
    const observed: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observed.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    fakeServer(routes() as never);
    openGroup();
    await screen.findByRole("region", { name: "这关怎么过？" });
    // 卡片的 ResizeObserver 在 effect 里注册，卡片画出来时不一定已经注册：等注册了再断言。
    await waitFor(() => expect(observed.length).toBeGreaterThan(0));
    const scrollTo = vi.mocked(window.scrollTo);
    scrollTo.mockClear();
    act(() => {
      for (const callback of observed) callback();
    });
    expect(scrollTo).toHaveBeenCalled();
    // 往上翻了：不再拉回最下面
    Object.defineProperty(document.documentElement, "scrollHeight", { value: 5000, configurable: true });
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    scrollTo.mockClear();
    act(() => {
      for (const callback of observed) callback();
    });
    expect(scrollTo).not.toHaveBeenCalled();
    Reflect.deleteProperty(document.documentElement, "scrollHeight");
  });

  it.each([
    ["页面比屏幕高", 5000],
    ["卡片还没读到、整页不满一屏", 0],
  ])("上次停在本页第一条、这一页有群活动卡片：回来后卡片变高也不跳到最新处（%s，FEY-C-109）", async (_case, height) => {
    const observed: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observed.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const first = {
      kind: "text",
      id: "m0",
      groupId: "g1",
      author: XIAOQIAO,
      text: "下午谁有空",
      createdAt: "2026-12-20T13:05:00.000Z",
      reactions: { closed: false, counts: [] },
    };
    window.localStorage.setItem(
      "fey.groupView.g1",
      JSON.stringify({ view: "timeline", anchors: { timeline: { itemId: "m0", createdAt: first.createdAt } } }),
    );
    // 回到第一条时停在顶部，回到顶部不会触发滚动事件；不满一屏时按位置算还“在最下面”。
    Object.defineProperty(document.documentElement, "scrollHeight", { value: height, configurable: true });
    try {
      fakeServer({ ...routes(), "GET /api/groups/g1/messages": timeline(first, INVITE) } as never);
      openGroup();
      await screen.findByText("下午谁有空");
      await screen.findByRole("region", { name: "这关怎么过？" });
      await waitFor(() => expect(observed.length).toBeGreaterThan(0));
      const scrollTo = vi.mocked(window.scrollTo);
      if (height > 0) expect(scrollTo).not.toHaveBeenCalledWith(0, height);
      scrollTo.mockClear();
      act(() => {
        for (const callback of observed) callback();
      });
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(document.documentElement, "scrollHeight");
    }
  });
});

describe("答案上的互动（FEY-C-105）", () => {
  const reactions = (counts: [number, number, number, number], mine: string[] = []) =>
    GAME_ANSWER_REACTIONS.map((emoji, index) => ({ emoji, count: counts[index] ?? 0, mine: mine.includes(emoji) }));

  const ANSWER_QIAO: GameRevealedAnswer = {
    id: "a1",
    user: XIAOQIAO,
    status: "submitted",
    text: "我给自己贴上「阿森丢失的队友」，再打电话叫他来领。",
    verdict: "escaped",
    ending: "阿森签了字，柜台还附赠了一个队友防丢挂件。",
    script: null,
    score: 1,
    hidden: false,
    reactions: reactions([0, 1, 0, 0]),
  };
  const ANSWER_SEN: GameRevealedAnswer = {
    id: "a2",
    user: ASEN,
    status: "submitted",
    text: "我用广播宣布自己已经下班，然后走正门。",
    verdict: "stuck",
    ending: "门祝你下班愉快，然后问你的主人什么时候来。",
    script: null,
    score: 0,
    hidden: false,
    reactions: reactions([3, 0, 1, 0]),
  };

  /** 打完的一局：第 1 轮小乔、阿森都交了卷。 */
  const settled = (patch: { sen?: Partial<GameRevealedAnswer>; highlight?: boolean; revision?: number } = {}) =>
    game({
      phase: "settled",
      roundNo: 1,
      revision: patch.revision ?? 30,
      deadlineAt: null,
      endedAt: iso(-1),
      seats: [
        { ...seat(XIAOQIAO, 1), score: 1 },
        { ...seat(ASEN, 2), score: 0 },
      ],
      rounds: [
        round({
          status: "revealed",
          revealedAt: iso(-60),
          answeredCount: 2,
          answers: [ANSWER_QIAO, { ...ANSWER_SEN, ...patch.sen }],
        }),
      ],
      report: {
        outcome: "champions",
        champions: [XIAOQIAO],
        standings: [
          { user: XIAOQIAO, seatNo: 1, score: 1, quit: false },
          { user: ASEN, seatNo: 2, score: 0, quit: false },
        ],
        createdAt: iso(-1),
        highlight:
          patch.highlight === false
            ? null
            : {
                answerId: "a2",
                roundId: "r1",
                roundNo: 1,
                user: ASEN,
                text: ANSWER_SEN.text ?? "",
                verdict: "stuck",
                reactors: 4,
              },
      },
    });

  const REPORT_ITEM: GameTimelineItem = { ...INVITE, id: "m2", notice: "game_report" };

  const base = (
    me: GameMe,
    current: () => GameState,
    extra: Record<string, Parameters<typeof fakeServer>[0][string]>,
  ) =>
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ANAN },
      "GET /api/groups/g1/messages": timeline(INVITE, REPORT_ITEM),
      "GET /api/groups/g1/messages?after=m2": timeline(),
      "GET /api/groups/g1/game": { body: snap(null, null) },
      "GET /api/groups/g1/games/game1": () => ({ body: snap(current(), me) }),
      ...extra,
    });

  /** 从战报打开面板，切到第 1 轮。 */
  async function openRound() {
    openGroup();
    const report = await screen.findByRole("region", { name: "战报" });
    // 战报卡先只有卡头，读到对局快照才有按钮（V-190）：等按钮出现再点。
    fireEvent.click(await within(report).findByRole("button", { name: "看完整战报" }));
    const panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    fireEvent.click(within(panel).getByRole("button", { name: "第 1 轮" }));
    return panel;
  }

  const cardOf = (panel: HTMLElement, answerId: string) =>
    panel.querySelector(`[data-answer-id="${answerId}"]`) as HTMLElement;

  it("用例 09：四个表情常驻，点了就提交，再点同一个撤回；没回应上撤回本机计数并提示，可以重试", async () => {
    let current = settled();
    let tries = 0;
    const server = base(SPECTATOR, () => current, {
      "POST /api/groups/g1/games/game1/answers/a2/reactions": () => {
        tries += 1;
        if (tries === 2) return "network";
        current =
          tries === 1
            ? settled({ sen: { reactions: reactions([3, 1, 1, 0], ["👏"]) }, revision: 31 })
            : settled({ sen: { reactions: reactions([3, 0, 1, 0]) }, revision: 32 });
        return { body: snap(current, SPECTATOR) };
      },
    });
    const panel = await openRound();
    const card = cardOf(panel, "a2");
    const chips = within(card).getAllByRole("button", { pressed: false });
    expect(chips.map((chip) => chip.getAttribute("aria-label"))).toEqual(["😂 3", "👏", "🤯 1", "❤️"]);

    fireEvent.click(within(card).getByRole("button", { name: "👏" }));
    expect(await within(card).findByRole("button", { name: "👏 1", pressed: true })).toBeTruthy();
    expect(server.calls.at(-1)?.body).toEqual({ emoji: "👏", active: true });

    // 再点一次是撤回：网络断了就撤回本机计数，顶部提示“没回应上 · 重试”
    fireEvent.click(within(card).getByRole("button", { name: "👏 1", pressed: true }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("没回应上");
    expect(server.calls.at(-1)?.body).toEqual({ emoji: "👏", active: false });
    expect(within(card).getByRole("button", { name: "👏 1", pressed: true })).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    expect(await within(card).findByRole("button", { name: "👏", pressed: false })).toBeTruthy();
    expect(server.calls.filter((call) => call.key.endsWith("/a2/reactions"))).toHaveLength(3);
    // 积分不变
    expect(current.seats.map((s) => s.score)).toEqual([1, 0]);
  });

  it("引用到群聊：收起面板，输入栏上方出现引用条，取消就不发、原有草稿不变；发出后气泡上方是引用小卡，点开回到那一轮那一条", async () => {
    writeDraft(draftKeys.message("g1"), "等我一下");
    const sent: TextTimelineItem = {
      kind: "text",
      id: "m3",
      groupId: "g1",
      author: ANAN,
      text: "明天打卡机也这么问你",
      createdAt: iso(0),
      reactions: { closed: false, counts: [] },
      gameQuote: {
        gameId: "game1",
        roundId: "r1",
        roundNo: 1,
        answerId: "a2",
        title: "失物招领处",
        hidden: false,
        expired: false,
        author: ASEN,
        text: ANSWER_SEN.text,
        verdict: "stuck",
        ending: ANSWER_SEN.ending,
      },
    };
    const server = base(SPECTATOR, () => settled(), {
      "POST /api/groups/g1/messages": { status: 201, body: sent },
    });
    let panel = await openRound();
    fireEvent.click(within(cardOf(panel, "a2")).getByRole("button", { name: "引用到群聊" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "这关怎么过？" })).toBeNull());
    const quoteBar = document.querySelector(".composer__quote") as HTMLElement;
    expect(quoteBar.textContent).toContain("引用 · 失物招领处 · 阿森");
    expect(quoteBar.textContent).toContain("被困。");
    const input = screen.getByLabelText("发消息") as HTMLInputElement;
    expect(input.value).toBe("等我一下");
    // 取消：不发送，草稿不变
    fireEvent.click(screen.getByRole("button", { name: "取消引用" }));
    expect(document.querySelector(".composer__quote")).toBeNull();
    expect(input.value).toBe("等我一下");
    expect(server.calls.some((call) => call.key === "POST /api/groups/g1/messages")).toBe(false);

    fireEvent.click(
      await within(await screen.findByRole("region", { name: "战报" })).findByRole("button", { name: "看完整战报" }),
    );
    panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    fireEvent.click(within(panel).getByRole("button", { name: "第 1 轮" }));
    fireEvent.click(within(cardOf(panel, "a2")).getByRole("button", { name: "引用到群聊" }));
    await waitFor(() => expect(document.querySelector(".composer__quote")).toBeTruthy());
    fireEvent.change(input, { target: { value: "明天打卡机也这么问你" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(server.calls.some((call) => call.key === "POST /api/groups/g1/messages")).toBe(true));
    const post = server.calls.find((call) => call.key === "POST /api/groups/g1/messages");
    expect(post?.body).toMatchObject({ text: "明天打卡机也这么问你", gameQuote: { gameId: "game1", answerId: "a2" } });
    expect(document.querySelector(".composer__quote")).toBeNull();

    const card = await waitFor(() => {
      const found = document.querySelector(".game-quote") as HTMLElement | null;
      if (!found) throw new Error("还没有引用小卡");
      return found;
    });
    expect(card.textContent).toContain("这关怎么过？ · 失物招领处");
    expect(card.textContent).toContain("阿森：我用广播宣布自己已经下班");
    fireEvent.click(card);
    panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    expect(within(panel).getByRole("button", { name: "第 1 轮", pressed: true })).toBeTruthy();
    await waitFor(() => expect(cardOf(panel, "a2").hasAttribute("data-focus")).toBe(true));
  });

  it("举报答案或 AI 结局，提交后提示已举报；群创建者多一项隐藏，隐藏后只剩占位；不能举报自己的答案", async () => {
    let current = settled();
    const moderator: GameMe = { ...SPECTATOR, moderator: true };
    const server = base(moderator, () => current, {
      "POST /api/groups/g1/games/game1/answers/a2/reports": { status: 201, body: { reported: true } },
      "POST /api/groups/g1/games/game1/answers/a2/hide": () => {
        current = settled({
          sen: { hidden: true, user: null, text: null, ending: null, reactions: [] },
          highlight: false,
          revision: 31,
        });
        return { body: snap(current, moderator) };
      },
    });
    const panel = await openRound();
    fireEvent.click(within(cardOf(panel, "a2")).getByRole("button", { name: "更多" }));
    let menu = await screen.findByRole("dialog", { name: "更多" });
    expect(
      within(menu)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["举报这条答案", "举报 AI 结局", "隐藏这条", "取消"]);
    fireEvent.click(within(menu).getByRole("button", { name: "举报这条答案" }));
    expect((await screen.findByRole("status")).textContent).toContain("已举报");
    expect(server.calls.find((call) => call.key.endsWith("/a2/reports"))?.body).toEqual({ part: "answer" });

    fireEvent.click(within(cardOf(panel, "a2")).getByRole("button", { name: "更多" }));
    menu = await screen.findByRole("dialog", { name: "更多" });
    fireEvent.click(within(menu).getByRole("button", { name: "隐藏这条" }));
    const confirm = await screen.findByRole("dialog", { name: "隐藏这条？" });
    fireEvent.click(within(confirm).getByRole("button", { name: "隐藏" }));
    await waitFor(() => expect(cardOf(panel, "a2").textContent).toBe("这条内容已被隐藏"));
    expect(panel.textContent).not.toContain("我用广播宣布自己已经下班");
    // 被隐藏的不带作者（FEY-C-111）：阿森不会被当成没交卷标“超时”
    expect(panel.textContent).not.toContain("超时");
    expect(panel.querySelectorAll(".game-answers > article")).toHaveLength(2);
    // 总分页的笑点跟着没了，分数不变
    fireEvent.click(within(panel).getByRole("button", { name: "总分" }));
    expect(within(panel).queryByText("本局笑点")).toBeNull();
    expect(panel.textContent).toContain("1 分");
  });

  it("自己的答案只能举报 AI 结局；不是群创建者没有隐藏", async () => {
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ASEN },
      "GET /api/groups/g1/messages": timeline(INVITE, REPORT_ITEM),
      "GET /api/groups/g1/game": { body: snap(null, null) },
      "GET /api/groups/g1/games/game1": { body: snap(settled(), { ...PLAYER, seatStatus: "joined" }) },
    });
    const panel = await openRound();
    expect(cardOf(panel, "a2").hasAttribute("data-mine")).toBe(true);
    fireEvent.click(within(cardOf(panel, "a2")).getByRole("button", { name: "更多" }));
    const menu = await screen.findByRole("dialog", { name: "更多" });
    expect(
      within(menu)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["举报 AI 结局", "取消"]);
  });

  it("对局过了回看期，引用小卡只剩题名和“已过回看期”，点不了（FEY-C-111）", async () => {
    const expiredQuote: TextTimelineItem = {
      kind: "text",
      id: "m3",
      groupId: "g1",
      author: ANAN,
      text: "笑死",
      createdAt: iso(-2),
      reactions: { closed: false, counts: [] },
      gameQuote: {
        gameId: "game1",
        roundId: "r1",
        roundNo: 1,
        answerId: "a2",
        title: "失物招领处",
        hidden: false,
        expired: true,
        author: null,
        text: null,
        verdict: null,
        ending: null,
      },
    };
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ANAN },
      "GET /api/groups/g1/messages": timeline(INVITE, expiredQuote),
      "GET /api/groups/g1/game": { body: snap(null, null) },
    });
    openGroup();
    const quote = await waitFor(() => {
      const found = document.querySelector(".game-quote") as HTMLElement | null;
      if (!found) throw new Error("还没有引用小卡");
      return found;
    });
    expect(quote.tagName).toBe("DIV");
    expect(quote.hasAttribute("data-hidden")).toBe(true);
    expect(quote.textContent).toBe("这关怎么过？ · 失物招领处已过回看期");
    fireEvent.click(quote);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("dialog", { name: "这关怎么过？" })).toBeNull();
  });

  it("本局笑点：结算页和群里的战报都有，点了直达原答案；被隐藏的引用只剩占位", async () => {
    const hiddenQuote: TextTimelineItem = {
      kind: "text",
      id: "m3",
      groupId: "g1",
      author: ANAN,
      text: "笑死",
      createdAt: iso(-2),
      reactions: { closed: false, counts: [] },
      gameQuote: {
        gameId: "game1",
        roundId: "r1",
        roundNo: 1,
        answerId: "a1",
        title: "失物招领处",
        hidden: true,
        expired: false,
        author: null,
        text: null,
        verdict: null,
        ending: null,
      },
    };
    fakeServer({
      "GET /api/groups/g1": GROUP,
      "GET /api/me": { body: ANAN },
      "GET /api/groups/g1/messages": timeline(INVITE, hiddenQuote, REPORT_ITEM),
      "GET /api/groups/g1/game": { body: snap(null, null) },
      "GET /api/groups/g1/games/game1": { body: snap(settled(), SPECTATOR) },
    });
    openGroup();
    const report = await screen.findByRole("region", { name: "战报" });
    const quote = document.querySelector(".game-quote") as HTMLElement;
    expect(quote.hasAttribute("data-hidden")).toBe(true);
    expect(quote.textContent).toBe("这关怎么过？ · 失物招领处这条内容已被隐藏");
    const row = await within(report).findByRole("button", { name: /本局笑点 · 阿森/ });
    expect(row.textContent).toContain("4 人回应");
    fireEvent.click(within(report).getByRole("button", { name: "看完整战报" }));
    let panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    const highlight = within(panel).getByRole("button", { name: /本局笑点/ });
    expect(highlight.textContent).toContain("阿森 · 第 1 轮 · 被困");
    fireEvent.click(highlight);
    expect(within(panel).getByRole("button", { name: "第 1 轮", pressed: true })).toBeTruthy();
    await waitFor(() => expect(cardOf(panel, "a2").hasAttribute("data-focus")).toBe(true));
    fireEvent.click(within(panel).getByRole("button", { name: "收起" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "这关怎么过？" })).toBeNull());
    // 群里的笑点行也直达
    fireEvent.click(row);
    panel = await screen.findByRole("dialog", { name: "这关怎么过？" });
    await waitFor(() => expect(cardOf(panel, "a2").hasAttribute("data-focus")).toBe(true));
  });
});
