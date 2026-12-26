import type { GameBeat, GameFinale, GameProp, GameScript, GameVerdict } from "@friends-eye/shared";
import { BURST_STEP_SECONDS, burstVisible, burstWords, TURN_SPLIT } from "./gameReveal.js";

/**
 * 「这关怎么过？」的演绎舞台：方案 A 2D 纸片剧场（所有者在 Q-101 选定，FEY-C-99 设计稿第 3 版 S.2）。
 * 侧视、固定机位，一块 canvas；人物是纸片小人，头部是该玩家的头像（头像色 + 首字，和 Avatar 一样）。
 * 时间驱动、可复现：drawStage 画出 t 秒时的一帧，同一个 t 所有人看到的一样。
 * 颜色全部取设计变量（readStagePalette 从 CSS 读），这里不写颜色字面量。
 */

/** 舞台的逻辑尺寸：设计稿 358 × 340，按容器宽等比缩放。 */
export const STAGE_W = 358;
export const STAGE_H = 340;
/** 作答时题目卡上的场景小图：只取墙上那一条（设计稿 W10，358 × 112）。 */
export const SCENE_STRIP = { top: 120, height: 112 } as const;

export interface StageActor {
  key: string;
  /** 头上写的字（昵称首字）。 */
  initial: string;
  /** 头像底色的设计变量（--color-avatar-1…5、--color-avatar-me）。 */
  tone: string;
  verdict: GameVerdict | null;
  script: GameScript;
}

export interface StageFrame {
  props: readonly GameProp[];
  actors: readonly StageActor[];
  opening: number;
  turn: number;
  closing: number;
  /** 从演绎开始算的秒数；null 是判定中（幕布合着）；"scene" 只画空舞台（题目卡上的小图）。 */
  t: number | null | "scene";
  /** 减少动态效果：不做位移、缩放、飘字，每人只放结局静帧（设计说明 A11）。 */
  reduced: boolean;
}

export interface StagePalette {
  font: string;
  wall: string;
  floor: string;
  base: string;
  wood: string;
  counter: string;
  door: string;
  doorFrame: string;
  doorDark: string;
  paper: string;
  itemA: string;
  itemB: string;
  itemC: string;
  glow: string;
  dim: string;
  shadow: string;
  fold: string;
  bubble: string;
  border: string;
  ink: string;
  ink2: string;
  accent: string;
  accentText: string;
  accentPressed: string;
  onAccent: string;
  helper: string;
  tones: Record<string, string>;
}

const TONES = [
  "--color-avatar-me",
  "--color-avatar-1",
  "--color-avatar-2",
  "--color-avatar-3",
  "--color-avatar-4",
  "--color-avatar-5",
];

/** 从页面的设计变量读舞台用色。 */
export function readStagePalette(element: Element): StagePalette {
  const style = getComputedStyle(element);
  const v = (name: string) => style.getPropertyValue(name).trim();
  return {
    font: style.fontFamily || "sans-serif",
    wall: v("--color-stage-wall"),
    floor: v("--color-stage-floor"),
    base: v("--color-stage-base"),
    wood: v("--color-stage-wood"),
    counter: v("--color-stage-counter"),
    door: v("--color-stage-door"),
    doorFrame: v("--color-stage-door-frame"),
    doorDark: v("--color-stage-door-dark"),
    paper: v("--color-stage-paper"),
    itemA: v("--color-stage-item-a"),
    itemB: v("--color-stage-item-b"),
    itemC: v("--color-stage-item-c"),
    glow: v("--color-stage-glow"),
    dim: v("--color-stage-dim"),
    shadow: v("--color-stage-shadow"),
    fold: v("--color-stage-fold"),
    bubble: v("--color-surface-raised"),
    border: v("--color-border"),
    ink: v("--color-text"),
    ink2: v("--color-text-secondary"),
    accent: v("--color-accent"),
    accentText: v("--color-accent-text"),
    accentPressed: v("--color-accent-pressed"),
    onAccent: v("--color-on-accent"),
    helper: v("--color-border-strong"),
    tones: Object.fromEntries(TONES.map((name) => [name, v(name)])),
  };
}

// ---------------------------------------------------------------------------------------------
// 工具

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
const back = (k: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (k - 1) ** 3 + c1 * (k - 1) ** 2;
};

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const font = (p: StagePalette, weight: number, size: number) => `${weight} ${size}px ${p.font}`;

/** 截到 max 个字，多的写“…”。 */
function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

