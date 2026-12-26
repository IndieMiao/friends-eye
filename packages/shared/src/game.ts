/**
 * 群活动「这关怎么过？」（FEY-C-100）：对局、回合、交卷和战报接口的路径、请求和返回体，前后端共用。
 * 对局全部由服务端计时推进：发起人离线、手机关掉面板都不影响。答案在本轮揭晓前密封，任何接口都不下发别人的答案和判定。
 */

import type { AuthorRef } from "./account.js";

/** 一局的规则；开局时随对局存一份，改默认值不影响已经开着的局。 */
export interface GameRules {
  /** 至少几人才能开局。 */
  minPlayers: number;
  /** 最多几人参赛，观众不占名额。 */
  maxPlayers: number;
  /** 报名最多多少秒：到期满 minPlayers 人自动开局，否则过期。 */
  recruitSeconds: number;
  /** 每局几轮（几道题）。 */
  rounds: number;
  /** 每轮作答多少秒。 */
  answerSeconds: number;
  /** 判定最多多少秒，超时整轮作废（裁判掉线）。 */
  judgeSeconds: number;
  /** 作废的轮次（没有演绎，只显示提示）停留多少秒，然后进下一轮或结算。 */
  revealSeconds: number;
  /** 演绎开场（拉开幕布、回顾题目）多少秒（FEY-C-108）。 */
  revealOpeningSeconds: number;
  /** 每人一段演多久，按本轮上场的人数分档：取第一个 players 不小于人数的档。 */
  revealTurns: GameRevealTurnRule[];
  /** 演绎谢幕多少秒。 */
  revealClosingSeconds: number;
  /** 演绎结束后的总览停留多少秒，然后进下一轮或结算。 */
  revealOverviewSeconds: number;
  /** 答案最多几个字（去首尾空白后按字符计）。 */
  answerMaxLength: number;
}

/** 演绎每人一段的一档：上场不超过 players 人时，每人 seconds 秒，只演前 maxBeats 拍。 */
export interface GameRevealTurnRule {
  players: number;
  seconds: number;
  maxBeats: number;
}

/**
 * 首测默认值（方案第 4 节）。演绎的时长按 FEY-C-99 设计说明第 S.1 节：开场 2 秒 + 每人 6/5/4 秒 + 谢幕 1 秒，
 * 3 人一轮演 21 秒、8 人 35 秒，之后总览 10 秒。
 */
export const GAME_DEFAULTS: GameRules & {
  /** 结束后战报和对局能回看几天。 */
  reportRetentionDays: number;
  /** 选题时尽量避开本群最近几局用过的题。 */
  recentGamesToAvoid: number;
} = {
  minPlayers: 2,
  maxPlayers: 8,
  recruitSeconds: 120,
  rounds: 3,
  answerSeconds: 45,
  judgeSeconds: 12,
  revealSeconds: 20,
  revealOpeningSeconds: 2,
  revealTurns: [
    { players: 4, seconds: 6, maxBeats: 3 },
    { players: 6, seconds: 5, maxBeats: 3 },
    { players: 8, seconds: 4, maxBeats: 2 },
  ],
  revealClosingSeconds: 1,
  revealOverviewSeconds: 10,
  answerMaxLength: 80,
  reportRetentionDays: 7,
  recentGamesToAvoid: 2,
};

