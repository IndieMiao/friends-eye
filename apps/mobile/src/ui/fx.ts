/**
 * 表情动效（FEY-C-26，按所有者在 FEY-Q-16 选定的 A「炸场」，参数照 FEY-C-16 设计说明 v2 第 2、4、5 节和原型 attachment-162）。
 *
 * 两层：
 * - 后层是铺满屏幕的 Canvas，放在页面内容下面（.page 是定位元素，排在它后面）。气泡、照片卡不透明，
 *   粒子只在气泡四周和消息之间的空白里看得见；名字和头像没有底色，每帧在它们外扩一圈的范围里柔和地擦掉，
 *   粒子像是从名字和头像后面穿过。
 * - 前层放大表情、暗号盖章字和次数气泡，只落在气泡旁边的留白或回应条那一行。
 *
 * 所有动效播完都把元素恢复原样（不留光效、角标），回到 v2 的静止样子。
 * 手机开了“减少动态效果”时只有轻微变化：按钮亮一下，气泡外圈淡淡亮一下。
 * 浏览器不支持 Web Animations（测试环境）时什么都不播，界面状态照常变化。
 *
 * 大表情和粒子里的表情用 Noto 动态表情（FEY-C-38，见 noto.ts），没加载好或加载失败时用系统表情字形。
 */

import { type NotoArt, notoArt, notoWithin } from "./noto.js";

export const TAP_FX_MS = 600;
export const WITHDRAW_FX_MS = 320;
/** 撤回到 0 人时按钮的退场（FEY-C-50）：先鼓一下再缩小落下；减少动态效果时原地淡出。 */
export const VANISH_MS = 480;
export const REDUCED_FADE_MS = 320;
/** 退场时旁边的按钮等替身缩一会儿，再滑到新位置。 */
export const MAKE_ROOM_DELAY_MS = 240;
export const MAKE_ROOM_MS = 300;
export const BURST_MS = 1600;
export const REDUCED_BURST_MS = 900;
/** 别人看到时粒子数是自己发的 70%。 */
export const OTHERS_STRENGTH = 0.7;
/** 别人发的排队，最多排 3 个，超出的不播。 */
export const QUEUE_LIMIT = 3;
/** 次数用完的提示停多久；按住的表情变灰多久。 */
export const OUT_PILL_MS = 1600;
export const OUT_DIM_MS = 700;
/** 暗号含义字幕：从回应条右侧弹出，停 0.8 秒后淡出，共 1.3 秒（设计说明第 4、6 节，原型 codeTag）。 */
export const TAGLINE_MS = 1300;
const TAGLINE_PEAK = 1.15;
/** 别人发的、重播的超级回应开播前最多等 Noto 表情加载多久，超时就用系统字形播。 */
const NOTO_WAIT_MS = 250;

/** 大表情放大 1 倍时字形宽度的一半（52px 的彩色表情字形约 60px 宽）。 */
const BIG_HALF = 30;
const MAX_BIG_SCALE = 2.2;
/** 照片卡上发送人、盖章字离卡片左右边的距离，和两者之间、和大表情之间的空。 */
const LABEL_INSET = 8;
const LABEL_GAP = 6;
/** 留白里大表情和下面第一个标签（发送人或盖章字）之间的空。 */
const LABEL_TOP = 2;
/** 留白里要叠发送人、盖章字时，大表情最小缩到几倍（单行文字消息上两样都有时约 0.7 倍）。 */
const LABELLED_MIN_SCALE = 0.5;
/** 盖章字盖下来时最大放大到几倍；停住时往左歪几度（绕左边中点转，右端会抬起来）。 */
const STAMP_PEAK = 1.25;
const STAMP_TILT = 6;
/** 盖章字在整段炸场的什么时刻开始出现。 */
const STAMP_FROM = 0.34;

// ---------- 小工具 ----------

export function fxSupported(): boolean {
  return typeof Element !== "undefined" && typeof Element.prototype.animate === "function";
}

export function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 低端机（CPU 核心 ≤ 4）粒子数 ×0.6。 */
function lowEnd(): number {
  return (navigator.hardwareConcurrency || 8) <= 4 ? 0.6 : 1;
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
}

/** 每个表情的三种主色（设计变量名），粒子、彩纸、冲击波和气泡外圈的光都从这里取。 */
const PALETTES: Record<string, readonly [string, string, string]> = {
  "🥢": ["color-fx-wood", "color-fx-orange", "color-fx-cream"],
  "🌙": ["color-super", "color-accent", "color-fx-cream"],
  "🔥": ["color-fx-orange", "color-super", "color-fx-red"],
  "😂": ["color-super", "color-fx-sky", "color-fx-cream"],
  "👍": ["color-super", "color-fx-orange", "color-fx-cream"],
  "❤️": ["color-fx-red", "color-super-pink", "color-fx-cream"],
  "😭": ["color-fx-sky", "color-super", "color-fx-white"],
  "👀": ["color-fx-white", "color-fx-sky", "color-accent"],
  "🎉": ["color-super", "color-fx-sky", "color-fx-red"],
  "🎂": ["color-super-pink", "color-super", "color-fx-white"],
};
const DEFAULT_PALETTE = ["color-super", "color-super-pink", "color-accent"] as const;

function colorsOf(emoji: string): [string, string, string] {
  const names = PALETTES[emoji] ?? DEFAULT_PALETTE;
  return [token(names[0]), token(names[1]), token(names[2])];
}

function haptic(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // iPhone 网页不支持振动，只有画面。
  }
}

// ---------- 两层 ----------

let back: HTMLCanvasElement | null = null;
let front: HTMLDivElement | null = null;

function makeFront(): HTMLDivElement {
  const layer = document.createElement("div");
  layer.className = "fx-front";
  layer.setAttribute("aria-hidden", "true");
  return layer;
}

/** 前层。within 是底部面板时放进面板里（面板盖在页面前层上面），浮层才看得见。 */
function frontLayer(within: Element | null = null): HTMLDivElement {
  if (within) {
    const own = within.querySelector<HTMLDivElement>(":scope > .fx-front");
    if (own) return own;
    const layer = makeFront();
    within.append(layer);
    return layer;
  }
  if (!front?.isConnected) {
    front = makeFront();
    document.body.append(front);
  }
  return front;
}

function backLayer(): HTMLCanvasElement {
  if (!back?.isConnected) {
    back = document.createElement("canvas");
    back.className = "fx-back";
    back.setAttribute("aria-hidden", "true");
    // 排在页面内容前面：.page 是定位元素，画在它后面的同一层里会被内容盖住。
    document.body.prepend(back);
    window.addEventListener("resize", sizeCanvas);
    sizeCanvas();
  }
  return back;
}

let dpr = 1;
function sizeCanvas(): void {
  if (!back) return;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  back.width = Math.round(window.innerWidth * dpr);
  back.height = Math.round(window.innerHeight * dpr);
}

/** 前层里一次动效的容器：页面滚动时跟着内容走。 */
function scene(within: Element | null = null): { root: HTMLDivElement; remove: () => void } {
  const root = document.createElement("div");
  root.className = "fx-scene";
  frontLayer(within).append(root);
  const startY = window.scrollY;
  const follow = () => {
    root.style.transform = `translateY(${startY - window.scrollY}px)`;
  };
  window.addEventListener("scroll", follow, { passive: true });
  return {
    root,
    remove: () => {
      window.removeEventListener("scroll", follow);
      root.remove();
    },
  };
}

// ---------- 粒子 ----------

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 出生时的页面滚动位置：页面滚动时粒子跟着内容走。 */
  scroll: number;
  age: number;
  life: number;
  drag: number;
  gravity: number;
  rot: number;
  spin: number;
  fadeAt: number;
} & (
  | { kind: "dot"; size: number; color: string }
  | { kind: "emoji"; glyph: string; size: number; grow: boolean; art: NotoArt | null }
  | { kind: "confetti"; w: number; h: number; flip: number; color: string }
  | { kind: "ring"; r0: number; r1: number; width: number; color: string }
);

type ParticleInit = Partial<Omit<Particle, "kind">> & Pick<Particle, "x" | "y" | "life"> & Record<string, unknown>;

let particles: Particle[] = [];
let running = false;
let last = 0;
const sprites = new Map<string, HTMLCanvasElement>();

