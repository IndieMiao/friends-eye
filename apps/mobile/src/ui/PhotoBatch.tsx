import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FilePick, PhotoFailed, PhotoImage } from "./atoms.js";
import { DRAG } from "./gestures.js";
import { Icon } from "./Icon.js";

/**
 * 一批照片（FEY-C-87，C-86 方案 B）的三种样子：聊天里叠放的相纸（PhotoStack）、照片墙和讨论页里左右滑（PhotoCarousel）、
 * 发照片页上排顺序和去掉某张的格子（PhotoPicks）。只管样子和手势，照片地址由页面给。
 */

export interface BatchSlide {
  key: string;
  src: string;
  width?: number | undefined;
  height?: number | undefined;
}

/**
 * 聊天里的一批：只显示第一张，后面露出 1～2 张相纸的边，右下角“N 张”。只有一张时就是那张照片本身。
 * children 叠在照片上（发送中的进度条）。
 */
export function PhotoStack({
  src,
  width,
  height,
  alt,
  count,
  onLoad,
  children,
}: {
  src: string;
  width?: number | undefined;
  height?: number | undefined;
  alt: string;
  count: number;
  onLoad?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const image = <PhotoImage src={src} width={width} height={height} alt={alt} onLoad={onLoad} fit="bubble" />;
  if (count < 2 && !children) return image;
  return (
    <span className="photo-stack" data-layers={count < 2 ? undefined : Math.min(count - 1, 2)}>
      {image}
      {count < 2 ? null : (
        <span className="photo-stack__count" aria-hidden="true">
          <Icon name="stack" />
          {count} 张
        </span>
      )}
      {children}
    </span>
  );
}

/** 横滑条里现在停在第几张：按第一、二张的间距算，没有第二张时是 0。 */
function currentIndex(track: HTMLElement): number {
  const [first, second] = Array.from(track.children) as HTMLElement[];
  if (!first || !second) return 0;
  const step = second.offsetLeft - first.offsetLeft;
  return step > 0 ? Math.round(track.scrollLeft / step) : 0;
}

/**
 * 照片墙、讨论页里的一批：一次一张，左右滑，右边露出下一张；右上角“1/N”。高度按第一张的比例（最高 --photo-max-height），
 * 后面几张在同样大的框里：照片墙裁满（cover），讨论页完整显示（contain）。只有一张时和单张照片一样。
 * 每张没加载出来时原位“图片没加载出来 ↻ 重试”。onIndex：现在停在第几张、手指按在第几张上（点了从这一张看起）。
 * wrap：把加载出来的那几张包成链接（照片墙点了进讨论页）；没加载出来的不包，“重试”不在链接里。
 */
export function PhotoCarousel({
  slides,
  label,
  start = 0,
  fit = "cover",
  onIndex,
  wrap = (content) => content,
}: {
  slides: readonly BatchSlide[];
  /** 读屏念的整批说明（谁的照片、配文）。 */
  label: string;
  /** 一开始停在第几张（从 0 起）。 */
  start?: number;
  fit?: "cover" | "contain";
  onIndex?: ((index: number) => void) | undefined;
  wrap?: ((content: ReactNode, index: number) => ReactNode) | undefined;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const [attempts, setAttempts] = useState<Readonly<Record<string, number>>>({});
  const total = slides.length;

  // 只在进来时停到指定的那一张，之后由滑动决定停在哪张。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在进来时执行一次。
  useLayoutEffect(() => {
    const element = track.current;
    const first = Math.min(Math.max(start, 0), total - 1);
    if (!element || first <= 0) return;
    const target = element.children[first] as HTMLElement | undefined;
    element.scrollLeft = target ? target.offsetLeft - (element.firstElementChild as HTMLElement).offsetLeft : 0;
    setIndex(first);
    onIndex?.(first);
  }, []);

  const onScroll = useCallback(() => {
    const element = track.current;
    if (!element) return;
    const next = Math.min(currentIndex(element), total - 1);
    setIndex((current) => {
      if (current !== next) onIndex?.(next);
      return next;
    });
  }, [total, onIndex]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const slide = (event.target as HTMLElement).closest<HTMLElement>("[data-slide]");
    if (slide) onIndex?.(Number(slide.dataset.slide));
  };

  const content = (slide: BatchSlide, at: number) => {
    const alt = total > 1 ? `${label}，第 ${at + 1} 张，共 ${total} 张` : label;
    if (failed.has(slide.key)) {
      return (
        <PhotoFailed
          label={alt}
          onRetry={() => {
            setFailed((keys) => new Set([...keys].filter((key) => key !== slide.key)));
            setAttempts((all) => ({ ...all, [slide.key]: (all[slide.key] ?? 0) + 1 }));
          }}
        />
      );
    }
    return wrap(
      <PhotoImage
        key={attempts[slide.key] ?? 0}
        src={slide.src}
        width={slide.width}
        height={slide.height}
        alt={alt}
        onError={() => setFailed((keys) => new Set([...keys, slide.key]))}
      />,
      at,
    );
  };

  if (total < 2) {
    const [only] = slides;
    return only ? content(only, 0) : null;
  }
  return (
    <div className={fit === "contain" ? "photo-carousel photo-carousel--contain" : "photo-carousel"}>
      <div className="photo-carousel__track" ref={track} onScroll={onScroll} onPointerDownCapture={onPointerDown}>
        {slides.map((slide, at) => (
          <div
            key={slide.key}
            className={at === 0 ? "photo-carousel__slide" : "photo-carousel__slide photo-carousel__slide--rest"}
            data-slide={at}
          >
            {content(slide, at)}
          </div>
        ))}
      </div>
      <span className="photo-carousel__page" aria-hidden="true">
        {index + 1}/{total}
      </span>
    </div>
  );
}

export interface PickTile {
  key: string;
  src: string;
}

/**
 * 发照片页上选好的一批：三列方格，按住一张拖到别的格子上调换顺序（键盘用左右方向键），右上角 ✕ 去掉；
 * 不到 max 张时最后一格“＋”接着从相册选。
 */
export function PhotoPicks({
  photos,
  max,
  onMove,
  onRemove,
  onAdd,
}: {
  photos: readonly PickTile[];
  max: number;
  /** 把这一张挪到第 index 张（从 0 起）。 */
  onMove: (key: string, index: number) => void;
  onRemove: (key: string) => void;
  onAdd: (files: File[]) => void;
}) {
  const drag = useRef<{ key: string; pointerId: number; x: number; y: number; moving: boolean } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const total = photos.length;

  const focusTile = (key: string) => {
    window.requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-pick="${key}"]`)?.focus());
  };

  const onPointerDown = (event: PointerEvent<HTMLLIElement>, key: string) => {
    if ((event.target as HTMLElement).closest("button") || !event.isPrimary) return;
    drag.current = { key, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLLIElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.moving) {
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG.slopPx) return;
      current.moving = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      setDragging(current.key);
    }
    const over = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>(".photo-picks__item[data-index]");
    if (over) onMove(current.key, Number(over.dataset.index));
  };
  const endDrag = () => {
    drag.current = null;
    setDragging(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>, key: string, at: number) => {
    const step =
      event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? 1
          : 0;
    if (!step || event.target !== event.currentTarget) return;
    event.preventDefault();
    onMove(key, at + step);
    focusTile(key);
  };

  return (
    <ol className="photo-picks" ref={list} aria-label="要发的照片">
      {photos.map((photo, at) => (
        <li
          key={photo.key}
          className="photo-picks__item"
          data-index={at}
          data-pick={photo.key}
          data-dragging={dragging === photo.key || undefined}
          // 能用方向键挪：读屏念“第 2 张，共 4 张”。
          // biome-ignore lint/a11y/noNoninteractiveTabindex: 方格要能聚焦，才能用方向键调换顺序。
          tabIndex={0}
          aria-label={`第 ${at + 1} 张，共 ${total} 张`}
          onPointerDown={(event) => onPointerDown(event, photo.key)}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={(event) => onKeyDown(event, photo.key, at)}
        >
          <img className="photo" src={photo.src} alt="" draggable={false} />
          <button
            type="button"
            className="photo-picks__remove tap-target"
            aria-label={`去掉第 ${at + 1} 张`}
            onClick={() => onRemove(photo.key)}
          >
            <Icon name="close" />
          </button>
        </li>
      ))}
      {total < max ? (
        <li className="photo-picks__add">
          <FilePick variant="secondary" shape="tile" icon="plus" multiple onPick={onAdd}>
            再选几张
          </FilePick>
        </li>
      ) : null}
    </ol>
  );
}
