import {
  GAME_DEFAULTS,
  type GameOutcome,
  type GameRevealTurnRule,
  type GameRules,
  type GameState,
} from "@friends-eye/shared";

/** 群活动「这关怎么过？」界面上的文字（FEY-C-99 设计稿第 3 版、FEY-C-101）。 */

export const GAME_NAME = "这关怎么过？";
export const GAME_TAGLINE = "同一道难题，每人写一句。看看谁能全身而退。";
export const GAME_PRIVACY_INVITE = "揭晓后，群成员都能看到昵称、答案和结局";
export const GAME_PRIVACY_PREVIEW = "群成员都能围观；揭晓后能看到昵称、答案和结局";
export const GAME_PRIVACY_ANSWER = "揭晓时，群成员会看到你的昵称、答案和结局";

/** 预览页的示例题（设计稿 W03 原文）。 */
export const GAME_SAMPLE = {
  title: "只收笑声的公交车",
  prompt: "末班车只收笑声当车费。车上所有人都在睡觉，你只有一只橡皮鸭和一部手机。怎么上车？",
};

/** 上场 players 人时每人那一段的规则（取第一个 players 不小于人数的档）。 */
export function turnRule(rules: GameRules, players: number): GameRevealTurnRule {
  const last = rules.revealTurns.at(-1) ?? { players, seconds: 4, maxBeats: 2 };
  return rules.revealTurns.find((rule) => players <= rule.players) ?? last;
}

/**
 * 整局大约多少秒（不含报名）：每轮作答 + 判定用满 + 演绎（开场 + 每人 × 人数 + 谢幕）+ 总览。
 * 3 人 264 秒（约 4 分半），8 人 306 秒（约 5 分钟），和设计说明 S.1 一致。
 */
export function gameSeconds(rules: GameRules, players: number): number {
  const n = Math.max(rules.minPlayers, Math.min(rules.maxPlayers, players));
  const reveal =
    rules.revealOpeningSeconds +
    turnRule(rules, n).seconds * n +
    rules.revealClosingSeconds +
    rules.revealOverviewSeconds;
  return rules.rounds * (rules.answerSeconds + rules.judgeSeconds + reveal);
}

/** 按半分钟取整的分钟数：4.4 → 4.5，5.1 → 5。 */
const halfMinutes = (seconds: number) => Math.round((seconds / 60) * 2) / 2;

function minutesText(minutes: number): string {
  return Number.isInteger(minutes) ? `${minutes} 分钟` : `${Math.floor(minutes)} 分半`;
}

/** 按人数的整局时长：“3 轮约 4 分半”。 */
export function durationText(rules: GameRules, players: number): string {
  return `${rules.rounds} 轮约 ${minutesText(halfMinutes(gameSeconds(rules, players)))}`;
}

/**
 * 人数还没定时写一个范围：群活动行、预览页从最少人数算起（“3 轮约 4–5 分钟”）；
 * 报名卡从已加入的人数算到满员（3 人加入时“3 轮约 4 分半–5 分钟”），还能有人加入，所以不写死一个数。
 */
export function durationRangeText(rules: GameRules = GAME_DEFAULTS, joined = rules.minPlayers): string {
  const low = halfMinutes(gameSeconds(rules, Math.max(joined, rules.minPlayers)));
  const high = halfMinutes(gameSeconds(rules, rules.maxPlayers));
  if (low === high) return `${rules.rounds} 轮约 ${minutesText(low)}`;
  const part = (minutes: number) => (Number.isInteger(minutes) ? String(minutes) : `${Math.floor(minutes)} 分半`);
  return Number.isInteger(low) && Number.isInteger(high)
    ? `${rules.rounds} 轮约 ${low}–${high} 分钟`
    : `${rules.rounds} 轮约 ${part(low)}–${minutesText(high)}`;
}

export const playersRangeText = (rules: GameRules = GAME_DEFAULTS) => `${rules.minPlayers}–${rules.maxPlayers} 人`;

/** 倒计时“1:52”。 */
export function clockText(seconds: number): string {
  const s = Math.max(0, seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 在座参赛的人（没退出、没离群）。 */
export const joinedSeats = (game: GameState) => game.seats.filter((seat) => seat.status === "joined");

/** 结算的一句话：“小乔和阿禾并列第一”“阿森获胜”“全员被困”…… */
export function outcomeText(game: GameState): string {
  const report = game.report;
  if (!report) return "本局结束";
  const names = report.champions.map((user) => user.nickname);
  const outcome: Record<GameOutcome, string> = {
    champions: names.length > 1 ? `${names.join("和")}并列第一` : `${names[0] ?? ""}获胜`,
    all_stuck: "全员被困",
    no_result: "本局没有有效成绩",
    unfinished: "未完赛",
  };
  return outcome[report.outcome];
}

/** 卡片右上角的状态标签。 */
export function phaseChip(game: GameState): { text: string; tone: "accent" | "plain" } {
  switch (game.phase) {
    case "recruiting":
      return { text: "报名中", tone: "accent" };
    case "answering":
    case "judging":
    case "revealing":
      return { text: `第 ${game.roundNo}/${game.rules.rounds} 轮`, tone: "accent" };
    case "settled":
      return { text: "已结束", tone: "plain" };
    case "cancelled":
      return { text: "已取消", tone: "plain" };
    case "expired":
      return { text: "已过期", tone: "plain" };
    case "aborted":
      return { text: "已中止", tone: "plain" };
  }
}

/** 没打完就结束的一句话（报名卡、面板）。 */
export function endedText(game: GameState): string | null {
  switch (game.phase) {
    case "cancelled":
      return `${game.host.nickname}取消了这局`;
    case "expired":
      return `报名不满 ${game.rules.minPlayers} 人，已过期`;
    case "aborted":
      return "这局中止了";
    default:
      return null;
  }
}