function sprite(glyph: string): HTMLCanvasElement {
  const size = 40;
  const key = `${glyph}|${dpr}`;
  const cached = sprites.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  const side = Math.ceil(size * 1.3 * dpr);
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d");
  if (context) {
    context.font = `${size * dpr}px ${token("font-family")}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(glyph, side / 2, side / 2 + size * 0.06 * dpr);
  }
  sprites.set(key, canvas);
  return canvas;
}

function spawn(init: ParticleInit & { kind: Particle["kind"] }, delay = 0): void {
  backLayer();
  if (init.kind === "emoji") {
    // 出生时 Noto 表情已经加载好就一直用它（会动），否则整段都用系统字形，中途不换。
    const art = notoArt(String(init.glyph));
    art?.keep((init.life + delay) * 1000);
    init.art = art;
  }
  particles.push({
    vx: 0,
    vy: 0,
    drag: 1,
    gravity: 0,
    rot: 0,
    spin: 0,
    fadeAt: 0.6,
    ...init,
    age: -delay,
    scroll: window.scrollY,
  } as Particle);
  if (!running) {
    running = true;
    last = performance.now();
    requestAnimationFrame(tick);
  }
}

function draw(context: CanvasRenderingContext2D, p: Particle, t: number, offset: number): void {
  context.globalAlpha = Math.max(0, t > p.fadeAt ? 1 - (t - p.fadeAt) / (1 - p.fadeAt) : 1);
  const x = p.x;
  const y = p.y + offset;
  switch (p.kind) {
    case "dot": {
      const r = p.size * (1 - t * 0.5);
      context.globalCompositeOperation = "lighter";
      context.fillStyle = p.color;
      context.beginPath();
      context.arc(x, y, r, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha *= 0.35;
      context.beginPath();
      context.arc(x, y, r * 2.4, 0, Math.PI * 2);
      context.fill();
      context.globalCompositeOperation = "source-over";
      break;
    }
    case "emoji": {
      const s = p.size * (p.grow && t < 0.12 ? 0.4 + (t / 0.12) * 0.6 : 1);
      context.save();
      context.translate(x, y);
      context.rotate(p.rot);
      // Noto 画布四周留的空比系统字形的小，画小一点，两者看起来一样大。
      if (p.art) context.drawImage(p.art.canvas, -s * 0.55, -s * 0.55, s * 1.1, s * 1.1);
      else context.drawImage(sprite(p.glyph), -s * 0.65, -s * 0.65, s * 1.3, s * 1.3);
      context.restore();
      break;
    }
    case "confetti": {
      context.save();
      context.translate(x, y);
      context.rotate(p.rot);
      context.scale(1, Math.cos(p.age * p.flip));
      context.fillStyle = p.color;
      context.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      context.restore();
      break;
    }
    case "ring": {
      const e = easeOut(t);
      context.strokeStyle = p.color;
      context.lineWidth = Math.max(0.5, p.width * (1 - e));
      context.beginPath();
      context.arc(x, y, p.r0 + (p.r1 - p.r0) * e, 0, Math.PI * 2);
      context.stroke();
      break;
    }
  }
  context.globalAlpha = 1;
}

/** 名字和头像算内容：在它们外扩一圈的范围里擦掉粒子，边缘由实到虚过渡，不切出硬边。 */
const CLEAR_SELECTOR = ".message > .avatar, .comment > .avatar, .message__author";
const CLEAR_PAD = 3;
const CLEAR_FEATHER = 6;

function clearContent(context: CanvasRenderingContext2D, height: number): void {
  context.globalCompositeOperation = "destination-out";
  for (const element of document.querySelectorAll(CLEAR_SELECTOR)) {
    const box = element.getBoundingClientRect();
    if (box.bottom < -CLEAR_FEATHER || box.top > height + CLEAR_FEATHER || box.width === 0) continue;
    const round = element.classList.contains("avatar") ? box.height / 2 : 4;
    // 外面几圈半透明地擦，越往里擦得越干净，最里面一圈（外扩 3px）完全擦掉。
    for (let step = CLEAR_FEATHER; step >= 0; step -= 2) {
      const pad = CLEAR_PAD + step;
      context.globalAlpha = step === 0 ? 1 : 0.32;
      context.beginPath();
      context.roundRect(box.left - pad, box.top - pad, box.width + pad * 2, box.height + pad * 2, round + pad);
      context.fill();
    }
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = "source-over";
}

function tick(now: number): void {
  const canvas = backLayer();
  const context = canvas.getContext("2d");
  if (!context) {
    particles = [];
    running = false;
    return;
  }
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  const width = canvas.width / dpr;
  const height = canvas.height / dpr;
  context.clearRect(0, 0, width, height);
  const scroll = window.scrollY;
  for (let index = particles.length - 1; index >= 0; index -= 1) {
    const p = particles[index] as Particle;
    p.age += dt;
    if (p.age < 0) continue;
    if (p.age > p.life) {
      particles.splice(index, 1);
      continue;
    }
    const decay = p.drag ** (dt * 60);
    p.vx *= decay;
    p.vy = p.vy * decay + p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.spin * dt;
    draw(context, p, p.age / p.life, p.scroll - scroll);
  }
  clearContent(context, height);
  if (particles.length) requestAnimationFrame(tick);
  else {
    running = false;
    context.clearRect(0, 0, width, height);
  }
}

// ---------- 几何 ----------

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  r: number;
  b: number;
}

function box(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left,
    y: rect.top,
    w: rect.width,
    h: rect.height,
    cx: rect.left + rect.width / 2,
    cy: rect.top + rect.height / 2,
    r: rect.right,
    b: rect.bottom,
  };
}

/** 圆角矩形周长上的一点（s 从 0 到 1）。 */
function edgePoint(b: Box, radius: number, s: number): [number, number] {
  const r = Math.min(radius, b.w / 2, b.h / 2);
  const sw = b.w - 2 * r;
  const sh = b.h - 2 * r;
  const arc = (Math.PI * r) / 2;
  const total = 2 * sw + 2 * sh + 4 * arc;
  let d = s * total;
  const segments: [number, (u: number) => [number, number]][] = [
    [sw, (u) => [b.x + r + u, b.y]],
    [arc, (u) => [b.r - r + r * Math.sin(u / r), b.y + r - r * Math.cos(u / r)]],
    [sh, (u) => [b.r, b.y + r + u]],
    [arc, (u) => [b.r - r + r * Math.cos(u / r), b.b - r + r * Math.sin(u / r)]],
    [sw, (u) => [b.r - r - u, b.b]],
    [arc, (u) => [b.x + r - r * Math.sin(u / r), b.b - r + r * Math.cos(u / r)]],
    [sh, (u) => [b.x, b.b - r - u]],
    [arc, (u) => [b.x + r - r * Math.cos(u / r), b.y + r - r * Math.sin(u / r)]],
  ];
  for (const [length, at] of segments) {
    if (d <= length) return at(d);
    d -= length;
  }
  return [b.x, b.y];
}

/** 从气泡外沿往外发射：粒子一出生就在气泡边上，不会压在内容上。 */
function edgeShot(b: Box, speed: number) {
  const [x, y] = edgePoint(b, 14, Math.random());
  const angle = Math.atan2(y - b.cy, x - b.cx) + rnd(-0.35, 0.35);
  return { x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed };
}

/** 一条内容在屏幕上的几个部分。 */
export interface BurstHost {
  /** 整条内容：文字消息那一行、评论那一行、照片卡。 */
  host: HTMLElement;
  /** 气泡（照片卡就是卡片本身）。 */
  bubble: HTMLElement;
  /** 回应条。 */
  bar: HTMLElement;
  /** 自己发的消息靠右，大表情落在左边的留白。 */
  mine: boolean;
}

/** 找到回应条所在的那条内容。 */
export function hostOf(bar: HTMLElement): BurstHost | null {
  const host = bar.closest<HTMLElement>(".message, .comment, .card");
  if (!host) return null;
  const bubble = host.classList.contains("card") ? host : host.querySelector<HTMLElement>(".message__body");
  if (!bubble) return null;
  return { host, bubble, bar, mine: host.hasAttribute("data-mine") };
}

interface Landing {
  x: number;
  y: number;
  /** 大表情最多放大到几倍：不进照片、文字、名字和头像，不越过这条内容的上下边（不掠过上一条的回应条）。 */
  maxScale: number;
  /** 落在回应条那一行（照片卡）：发送人和盖章字也放在这一行里，不放到大表情下方。 */
  row: boolean;
  /** 这条内容的边界（上下各已放宽 8px）：发送人和盖章字不越过它。 */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function chipsOf(bar: HTMLElement): HTMLElement[] {
  return [...bar.querySelectorAll<HTMLElement>(".chip")];
}

/**
 * 和回应条那一行并排的评论入口（照片卡底行右边的评论数）：落点、次数气泡不越过它。
 * 相纸的评论行在回应条下面另起一行（FEY-C-93），不挡这一行，不算。
 */
function commentsBeside(parts: BurstHost, line: Box): Box | null {
  const element = parts.host.querySelector<HTMLElement>(".card__comments, .card__count");
  if (!element) return null;
  const comments = box(element);
  return comments.w > 0 && comments.y < line.b && comments.b > line.y ? comments : null;
}

/**
 * 大表情的落点（设计说明第 2 节第 1 条）：
 * - 气泡旁边留白够宽（文字消息、评论）：落在留白里，别人的在右边，自己的在左边，最多越过气泡外沿 8px；
 * - 不够宽（照片卡占满一行）：落在回应条那一行最后一个表情后面的空处。
 * 上下都不越过这条内容（再加消息间距的一半），所以不会从上一条消息的回应条上方掠过。
 */
function landing(parts: BurstHost, target: HTMLElement | null): Landing {
  const width = document.documentElement.clientWidth;
  const bubble = box(parts.bubble);
  const host = box(parts.host);
  const chips = chipsOf(parts.bar).map(box);
  const top = host.y - 8;
  const bottom = host.b + 8;
  const chipsRight = Math.max(bubble.r, ...chips.map((chip) => chip.r));
  const chipsLeft = Math.min(bubble.x, ...chips.map((chip) => chip.x));
  const room = parts.mine ? chipsLeft - 4 : width - 4 - chipsRight;
  if (room >= 40) {
    const reach = Math.min(40, room / 2);
    const x = parts.mine ? chipsLeft - reach : chipsRight + reach;
    const y = Math.max(top + BIG_HALF, Math.min(bottom - BIG_HALF, (bubble.y + bubble.b) / 2));
    const side = Math.min(reach + 8, room - reach);
    const vertical = Math.min(y - top, bottom - y);
    return {
      x,
      y,
      maxScale: Math.max(0.8, Math.min(MAX_BIG_SCALE, side / BIG_HALF, vertical / BIG_HALF)),
      row: false,
      left: host.x,
      right: host.r,
      top,
      bottom,
    };
  }
  // 回应条那一行：最后一个表情后面，评论数前面。
  const lastChip = chips.at(-1) ?? box(parts.bar);
  const edges = { row: true, left: bubble.x + LABEL_INSET, right: bubble.r - LABEL_INSET, top, bottom };
  const comments = commentsBeside(parts, lastChip);
  const limit = comments ? comments.x - 8 : bubble.r - 12;
  const free = limit - lastChip.r - 8;
  const vertical = lastChip.h / 2 + 12;
  if (free >= 40) {
    const scale = Math.max(0.8, Math.min(MAX_BIG_SCALE, free / (BIG_HALF * 2), vertical / BIG_HALF));
    return { x: lastChip.r + 8 + BIG_HALF * scale, y: lastChip.cy, maxScale: scale, ...edges };
  }
  // 这一行也放不下：就落在按下的那个表情上（盖住的是按钮，不是内容）。
  const own = target ? box(target) : lastChip;
  return { x: own.cx, y: own.cy, maxScale: Math.min(1, vertical / BIG_HALF), ...edges };
}

type Spot = [x: number, y: number];

/**
 * 发送人和盖章字的位置（左上角），以及为它们让位后的大表情落点。
 * - 落在留白里（文字消息、评论）：大表情、发送人、盖章字从上往下叠，整叠不越过这条内容的上下边（各放宽 8px）；
 *   放不下时先把大表情往上挪、再缩小（最小 LABELLED_MIN_SCALE 倍）。
 * - 落在回应条那一行（照片卡）：两者并排放在这一行里，垂直居中，先放大表情右边，放不下放左边，
 *   都放不下就在卡片里居中（盖住的是按钮，不是内容）。
 * 两种情况都按盖章字放到最大时的大小留位置，不越出这条内容的左右边，盖章字不盖住发送人。
 */
function placeLabels(
  land: Landing,
  who: HTMLElement | null,
  stamp: HTMLElement | null,
): { land: Landing; who: Spot | null; stamp: Spot | null } {
  const whoWidth = who?.offsetWidth ?? 0;
  const whoHeight = who?.offsetHeight ?? 0;
  const stampWidth = (stamp?.offsetWidth ?? 0) * STAMP_PEAK;
  const stampHeight = stamp?.offsetHeight ?? 0;
  if (land.row) {
    const bigHalf = BIG_HALF * land.maxScale;
    const gap = who && stamp ? LABEL_GAP : 0;
    const width = whoWidth + gap + stampWidth;
    const afterBig = land.x + bigHalf + LABEL_GAP;
    const beforeBig = land.x - bigHalf - LABEL_GAP - width;
    const x =
      afterBig + width <= land.right
        ? afterBig
        : beforeBig >= land.left
          ? beforeBig
          : Math.max(land.left, Math.min(land.right - width, land.x - width / 2));
    return {
      land,
      who: who ? [x, land.y - whoHeight / 2] : null,
      stamp: stamp ? [x + whoWidth + gap, land.y - stampHeight / 2] : null,
    };
  }
  if (!who && !stamp) return { land, who: null, stamp: null };
  // 大表情下面这一叠的高度：盖章字从中线往上下各长 (STAMP_PEAK - 1) / 2，歪过去以后右端再抬起 rise。
  const rise = stampWidth * Math.sin((STAMP_TILT * Math.PI) / 180);
  const whoBlock = who ? LABEL_TOP + whoHeight : 0;
  const stampGap = (who ? LABEL_GAP : LABEL_TOP) + rise + (stampHeight * (STAMP_PEAK - 1)) / 2;
  const stampBlock = stamp ? stampGap + stampHeight * (1 + (STAMP_PEAK - 1) / 2) : 0;
  const below = whoBlock + stampBlock;
  const bigHalf = Math.max(
    BIG_HALF * LABELLED_MIN_SCALE,
    Math.min(BIG_HALF * land.maxScale, (land.bottom - land.top - below) / 2),
  );
  const y = Math.max(land.top + bigHalf, Math.min(land.y, land.bottom - below - bigHalf));
  const fitted = { ...land, y, maxScale: bigHalf / BIG_HALF };
  const clampX = (width: number) => Math.max(land.left, Math.min(land.right - width, land.x - width / 2));
  const whoY = y + bigHalf + LABEL_TOP;
  return {
    land: fitted,
    who: who ? [clampX(whoWidth), whoY] : null,
    stamp: stamp ? [clampX(stampWidth), y + bigHalf + whoBlock + stampGap] : null,
  };
}

// ---------- 普通回应 ----------

function glyphOf(chip: HTMLElement): HTMLElement | null {
  return chip.querySelector<HTMLElement>(".chip__emoji");
}

function rollCount(chip: HTMLElement, up: boolean): void {
  const count = chip.querySelector<HTMLElement>(".chip__count");
  count?.animate(
    [
      { transform: `translateY(${up ? 60 : -60}%)`, opacity: 0 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 220, easing: "ease-out" },
  );
}

/** 点上一个表情（首个回应或跟上）：按钮弹跳，表情放大旋转，散出光点和几个小表情。返回动画播完的时刻。 */
export function tapFx(chip: HTMLElement, emoji: string, isNew: boolean): Promise<void> {
  if (!fxSupported()) return Promise.resolve();
  if (reducedMotion()) {
    chip.animate([{ filter: "brightness(1.8)" }, { filter: "brightness(1)" }], { duration: 300 });
    return sleep(300);
  }
  if (isNew) {
    chip.animate(
      [
        { transform: "scale(0)" },
        { transform: "scale(1.35)", offset: 0.6 },
        { transform: "scale(0.92)", offset: 0.8 },
        { transform: "scale(1)" },
      ],
      { duration: 420, easing: "ease-out" },
    );
  } else {
    rollCount(chip, true);
    chip.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(1.32) rotate(-6deg)", offset: 0.3 },
        { transform: "scale(0.92) rotate(4deg)", offset: 0.6 },
        { transform: "scale(1.05)", offset: 0.8 },
        { transform: "scale(1)" },
      ],
      { duration: 520, easing: "ease-out" },
    );
  }
  glyphOf(chip)?.animate(
    [
      { transform: "scale(1) rotate(0)" },
      { transform: "scale(1.6) rotate(-18deg)", offset: 0.3 },
      { transform: "scale(0.9) rotate(10deg)", offset: 0.6 },
      { transform: "scale(1) rotate(0)" },
    ],
    { duration: 560, easing: "ease-out" },
  );
  const c = box(chip);
  const colors = colorsOf(emoji);
  const k = lowEnd();
  for (let index = 0; index < Math.round(12 * k); index += 1) {
    const angle = (index / 12) * Math.PI * 2 + rnd(-0.2, 0.2);
    const speed = rnd(130, 210);
    spawn({
      kind: "dot",
      x: c.cx,
      y: c.cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      drag: 0.9,
      size: rnd(2, 3.6),
      color: colors[index % 3] as string,
      life: 0.55,
    });
  }
  for (let index = 0; index < 3; index += 1) {
    spawn(
      {
        kind: "emoji",
        glyph: emoji,
        size: rnd(15, 20),
        grow: false,
        x: c.cx + rnd(-8, 8),
        y: c.cy,
        vx: rnd(-70, 70),
        vy: rnd(-230, -170),
        gravity: 260,
        spin: rnd(-4, 4),
        life: 0.8,
        fadeAt: 0.5,
      },
      index * 0.06,
    );
  }
  return sleep(TAP_FX_MS);
}

function greyPuff(c: Box, count: number, speed: number): void {
  const grey = token("color-text-tertiary");
  for (let index = 0; index < count; index += 1) {
    const angle = rnd(0, Math.PI * 2);
    spawn({
      kind: "dot",
      x: c.cx,
      y: c.cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      drag: 0.9,
      size: 1.8,
      color: grey,
      life: 0.45,
    });
  }
}

/** 撤回（还有别人点着）：按钮瘪一下、歪一下再回来，计数往下滚，散开几个灰点；减少动态效果时淡一下。 */
export function withdrawFx(chip: HTMLElement): Promise<void> {
  if (!fxSupported()) return Promise.resolve();
  if (reducedMotion()) {
    chip.animate([{ opacity: 1 }, { opacity: 0.45, offset: 0.4 }, { opacity: 1 }], { duration: REDUCED_FADE_MS });
    return sleep(REDUCED_FADE_MS);
  }
  rollCount(chip, false);
  chip.animate(
    [
      { transform: "scale(1)" },
      { transform: "scale(0.78) rotate(-5deg)", offset: 0.35 },
      { transform: "scale(1.04) rotate(2deg)", offset: 0.7 },
      { transform: "scale(1)" },
    ],
    { duration: WITHDRAW_FX_MS, easing: "ease-out" },
  );
  greyPuff(box(chip), 6, 70);
  return sleep(WITHDRAW_FX_MS);
}

/**
 * 撤回到 0 人时按钮马上从回应条里拿掉：原处放一个替身退场（0.48 秒：先鼓起来、再缩小往下落、淡掉，散开灰点）；
 * 减少动态效果时替身原地淡出（0.32 秒）。旁边的按钮怎么让位见 makeRoomFx。返回退场播完的时刻。
 */
export function vanishFx(chip: HTMLElement): Promise<void> {
  if (!fxSupported()) return Promise.resolve();
  const reduced = reducedMotion();
  const c = box(chip);
  const { root, remove } = scene();
  const ghost = chip.cloneNode(true) as HTMLElement;
  ghost.classList.add("fx-ghost");
  ghost.removeAttribute("id");
  root.append(ghost);
  const place = `translate(${c.x}px, ${c.y}px)`;
  ghost.style.transform = place;
  const frames = reduced
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [
        { transform: `${place} scale(1)`, opacity: 1 },
        { transform: `${place} translateY(-3px) scale(1.15) rotate(-6deg)`, opacity: 1, offset: 0.2 },
        { transform: `${place} translateY(3px) scale(0.5) rotate(5deg)`, opacity: 0.7, offset: 0.5 },
        { transform: `${place} translateY(10px) scale(0.15) rotate(10deg)`, opacity: 0 },
      ];
  if (!reduced) {
    const glyph = ghost.querySelector<HTMLElement>(".chip__emoji");
    glyph?.animate(
      [{ transform: "none" }, { transform: "rotate(-16deg)", offset: 0.3 }, { transform: "rotate(12deg) scale(0.9)" }],
      { duration: VANISH_MS, easing: "ease-in", fill: "forwards" },
    );
    window.setTimeout(() => greyPuff(c, 8, 80), VANISH_MS * 0.5);
  }
  return ghost
    .animate(frames, { duration: reduced ? REDUCED_FADE_MS : VANISH_MS, easing: "ease-in", fill: "forwards" })
    .finished.then(remove, remove);
}

/** 回应条里每个按钮的位置：撤回前记下，按钮拿掉以后旁边的按钮从这里滑过去。 */
export type ChipLayout = Map<HTMLElement, DOMRect>;

export function chipLayout(bar: HTMLElement | null, leaving: HTMLElement | null): ChipLayout {
  const layout: ChipLayout = new Map();
  if (!bar) return layout;
  for (const chip of chipsOf(bar)) if (chip !== leaving) layout.set(chip, chip.getBoundingClientRect());
  return layout;
}

const MAKE_ROOM = "fx-make-room";

/**
 * 撤回的按钮拿掉以后，位置变了的按钮先在原处停一会儿（等替身缩小），再滑到新位置；
 * 减少动态效果时不滑，在新位置淡入。同一次点击里回应条重排了几次也都从撤回前的位置出发。
 */
export function makeRoomFx(before: ChipLayout): void {
  if (!fxSupported()) return;
  const reduced = reducedMotion();
  for (const [chip, was] of before) {
    if (!chip.isConnected) continue;
    for (const animation of chip.getAnimations()) if (animation.id === MAKE_ROOM) animation.cancel();
    const now = chip.getBoundingClientRect();
    const dx = was.left - now.left;
    const dy = was.top - now.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    const animation = reduced
      ? chip.animate([{ opacity: 0 }, { opacity: 1 }], { duration: REDUCED_FADE_MS, easing: "ease-in" })
      : chip.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
          duration: MAKE_ROOM_MS,
          delay: MAKE_ROOM_DELAY_MS,
          easing: "ease-in-out",
          fill: "backwards",
        });
    animation.id = MAKE_ROOM;
  }
}

/** 没点上、没撤回、超级回应没发出去：恢复原样后按钮轻轻抖一下。 */
export function failFx(chip: HTMLElement): void {
  if (!fxSupported() || reducedMotion()) return;
  chip.animate(
    [
      { transform: "translateX(0)" },
      { transform: "translateX(-4px)" },
      { transform: "translateX(4px)" },
      { transform: "translateX(0)" },
    ],
    { duration: 240 },
  );
}

// ---------- 蓄力 ----------

export interface Charge {
  full: () => void;
  stop: (sent: boolean) => void;
}

function shakeNo(element: HTMLElement): void {
  element.animate(
    [
      { transform: "translateX(0)" },
      { transform: "translateX(-6px)" },
      { transform: "translateX(6px)" },
      { transform: "translateX(-5px)" },
      { transform: "translateX(5px)" },
      { transform: "translateX(0)" },
    ],
    { duration: 380 },
  );
}

/** 回应条那一行里的浮层（次数气泡、暗号字幕）和旁边元素之间的空。 */
const ROW_GAP = 8;
/** 浮层离屏幕左右边的最小距离。 */
const EDGE = 6;

/**
 * 次数气泡、暗号字幕在回应条那一行的位置（左上角）：
 * - 别人的消息、照片卡：放在按下的表情所在那一行最后一个按钮的右边；自己的消息放在第一个按钮的左边。
 * - 照片卡底行右边是评论数（相纸的评论行在下一行，不算），浮层不越过它（离它 8px），也不出卡片；放不下时贴着评论入口左边放，
 *   盖住的是后面几个表情按钮（不是内容），尽量不盖按下的那个（蓄力时它放大到 1.55 倍）。
 */
function rowSpot(
  parts: BurstHost | null,
  anchor: HTMLElement,
  width: number,
  height: number,
): { spot: Spot; clear: boolean } {
  const own = box(anchor);
  const y = own.cy - height / 2;
  const viewport = document.documentElement.clientWidth;
  // 同一行的按钮：竖直方向和按下的表情重叠的。
  const line = (parts ? chipsOf(parts.bar) : [anchor])
    .map(box)
    .filter((chip) => chip.y < own.b && chip.b > own.y && chip.w > 0);
  const first = line[0] ?? own;
  const lastChip = line.at(-1) ?? own;
  const card = parts?.host.classList.contains("card") ? box(parts.bubble) : null;
  if (parts?.mine && !card) return { spot: [Math.max(EDGE, first.x - ROW_GAP - width), y], clear: true };
  const comments = parts ? commentsBeside(parts, own) : null;
  const left = card ? card.x + LABEL_INSET : EDGE;
  const right = comments ? comments.x - ROW_GAP : card ? card.r - LABEL_INSET : viewport - EDGE;
  const after = lastChip.r + ROW_GAP;
  if (after + width <= right) return { spot: [after, y], clear: true };
  // 放不下：先贴着右边界，不盖按下的表情（放大后左右各多出约 0.3 倍宽）；再试按下的表情左边；
  // 都不行就贴右边界（clear 为 false：会盖住按下的表情，次数气泡这时改用紧凑的样子再试一次）。
  const grow = Math.min(own.w * 0.3, 20);
  const flush = right - width;
  if (flush >= own.r + grow + ROW_GAP / 2) return { spot: [flush, y], clear: true };
  const before = own.x - grow - ROW_GAP / 2 - width;
  if (before >= left) return { spot: [before, y], clear: true };
  return { spot: [Math.max(left, flush), y], clear: false };
}

/** 回应条里的按钮按行分组，从上到下。 */
function chipLines(bar: HTMLElement): Box[][] {
  const lines: Box[][] = [];
  for (const chip of chipsOf(bar).map(box)) {
    if (chip.w === 0) continue;
    const line = lines.at(-1);
    const first = line?.[0];
    if (line && first && chip.y < first.b && chip.b > first.y) line.push(chip);
    else lines.push([chip]);
  }
  return lines;
}

const overlapsY = (a: Box, b: Box) => a.y < b.b && a.b > b.y;

/**
 * 暗号含义字幕的位置（左上角），放满时也不盖住旁边的回应块（FEY-C-50）：
 * 1. 点的表情所在那一行：别人的消息、照片卡放在最后一个按钮右边；自己的消息先试第一个按钮左边，再试最后一个按钮右边；
 * 2. 回应条的其它行（先往下、再往上），同样只放在按钮外面的空处；
 * 3. 都放不下：在回应条下面新起一行（room 是这一行要撑开的高度），别人的、照片卡靠左，自己的靠右。
 * 不越过同一行里回应条后面的东西（照片卡的评论数、评论的“回复”），照片卡上也不出卡片。
 */
function taglineSpot(
  parts: BurstHost | null,
  anchor: HTMLElement,
  width: number,
  height: number,
): { spot: Spot; room: number } {
  const own = box(anchor);
  const lines = parts ? chipLines(parts.bar) : [];
  if (!parts || !lines.length) return { spot: [own.r + ROW_GAP, own.cy - height / 2], room: 0 };
  const bar = box(parts.bar);
  const card = parts.host.classList.contains("card") ? box(parts.bubble) : null;
  const mine = parts.mine && !card;
  const left = card ? card.x + LABEL_INSET : EDGE;
  const edge = card ? card.r - LABEL_INSET : mine ? bar.r : document.documentElement.clientWidth - EDGE;
  const sibling = parts.bar.nextElementSibling;
  const next = sibling ? box(sibling) : null;
  const rightOf = (line: Box) =>
    next && next.w > 0 && overlapsY(next, line) ? Math.min(edge, next.x - ROW_GAP) : edge;
  const at = Math.max(
    0,
    lines.findIndex((line) => line.some((chip) => overlapsY(chip, own))),
  );
  const indexes = [...lines.keys()];
  const order = [...indexes.slice(at), ...indexes.slice(0, at).reverse()];
  for (const index of order) {
    const line = lines[index] as Box[];
    const first = line[0] as Box;
    const last = line.at(-1) as Box;
    const y = first.cy - height / 2;
    // 和按钮之间留 8px，挤一点时最少留 4px（贴着边放）。
    const before = Math.max(left, first.x - ROW_GAP - width);
    if (mine && before + width <= first.x - ROW_GAP / 2) return { spot: [before, y], room: 0 };
    const after = Math.min(last.r + ROW_GAP, rightOf(first) - width);
    if (after >= last.r + ROW_GAP / 2) return { spot: [after, y], room: 0 };
  }
  const gap = Number.parseFloat(getComputedStyle(parts.bar).rowGap) || ROW_GAP;
  const lineHeight = Math.max(height, lines.at(-1)?.[0]?.h ?? 0);
  const x = mine ? Math.max(left, bar.r - width) : Math.max(left, Math.min(edge - width, bar.x));
  return { spot: [x, bar.b + gap + (lineHeight - height) / 2], room: gap + lineHeight };
}

/** 字幕新起一行时：先用多久把这一行撑开（字幕晚这么久再弹出，不压到下一条），字幕从什么时刻开始淡出时收回。 */
const LINE_OPEN_MS = 100;
const LINE_CLOSE = 0.82;

/**
 * 回应条下面撑开 room 高的一行给字幕，后面的内容往下让，字幕淡出时收回。回应条和评论入口、“回复”并排时撑开
 * 它们所在的那一行，旁边的东西不跟着挪。撑开后这一行被底部输入条挡住时（最后一条）把它滚出来。
 */
function makeLine(parts: BurstHost, room: number): void {
  const parent = parts.bar.parentElement;
  const holder = parent && getComputedStyle(parent).flexDirection === "row" ? parent : parts.bar;
  const base = Number.parseFloat(getComputedStyle(holder).marginBottom) || 0;
  const open = `${base + room}px`;
  const total = LINE_OPEN_MS + TAGLINE_MS;
  const growing = holder.animate(
    [
      { marginBottom: `${base}px`, easing: "ease-out" },
      { marginBottom: open, offset: LINE_OPEN_MS / total },
      { marginBottom: open, offset: (LINE_OPEN_MS + TAGLINE_MS * LINE_CLOSE) / total, easing: "ease-in-out" },
      { marginBottom: `${base}px` },
    ],
    { duration: total },
  );
  const reveal = () => {
    if (!parts.bar.isConnected) return;
    const footer = document.querySelector(".page-footer")?.getBoundingClientRect().top ?? window.innerHeight;
    const below = parts.bar.getBoundingClientRect().bottom + room + ROW_GAP - footer;
    if (below > 0) window.scrollBy({ top: below, behavior: reducedMotion() ? "auto" : "smooth" });
  };
  void growing.ready.then(
    () => window.setTimeout(reveal, LINE_OPEN_MS),
    () => undefined,
  );
}

interface Floating {
  element: HTMLElement;
  /** after 毫秒后淡出（0.18 秒）；已经约好更早的就不变。 */
  fade: (after: number) => void;
}

/** 正在显示的次数气泡：超级回应要放盖章字、发送人时，先让它在盖章字出现前淡出，两者不叠在一起。 */
let shownPill: Floating | null = null;

/** 按键正上方，左右居中、不出屏幕；上面放不下就放在下面。表情面板里的浮层用（手指挡住的是按键下半边）。 */
function aboveSpot(anchor: HTMLElement, width: number, height: number): Spot {
  const own = box(anchor);
  const x = Math.max(EDGE, Math.min(document.documentElement.clientWidth - EDGE - width, own.cx - width / 2));
  const y = own.y - ROW_GAP - height;
  return [x, y >= EDGE ? y : own.b + ROW_GAP];
}

/**
 * 次数气泡：蓄力时出现在回应条那一行（位置见 rowSpot）。那一行挤得放不下、只能盖住按下的表情（手指正按着）时，
 * 改成紧凑的样子（只留 ✦ 和次数点，data-compact）再放一次。
 */
function pill(
  parts: BurstHost | null,
  anchor: HTMLElement,
  content: (element: HTMLElement) => void,
  out: boolean,
  within: Element | null = null,
) {
  const { root, remove } = scene(within);
  const element = document.createElement("div");
  element.className = "fx-pill";
  if (out) element.dataset.tone = "out";
  content(element);
  root.append(element);
  let placed = within
    ? { spot: aboveSpot(anchor, element.offsetWidth, element.offsetHeight), clear: true }
    : rowSpot(parts, anchor, element.offsetWidth, element.offsetHeight);
  if (!placed.clear && !out) {
    element.dataset.compact = "true";
    content(element);
    placed = rowSpot(parts, anchor, element.offsetWidth, element.offsetHeight);
  }
  const [x, y] = placed.spot;
  const at = `translate(${x}px, ${y}px)`;
  element.style.transform = at;
  element.animate(
    reducedMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: `${at} translateY(6px) scale(0.8)` },
          { opacity: 1, transform: at },
        ],
    { duration: 160, fill: "both" },
  );
  let due = Number.POSITIVE_INFINITY;
  let timer = 0;
  const shown: Floating = {
    element,
    fade: (after) => {
      const when = performance.now() + after;
      if (when >= due) return;
      due = when;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (shownPill === shown) shownPill = null;
        element
          .animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards" })
          .finished.then(remove, remove);
      }, after);
    },
  };
  shownPill = shown;
  return shown;
}

/**
 * 点暗号表情时的含义字幕“🥢 算我一个”：从回应条右侧弹出（自己的消息在左侧），停 0.8 秒后淡出，共 1.3 秒；
 * 减少动态效果时原地淡入淡出，不缩放。读屏用页面里的 Caption，这里只是画面。
 */
export function taglineFx(parts: BurstHost | null, anchor: HTMLElement, text: string): void {
  if (!fxSupported()) return;
  const { root, remove } = scene();
  const element = document.createElement("div");
  element.className = "fx-tagline";
  element.textContent = text;
  root.append(element);
  // 按弹出时最大的样子（1.15 倍，从左边中点放大）留位置，放大时也不碰评论入口。
  const { spot, room } = taglineSpot(parts, anchor, element.offsetWidth * TAGLINE_PEAK, element.offsetHeight);
  const [x, y] = spot;
  element.style.translate = `${x}px ${y}px`;
  const delay = parts && room > 0 ? LINE_OPEN_MS : 0;
  if (parts && delay) makeLine(parts, room);
  const frames = reducedMotion()
    ? [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }]
    : [
        { opacity: 0, transform: "scale(0.4) rotate(-10deg)" },
        { opacity: 1, transform: `scale(${TAGLINE_PEAK}) rotate(3deg)`, offset: 0.14 },
        { opacity: 1, transform: "scale(1) rotate(0)", offset: 0.24 },
        { opacity: 1, transform: "scale(1)", offset: 0.82 },
        { opacity: 0, transform: "translateY(-6px) scale(0.95)" },
      ];
  element
    .animate(frames, { duration: TAGLINE_MS, delay, easing: "ease-out", fill: "both" })
    .finished.then(remove, remove);
}

/** 次数气泡里的次数：限次数时画次数点，不限时（limit 为 null）写“∞”（FEY-C-85）。 */
function dots(element: HTMLElement, limit: number | null, remaining: number | null): void {
  if (limit === null || remaining === null) {
    element.replaceChildren(`${pillLabel(element)} ∞`);
    return;
  }
  const row = document.createElement("span");
  row.className = "fx-pill__dots";
  for (let index = 0; index < limit; index += 1) {
    const dot = document.createElement("i");
    if (index >= remaining) dot.dataset.used = "true";
    row.append(dot);
  }
  element.replaceChildren(pillLabel(element), row);
}

/** 表情所在的长按卡片或底部面板（盖在页面前层上面）；回应条上的表情为 null。 */
function panelOf(element: HTMLElement): Element | null {
  return element.closest(".press-card, .sheet");
}

/** 次数气泡开头的字：紧凑时只有 ✦。 */
function pillLabel(element: HTMLElement): string {
  return element.dataset.compact ? "✦" : "✦ 超级回应";
}

/**
 * 次数用完时长按（FEY-C-50）：一到该蓄力的时刻，按钮摇头、变灰一下，旁边弹出“今天的超级回应用完了”，停 1.6 秒，不进入蓄力。
 * 回应条上弹在那一行（位置同次数气泡）；长按面板、全部表情面板里弹在按住的表情上方（放在面板里，不被面板盖住），
 * 全部表情面板的次数行同时摇一下、字变红一下。
 * 减少动态效果时不摇，按钮淡一下，提示原地淡入淡出。
 */
export function outOfQuotaFx(element: HTMLElement, parts: BurstHost | null, panelRow: HTMLElement | null): void {
  haptic([10, 40, 10]);
  if (!fxSupported()) return;
  const reduced = reducedMotion();
  if (reduced) {
    element.animate([{ opacity: 1 }, { opacity: 0.45, offset: 0.3 }, { opacity: 1 }], { duration: OUT_DIM_MS });
  } else {
    shakeNo(element);
    const grey = "grayscale(1) brightness(0.7)";
    element.animate(
      [{ filter: "none" }, { filter: grey, offset: 0.2 }, { filter: grey, offset: 0.7 }, { filter: "none" }],
      {
        duration: OUT_DIM_MS,
      },
    );
  }
  if (panelRow) {
    if (!reduced) shakeNo(panelRow);
    const label = panelRow.querySelector('[data-ui="super-quota"]');
    if (label) {
      const danger = token("color-danger");
      label.animate([{ color: danger }, { color: danger, offset: 0.7 }, { color: getComputedStyle(label).color }], {
        duration: OUT_PILL_MS,
      });
    }
  }
  // 连着按：上一个提示马上淡掉，不叠两个。
  if (shownPill?.element.dataset.tone === "out") shownPill.fade(0);
  const shown = pill(
    parts,
    element,
    (pillElement) => {
      pillElement.textContent = "今天的超级回应用完了";
    },
    true,
    panelOf(element),
  );
  shown.fade(OUT_PILL_MS);
}

/**
 * 蓄力：按钮放大到 1.55 倍、越抖越厉害，外圈进度环，回应条旁弹出次数气泡（在面板里则是面板的次数行亮一下）。
 * 蓄满后按钮发光脉冲，次数气泡里将要用掉的那一格闪烁，安卓振动 18ms。
 */
export function chargeFx(
  element: HTMLElement,
  emoji: string,
  parts: BurstHost | null,
  quota: { limit: number | null; remaining: number | null } | null,
  panelRow: HTMLElement | null,
): Charge {
  if (!fxSupported()) return { full: () => haptic(18), stop: () => undefined };
  const reduced = reducedMotion();
  const [color] = colorsOf(emoji);
  // 长按卡片、全部表情面板里的表情：细圈和次数气泡放进卡片或面板里，不被白纱、面板盖住。
  const within = panelOf(element);
  const { root, remove } = scene(within);
  const rect = box(element);
  const ns = "http://www.w3.org/2000/svg";
  const ring = document.createElementNS(ns, "svg");
  ring.setAttribute("class", "fx-ring");
  const pad = 4;
  ring.setAttribute("width", String(rect.w + pad * 2));
  ring.setAttribute("height", String(rect.h + pad * 2));
  const outline = document.createElementNS(ns, "rect");
  // 回应条上的表情是 32 的圆（FEY-C-94）：细圈也是圆；面板里整行的暗号按钮宽，圆角最大 17。
  const radius = Math.abs(rect.w - rect.h) < 1 ? rect.h / 2 + pad : Math.min(rect.h / 2 + pad, 17);
  outline.setAttribute("x", "1.5");
  outline.setAttribute("y", "1.5");
  outline.setAttribute("width", String(rect.w + pad * 2 - 3));
  outline.setAttribute("height", String(rect.h + pad * 2 - 3));
  outline.setAttribute("rx", String(radius));
  outline.setAttribute("pathLength", "100");
  outline.setAttribute("stroke", color);
  outline.setAttribute("stroke-dasharray", "0 100");
  ring.append(outline);
  root.append(ring);

  let counter: ReturnType<typeof pill> | null = null;
  if (panelRow) {
    if (!reduced)
      panelRow.animate([{ transform: "scale(1)" }, { transform: "scale(1.04)" }, { transform: "scale(1)" }], {
        duration: 260,
      });
  } else if (quota) {
    counter = pill(parts, element, (pillElement) => dots(pillElement, quota.limit, quota.remaining), false, within);
  } else {
    counter = pill(parts, element, (pillElement) => pillElement.replaceChildren(pillLabel(pillElement)), false, within);
  }

  const startedAt = performance.now();
  let stopped = false;
  let isFull = false;
  const frame = (now: number) => {
    if (stopped) return;
    const p = Math.min(1, (now - startedAt) / 650);
    outline.setAttribute("stroke-dasharray", `${p * 100} 100`);
    let transform = "";
    if (!reduced) {
      const amp = 3.2 * p * p;
      // 表情按钮放大到 1.55 倍；面板里整行的暗号按钮宽，只放大到多出约 40px。
      const scale = 1 + Math.min(0.55, 40 / rect.w) * easeOut(p);
      transform = `translate(${rnd(-amp, amp)}px, ${rnd(-amp, amp)}px) scale(${scale})`;
      element.style.transform = transform;
      element.style.boxShadow = isFull ? "" : `0 0 ${18 * p}px ${4 * p}px ${color}`;
      const glyph = glyphOf(element);
      if (glyph) glyph.style.transform = `rotate(${rnd(-10, 10) * p}deg)`;
    }
    ring.style.transform = `translate(${rect.x - pad}px, ${rect.y - pad}px) ${transform}`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  return {
    full: () => {
      isFull = true;
      haptic(18);
      if (!reduced) element.classList.add("fx-full");
      const next = counter?.element.querySelectorAll("i:not([data-used])");
      const dot = next?.[next.length - 1];
      if (dot && !reduced) dot.setAttribute("data-next", "true");
      if (panelRow && !reduced) panelRow.querySelector("[data-next-dot]")?.setAttribute("data-next", "true");
    },
    stop: (sent) => {
      stopped = true;
      const from = element.style.transform;
      element.classList.remove("fx-full");
      element.style.transform = "";
      element.style.boxShadow = "";
      const glyph = glyphOf(element);
      if (glyph) glyph.style.transform = "";
      panelRow?.querySelector("[data-next]")?.removeAttribute("data-next");
      remove();
      if (!sent && !reduced && from) {
        element.animate([{ transform: from }, { transform: "none" }], { duration: 180, easing: "ease-out" });
      }
      if (!counter) return;
      if (sent && quota) {
        // 发出后那一格变暗，0.65 秒后气泡淡出。
        dots(counter.element, quota.limit, quota.remaining === null ? null : Math.max(0, quota.remaining - 1));
        const used = counter.element.querySelectorAll("i[data-used]")[0];
        if (!reduced) used?.animate([{ transform: "scale(2.2)" }, { transform: "scale(1)" }], { duration: 300 });
        counter.fade(650);
      } else {
        counter.fade(0);
      }
    },
  };
}

// ---------- 超级回应：A 炸场 ----------

export interface BurstOptions {
  /** 自己刚发的：大表情从按下的表情飞出；别人发的、重播的：直接在落点出现。 */
  from?: DOMRect | null | undefined;
  /** 别人发的：大表情下方写发送人（多人时“阿琪 等 3 人”）。 */
  who?: string | null | undefined;
  /** 本群暗号：大表情下方的盖章字（含义加“！”）。 */
  stamp?: string | null | undefined;
  /** 粒子数比例：自己发的 1，别人看到 0.7。 */
  strength?: number;
  /** 播完以后回应条上这个表情的按钮（弹一下）。 */
  chip?: () => HTMLElement | null;
}

function glowBubble(bubble: HTMLElement, color: string, duration: number, soft: boolean): Promise<void> {
  const ring = soft ? `0 0 0 2px ${color}, 0 0 14px 2px ${color}` : `0 0 0 2px ${color}, 0 0 26px 6px ${color}`;
  const none = "0 0 0 0 transparent, 0 0 0 0 transparent";
  return bubble
    .animate([{ boxShadow: none }, { boxShadow: ring, offset: soft ? 0.45 : 0.25 }, { boxShadow: none }], {
      duration,
      easing: soft ? "ease-in-out" : "ease-out",
    })
    .finished.then(
      () => undefined,
      () => undefined,
    );
}

function shakeBubble(bubble: HTMLElement, amp: number): void {
  bubble.animate(
    [
      { transform: "none" },
      { transform: `translate(${amp}px, -1px)` },
      { transform: `translate(-${amp}px, 1px)` },
      { transform: `translate(${amp - 1}px, 0)` },
      { transform: "none" },
    ],
    { duration: 260 },
  );
}

function landChip(chip: HTMLElement | null | undefined): void {
  chip?.animate(
    [{ transform: "scale(1)" }, { transform: "scale(1.3)" }, { transform: "scale(0.95)" }, { transform: "scale(1)" }],
    {
      duration: 320,
      easing: "ease-out",
    },
  );
}

const at = (x: number, y: number, scale = 1, rotate = 0, sx = 1, sy = 1) =>
  `translate(${x}px, ${y}px) rotate(${rotate}deg) scale(${scale * sx}, ${scale * sy})`;

/** 双击：大表情从落点弹出、落进回应条的时长（规范第 7 节）。 */
export const DROP_FX_MS = 560;
/** 大表情落到回应条时缩到和回应条上的表情一样大（26 / 52，FEY-C-94）。 */
const DROP_END_SCALE = 0.5;

/** 新回应的胶囊放大一下：1 → 1.08 → 1，外圈 5px 浅主色，600ms 小回弹（规范第 6.6 节“刚加上”）。 */
function popChip(chip: HTMLElement): Promise<void> {
  const base = getComputedStyle(chip).boxShadow;
  const ring = (size: number) =>
    `${base && base !== "none" ? `${base}, ` : ""}0 0 0 ${size}px ${token("color-accent-soft")}`;
  const animation = chip.animate(
    [
      { transform: "scale(1)", boxShadow: ring(0) },
      { transform: "scale(1.08)", boxShadow: ring(5), offset: 0.35 },
      { transform: "scale(1)", boxShadow: ring(0) },
    ],
    { duration: TAP_FX_MS, easing: token("ease-spring") || "ease-out" },
  );
  return animation.finished.then(
    () => undefined,
    () => undefined,
  );
}

/**
 * 双击快速回应（规范第 7 节）：落点弹出大表情，飞进回应条里那个胶囊，胶囊放大一下；振动 10–40–10。
 * 减少动态效果时不弹大表情，胶囊淡入 120。返回动画播完的时刻。
 */
export function dropFx(from: { x: number; y: number }, emoji: string, chip: HTMLElement): Promise<void> {
  if (!fxSupported()) return Promise.resolve();
  haptic([10, 40, 10]);
  if (reducedMotion()) {
    chip.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" });
    return sleep(120);
  }
  const { root, remove } = scene();
  const big = document.createElement("div");
  big.className = "fx-big";
  big.textContent = emoji;
  root.append(big);
  const to = box(glyphOf(chip) ?? chip);
  const fly = big.animate(
    [
      { transform: at(from.x, from.y, 0.2), opacity: 0 },
      { transform: at(from.x, from.y - 16, 1.15), opacity: 1, offset: 0.25 },
      { transform: at(from.x, from.y - 12, 1), opacity: 1, offset: 0.4 },
      { transform: at(to.cx, to.cy, DROP_END_SCALE * 1.2), opacity: 1, offset: 0.92 },
      { transform: at(to.cx, to.cy, DROP_END_SCALE), opacity: 0 },
    ],
    { duration: DROP_FX_MS, easing: "ease-in-out", fill: "forwards" },
  );
  return fly.finished
    .catch(() => undefined)
    .then(() => {
      remove();
      return popChip(chip);
    });
}

/**
 * A「炸场」（约 1.6 秒）：0–0.16 秒大表情沿回应条横移到留白处再升到落点；0.16–0.58 秒挤压、抖动、胀大蓄势；
 * 约 0.58 秒两道冲击波，24 个表情和 64 片彩纸从气泡四边炸开，气泡抖一下、外圈发光 1 秒；1.1–1.6 秒大表情回到按钮。
 */
function burstA(parts: BurstHost, emoji: string, options: BurstOptions, art: NotoArt | null): Promise<void> {
  const landed = landing(parts, options.chip?.() ?? null);
  const colors = colorsOf(emoji);
  const k = (options.strength ?? 1) * lowEnd();
  const bubble = box(parts.bubble);
  const { root, remove } = scene();

  const big = document.createElement("div");
  big.className = "fx-big";
  const stopArt = art ? showArt(big, art) : null;
  if (!stopArt) big.textContent = emoji;
  root.append(big);
  // 别人发的：写发送人；本群暗号：盖章字。两者都不跟着大表情缩放，位置见 placeLabels。
  let who: HTMLDivElement | null = null;
  if (options.who) {
    who = document.createElement("div");
    who.className = "fx-who";
    who.textContent = options.who;
    root.append(who);
  }
  let stamp: HTMLDivElement | null = null;
  if (options.stamp) {
    stamp = document.createElement("div");
    stamp.className = "fx-stamp";
    stamp.textContent = `${options.stamp}！`;
    root.append(stamp);
  }
  const { land, ...spots } = placeLabels(landed, who, stamp);
  // 盖章字从 0.34 处开始出现：次数气泡（发出后本该再停 0.65 秒）提前在那之前淡完，两者不叠在一起。
  if (stamp && shownPill) shownPill.fade(Math.max(0, BURST_MS * STAMP_FROM - 200));
  if (who && spots.who) {
    who.style.transform = `translate(${spots.who[0]}px, ${spots.who[1]}px)`;
    who.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], {
      duration: BURST_MS,
      fill: "forwards",
    });
  }
  // 位置用 translate 属性：盖章字的 scale、rotate 动画只绕它自己转，不会把位置一起放大、转走。
  if (stamp && spots.stamp) stamp.style.translate = `${spots.stamp[0]}px ${spots.stamp[1]}px`;

  const chipNow = options.chip?.();
  const back = chipNow ? box(chipNow) : { cx: land.x, cy: land.y };
  const from = options.from;
  const fly = Boolean(from);
  const startX = from ? from.left + from.width / 2 : land.x;
  const startY = from ? from.top + from.height / 2 : land.y;
  // 任何时刻大表情都不超过落点允许的大小。
  const fit = (x: number, y: number, scale = 1, rotate = 0, sx = 1, sy = 1) => {
    const shrink = Math.min(1, land.maxScale / Math.max(scale * sx, scale * sy, 0.001));
    return at(x, y, scale * shrink, rotate, sx, sy);
  };
  big.animate(
    [
      { transform: fit(startX, startY, 0.4), opacity: fly ? 1 : 0, offset: 0 },
      { transform: fit(land.x, startY, 1.1, -15), opacity: 1, offset: 0.1 },
      { transform: fit(land.x, land.y, 1.25, 0, 1.15, 0.85), offset: 0.18 },
      { transform: fit(land.x, land.y, 1.45, -6), offset: 0.24 },
      { transform: fit(land.x + 2, land.y, 1.55, 6), offset: 0.28 },
      { transform: fit(land.x - 2, land.y, 1.6, -6, 1.25, 0.8), offset: 0.32 },
      { transform: fit(land.x, land.y, 2.0, 0), offset: 0.36 },
      { transform: fit(land.x, land.y, 1.15, 0), offset: 0.46 },
      { transform: fit(land.x, land.y, 1.25, -4), offset: 0.7 },
      { transform: fit(land.x, back.cy, 0.8, 0), offset: 0.84 },
      { transform: fit(back.cx, back.cy, 0.35, 0), opacity: 0.9, offset: 0.94 },
      { transform: fit(back.cx, back.cy, 0.2, 0), opacity: 0, offset: 1 },
    ],
    { duration: BURST_MS, easing: "ease-in-out", fill: "forwards" },
  );
  const tilt = `-${STAMP_TILT}deg`;
  stamp?.animate(
    [
      { opacity: 0, scale: "0.3", rotate: "-14deg" },
      { opacity: 0, offset: STAMP_FROM },
      { opacity: 1, scale: String(STAMP_PEAK), rotate: tilt, offset: 0.42 },
      { opacity: 1, scale: "1", rotate: tilt, offset: 0.5 },
      { opacity: 1, scale: "1", rotate: tilt, offset: 0.82 },
      { opacity: 0, scale: "1", rotate: tilt },
    ],
    { duration: BURST_MS, fill: "forwards" },
  );

  window.setTimeout(
    () => {
      haptic(25);
      const size = Math.max(bubble.w, bubble.h);
      spawn({
        kind: "ring",
        x: land.x,
        y: land.y,
        r0: 10,
        r1: 150,
        width: 10,
        color: colors[0],
        life: 0.55,
        fadeAt: 0.3,
      });
      spawn(
        { kind: "ring", x: land.x, y: land.y, r0: 6, r1: 240, width: 6, color: colors[1], life: 0.75, fadeAt: 0.3 },
        0.08,
      );
      spawn({
        kind: "ring",
        x: bubble.cx,
        y: bubble.cy,
        r0: size * 0.45,
        r1: size * 0.95,
        width: 8,
        color: colors[2],
        life: 0.6,
        fadeAt: 0.2,
      });
      for (let index = 0; index < Math.round(24 * k); index += 1) {
        const shot = edgeShot(bubble, rnd(300, 520));
        spawn({
          kind: "emoji",
          glyph: emoji,
          size: rnd(22, 40),
          grow: true,
          ...shot,
          vy: shot.vy - 60,
          drag: 0.955,
          gravity: 420,
          spin: rnd(-6, 6),
          life: rnd(1, 1.25),
          fadeAt: 0.55,
        });
      }
      for (let index = 0; index < Math.round(64 * k); index += 1) {
        const shot = edgeShot(bubble, rnd(260, 620));
        spawn({
          kind: "confetti",
          ...shot,
          vy: shot.vy - 80,
          drag: 0.95,
          gravity: 560,
          w: rnd(5, 9),
          h: rnd(3, 5),
          flip: rnd(8, 16),
          spin: rnd(-10, 10),
          color: colors[index % 3] as string,
          life: rnd(1.1, 1.4),
          fadeAt: 0.6,
        });
      }
      for (let index = 0; index < Math.round(20 * k); index += 1) {
        const angle = rnd(0, Math.PI * 2);
        const speed = rnd(150, 360);
        spawn({
          kind: "dot",
          x: land.x,
          y: land.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          drag: 0.9,
          size: rnd(2, 4),
          color: colors[index % 3] as string,
          life: 0.7,
        });
      }
      void glowBubble(parts.bubble, colors[0], 1000, false);
      shakeBubble(parts.bubble, 3);
    },
    BURST_MS * 0.58 * 0.62,
  );

  return sleep(BURST_MS).then(() => {
    stopArt?.();
    remove();
    landChip(options.chip?.());
  });
}

/** 大表情放 Noto 动态表情：每画完一帧复制到大表情自己的画布上。返回停止复制的函数；画布用不了时返回 null。 */
function showArt(big: HTMLElement, art: NotoArt): (() => void) | null {
  const canvas = document.createElement("canvas");
  canvas.className = "fx-big__art";
  canvas.width = art.canvas.width;
  canvas.height = art.canvas.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const copy = () => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(art.canvas, 0, 0);
  };
  copy();
  big.dataset.art = "noto";
  big.append(canvas);
  art.keep(BURST_MS);
  return art.onFrame(copy);
}

/** 减少动态效果：不飞、不炸、不抖，气泡外圈用表情主色淡淡亮一下（0.9 秒）。 */
function reducedBurst(parts: BurstHost, emoji: string): Promise<void> {
  return glowBubble(parts.bubble, colorsOf(emoji)[0], REDUCED_BURST_MS, true);
}

// ---------- 超级回应：照片上的贴纸（FEY-C-94 方案 B） ----------

/** 照片上的超级回应：新的超级表情“拍”在照片上 0.3 秒，再缩小贴到右上角 0.6 秒（设计说明 FEY-C-86 第 4.4 节）。 */
export const STICKER_SLAP_MS = 300;
export const STICKER_FLY_MS = 600;
/** 别人发的、带暗号的：拍上去以后停一会儿，读得到发送人和盖章字。 */
const STICKER_HOLD_MS = 500;
/** 发送人、盖章字等次数气泡淡完（180ms）再出现。 */
const STICKER_LABEL_DELAY_MS = 220;
/** 贴好以后贴纸放大一下再回来。 */
const STICKER_LAND_MS = 220;
/** 减少动态效果：贴纸直接淡入。 */
export const STICKER_FADE_MS = 120;
const STICKER_SLAP_FROM = 1.4;
const STICKER_SLAP_TILT = -6;
/** 拍上去时大表情的字号占照片短边的比例。 */
const STICKER_SLAP_SPAN = 0.5;

/**
 * 这条内容里放贴纸的照片区（聊天和照片墙的相纸照片、照片墙的一批横滑）：贴纸容器所在的那一层。
 * 文字消息、评论、照片流和讨论页的照片卡没有贴纸，照旧炸场。
 */
function photoFrameOf(parts: BurstHost): HTMLElement | null {
  return parts.host.querySelector<HTMLElement>(".stickers")?.parentElement ?? null;
}

/** 照片上这个表情的贴纸（表情直接比较，不拼进选择器）。 */
function stickerOf(frame: HTMLElement, emoji: string): HTMLElement | null {
  return (
    [...frame.querySelectorAll<HTMLElement>(".sticker")].find((sticker) => sticker.dataset.sticker === emoji) ?? null
  );
}

function stickerFont(frame: HTMLElement): number {
  const shown = frame.querySelector<HTMLElement>(".sticker__emoji");
  if (shown) return Number.parseFloat(getComputedStyle(shown).fontSize) || 44;
  const wall = frame.closest('[data-ui="wall-post"]');
  return Number.parseFloat(token(wall ? "font-size-sticker-wall" : "font-size-sticker")) || 44;
}

/**
 * B「贴纸」（约 0.9 秒，别人发的、带暗号的约 1.4 秒）：0–0.3 秒新的超级表情从 1.4 倍“拍”在照片正中（转 −6°），
 * 拍上那一下冲击波、表情和彩纸从照片中间炸开，相纸外圈发光、抖一下（FEY-C-26 的粒子照旧，不再只在边框上走）；
 * 0.3–0.9 秒缩小，贴到右上角它那张贴纸的位置（旧贴纸让位见 SuperStickers）。贴纸在动画期间先藏着，落位时出现并放大一下。
 * 这个表情不在前 3 张里（或贴纸还没画出来）时贴向右上角第一个位置，落位时淡掉。
 */
function burstSticker(
  parts: BurstHost,
  frame: HTMLElement,
  emoji: string,
  options: BurstOptions,
  art: NotoArt | null,
): Promise<void> {
  const frameBox = box(frame);
  // 照片墙的一批：右边露出的下一张不算，拍在当前那张的正中。
  const peek = frame.classList.contains("photo-batch")
    ? (Number.parseFloat(token("photo-batch-peek")) || 0) + (Number.parseFloat(token("space-2")) || 0)
    : 0;
  const photo =
    peek > 0 ? { ...frameBox, w: frameBox.w - peek, r: frameBox.r - peek, cx: frameBox.cx - peek / 2 } : frameBox;
  const colors = colorsOf(emoji);
  const k = (options.strength ?? 1) * lowEnd();
  const paper = parts.host.querySelector<HTMLElement>(".paper") ?? parts.bubble;
  const { root, remove } = scene();

  // 动画期间把这张贴纸藏起来：贴纸可能在动画中途才画出来（服务器回来了），一出现就藏。
  const hidden = new Set<HTMLElement>();
  const hide = () => {
    const sticker = stickerOf(frame, emoji);
    if (sticker && !hidden.has(sticker)) {
      sticker.style.visibility = "hidden";
      hidden.add(sticker);
    }
  };
  hide();
  const watch = typeof MutationObserver === "undefined" ? null : new MutationObserver(hide);
  watch?.observe(frame, { childList: true, subtree: true });

  const big = document.createElement("div");
  big.className = "fx-big";
  const stopArt = art ? showArt(big, art) : null;
  if (!stopArt) big.textContent = emoji;
  root.append(big);
  const glyph = Number.parseFloat(token("fx-big-font-size")) || 52;
  const scale = Math.max(1, (Math.min(photo.w, photo.h) * STICKER_SLAP_SPAN) / glyph);
  const half = (glyph * scale) / 2;

  // 别人发的：大表情下方写发送人；本群暗号：盖章字。都在照片里，拍上去以后停一会儿。
  const labels: HTMLElement[] = [];
  for (const [className, text] of [
    ["fx-who", options.who],
    ["fx-stamp", options.stamp ? `${options.stamp}！` : null],
  ] as const) {
    if (!text) continue;
    const label = document.createElement("div");
    label.className = className;
    label.textContent = text;
    root.append(label);
    labels.push(label);
  }
  if (options.stamp && shownPill) shownPill.fade(0);
  let below = Math.min(photo.cy + half + LABEL_GAP, photo.b - LABEL_INSET);
  for (const label of labels) {
    const width = label.offsetWidth;
    const height = label.offsetHeight;
    const x = Math.max(photo.x + LABEL_INSET, Math.min(photo.r - LABEL_INSET - width, photo.cx - width / 2));
    const y = Math.min(below, photo.b - LABEL_INSET - height);
    label.style.translate = `${x}px ${y}px`;
    below = y + height + LABEL_TOP;
  }
  const hold = labels.length > 0 ? STICKER_HOLD_MS : 0;
  const slapEnd = STICKER_SLAP_MS + hold;
  // 次数气泡淡出（180ms）以后才出现，两者不叠在一起。
  const labelMs = slapEnd + STICKER_FLY_MS / 2;
  for (const label of labels) {
    label.animate(
      [
        { opacity: 0 },
        { opacity: 0, offset: STICKER_LABEL_DELAY_MS / labelMs },
        { opacity: 1, offset: (STICKER_LABEL_DELAY_MS + 150) / labelMs },
        { opacity: 1, offset: 0.85 },
        { opacity: 0 },
      ],
      { duration: labelMs, fill: "forwards" },
    );
  }

  const tilt = `${STICKER_SLAP_TILT}deg`;
  big.animate(
    [
      { transform: at(photo.cx, photo.cy, scale * STICKER_SLAP_FROM, 0), opacity: 0 },
      { transform: at(photo.cx, photo.cy, scale * 1.25, -2), opacity: 1, offset: 0.25 * (STICKER_SLAP_MS / slapEnd) },
      {
        transform: `${at(photo.cx, photo.cy, scale * 0.94, 0)} rotate(${tilt})`,
        offset: 0.8 * (STICKER_SLAP_MS / slapEnd),
      },
      { transform: `${at(photo.cx, photo.cy, scale, 0)} rotate(${tilt})`, offset: STICKER_SLAP_MS / slapEnd },
      { transform: `${at(photo.cx, photo.cy, scale, 0)} rotate(${tilt})`, opacity: 1 },
    ],
    { duration: slapEnd, easing: "ease-out", fill: "forwards" },
  );

  // 拍上的那一下：振动、冲击波、表情和彩纸从照片中间炸开，相纸发光、抖一下。
  window.setTimeout(() => {
    haptic(25);
    const size = Math.max(photo.w, photo.h);
    spawn({
      kind: "ring",
      x: photo.cx,
      y: photo.cy,
      r0: half * 0.6,
      r1: size * 0.7,
      width: 10,
      color: colors[0],
      life: 0.55,
      fadeAt: 0.3,
    });
    spawn(
      {
        kind: "ring",
        x: photo.cx,
        y: photo.cy,
        r0: half * 0.4,
        r1: size,
        width: 6,
        color: colors[1],
        life: 0.75,
        fadeAt: 0.3,
      },
      0.08,
    );
    for (let index = 0; index < Math.round(20 * k); index += 1) {
      const angle = rnd(0, Math.PI * 2);
      const speed = rnd(280, 480);
      spawn({
        kind: "emoji",
        glyph: emoji,
        size: rnd(20, 36),
        grow: true,
        x: photo.cx + Math.cos(angle) * half * 0.6,
        y: photo.cy + Math.sin(angle) * half * 0.6,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        drag: 0.955,
        gravity: 420,
        spin: rnd(-6, 6),
        life: rnd(0.9, 1.15),
        fadeAt: 0.55,
      });
    }
    for (let index = 0; index < Math.round(56 * k); index += 1) {
      const angle = rnd(0, Math.PI * 2);
      const speed = rnd(240, 600);
      spawn({
        kind: "confetti",
        x: photo.cx + Math.cos(angle) * half * 0.5,
        y: photo.cy + Math.sin(angle) * half * 0.5,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 80,
        drag: 0.95,
        gravity: 560,
        w: rnd(5, 9),
        h: rnd(3, 5),
        flip: rnd(8, 16),
        spin: rnd(-10, 10),
        color: colors[index % 3] as string,
        life: rnd(1, 1.3),
        fadeAt: 0.6,
      });
    }
    void glowBubble(paper, colors[0], 900, false);
    shakeBubble(paper, 2);
  }, STICKER_SLAP_MS * 0.8);

  return sleep(slapEnd)
    .then(() => {
      // 落点等拍完再定：这时贴纸多半已经画出来、排好位置了。
      hide();
      const sticker = stickerOf(frame, emoji);
      const face = sticker?.querySelector<HTMLElement>(".sticker__emoji") ?? null;
      const font = stickerFont(frame);
      const end = face ? box(face) : null;
      const x = end ? end.cx : photo.r - font * 0.6;
      const y = end ? end.cy : photo.y + font * 0.6;
      const turn = face ? Number.parseFloat(getComputedStyle(face).rotate) || 0 : 0;
      const current = `${at(photo.cx, photo.cy, scale, 0)} rotate(${tilt})`;
      return big
        .animate(
          [
            { transform: current, opacity: 1 },
            { transform: `${at(x, y, font / glyph, 0)} rotate(${turn}deg)`, opacity: end ? 1 : 0 },
          ],
          { duration: STICKER_FLY_MS, easing: token("ease-standard") || "ease-out", fill: "forwards" },
        )
        .finished.then(
          () => sticker,
          () => sticker,
        );
    })
    .then((sticker) => {
      watch?.disconnect();
      for (const element of hidden) element.style.visibility = "";
      stopArt?.();
      remove();
      sticker?.animate([{ scale: "1" }, { scale: "1.15", offset: 0.4 }, { scale: "1" }], {
        duration: STICKER_LAND_MS,
        easing: "ease-out",
      });
      landChip(options.chip?.());
    });
}

/** 减少动态效果时照片上的超级回应：不拍、不飞，贴纸直接淡入（120ms）；贴纸还没画出来时它画出来时自己淡入。 */
function reducedSticker(frame: HTMLElement, emoji: string): Promise<void> {
  stickerOf(frame, emoji)?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: STICKER_FADE_MS });
  return sleep(STICKER_FADE_MS);
}

// ---------- 同一时间只播一个 ----------

let playing = 0;
const queue: (() => void)[] = [];

/**
 * 播一次超级回应。自己发的（含重播）立即播；别人发的排队，队列最多 3 个，超出的不播（之后可以在名单里重播）。
 * 返回播完的时刻；浏览器不支持动画时立即结束。
 */
export function playBurst(parts: BurstHost, emoji: string, options: BurstOptions & { own: boolean }): Promise<void> {
  if (!fxSupported()) return Promise.resolve();
  if (!options.own && playing > 0) {
    if (queue.length >= QUEUE_LIMIT) return Promise.resolve();
    return new Promise((resolve) => {
      queue.push(() => {
        void playBurst(parts, emoji, options).then(resolve);
      });
    });
  }
  playing += 1;
  // 相纸里的照片：超级表情贴到照片右上角（FEY-C-94）；文字消息、评论、照片流的照片卡照旧炸场。
  const frame = photoFrameOf(parts);
  const run = reducedMotion()
    ? parts.bubble.isConnected
      ? frame
        ? reducedSticker(frame, emoji)
        : reducedBurst(parts, emoji)
      : Promise.resolve()
    : notoWithin(emoji, NOTO_WAIT_MS).then((art) =>
        parts.bubble.isConnected
          ? frame
            ? burstSticker(parts, frame, emoji, options, art)
            : burstA(parts, emoji, options, art)
          : undefined,
      );
  return run.finally(() => {
    playing -= 1;
    if (playing === 0) queue.shift()?.();
  });
}