// ---------------------------------------------------------------------------------------------
// 布景：墙、地、货架、柜台、门、候场长凳。道具按题目的 props 摆：前 3 个在柜台上，其余在货架上。

const FLOOR_Y = 236;
const DOOR = { x: 288, w: 58, top: 88 } as const;
const DOOR_SPOT = { x: 318, y: 272 } as const;
const CENTER = { x: 176, y: 292 } as const;
const BENCH = { x: 16, w: 128, y: 302 } as const;
const SHELF_TOP = { x: 70, y: 152 } as const;

interface PropSpot {
  id: string;
  name: string;
  /** 纸片中心。 */
  x: number;
  y: number;
  /** 演员走过去站的位置。 */
  standX: number;
}

function propSpots(props: readonly GameProp[]): PropSpot[] {
  const counter = props.slice(0, 3);
  const shelf = props.slice(3, 5);
  const spots: PropSpot[] = counter.map((prop, index) => {
    const x = counter.length === 1 ? 210 : lerp(166, 254, index / (counter.length - 1));
    return { id: prop.id, name: prop.name, x, y: 158, standX: x };
  });
  for (const [index, prop] of shelf.entries())
    spots.push({ id: prop.id, name: prop.name, x: 44 + index * 52, y: 142, standX: 72 });
  return spots;
}

/** 一拍要走去的位置：道具前、门口，或者原地。 */
function targetOf(prop: string | null, spots: readonly PropSpot[]): { x: number; y: number } | null {
  if (!prop) return null;
  if (prop === "door") return DOOR_SPOT;
  const spot = spots.find((candidate) => candidate.id === prop);
  return spot ? { x: spot.standX, y: 262 } : null;
}

interface SetEffects {
  /** 门开了多少（0–1）。 */
  doorOpen: number;
  doorShake: boolean;
  /** 正在被用的道具：发光、抖一下。 */
  active: Map<string, { k: number; action: GameBeat["action"] }>;
}

