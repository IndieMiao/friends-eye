/**
 * Noto 动态表情（Google Noto Animated Emoji，CC BY 4.0，署名在“关于我”页的“关于”一段）。
 *
 * 按 FEY-C-16 设计说明 v2 第 11 节：大表情和粒子换成会动的 Noto 表情，按需加载，加载失败就退回系统表情字形。
 * - 素材是本仓库自带的 Lottie 文件（public/noto/<码位>.json，未改动），不走第三方 CDN，也不进离线预缓存；
 * - 播放器是 lottie-web 的精简 Canvas 版（不含表达式、不用 eval），第一次要用时才下载；
 * - 手指按下表情时开始加载（preloadNoto）；动效开始时已经加载好就用 Noto，没加载好、加载失败、
 *   这个表情没有 Noto 素材或开了“减少动态效果”时用系统表情字形。回应的提交和这里无关。
 *
 * 每个表情只有一个动画实例，画在一张不放进页面的画布上：大表情把它逐帧复制到自己的画布上，
 * 粒子层直接从这张画布取图，所以同屏几十个粒子也只跑一份动画。
 */

/** Noto 素材的文件名（码位，小写，用 _ 连接）。只收常用表情和示例暗号；没有素材的表情用系统字形。 */
export const NOTO_FILES: Readonly<Record<string, string>> = {
  "🔥": "1f525",
  "😂": "1f602",
  "👍": "1f44d",
  "❤️": "2764_fe0f",
  "😭": "1f62d",
  "👀": "1f440",
  "🎉": "1f389",
  "🙏": "1f64f",
  "😮": "1f62e",
  "👏": "1f44f",
  "🤔": "1f914",
  "🥲": "1f972",
  "🥢": "1f962",
  "🎂": "1f382",
};

/** 画布边长（设备像素）：大表情最大约 64×2.2 = 141px，2 倍屏下 280px，取 256 已经够清楚。 */
const SIDE = 256;
/** 没人用以后多久停下动画（毫秒）。 */
const IDLE_MS = 400;

export interface NotoArt {
  /** 当前帧画在这张画布上（不在页面里）。 */
  canvas: HTMLCanvasElement;
  /** 接下来 ms 毫秒内要用：在播放就续上，停了就接着播。 */
  keep: (ms: number) => void;
  /** 每画完一帧通知一次；返回取消订阅的函数。 */
  onFrame: (listener: () => void) => () => void;
}

type Entry =
  { state: "loading"; promise: Promise<NotoArt | null> } | { state: "ready"; art: NotoArt } | { state: "failed" };

const entries = new Map<string, Entry>();
type Player = typeof import("lottie-web/build/player/lottie_light_canvas").default;
let player: Promise<Player> | null = null;

function enabled(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof Element.prototype.animate === "function" &&
    !(typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
}

function loadPlayer(): Promise<Player> {
  player ??= import("lottie-web/build/player/lottie_light_canvas").then((module) => module.default);
  // 下载失败下次再试，不一直记着失败。
  player.catch(() => {
    player = null;
  });
  return player;
}

async function create(file: string): Promise<NotoArt | null> {
  const [lottie, data] = await Promise.all([
    loadPlayer(),
    fetch(`${import.meta.env.BASE_URL}noto/${file}.json`).then((response) => {
      if (!response.ok) throw new Error(`Noto ${file}: ${response.status}`);
      return response.json() as Promise<object>;
    }),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = SIDE;
  canvas.height = SIDE;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const animation = lottie.loadAnimation<"canvas">({
    renderer: "canvas",
    loop: true,
    autoplay: false,
    animationData: data,
    rendererSettings: { context, clearCanvas: true, dpr: 1, preserveAspectRatio: "xMidYMid meet" },
    // 不给容器：画在上面这张自己的画布上（类型定义要求容器，Canvas 渲染器给了 context 就不用）。
    container: undefined as unknown as Element,
  });
  animation.resize(SIDE, SIDE);
  animation.goToAndStop(0, true);
  const listeners = new Set<() => void>();
  animation.addEventListener("drawnFrame", () => {
    for (const listener of listeners) listener();
  });
  let until = 0;
  let timer = 0;
  const stopLater = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(
      () => {
        if (performance.now() >= until - 1) animation.pause();
        else stopLater();
      },
      Math.max(0, until - performance.now()),
    );
  };
  return {
    canvas,
    keep: (ms) => {
      until = Math.max(until, performance.now() + ms + IDLE_MS);
      if (animation.isPaused) animation.play();
      stopLater();
    },
    onFrame: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** 手指按下表情时调用：开始下载播放器和这个表情的素材。没有素材、减少动态效果时什么都不做。 */
export function preloadNoto(emoji: string): Promise<NotoArt | null> {
  const file = NOTO_FILES[emoji];
  if (!file || !enabled()) return Promise.resolve(null);
  const entry = entries.get(emoji);
  if (entry?.state === "ready") return Promise.resolve(entry.art);
  if (entry?.state === "failed") return Promise.resolve(null);
  if (entry?.state === "loading") return entry.promise;
  const promise = create(file).then(
    (art) => {
      entries.set(emoji, art ? { state: "ready", art } : { state: "failed" });
      return art;
    },
    () => {
      // 素材或播放器下载失败：这次退回系统字形；之后再按下时重新试。
      entries.delete(emoji);
      return null;
    },
  );
  entries.set(emoji, { state: "loading", promise });
  return promise;
}

/** 已经加载好的 Noto 表情；没有就返回 null（用系统字形）。 */
export function notoArt(emoji: string): NotoArt | null {
  const entry = entries.get(emoji);
  return entry?.state === "ready" ? entry.art : null;
}

/** 最多等 wait 毫秒：加载好了用 Noto，没好就用系统字形，不让动画一直等。 */
export function notoWithin(emoji: string, wait: number): Promise<NotoArt | null> {
  const loading = preloadNoto(emoji);
  return Promise.race([loading, new Promise<null>((resolve) => window.setTimeout(() => resolve(null), wait))]);
}
