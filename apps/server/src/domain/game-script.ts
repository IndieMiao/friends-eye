/**
 * 「这关怎么过？」揭晓前的“演绎”（FEY-C-108，所有者在 Q-101 选了方案 A 2D 纸片剧场）：
 * AI 裁判在同一次判定里多给 1–3 拍剧情和一个结局动画，字段和规则按 FEY-C-99 设计说明第 J 节；
 * 揭晓的时长按上场人数算（第 S.1 节），播放时间表由服务端排好、写进快照。
 *
 * - 剧情只是演出来看的：不合格（拍数、动作、道具、台词、结局和判定不配对）时换成兜底剧本，
 *   不重试、不作废，脱身或被困和分数照常（第 J 节“校验和兜底”）。
 * - 协助者（helper）是不具名的“朋友”小人：它那一拍的台词里出现任何玩家昵称时，换成兜底气泡“朋友赶来”
 *   （V-182 第 a 条，改法见 FEY-C-99#71）。模型拿不到昵称，昵称只会碰巧出现（例如答案里写了朋友的名字），所以在写入对局时按本局名单检查。
 */
import {
  GAME_BEAT_ACTIONS,
  GAME_DEFAULTS,
  GAME_FINALES,
  type GameBeat,
  type GameBeatAction,
  type GameFinale,
  type GameRules,
  type GameScript,
  type GameStage,
  type GameVerdict,
} from "@friends-eye/shared";
import type { GameRevealPlanRow } from "../db/schema.js";
import { contentProblem } from "./game-content.js";

/** 每份答案最多几拍。 */
export const SCRIPT_MAX_BEATS = 3;
/** 一拍的气泡字最多几个字。 */
export const BEAT_LINE_MAX_LENGTH = 12;
/** 协助者的台词里出现玩家昵称时换成这句。 */
export const HELPER_FALLBACK_LINE = "朋友赶来";
/** 兜底剧本那一拍的气泡字。 */
export const FALLBACK_BEAT_LINE = "走向门口";

const ACTIONS: ReadonlySet<string> = new Set(GAME_BEAT_ACTIONS);

/** 兜底剧本：走向门口一拍，脱身是开门走出，被困是门不开。 */
export function fallbackScript(verdict: GameVerdict): GameScript {
  return {
    beats: [{ actor: "self", action: "walk_to", prop: "door", line: FALLBACK_BEAT_LINE }],
    finale: verdict === "escaped" ? "exit_door" : "door_refuse",
  };
}

const enumText = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : null);

function checkBeat(value: unknown, stage: GameStage | null): GameBeat | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const actor = enumText(raw.actor);
  const action = enumText(raw.action);
  if (actor !== "self" && actor !== "helper") return null;
  if (action === null || !ACTIONS.has(action)) return null;
  if (action === "arrive" && actor !== "helper") return null;
  let prop: string | null = null;
  const propText = enumText(raw.prop);
  if (raw.prop !== null && raw.prop !== undefined) {
    if (propText === null) return null;
    if (propText !== "" && propText !== "null") {
      // 不区分大小写，存本题登记的写法。
      const allowed = [...(stage?.props.map((p) => p.id) ?? []), ...(stage?.exits ?? ["door"])];
      const found = allowed.find((id) => id.toLowerCase() === propText);
      if (found === undefined) return null;
      prop = found;
    }
  }
  if (typeof raw.line !== "string") return null;
  const line = raw.line.normalize("NFC").trim();
  const length = [...line].length;
  // 控制字符和零宽字符这类不可见的格式字符都不收（免得藏字、绕过昵称检查）。
  if (length === 0 || length > BEAT_LINE_MAX_LENGTH || /[\p{Cc}\p{Cf}]/u.test(line)) return null;
  if (contentProblem(line) !== null) return null;
  return { actor, action: action as GameBeatAction, prop, line };
}

/**
 * 检查模型给的剧情（beats、finale）：1–3 拍；actor 只能是 self 或 helper，arrive 只给 helper；
 * action 在动作表里；prop 是本题的道具、出口或 null；line 1–12 个字、纯文本、过内容检查；
 * finale 和判定配对。有一处不合格就整份换成兜底剧本（fallback 为 true）。
 */
export function checkScript(
  beats: unknown,
  finale: unknown,
  verdict: GameVerdict,
  stage: GameStage | null,
): { script: GameScript; fallback: boolean } {
  const fallback = { script: fallbackScript(verdict), fallback: true };
  if (!Array.isArray(beats) || beats.length === 0 || beats.length > SCRIPT_MAX_BEATS) return fallback;
  const checked = beats.map((beat) => checkBeat(beat, stage));
  if (checked.some((beat) => beat === null)) return fallback;
  const name = enumText(finale);
  if (name === null || !(GAME_FINALES[verdict] as readonly string[]).includes(name)) return fallback;
  return { script: { beats: checked as GameBeat[], finale: name as GameFinale }, fallback: false };
}

/** 比较昵称前的规整：全角转半角、转小写、去掉空白和零宽字符这类不可见的格式字符。 */
const squash = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{Cf}]+/gu, "");

/** 协助者不指向玩家：helper 那一拍的台词里出现本局任何玩家的昵称，就换成“朋友赶来”。 */
export function hideNicknamesFromHelper(
  script: GameScript,
  nicknames: readonly string[],
): { script: GameScript; replaced: number } {
  const names = nicknames.map(squash).filter((n) => n !== "");
  let replaced = 0;
  const beats = script.beats.map((beat) => {
    if (beat.actor !== "helper") return beat;
    const line = squash(beat.line);
    if (!names.some((name) => line.includes(name))) return beat;
    replaced++;
    return { ...beat, line: HELPER_FALLBACK_LINE };
  });
  return { script: replaced > 0 ? { ...script, beats } : script, replaced };
}

/** 演绎相关的规则；升级前开的局存的规则里没有这几项，按默认值补上。 */
export function revealRules(
  rules: Partial<GameRules>,
): Pick<GameRules, "revealOpeningSeconds" | "revealTurns" | "revealClosingSeconds" | "revealOverviewSeconds"> {
  return {
    revealOpeningSeconds: rules.revealOpeningSeconds ?? GAME_DEFAULTS.revealOpeningSeconds,
    revealTurns: rules.revealTurns?.length ? rules.revealTurns : GAME_DEFAULTS.revealTurns,
    revealClosingSeconds: rules.revealClosingSeconds ?? GAME_DEFAULTS.revealClosingSeconds,
    revealOverviewSeconds: rules.revealOverviewSeconds ?? GAME_DEFAULTS.revealOverviewSeconds,
  };
}

/** 按上场人数排一轮演绎：每人几秒、演几拍取第一个容得下这么多人的档（人数超过所有档就用最后一档）。 */
export function planReveal(rules: Partial<GameRules>, order: string[]): GameRevealPlanRow {
  const r = revealRules(rules);
  const turn = r.revealTurns.find((t) => order.length <= t.players) ?? r.revealTurns.at(-1);
  return {
    order,
    openingSeconds: r.revealOpeningSeconds,
    turnSeconds: turn?.seconds ?? 0,
    maxBeats: turn?.maxBeats ?? SCRIPT_MAX_BEATS,
    closingSeconds: r.revealClosingSeconds,
    overviewSeconds: r.revealOverviewSeconds,
  };
}

/** 演绎本身多少秒（开场 + 每人 × 人数 + 谢幕），不含总览。 */
export function performanceSeconds(plan: GameRevealPlanRow): number {
  return plan.openingSeconds + plan.turnSeconds * plan.order.length + plan.closingSeconds;
}