export const GAME_API_PATHS = {
  /** GET 本群当前的对局（没有进行中的返回 game=null）；POST 发起一局，群里已有进行中的就返回那一局。 */
  groupGame: (groupId: string) => `/api/groups/${groupId}/game`,
  /** GET 某一局的快照（进行中的，或结束后回看期内的）。 */
  game: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}`,
  /** POST 报名。 */
  join: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}/join`,
  /** POST 报名期退出报名；开局后退出本局（以后只旁观，保留已得分数）。 */
  leave: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}/leave`,
  /** POST 发起人在报名期提前开局（满 minPlayers 人）。 */
  start: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}/start`,
  /** POST 发起人在报名期取消。 */
  cancel: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}/cancel`,
  /** POST 群创建者中止进行中的对局（违规场次）。 */
  abort: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}/abort`,
  /** POST 交卷或跳过（GameAnswerRequest）。 */
  answers: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}/answers`,
  /** POST 举报某一轮的题目（GameScenarioReportRequest，FEY-C-106）；新记下 201，同一人重复举报同一道题 200。 */
  scenarioReports: (groupId: string, gameId: string) => `/api/groups/${groupId}/games/${gameId}/scenario-reports`,
  /**
   * POST 给一份已揭晓的答案贴表情或撤回（GameAnswerReactionRequest，FEY-C-105），返回最新快照。
   * 按要的状态写，重发不会多算；不影响计分。
   */
  answerReactions: (groupId: string, gameId: string, answerId: string) =>
    `/api/groups/${groupId}/games/${gameId}/answers/${answerId}/reactions`,
  /** POST 举报一份已揭晓的答案或它的 AI 结局（GameAnswerReportRequest）；新记下 201，同一人重复举报 200。 */
  answerReports: (groupId: string, gameId: string, answerId: string) =>
    `/api/groups/${groupId}/games/${gameId}/answers/${answerId}/reports`,
  /** POST 群创建者隐藏一份已揭晓的答案（连同结局），返回最新快照；面板、引用、战报都只显示占位，不重算分数。 */
  answerHide: (groupId: string, gameId: string, answerId: string) =>
    `/api/groups/${groupId}/games/${gameId}/answers/${answerId}/hide`,
} as const;

/** 答案上能贴的表情（FEY-C-105）：固定这四个，按这个顺序显示。 */
export const GAME_ANSWER_REACTIONS = ["😂", "👏", "🤯", "❤️"] as const;
export type GameAnswerReactionEmoji = (typeof GAME_ANSWER_REACTIONS)[number];

/** 一份答案上某个表情的计数；mine 是我贴了没有。 */
export interface GameAnswerReaction {
  emoji: GameAnswerReactionEmoji;
  count: number;
  mine: boolean;
}

/** active=true 贴上，false 撤回；已经是这个状态时什么都不改。 */
export interface GameAnswerReactionRequest {
  emoji: GameAnswerReactionEmoji;
  active: boolean;
}

/** answer 举报答案本身；ending 举报 AI 写的结局。 */
export type GameAnswerReportPart = "answer" | "ending";

export interface GameAnswerReportRequest {
  part: GameAnswerReportPart;
}

export interface GameAnswerReportResponse {
  reported: true;
}

/**
 * 引用到群聊（FEY-C-105）：发消息时带上对局和答案编号，服务端校验发的人看得到这份答案。
 * 消息里只存编号，不存答案的副本：读的时候按当时的状态给内容，原答案被隐藏后就只剩占位。
 */
export interface GameQuoteRef {
  gameId: string;
  answerId: string;
}

/**
 * 群聊消息上挂着的引用小卡：题名、作者、答案和结局。
 * hidden（原答案被群创建者隐藏）或 expired（对局过了回看期，FEY-C-111）时 author、text、verdict、ending 都为空，只显示占位。
 */
export interface GameQuote {
  gameId: string;
  roundId: string;
  roundNo: number;
  answerId: string;
  title: string;
  hidden: boolean;
  /** 对局过了回看期：和面板、单条答案接口一样按“不存在”处理，不给原文和结局。 */
  expired: boolean;
  author: AuthorRef | null;
  text: string | null;
  verdict: GameVerdict | null;
  ending: string | null;
}

/** 举报某一轮的题目：只能举报已经开始的轮次。结果不告诉举报人题目有没有下架。 */
export interface GameScenarioReportRequest {
  roundId: string;
}

export interface GameScenarioReportResponse {
  reported: true;
}

/**
 * recruiting 报名中 → answering 作答中 → judging 判定中 → revealing 揭晓中 → 下一轮 answering，或 settled 已结算。
 * cancelled 取消、expired 报名到期人不够、aborted 群创建者中止，都是终态；终态释放本群的对局名额。
 */
export type GamePhase =
  "recruiting" | "answering" | "judging" | "revealing" | "settled" | "cancelled" | "expired" | "aborted";

export const GAME_ACTIVE_PHASES: readonly GamePhase[] = ["recruiting", "answering", "judging", "revealing"];

/** joined 参赛中；quit 开局后主动退出（只旁观，保留分数，不参与冠军评选）；left_group 离群。 */
export type GameSeatStatus = "joined" | "quit" | "left_group";

export interface GameSeat {
  user: AuthorRef;
  /** 报名顺序，从 1 起。 */
  seatNo: number;
  status: GameSeatStatus;
  /** 已揭晓各轮的得分合计；没揭晓的轮次不算。 */
  score: number;
  /** 本轮交卷或跳过了没有（只有这一个是非，不带内容）；不在作答或判定阶段时为 false。 */
  answered: boolean;
}

/** 题面里提到的道具：id 给剧情引用，name 给人看。 */
export interface GameProp {
  id: string;
  name: string;
}

/** 演绎的舞台（FEY-C-108）：每道题出题时写好，不由 AI 生成。 */
export interface GameStage {
  /** 对应场景素材。 */
  id: string;
  props: GameProp[];
  /** 出口，剧情的道具也可以指向它；现在都是 door。 */
  exits: string[];
}

/** 给玩家看的题目。 */
export interface GameScenarioInfo {
  id: string;
  version: number;
  title: string;
  prompt: string;
  /** 演绎的舞台；升级前开的局没有，为 null。 */
  stage: GameStage | null;
}

export type GameVerdict = "escaped" | "stuck";

/** self 作答的人；helper 一个不具名的“朋友”小人，不指向任何玩家。 */
export type GameBeatActor = "self" | "helper";

/** 剧情一拍能用的动作（FEY-C-99 设计说明第 J 节）；arrive 只给 helper。 */
export const GAME_BEAT_ACTIONS = [
  "walk_to",
  "use",
  "call",
  "shout",
  "hide",
  "wear",
  "write",
  "give",
  "push",
  "wait",
  "transform",
  "arrive",
] as const;
export type GameBeatAction = (typeof GAME_BEAT_ACTIONS)[number];

/** 结局动画，和判定配对：脱身只能用 escaped 里的，被困只能用 stuck 里的。 */
export const GAME_FINALES = {
  escaped: ["exit_door", "carried_out", "slip_out", "disguise_walk"],
  stuck: ["tagged_shelf", "door_refuse", "caged", "loop_back", "fall_asleep"],
} as const satisfies Record<GameVerdict, readonly string[]>;
export type GameFinale = (typeof GAME_FINALES)[GameVerdict][number];

/** 剧情的一拍。 */
export interface GameBeat {
  actor: GameBeatActor;
  action: GameBeatAction;
  /** 本题舞台上的道具 id、出口（door），或者不用道具（null）。 */
  prop: string | null;
  /** 这一拍的气泡字，最多 12 个字。 */
  line: string;
}

/** 一份答案的演绎剧本：1–3 拍加一个结局动画。AI 给的不合格时服务端换成兜底剧本，判定和得分不受影响。 */
export interface GameScript {
  beats: GameBeat[];
  finale: GameFinale;
}

/**
 * 已揭晓的一份答案。跳过的 text、verdict、ending、script 都为空，得 0 分。
 * 被群创建者隐藏的（hidden）user、text、ending、script 都为空，没有回应，判定和得分照旧（不重算分数）；
 * 为了不按座位顺序对出作者，被隐藏的排在本轮其余答案后面（FEY-C-111）。
 */
export interface GameRevealedAnswer {
  id: string;
  /** 作者；被隐藏的为空（FEY-C-111）。 */
  user: AuthorRef | null;
  status: "submitted" | "skipped";
  text: string | null;
  verdict: GameVerdict | null;
  ending: string | null;
  /** 演绎剧本；和答案、判定一样，本轮揭晓前不下发。 */
  script: GameScript | null;
  score: number;
  hidden: boolean;
  /** 表情回应（FEY-C-105），交了卷又没被隐藏的才有，四个表情按 GAME_ANSWER_REACTIONS 的顺序都在；其余为空。 */
  reactions: GameAnswerReaction[];
}

/**
 * 一轮演绎的播放时间表，全由服务端定好，所有人看到同一拍：播放进度 = 服务端时间 − startAt。
 * 开场 openingSeconds 秒，按 order 每人 turnSeconds 秒，谢幕 closingSeconds 秒，到 overviewAt 进入总览，
 * 总览到对局的 deadlineAt 为止。
 */
export interface GameRevealPlan {
  startAt: string;
  openingSeconds: number;
  /** 出场顺序（答案 id），服务端随机排好；跳过的人不上场。 */
  order: string[];
  turnSeconds: number;
  /** 每人只演剧本的前几拍（7–8 人时 2 拍）。 */
  maxBeats: number;
  closingSeconds: number;
  overviewAt: string;
}

/**
 * answering 作答中；judging 判定中；revealed 已揭晓（answers 有内容）；
 * void 本轮作废：no_answers 大家都没交出有效答案，judge_offline 裁判掉线（不公开答案、不加分）。
 */
export type GameRoundStatus = "answering" | "judging" | "revealed" | "void";
export type GameRoundVoidReason = "no_answers" | "judge_offline";

export interface GameRoundInfo {
  id: string;
  roundNo: number;
  scenario: GameScenarioInfo;
  status: GameRoundStatus;
  voidReason: GameRoundVoidReason | null;
  startedAt: string;
  revealedAt: string | null;
  /** 本轮已交卷或跳过的人数。 */
  answeredCount: number;
  /** 只有 status=revealed 才有，按座位顺序；之前一律为 null。 */
  answers: GameRevealedAnswer[] | null;
  /** 演绎时间表，只有 status=revealed 才有；作废的轮次和升级前揭晓的轮次没有演绎，为 null。 */
  reveal: GameRevealPlan | null;
}

/**
 * champions 有冠军（最高分并列都算）；all_stuck 至少一轮判定有效但没人得分；
 * no_result 所有轮次都没有有效判定；unfinished 参赛的人不够两人提前结束，不颁冠军。
 */
export type GameOutcome = "champions" | "all_stuck" | "no_result" | "unfinished";

export interface GameStanding {
  user: AuthorRef;
  seatNo: number;
  score: number;
  /** 中途退出或离群的，不参与冠军评选。 */
  quit: boolean;
}

/**
 * 本局笑点（FEY-C-105）：结算时不同群友回应最多的那份答案（作者自己的回应不算；一样多时取先揭晓的、座位靠前的）。
 * 结算时定下来，之后再有回应也不重排；没有任何回应时没有笑点。原答案被隐藏后不再给出。
 */
export interface GameHighlight {
  answerId: string;
  roundId: string;
  roundNo: number;
  user: AuthorRef;
  text: string;
  verdict: GameVerdict | null;
  /** 结算时有几位群友回应。 */
  reactors: number;
}

export interface GameReport {
  outcome: GameOutcome;
  champions: AuthorRef[];
  /** 按分数从高到低，同分按座位。 */
  standings: GameStanding[];
  createdAt: string;
  highlight: GameHighlight | null;
}

export interface GameState {
  id: string;
  groupId: string;
  host: AuthorRef;
  phase: GamePhase;
  /** 当前第几轮，报名中为 0。 */
  roundNo: number;
  rules: GameRules;
  /** 当前阶段的截止时间（服务端时间）；终态为 null。 */
  deadlineAt: string | null;
  /** 每次状态变化加一；手机端收到更小的就丢掉。 */
  revision: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  seats: GameSeat[];
  /** 已经开始的轮次，按顺序；还没开始的轮次（和题目）不下发。 */
  rounds: GameRoundInfo[];
  /** 结算后才有。 */
  report: GameReport | null;
}

/** 当前用户在这局里的身份和本轮自己的交卷（只有自己的）。 */
export interface GameMe {
  /** host 发起人（在座）；player 参赛者；spectator 旁观（含退出、离群的）。 */
  role: "host" | "player" | "spectator";
  seatStatus: GameSeatStatus | null;
  /** 本轮自己的交卷回执；还没交或不在作答、判定阶段为 null。 */
  currentAnswer: GameAnswerReceipt | null;
  /** 能不能隐藏已揭晓的答案：群创建者（FEY-C-105）。 */
  moderator: boolean;
}

export interface GameSnapshot {
  /** 服务端当前时间，手机端用来校正倒计时。 */
  serverTime: string;
  game: GameState | null;
  me: GameMe | null;
}

/** 交卷带 text；跳过带 skip=true。requestId 是手机端为这次提交生成的编号，重发时返回原回执。 */
export interface GameAnswerRequest {
  roundId: string;
  requestId: string;
  text?: string;
  skip?: boolean;
}

export interface GameAnswerReceipt {
  roundId: string;
  status: "submitted" | "skipped";
  /** 自己交的答案原文（只返回给自己）。 */
  text: string | null;
  submittedAt: string;
}

export interface GameAnswerResponse {
  receipt: GameAnswerReceipt;
  snapshot: GameSnapshot;
}
