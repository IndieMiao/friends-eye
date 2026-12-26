import type { GameRevealedAnswer, GameRoundInfo, GameSeat } from "@friends-eye/shared";
import { useEffect, useRef } from "react";
import { avatarTone } from "../ui/atoms.js";
import { castOf, scriptOf } from "./gameReveal.js";
import {
  drawStage,
  readStagePalette,
  SCENE_STRIP,
  STAGE_W,
  type StageActor,
  type StageFrame,
  type StagePalette,
} from "./gameStage.js";

/** 协助者那一拍万一写了玩家的名字，就换成这句（服务端已换过，这里再兜一次，FEY-C-108）。 */
const HELPER_FALLBACK_LINE = "朋友赶来";

const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

/** 把一轮的出场名单变成舞台上的演员：头像色 + 首字（和 Avatar 一样），只演前 maxBeats 拍。 */
export function stageActors(round: GameRoundInfo, seats: readonly GameSeat[], meId: string | null): StageActor[] {
  const maxBeats = round.reveal?.maxBeats ?? 3;
  const names = seats.map((seat) => normalize(seat.user.nickname)).filter(Boolean);
  return castOf(round).map((answer: GameRevealedAnswer) => {
    const script = scriptOf(answer, maxBeats);
    const { user } = answer;
    return {
      key: answer.id,
      // 被隐藏的不带作者（FEY-C-111）：不写首字，用协助者那种灰色。
      initial: user ? user.nickname.slice(0, 1) : "",
      tone: !user ? "" : user.id === meId ? "--color-avatar-me" : `--color-avatar-${avatarTone(user.id)}`,
      verdict: answer.verdict,
      script: {
        ...script,
        beats: script.beats.map((beat) =>
          beat.actor === "helper" && names.some((name) => normalize(beat.line).includes(name))
            ? { ...beat, line: HELPER_FALLBACK_LINE }
            : beat,
        ),
      },
    };
  });
}

interface StageCanvasProps {
  /** 每次重画时取这一帧（演绎时按当前时间算）。 */
  frame: () => StageFrame;
  /** 演绎中：每一帧都重画；否则只在内容变了时画一次。 */
  animate: boolean;
  /** 只画墙上那一条（作答时题目卡上的场景小图）。 */
  strip?: boolean;
  /** 读屏念的说明。 */
  label: string;
}

/** 演绎舞台的 canvas：按容器宽等比缩放，按设备像素比画清楚。浏览器不支持 canvas 时什么都不画。 */
export function StageCanvas({ frame, animate, strip = false, label }: StageCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(frame);
  latest.current = frame;
  const palette = useRef<StagePalette | null>(null);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    palette.current ??= readStagePalette(element);
    let raf = 0;
    const draw = () => {
      const colors = palette.current;
      if (!colors) return;
      const rect = element.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (element.width !== width) element.width = width;
      if (element.height !== height) element.height = height;
      const scale = (rect.width / STAGE_W) * dpr;
      ctx.setTransform(scale, 0, 0, scale, 0, strip ? -SCENE_STRIP.top * scale : 0);
      drawStage(ctx, colors, latest.current());
      if (animate) raf = window.requestAnimationFrame(draw);
    };
    draw();
    return () => window.cancelAnimationFrame(raf);
  });

  return <canvas ref={canvas} className="game-stage" data-strip={strip || undefined} role="img" aria-label={label} />;
}
