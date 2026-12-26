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
  /** 揭晓停留多少秒，然后进下一轮或结算。 */
  revealSeconds: number;
  /** 答案最多几个字（去首尾空白后按字符计）。 */
  answerMaxLength: number;
}

/** 首测默认值（方案第 4 节）。 */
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
} as const;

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

/** 给玩家看的题目。 */
export interface GameScenarioInfo {
  id: string;
  version: number;
  title: string;
  prompt: string;
}

export type GameVerdict = "escaped" | "stuck";

/** 已揭晓的一份答案。跳过的 text、verdict、ending 都为空，得 0 分。 */
export interface GameRevealedAnswer {
  id: string;
  user: AuthorRef;
  status: "submitted" | "skipped";
  text: string | null;
  verdict: GameVerdict | null;
  ending: string | null;
  score: number;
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

export interface GameReport {
  outcome: GameOutcome;
  champions: AuthorRef[];
  /** 按分数从高到低，同分按座位。 */
  standings: GameStanding[];
  createdAt: string;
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
