import type { GameRevealedAnswer, GameRevealPlan, GameRoundInfo, GameScript } from "@friends-eye/shared";

/**
 * 一轮演绎播到哪了（FEY-C-108 的播放时间表）：进度 = 服务端时间 − startAt，所有人看到同一拍；
 * 收起面板再打开、断线重连、换设备都直接接上当前这一拍（设计说明第 Y 节）。
 */

export type RevealCue =
  | { part: "opening"; t: number }
  | { part: "turn"; t: number; index: number; local: number; answer: GameRevealedAnswer }
  | { part: "closing"; t: number }
  | { part: "overview" };

/** 一位演员上场的那一段里：登场、念办法、动作拍、结局各占的比例（设计说明 S.1：0.8 / 1.4 / 2.2 / 1.6 秒）。 */
export const TURN_SPLIT = { enter: 0.13, read: 0.37, finale: 0.73 } as const;

/** 演绎一共多长（秒）：开场 + 每人 × 人数 + 谢幕。 */
export function performanceSeconds(plan: GameRevealPlan): number {
  return plan.openingSeconds + plan.turnSeconds * plan.order.length + plan.closingSeconds;
}

/** 按出场顺序排好的答案（跳过的人不上场，服务端已经排除）。 */
export function castOf(round: GameRoundInfo): GameRevealedAnswer[] {
  const plan = round.reveal;
  if (!plan || !round.answers) return [];
  const byId = new Map(round.answers.map((answer) => [answer.id, answer]));
  return plan.order.flatMap((id) => {
    const answer = byId.get(id);
    return answer ? [answer] : [];
  });
}

/** t：从演绎开始算的秒数。 */
export function cueAt(round: GameRoundInfo, t: number): RevealCue {
  const plan = round.reveal;
  if (!plan) return { part: "overview" };
  const cast = castOf(round);
  if (t < plan.openingSeconds) return { part: "opening", t: Math.max(0, t) };
  const index = Math.floor((t - plan.openingSeconds) / plan.turnSeconds);
  const answer = cast[index];
  if (answer) return { part: "turn", t, index, local: t - plan.openingSeconds - index * plan.turnSeconds, answer };
  if (t < plan.openingSeconds + plan.turnSeconds * cast.length + plan.closingSeconds) return { part: "closing", t };
  return { part: "overview" };
}

/** 按服务端时间算这一轮演绎播到第几秒；没有演绎（作废、升级前揭晓的）为 null。 */
export function revealClock(round: GameRoundInfo, nowMs: number): number | null {
  if (!round.reveal) return null;
  return (nowMs - Date.parse(round.reveal.startAt)) / 1000;
}

/** 只演前 maxBeats 拍（7–8 人局只演 2 拍）。没有剧本时按结论给兜底：走向门口一拍。 */
export function scriptOf(answer: GameRevealedAnswer, maxBeats: number): GameScript {
  const script = answer.script ?? {
    beats: [{ actor: "self", action: "walk_to", prop: "door", line: "走向门口" }],
    finale: answer.verdict === "escaped" ? "exit_door" : "door_refuse",
  };
  return { beats: script.beats.slice(0, Math.max(1, maxBeats)), finale: script.finale };
}

/** 念办法逐字出现：到这一刻该显示前几个字（念字占“念办法”那一段的 90%）。 */
export function typedLength(text: string, local: number, turnSeconds: number): number {
  const start = turnSeconds * TURN_SPLIT.enter;
  const span = turnSeconds * (TURN_SPLIT.read - TURN_SPLIT.enter) * 0.9;
  const chars = Array.from(text).length;
  if (local <= start) return 0;
  return Math.min(chars, Math.ceil(((local - start) / span) * chars));
}

/** 拆成外号气泡至少要几段、每段最多几个字：“喂，开门”这样带逗号的普通台词不拆（V-187 建议）。 */
export const BURST_MIN_WORDS = 3;
export const BURST_WORD_MAX_CHARS = 4;

/** 外号气泡（设计说明 A09、FEY-C-99#71 c 条）：一拍的气泡写成“甲、乙、丙”这样一串短词时拆开，沿弧线依次弹出。 */
export function burstWords(line: string): string[] {
  const words = line
    .split(/[、,，/]/)
    .map((word) => word.trim())
    .filter(Boolean);
  const short = words.every((word) => Array.from(word).length <= BURST_WORD_MAX_CHARS);
  return words.length >= BURST_MIN_WORDS && short ? words : [];
}

/** 同屏最多几个外号气泡，后面的把前面的挤掉；每个停多久（秒）。 */
export const BURST_MAX_ON_SCREEN = 4;
export const BURST_STEP_SECONDS = 0.25;

/** 第 k 秒（这一拍开始算）屏上该有哪几个外号（下标）。 */
export function burstVisible(count: number, k: number): number[] {
  if (count === 0 || k < 0) return [];
  const shown = Math.min(count, Math.floor(k / BURST_STEP_SECONDS) + 1);
  const from = Math.max(0, shown - BURST_MAX_ON_SCREEN);
  return Array.from({ length: shown - from }, (_, index) => from + index);
}