function drawSet(ctx: Ctx, p: StagePalette, spots: readonly PropSpot[], fx: SetEffects, t: number) {
  ctx.fillStyle = p.wall;
  ctx.fillRect(0, 0, STAGE_W, FLOOR_Y);
  ctx.fillStyle = p.floor;
  ctx.fillRect(0, FLOOR_Y, STAGE_W, STAGE_H - FLOOR_Y);
  ctx.fillStyle = p.base;
  ctx.fillRect(0, FLOOR_Y - 4, STAGE_W, 5);

  // 货架和上面的杂物（布景，不是道具）
  ctx.fillStyle = p.wood;
  for (const y of [108, 154, 200]) ctx.fillRect(14, y, 108, 6);
  ctx.fillRect(14, 62, 6, 144);
  ctx.fillRect(116, 62, 6, 144);
  ctx.fillStyle = p.itemA;
  ctx.beginPath();
  ctx.arc(40, 96, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(86, 182, 22, 18);
  ctx.fillStyle = p.itemB;
  ctx.fillRect(84, 92, 24, 16);
  ctx.fillStyle = p.itemC;
  ctx.beginPath();
  ctx.moveTo(30, 200);
  ctx.quadraticCurveTo(46, 172, 62, 200);
  ctx.fill();

  // 门和门牌
  const shake = fx.doorShake ? Math.sin(t * 50) * 2 : 0;
  const d = fx.doorOpen;
  ctx.fillStyle = p.doorFrame;
  ctx.fillRect(DOOR.x + shake, DOOR.top, DOOR.w, FLOOR_Y - DOOR.top);
  ctx.fillStyle = d > 0 ? p.doorDark : p.door;
  ctx.fillRect(DOOR.x + 6 + shake, DOOR.top + 6, DOOR.w - 12, FLOOR_Y - DOOR.top - 6);
  if (d > 0) {
    const inner = DOOR.x + 6;
    const w = DOOR.w - 12;
    ctx.fillStyle = p.door;
    ctx.beginPath();
    ctx.moveTo(inner, DOOR.top + 6);
    ctx.lineTo(inner + w * (1 - d * 0.8), DOOR.top + 6 + 10 * d);
    ctx.lineTo(inner + w * (1 - d * 0.8), FLOOR_Y - 6 * d);
    ctx.lineTo(inner, FLOOR_Y);
    ctx.fill();
    ctx.fillStyle = p.glow;
    ctx.fillRect(inner + 2 + w * (1 - d * 0.8), DOOR.top + 8, w * d * 0.8, FLOOR_Y - DOOR.top - 8);
  }
  ctx.fillStyle = p.wood;
  ctx.beginPath();
  ctx.arc(DOOR.x + 44 + shake, 168, 3, 0, Math.PI * 2);
  ctx.fill();
  paperLabel(ctx, p, "出口", DOOR.x + 29, 76, 9);

  // 柜台
  ctx.fillStyle = p.wood;
  ctx.fillRect(146, 170, 128, 8);
  ctx.fillStyle = p.counter;
  ctx.fillRect(150, 178, 120, FLOOR_Y - 178);

  // 道具：纸片牌子写道具名；被用到时发光、抖一下
  for (const spot of spots) {
    const active = fx.active.get(spot.id);
    const jig = active && (active.action === "push" || active.action === "use") ? Math.sin(t * 60) * 1.5 : 0;
    if (active) {
      ctx.save();
      ctx.strokeStyle = p.accent;
      ctx.lineWidth = 2;
      for (let i = 0; i < 2; i++) {
        const phase = (active.k * 2 + i) % 2;
        ctx.globalAlpha = 1 - phase / 2;
        ctx.beginPath();
        ctx.arc(spot.x, spot.y - 4, 16 + phase * 10, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
      }
      ctx.restore();
    }
    paperLabel(ctx, p, clip(spot.name, 4), spot.x + jig, spot.y, 9);
  }

  // 候场长凳
  ctx.fillStyle = p.wood;
  ctx.fillRect(BENCH.x, BENCH.y, BENCH.w, 6);
  ctx.fillRect(BENCH.x + 6, BENCH.y + 6, 5, 12);
  ctx.fillRect(BENCH.x + BENCH.w - 11, BENCH.y + 6, 5, 12);
}

/** 纸片牌子：米白底、深灰描边和字，中心在 (x, y)。 */
function paperLabel(ctx: Ctx, p: StagePalette, text: string, x: number, y: number, size: number) {
  ctx.save();
  ctx.font = font(p, 700, size);
  const w = ctx.measureText(text).width + 10;
  const h = size + 8;
  ctx.fillStyle = p.paper;
  ctx.strokeStyle = p.ink2;
  ctx.lineWidth = 1;
  roundRect(ctx, x - w / 2, y - h / 2, w, h, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = p.ink2;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// 演员

interface Pose {
  x: number;
  y: number;
  alpha: number;
  hop: number;
  scale: number;
  /** 躺下（睡着）。 */
  lying: boolean;
  tag: boolean;
  hat: boolean;
  cage: number;
  focus: boolean;
  gone: boolean;
  bubble: { text: string; k: number } | null;
}

const restPose = (x: number, y: number): Pose => ({
  x,
  y,
  alpha: 1,
  hop: 0,
  scale: 1,
  lying: false,
  tag: false,
  hat: false,
  cage: 0,
  focus: false,
  gone: false,
  bubble: null,
});

function benchSpot(index: number, count: number): { x: number; y: number } {
  const step = count > 1 ? Math.min(30, 100 / (count - 1)) : 0;
  return { x: 34 + index * step, y: BENCH.y - 4 };
}

const ESCAPED_FINALES: readonly GameFinale[] = ["exit_door", "carried_out", "slip_out", "disguise_walk"];

const isEscaped = (actor: StageActor) => actor.verdict === "escaped" || ESCAPED_FINALES.includes(actor.script.finale);

/** 同一个位置停了几个人时按出场顺序左右错开（每人 28）。 */
const spread = (index: number) => ((index % 4) - 1.5) * 28;

type Point = { x: number; y: number };

/**
 * 每位演员的走位，按出场顺序排好（FEY-C-101 V-187）：被困后留在台上的人（笼子、睡着、被门挡回）占住一个位置，
 * 后上场的人走位避开这些位置，留下的人也不站在门口，脱身的人出门时不会和他们叠在一起。
 */
interface Blocking {
  /** 每拍开始时的位置，最后一项是结局开始时的位置。 */
  path: Point[];
  /** 结局后留在地上的位置；脱身离场、被贴上货架的为 null。 */
  rest: Point | null;
  /** 脱身的人谢幕时回到门口站在哪（被困的为 null）。 */
  bow: Point | null;
}

/** 和已经留在台上的人相距多少以内算叠在一起（一个纸片小人宽 30、头到脚约 60）。 */
const CLEAR_X = 30;
const CLEAR_Y = 40;

/** 留在台上的人最靠右站到哪：门口这两个身位留给出门的人。 */
const STAY_MAX_X = DOOR_SPOT.x - CLEAR_X * 2;

/** 台上占着的一块：站着的半宽 15，睡倒（横躺）的半宽 36。 */
interface Taken extends Point {
  half: number;
}

const STAND_HALF = CLEAR_X / 2;
const LYING_HALF = 36;

/** 台上从哪到哪能站人（左边是长凳那头，右边是门口）。 */
const FLOOR_MIN_X = 40;
/** 地上站满时退到前排（离观众近一排）。 */
const FRONT_ROW_Y = 318;

/**
 * 找离 p 最近、不和 occupied 里任何人叠着的位置：同一排里从近到远每 6 试一次，不超过 maxX；
 * 这一排站满了就到前排找。half 是自己的半宽。
 */
function clearOf(p: Point, occupied: readonly Taken[], maxX: number = DOOR_SPOT.x, half = STAND_HALF): Point {
  const free = (x: number, y: number) =>
    occupied.every((o) => Math.abs(o.x - x) >= o.half + half || Math.abs(o.y - y) >= CLEAR_Y);
  for (const y of [p.y, FRONT_ROW_Y]) {
    const from = clamp(p.x, FLOOR_MIN_X, maxX);
    for (let d = 0; d <= maxX - FLOOR_MIN_X; d += 6) {
      for (const x of [from - d, from + d]) if (x >= FLOOR_MIN_X && x <= maxX && free(x, y)) return { x, y };
    }
  }
  return p;
}

const STAY_FINALES: readonly GameFinale[] = ["caged", "fall_asleep", "door_refuse", "loop_back"];

export function planBlocking(actors: readonly StageActor[], props: readonly GameProp[]): Blocking[] {
  const spots = propSpots(props);
  const occupied: Taken[] = [];
  const plans = actors.map((actor, index) => {
    const path = beatPath(actor, spots).map((point) => clearOf(point, occupied));
    const end = path.at(-1) ?? CENTER;
    const finale = actor.script.finale;
    const half = finale === "fall_asleep" ? LYING_HALF : STAND_HALF;
    let rest: Point | null = null;
    if (finale === "caged" || finale === "fall_asleep") {
      // 原地被困；站在门口的让到门边，门口留给后面要出门的人
      rest = clearOf({ x: Math.min(end.x, STAY_MAX_X), y: end.y }, occupied, STAY_MAX_X - (half - STAND_HALF), half);
    } else if (STAY_FINALES.includes(finale)) {
      rest = clearOf({ x: CENTER.x + spread(index), y: CENTER.y }, occupied, STAY_MAX_X);
    }
    if (rest) occupied.push({ ...rest, half });
    return { path, rest, bow: null as Point | null, escaped: isEscaped(actor) };
  });
  // 谢幕：脱身的人从门口往左排开，避开留在台上的人
  for (const plan of plans) {
    if (!plan.escaped) continue;
    plan.bow = clearOf({ x: DOOR_SPOT.x - 18, y: 284 }, occupied);
    occupied.push({ ...plan.bow, half: STAND_HALF });
  }
  return plans.map(({ path, rest, bow }) => ({ path, rest, bow }));
}

/** 结局之后停在哪（被困的人留在舞台上自己的位置，不和别人叠在一起）。 */
function restingPose(actor: StageActor, blocking: Blocking, index: number): Pose {
  const finale = actor.script.finale;
  if (finale === "tagged_shelf") return { ...restPose(SHELF_TOP.x + spread(index) * 0.9, SHELF_TOP.y), tag: true };
  const at = blocking.rest ?? blocking.path.at(-1) ?? CENTER;
  if (finale === "caged") return { ...restPose(at.x, at.y), cage: 1 };
  if (finale === "fall_asleep") return { ...restPose(at.x, at.y), lying: true };
  if (blocking.rest) return restPose(at.x, at.y);
  return { ...restPose(at.x, at.y), gone: true, alpha: 0 };
}

interface Timing {
  opening: number;
  turn: number;
  closing: number;
  count: number;
}

const turnStart = (timing: Timing, index: number) => timing.opening + index * timing.turn;

/** 这一段里各拍走到哪：返回每拍开始时的位置（最后一项是结局开始时的位置）。 */
function beatPath(actor: StageActor, spots: readonly PropSpot[]): { x: number; y: number }[] {
  const path: { x: number; y: number }[] = [{ x: CENTER.x, y: CENTER.y }];
  for (const beat of actor.script.beats) {
    const last = path.at(-1) ?? CENTER;
    const target = beat.actor === "self" ? targetOf(beat.prop, spots) : null;
    path.push(target ?? last);
  }
  return path;
}

interface HelperPose {
  x: number;
  y: number;
  alpha: number;
  hop: number;
  bubble: { text: string; k: number } | null;
}

interface Burst {
  words: string[];
  k: number;
  x: number;
  y: number;
}

/** 一位演员在 t 秒时的样子，连同这一刻舞台上的特效。 */
function actorPose(
  actor: StageActor,
  index: number,
  t: number,
  timing: Timing,
  spots: readonly PropSpot[],
  blocking: Blocking,
  fx: SetEffects,
  reduced: boolean,
): { pose: Pose; helper: HelperPose | null; burst: Burst | null; stamp: { k: number; ok: boolean } | null } {
  const home = benchSpot(index, timing.count);
  const s0 = turnStart(timing, index);
  const per = timing.turn;
  const lt = t - s0;
  const { path } = blocking;
  const escaped = isEscaped(actor);
  if (lt < 0) return { pose: restPose(home.x, home.y), helper: null, burst: null, stamp: null };
  if (lt >= per) {
    // 谢幕：脱身的人回到门口
    const closeAt = turnStart(timing, timing.count);
    if (escaped && t >= closeAt) {
      const k = reduced ? 1 : clamp((t - closeAt) / 0.5);
      return {
        pose: {
          ...restPose(blocking.bow?.x ?? DOOR_SPOT.x, blocking.bow?.y ?? 284),
          alpha: k,
          hop: Math.abs(Math.sin(k * Math.PI * 2)) * 4,
        },
        helper: null,
        burst: null,
        stamp: null,
      };
    }
    return { pose: restingPose(actor, blocking, index), helper: null, burst: null, stamp: null };
  }

  const pose = restPose(CENTER.x, CENTER.y);
  pose.focus = true;
  const a = per * TURN_SPLIT.enter;
  const b = per * TURN_SPLIT.read;
  const c = per * TURN_SPLIT.finale;
  let helper: HelperPose | null = null;
  let burst: Burst | null = null;

  // 减少动态效果：不走位，直接停在结局那一刻，文字一次给全。
  if (reduced) {
    const rest = restingPose(actor, blocking, index);
    const finalBeat = actor.script.beats.at(-1);
    return {
      pose: {
        ...(escaped ? { ...restPose(DOOR_SPOT.x - 20, DOOR_SPOT.y) } : rest),
        focus: true,
        gone: false,
        alpha: 1,
        bubble: finalBeat && finalBeat.actor === "self" ? { text: finalBeat.line, k: 1 } : null,
      },
      helper: null,
      burst: null,
      stamp: { k: 1, ok: escaped },
    };
  }

  if (lt < a) {
    const k = ease(lt / a);
    pose.x = lerp(home.x, CENTER.x, k);
    pose.y = lerp(home.y, CENTER.y, k);
    pose.hop = Math.abs(Math.sin(k * Math.PI * 2)) * 6;
    return { pose, helper, burst, stamp: null };
  }
  if (lt < b) {
    pose.hop = Math.abs(Math.sin(lt * 9)) * 2;
    pose.bubble = { text: "…", k: 1 };
    return { pose, helper, burst, stamp: null };
  }

  // 动作拍
  const beats = actor.script.beats;
  const bl = (c - b) / beats.length;
  let helperAt: { x: number; y: number } | null = null;
  for (let j = 0; j < beats.length; j++) {
    const beat = beats[j];
    if (!beat) continue;
    const t0 = b + j * bl;
    if (lt < t0) break;
    const from = path[j] ?? CENTER;
    const to = path[j + 1] ?? from;
    const k = clamp((lt - t0) / (bl * 0.45));
    const local = lt - t0;
    const current = lt < t0 + bl;
    if (beat.actor === "self") {
      pose.x = lerp(from.x, to.x, ease(k));
      pose.y = lerp(from.y, to.y, ease(k));
      pose.hop = k < 1 ? Math.abs(Math.sin(k * Math.PI * 3)) * 5 : 0;
    } else {
      // 协助者：一个不具名的“朋友”小人从门口赶来（FEY-C-99#71 a 条）
      const target = targetOf(beat.prop, spots) ?? { x: pose.x + 34, y: pose.y };
      const start: { x: number; y: number } = helperAt ?? DOOR_SPOT;
      helperAt = { x: lerp(start.x, target.x, ease(k)), y: lerp(start.y, target.y, ease(k)) };
    }
    // 外号气泡从这一拍起接着弹，弹到这一段结束（每个 0.25 秒，同屏最多 4 个），不跟着这一拍一起收掉
    const words = burstWords(beat.line);
    if (words.length > 0 && local >= bl * 0.35) {
      const at = helperAt ?? pose;
      burst = { words, k: local - bl * 0.35, x: at.x, y: at.y - 70 };
    }
    if (current) {
      const bubbleK = clamp((local - bl * 0.35) / (bl * 0.2));
      if (words.length === 0 && local >= bl * 0.35) {
        if (beat.actor === "self") pose.bubble = { text: beat.line, k: bubbleK };
      }
      if (beat.actor === "helper" && local >= bl * 0.35 && words.length === 0) {
        helper = { ...(helperAt ?? DOOR_SPOT), alpha: 1, hop: 0, bubble: { text: beat.line, k: bubbleK } };
      }
      if (beat.prop && beat.prop !== "door" && local >= bl * 0.4)
        fx.active.set(beat.prop, { k: clamp(local / bl), action: beat.action });
      if (beat.action === "hide") pose.alpha = 0.45;
      if (beat.action === "transform") pose.scale = 1 + Math.sin(clamp(local / bl) * Math.PI) * 0.25;
      if (beat.action === "wait") pose.bubble = { text: "……", k: 1 };
      if (beat.prop === "door" && beat.actor === "self" && k >= 1) fx.doorShake = actor.verdict !== "escaped";
    }
    if (beat.action === "wear" && beat.actor === "self" && local >= bl * 0.5) pose.hat = true;
  }
  if (helperAt && !helper) helper = { ...helperAt, alpha: 1, hop: 0, bubble: null };

  if (lt < c) return { pose, helper, burst, stamp: null };

  // 结局
  const k = clamp((lt - c) / (per - c));
  const finale = actor.script.finale;
  const stamp = { k: (k - 0.45) / 0.25, ok: escaped };
  const at = { x: pose.x, y: pose.y };
  if (escaped) {
    const k2 = ease(clamp((k - 0.2) / 0.6));
    pose.x = lerp(at.x, DOOR_SPOT.x, k2);
    pose.y = lerp(at.y, DOOR_SPOT.y, k2);
    pose.hop = k2 > 0 && k2 < 1 ? Math.abs(Math.sin(k2 * Math.PI * 4)) * (finale === "carried_out" ? 10 : 4) : 0;
    pose.alpha = 1 - clamp((k - 0.78) / 0.2);
    if (finale === "slip_out") pose.scale = 1 - k2 * 0.4;
    if (finale === "disguise_walk") pose.hat = true;
    if (finale === "carried_out")
      helper = { x: pose.x + 22, y: pose.y, alpha: pose.alpha, hop: pose.hop, bubble: null };
    fx.doorOpen = Math.max(fx.doorOpen, Math.min(1, k * 3) * (1 - clamp((k - 0.9) / 0.1)));
    return { pose, helper, burst, stamp };
  }
  const k2 = ease(clamp((k - 0.35) / 0.4));
  if (finale === "tagged_shelf") {
    pose.tag = true;
    pose.x = lerp(at.x, SHELF_TOP.x + spread(index) * 0.9, k2);
    pose.y = lerp(at.y, SHELF_TOP.y, k2) - Math.sin(k2 * Math.PI) * 30;
  } else if (finale === "door_refuse" || finale === "loop_back") {
    const go = ease(clamp(k / 0.35));
    const out = lerp(at.x, DOOR_SPOT.x, go);
    const back = blocking.rest ?? CENTER;
    pose.x = lerp(out, back.x, k2);
    pose.y = lerp(lerp(at.y, DOOR_SPOT.y, go), back.y, k2);
    if (finale === "door_refuse") fx.doorShake = k < 0.4;
    else pose.alpha = k < 0.35 ? 1 - go * 0.6 : 0.4 + k2 * 0.6;
  } else if (finale === "caged" || finale === "fall_asleep") {
    // 先让到自己留下的位置（门口让开），再关笼子或睡倒
    const stay = blocking.rest ?? at;
    const side = ease(clamp(k / 0.3));
    pose.x = lerp(at.x, stay.x, side);
    pose.y = lerp(at.y, stay.y, side);
  }
  if (finale === "caged") {
    pose.cage = clamp((k - 0.3) / 0.3);
  } else if (finale === "fall_asleep") {
    pose.lying = k > 0.4;
    pose.bubble = k > 0.3 ? { text: "Zzz", k: clamp((k - 0.3) / 0.2) } : null;
  }
  return { pose, helper, burst, stamp };
}

function drawPawn(ctx: Ctx, p: StagePalette, color: string, initial: string, pose: Pose) {
  if (pose.gone || pose.alpha <= 0) return;
  const { x, y } = pose;
  ctx.save();
  ctx.globalAlpha = pose.alpha;
  ctx.fillStyle = p.shadow;
  ctx.beginPath();
  ctx.ellipse(x, y + 2, 15, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(x, y - pose.hop);
  if (pose.lying) ctx.rotate(-Math.PI / 2);
  ctx.scale(pose.scale, pose.scale);
  // 纸片：身体和头外面一圈白边，像剪下来立着的纸人
  ctx.fillStyle = p.bubble;
  roundRect(ctx, -15, -36, 30, 36, 14);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -44, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color;
  roundRect(ctx, -13, -34, 26, 32, 12);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -44, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = p.onAccent;
  ctx.font = font(p, 700, 13);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initial, 0, -43);
  if (pose.hat) {
    ctx.fillStyle = p.ink;
    ctx.fillRect(-14, -58, 28, 3);
    ctx.fillRect(-8, -68, 16, 10);
  }
  if (pose.tag) {
    ctx.fillStyle = p.paper;
    ctx.strokeStyle = p.ink2;
    ctx.lineWidth = 1;
    roundRect(ctx, -13, -27, 26, 13, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.ink2;
    ctx.font = font(p, 700, 8);
    ctx.fillText("封存", 0, -20);
  }
  if (pose.cage > 0) {
    ctx.strokeStyle = p.ink2;
    ctx.lineWidth = 2;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 8, -62);
      ctx.lineTo(i * 8, lerp(-62, pose.hop, pose.cage));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-18, -62);
    ctx.lineTo(18, -62);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBubble(ctx: Ctx, p: StagePalette, x: number, y: number, text: string, k: number) {
  if (!text || k <= 0) return;
  ctx.save();
  ctx.globalAlpha = clamp(k * 2);
  ctx.font = font(p, 600, 12);
  const label = clip(text, 12);
  const w = Math.min(160, ctx.measureText(label).width + 18);
  const h = 26;
  const bx = clamp(x - w / 2, 4, STAGE_W - w - 4);
  const by = Math.max(8, y - h);
  ctx.fillStyle = p.bubble;
  ctx.strokeStyle = p.border;
  ctx.lineWidth = 1;
  roundRect(ctx, bx, by, w, h, 13);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - 5, by + h - 0.5);
  ctx.lineTo(x, by + h + 6);
  ctx.lineTo(x + 5, by + h - 0.5);
  ctx.fill();
  ctx.fillStyle = p.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, bx + w / 2, by + h / 2 + 1);
  ctx.restore();
}

/** 外号气泡：沿头顶的弧线依次弹出，每个停 0.25 秒，同屏最多 4 个，后面的把前面的挤掉（FEY-C-99#71 c 条）。 */
function drawBurst(ctx: Ctx, p: StagePalette, burst: Burst) {
  const shown = burstVisible(burst.words.length, burst.k);
  shown.forEach((wordIndex, slot) => {
    const word = burst.words[wordIndex] ?? "";
    const age = burst.k - wordIndex * BURST_STEP_SECONDS;
    const pop = clamp(age / 0.12);
    const angle = -Math.PI * 0.85 + (slot * (Math.PI * 0.7)) / 3;
    // 弧心收进画面里，走到门口、货架边时气泡也不挤在一边（V-187 建议）
    const cx = clamp(burst.x, 100, STAGE_W - 100);
    const x = cx + Math.cos(angle) * 70;
    const y = Math.max(16, burst.y + Math.sin(angle) * 34);
    ctx.save();
    ctx.globalAlpha = pop;
    ctx.font = font(p, 600, 11);
    const label = clip(word, 6);
    const w = ctx.measureText(label).width + 14;
    ctx.translate(x, y);
    ctx.scale(0.8 + pop * 0.2, 0.8 + pop * 0.2);
    ctx.fillStyle = p.bubble;
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1;
    roundRect(ctx, -w / 2, -11, w, 22, 11);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = p.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, 1);
    ctx.restore();
  });
}

function drawStamp(ctx: Ctx, p: StagePalette, ok: boolean, k: number, reduced: boolean) {
  if (k <= 0) return;
  const s = reduced ? 1 : 1 + 1.4 * (1 - back(clamp(k)));
  ctx.save();
  ctx.translate(252, 300);
  ctx.rotate(-0.16);
  ctx.scale(s, s);
  ctx.globalAlpha = reduced ? 1 : clamp(k * 3);
  ctx.lineWidth = 3;
  ctx.strokeStyle = ok ? p.accent : p.ink2;
  ctx.fillStyle = p.bubble;
  roundRect(ctx, -46, -22, 92, 44, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = ok ? p.accentText : p.ink2;
  ctx.font = font(p, 700, 24);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ok ? "脱身" : "被困", 0, 1);
  ctx.restore();
}

/** 幕布：open 0 合着，1 全开。 */
function drawCurtain(ctx: Ctx, p: StagePalette, open: number) {
  const w = (STAGE_W / 2) * (1 - open);
  for (const side of [0, 1]) {
    const x0 = side ? STAGE_W - w : 0;
    ctx.fillStyle = p.accent;
    ctx.fillRect(x0, 0, w, STAGE_H);
    ctx.fillStyle = p.fold;
    for (let i = 0; i < 6; i++) ctx.fillRect(x0 + ((i + 0.5) * w) / 6 - 2, 0, 4, STAGE_H);
  }
  ctx.fillStyle = p.accentPressed;
  ctx.fillRect(0, 0, STAGE_W, 14);
}

/**
 * 画一帧。ctx 已经按设备像素缩放好，逻辑坐标是 STAGE_W × STAGE_H。
 */
export function drawStage(ctx: Ctx, p: StagePalette, frame: StageFrame): void {
  ctx.clearRect(0, 0, STAGE_W, STAGE_H);
  const spots = propSpots(frame.props);
  const fx: SetEffects = { doorOpen: 0, doorShake: false, active: new Map() };
  const timing: Timing = {
    opening: frame.opening,
    turn: frame.turn,
    closing: frame.closing,
    count: frame.actors.length,
  };
  if (frame.t === "scene") {
    drawSet(ctx, p, spots, fx, 0);
    return;
  }
  const t = frame.t ?? 0;
  const blocking = planBlocking(frame.actors, frame.props);
  const posed = frame.actors.map((actor, index) => ({
    actor,
    index,
    ...actorPose(
      actor,
      index,
      t,
      timing,
      spots,
      blocking[index] ?? { path: [CENTER], rest: null, bow: null },
      fx,
      frame.reduced,
    ),
  }));
  drawSet(ctx, p, spots, fx, t);
  for (const item of posed) {
    if (item.helper && item.helper.alpha > 0)
      drawPawn(ctx, p, p.helper, "友", {
        ...restPose(item.helper.x, item.helper.y),
        alpha: item.helper.alpha,
        hop: item.helper.hop,
      });
  }
  const order = [...posed].sort((a, b) => a.pose.y - b.pose.y);
  for (const item of order) drawPawn(ctx, p, p.tones[item.actor.tone] ?? p.helper, item.actor.initial, item.pose);
  // 聚光灯：轮到谁就照谁，其余压暗
  const current = posed.find((item) => item.pose.focus && !item.pose.gone);
  if (current && !frame.reduced) {
    const { x, y } = current.pose;
    const light = ctx.createRadialGradient(x, y - 30, 30, x, y - 30, 150);
    light.addColorStop(0, "transparent");
    light.addColorStop(1, p.dim);
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
  }
  for (const item of posed) {
    if (item.pose.bubble && !item.pose.gone)
      drawBubble(ctx, p, item.pose.x, item.pose.y - 64 - item.pose.hop, item.pose.bubble.text, item.pose.bubble.k);
    if (item.helper?.bubble)
      drawBubble(ctx, p, item.helper.x, item.helper.y - 64, item.helper.bubble.text, item.helper.bubble.k);
    if (item.burst && !frame.reduced) drawBurst(ctx, p, item.burst);
    if (item.stamp) drawStamp(ctx, p, item.stamp.ok, item.stamp.k, frame.reduced);
  }
  if (frame.t === null) {
    drawCurtain(ctx, p, 0);
    return;
  }
  const open = frame.reduced ? 1 : ease(clamp((t - 0.2) / 1.2));
  if (open < 1) drawCurtain(ctx, p, open);
}
