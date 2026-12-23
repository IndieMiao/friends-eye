import {
  CODEWORD_DESCRIPTION_MAX_LENGTH,
  CODEWORD_MEANING_MAX_LENGTH,
  type Codeword,
  type CodewordMeaning,
  REACTION_TARGET_TYPES,
  type ReactionCount,
  type ReactionRosterResponse,
  type ReactionTargetType,
} from "@friends-eye/shared";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchGroup, fetchMe } from "../api/account.js";
import type { ApiFailure, ApiResult } from "../api/client.js";
import {
  createCodeword,
  deleteCodeword,
  fetchCodewords,
  fetchRoster,
  removeReaction,
  setReactionsClosed,
  updateCodeword,
} from "../api/reactions.js";
import { useLoad } from "../api/useLoad.js";
import { useCurrentRoute, useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { parentPath, pathTo } from "../app/routes.js";
import { useLeaveGuard, useRouter } from "../router/Router.js";
import { useCodewordHint } from "../state/codewordHints.js";
import { foldCounts, type ReactionPop, type ReactionScope } from "../state/reactions.js";
import {
  adjustQuota,
  currentQuota,
  ensureQuota,
  isSuperSeen,
  loadMeId,
  markSuperSeen,
  type ReplayRequest,
  refreshQuota,
  requestReplay,
  setQuota,
  syncSuperSeen,
  takeReplay,
} from "../state/superReactions.js";
import { Avatar, Button, Caption, Chip, Empty, ErrorText, Field, RetryState, Skeleton } from "../ui/atoms.js";
import { EmojiGrid } from "../ui/EmojiGrid.js";
import {
  type Charge,
  type ChipLayout,
  chargeFx,
  chipLayout,
  dropFx,
  failFx,
  fxSupported,
  hostOf,
  makeRoomFx,
  OTHERS_STRENGTH,
  outOfQuotaFx,
  playBurst,
  reducedMotion,
  taglineFx,
  tapFx,
  vanishFx,
  withdrawFx,
} from "../ui/fx.js";
import { Icon } from "../ui/Icon.js";
import { List, Row, RowAction } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { preloadNoto } from "../ui/noto.js";
import { type PressProps, pressProps } from "../ui/press.js";
import { reveal } from "../ui/reveal.js";
import { Section } from "../ui/Section.js";
import { ConfirmSheet, Sheet } from "../ui/Sheet.js";
import { MissingPage, UnavailablePage } from "./parts.js";
import { reportPath } from "./reportTarget.js";

export { CAPTION_MS } from "../state/reactions.js";

const NO_GROUP = "没有这个群";

/** 新建、修改暗号时表情输入框下面的常用表情。 */
export const COMMON_EMOJIS = ["🔥", "😂", "👍", "❤️", "😭", "👀", "🎉", "🙏", "😮", "👏", "🤔", "🥲"] as const;

/** 别人发的超级回应：所在内容露出至少 60%，再等 0.2 秒才播（设计说明 FEY-C-16 v2 第 4 节）。 */
export const SEEN_RATIO = 0.6;
export const SEEN_DELAY_MS = 200;
/** 从表情面板发出时，等面板收起再播。 */
const PANEL_CLOSE_MS = 180;

function useFold(counts: readonly ReactionCount[]) {
  const ref = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(() => window.innerWidth);
  // 彩色表情字体加载完以前胶囊宽度不准，加载完再量一次。
  const [fonts, setFonts] = useState(() => document.fonts?.status ?? "loaded");
  const key = `${width}|${fonts}|${counts.map((count) => count.emoji).join(" ")}`;
  const measured = useRef(key);

  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    let live = true;
    document.fonts?.ready.then(() => {
      if (live) setFonts("loaded");
    });
    return () => {
      live = false;
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useLayoutEffect(() => {
    if (measured.current !== key) {
      measured.current = key;
      // 表情种类或宽度变了：收起重新量，自己点过的照样前移到看得见的位置。
      if (limit !== null || expanded) {
        setLimit(null);
        setExpanded(false);
        return;
      }
    }
    const element = ref.current;
    if (expanded || !element) return;
    const chips = [...element.children].filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child.classList.contains("chip"),
    );
    const lines = [...new Set(chips.map((chip) => chip.offsetTop))].sort((a, b) => a - b);
    const third = lines[2];
    if (third === undefined) return;
    if (limit === null) {
      // 从前两行摆得下的表情数开始试，加上“+N”和“添加”还超两行就再少一个。
      const fit = chips.filter((chip) => chip.offsetTop < third && chip.hasAttribute("aria-pressed")).length;
      setLimit(Math.max(1, fit));
    } else if (limit > 1) {
      setLimit(limit - 1);
    }
  });

  const folded = limit !== null && !expanded ? foldCounts(counts, limit) : { shown: [...counts], hidden: 0 };
  return {
    ref,
    ...folded,
    expanded: expanded && limit !== null,
    expand: () => setExpanded(true),
    collapse: () => setExpanded(false),
  };
}

function ReactionChip({
  count,
  pop,
  onPick,
  press,
  chipRef,
}: {
  count: ReactionCount;
  /** 双击快速回应时在这个表情上弹一下；n 每次加一，重新播放。 */
  pop: ReactionPop | null;
  onPick: (emoji: string, codeword: CodewordMeaning | null) => void;
  press: PressProps;
  chipRef: (element: HTMLButtonElement | null) => void;
}) {
  // 新人前几次看到这个暗号时，表情后面直接带含义。
  const hint = useCodewordHint(count.codeword?.codewordId ?? null);
  return (
    <Chip
      selected={count.mine}
      tone={count.supers.length > 0 ? "super" : count.codeword ? "codeword" : undefined}
      onClick={() => onPick(count.emoji, count.codeword)}
      press={press}
      ref={chipRef}
    >
      {/* 表情和右下角的数字角标（读屏念“😂 3”）；新人看暗号时表情后面带含义。 */}
      <span className="chip__face">
        <span className="chip__emoji">{count.emoji}</span> <span className="chip__count">{count.count}</span>
        {hint && count.codeword ? <span className="chip__hint"> · {count.codeword.meaning}</span> : null}
      </span>
      {pop?.emoji === count.emoji ? (
        <span key={pop.n} className="chip__burst" aria-hidden="true">
          {count.emoji}
        </span>
      ) : null}
    </Chip>
  );
}

/** 这条内容上还没看过的超级回应（服务器把自己发的算看过；播之前仍按“是不是我”分开）。 */
function unseenSupers(counts: readonly ReactionCount[]) {
  return counts.flatMap((count) =>
    count.supers
      .filter((mark) => !isSuperSeen(mark))
      .map((mark) => ({ ...mark, emoji: count.emoji, codeword: count.codeword })),
  );
}

/**
 * 一条内容下的回应条（文字消息、照片、评论和回复）。没有回应时什么都不显示；
 * 有回应时末尾一个虚线笑脸“添加”打开全部表情面板（FEY-C-27 所有者规则，FEY-C-94 换图标）。
 * 样子是方案 B（FEY-C-94）：表情无底、数字是右下角标，有人发了超级回应的表情外一圈主色细圈（不再加 ✦）。点已有的表情跟上，再点撤回；
 * 点上暗号表情时弹出含义字幕。长按表情蓄力，蓄满松手发超级回应（FEY-Q-16，FEY-C-26）。
 * 点了就提交，动画先播不等服务器；失败时动画播完再恢复原状并原位提示，不扣次数。
 * 别人发的超级回应在这条内容第一次露出时播一次；名单里点“重播”回来后再播一次。
 * 长按面板、全部表情面板和双击也通过这里登记的 scope.fx 点表情，动画一样（FEY-C-33）。
 */
export function ReactionStrip({ scope, onAdd }: { scope: ReactionScope; onAdd: () => void }) {
  const { groupId, target, reactions, failure, retry, sendSuper, noteAnimation, pop } = scope;
  const fold = useFold(reactions.counts);
  const chips = useRef(new Map<string, HTMLButtonElement>());
  const pendingFx = useRef<{
    emoji: string;
    kind: "new" | "follow" | "withdraw" | "land";
    from?: { x: number; y: number };
  } | null>(null);
  const charge = useRef<Charge | null>(null);
  /** 双击落下大表情的那一次（scope.pop 的序号）：不再在按钮上弹同款表情。 */
  const skipPop = useRef<number | null>(null);
  /** 撤回到 0 人、按钮拿掉之前回应条里其它按钮的位置：画出新的回应条以后让它们从这里滑过去。 */
  const room = useRef<ChipLayout | null>(null);
  const [replay, setReplay] = useState<ReplayRequest | null>(null);
  const unseen = unseenSupers(reactions.counts);
  const unseenKey = unseen.map((mark) => mark.id).join(" ");
  const latestUnseen = useRef(unseen);
  latestUnseen.current = unseen;

  // 暗号含义字幕（scope 决定弹不弹、何时收起）：等这次点击的结果画出来以后（首个回应的按钮这时才有），
  // 从回应条右侧弹出（FEY-C-38）；读屏文字由 ReactionCaption 给。
  const caption = scope.caption;
  useLayoutEffect(() => {
    const bar = fold.ref.current;
    if (!caption || !bar) return;
    const anchor = chips.current.get(caption.emoji) ?? [...bar.querySelectorAll<HTMLElement>(".chip")].at(-1) ?? null;
    if (anchor) taglineFx(hostOf(bar), anchor, `${caption.emoji} ${caption.codeword.meaning}`);
  }, [caption, fold.ref]);

  // 点上、跟上、撤回的动画：等这次点击的结果画出来以后再播（首个回应的按钮这时才有）。
  useLayoutEffect(() => {
    const pending = pendingFx.current;
    if (!pending) return;
    pendingFx.current = null;
    const chip = chips.current.get(pending.emoji);
    if (!chip) return;
    const done = pending.from
      ? dropFx(pending.from, pending.emoji, chip)
      : pending.kind === "withdraw"
        ? withdrawFx(chip)
        : tapFx(chip, pending.emoji, pending.kind === "new");
    noteAnimation(pending.emoji, done);
  });

  // 撤回的按钮拿掉以后旁边的按钮让位。同一次点击里回应条可能重排两次（重新折叠），两次都从撤回前的位置出发。
  useLayoutEffect(() => {
    const before = room.current;
    if (!before) return;
    makeRoomFx(before);
    window.setTimeout(() => {
      if (room.current === before) room.current = null;
    });
  });

  // 失败恢复后按钮轻抖一下；原位提示被输入条挡住时（最后一条）把这一行滚到看得见的地方。
  useEffect(() => {
    if (!failure) return;
    const chip = chips.current.get(failure.emoji);
    if (chip) failFx(chip);
    reveal(fold.ref.current);
  }, [failure, fold.ref]);

  // 名单里点了“重播”：回到这里以后取走。
  useEffect(() => {
    const request = takeReplay(groupId, target);
    if (request) setReplay(request);
  }, [groupId, target]);

  // 别人发的超级回应首次露出、名单里点的重播：露出 60% 再等 0.2 秒播一次。
  useEffect(() => {
    const element = fold.ref.current;
    if (!element || (!unseenKey && !replay) || !fxSupported() || typeof IntersectionObserver === "undefined") return;
    const parts = hostOf(element);
    if (!parts) return;
    let cancelled = false;
    let timer = 0;
    const play = async () => {
      observer.disconnect();
      if (replay) {
        setReplay(null);
        const codeword = reactions.counts.find((count) => count.emoji === replay.emoji)?.codeword ?? null;
        void playBurst(parts, replay.emoji, {
          own: true,
          who: replay.who,
          stamp: codeword?.meaning ?? null,
          chip: () => chips.current.get(replay.emoji) ?? null,
        });
        return;
      }
      const me = await loadMeId();
      if (cancelled || !me) return;
      const marks = latestUnseen.current;
      markSuperSeen(
        groupId,
        marks.map((mark) => mark.id),
      );
      const others = marks.filter((mark) => mark.user.id !== me);
      const last = others.at(-1);
      if (!last) return;
      // 同一条内容有多人发：合并成一次，写“阿琪 等 3 人”。
      const people = [...new Set(others.map((mark) => mark.user.nickname))];
      void playBurst(parts, last.emoji, {
        own: false,
        who: people.length > 1 ? `${people[0]} 等 ${people.length} 人` : people[0],
        stamp: last.codeword?.meaning ?? null,
        strength: OTHERS_STRENGTH,
        chip: () => chips.current.get(last.emoji) ?? null,
      });
    };
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        window.clearTimeout(timer);
        if (!entry?.isIntersecting) return;
        // 比屏幕还高的内容露出 60% 的屏幕高度也算。
        const shown = Math.max(entry.intersectionRatio, entry.intersectionRect.height / window.innerHeight);
        if (shown >= SEEN_RATIO) timer = window.setTimeout(() => void play(), SEEN_DELAY_MS);
      },
      { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] },
    );
    observer.observe(parts.host);
    return () => {
      cancelled = true;
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [unseenKey, replay, fold.ref, reactions.counts, groupId]);

  // 本机播过、服务器还没记上的补记到账号上。
  useEffect(() => syncSuperSeen(groupId, reactions.counts), [groupId, reactions.counts]);

  const meaningFor = (emoji: string, codeword: CodewordMeaning | null) =>
    codeword ?? reactions.counts.find((count) => count.emoji === emoji)?.codeword ?? null;

  /** 点一个表情：先排好这次的动画，再按点的意思提交（字幕由 scope 决定：点上暗号时弹，撤回不弹）。 */
  const pick = (emoji: string, codeword: CodewordMeaning | null) => {
    const current = reactions.counts.find((count) => count.emoji === emoji);
    if (!current?.mine) pendingFx.current = { emoji, kind: current ? "follow" : "new" };
    else if (current.count > 1) pendingFx.current = { emoji, kind: "withdraw" };
    else {
      // 撤回后没人了，按钮马上拿掉：原处放一个替身退场，旁边的按钮等一会儿再滑过来；没撤回时等退场播完再恢复。
      const chip = chips.current.get(emoji);
      if (chip) {
        room.current = chipLayout(fold.ref.current, chip);
        noteAnimation(emoji, vanishFx(chip));
      }
    }
    scope.pick(emoji, meaningFor(emoji, codeword));
  };

  /**
   * 双击快速回应：落点弹出大表情、落进回应条，按钮放大一下（规范第 7 节）；没有落点时（读屏、旧调用）
   * 没点过的和点上一样弹跳，已经点过只在那个表情上弹一下（scope.pop）。
   */
  const quick = (emoji: string, codeword: CodewordMeaning | null, from?: { x: number; y: number }) => {
    const current = reactions.counts.find((count) => count.emoji === emoji);
    if (from && fxSupported() && !reducedMotion()) {
      pendingFx.current = { emoji, kind: "land", from };
      // 大表情落进按钮时按钮自己放大一下，不再在按钮上另弹一个。
      skipPop.current = (pop?.n ?? 0) + 1;
    } else if (!current?.mine) pendingFx.current = { emoji, kind: current ? "follow" : "new" };
    scope.quick(emoji, meaningFor(emoji, codeword));
  };

  /** 发超级回应：次数先在本地减一，动画先播，再提交；失败时动画播完恢复次数（服务器说用完就记成 0）。 */
  const fire = (emoji: string, codeword: CodewordMeaning | null, from: DOMRect | null) => {
    const meaning = meaningFor(emoji, codeword);
    adjustQuota(-1);
    const play = async () => {
      if (!from) await new Promise((resolve) => window.setTimeout(resolve, PANEL_CLOSE_MS));
      const element = fold.ref.current;
      const parts = element ? hostOf(element) : null;
      if (!parts) return;
      await playBurst(parts, emoji, {
        own: true,
        from,
        stamp: meaning?.meaning ?? null,
        chip: () => chips.current.get(emoji) ?? null,
      });
    };
    noteAnimation(emoji, play());
    void sendSuper(emoji, meaning).then((result) => {
      if (result.ok) setQuota(result.data.quota);
      else if (result.error.error === "super_reaction_limit") adjustQuota("out");
      else {
        // 没扣：先加回来，再以服务器为准重读一次（发出时次数可能还没读到，本地减一没生效）。
        adjustQuota(1);
        void refreshQuota();
      }
    });
  };

  /**
   * 回应条上的表情（panelSend 不传）和面板里的表情都能长按蓄力。
   * 面板里发出时先关面板（panelSend），再在回应条那里播。
   */
  const superPress = (emoji: string, codeword: CodewordMeaning | null, panelSend?: () => void): PressProps => {
    const where = () => ({
      parts: panelSend || !fold.ref.current ? null : hostOf(fold.ref.current),
      panelRow: panelSend
        ? (document.querySelector('[data-ui="super-quota"]')?.closest<HTMLElement>(".row") ?? null)
        : null,
    });
    // 还没读到、不限次数（remaining 为 null）都不算用完。
    const usedUp = () => (currentQuota()?.remaining ?? 1) <= 0;
    // 按下时次数还没读回来、蓄满松手前才读到今天用完了：不发出，和一开始就用完一样提示。
    let refused = false;
    return pressProps({
      onDown: () => {
        ensureQuota();
        // 按下就开始加载 Noto 动态表情：点按的小表情、蓄满后的大表情用得上。
        void preloadNoto(emoji);
      },
      onChargeStart: (element) => {
        const { parts, panelRow } = where();
        refused = false;
        if (usedUp()) {
          outOfQuotaFx(element, parts, panelRow);
          return false;
        }
        charge.current = chargeFx(element, emoji, parts, currentQuota(), panelRow);
        return true;
      },
      onChargeFull: () => charge.current?.full(),
      onChargeEnd: (sent) => {
        refused = sent && usedUp();
        charge.current?.stop(sent && !refused);
        charge.current = null;
      },
      onSend: (element) => {
        if (refused) {
          const { parts, panelRow } = where();
          outOfQuotaFx(element, parts, panelRow);
          return;
        }
        if (panelSend) {
          panelSend();
          fire(emoji, codeword, null);
        } else {
          fire(emoji, codeword, element.getBoundingClientRect());
        }
      },
    });
  };

  scope.fx.current = { pick, quick, press: superPress };

  if (reactions.closed || (reactions.counts.length === 0 && !failure)) return null;
  // 第一个回应就没点上时只留失败提示，不显示“添加”（FEY-C-29 v1.2 C16）。
  const empty = reactions.counts.length === 0;

  const retryFailure = () => {
    if (failure?.super)
      fire(failure.emoji, failure.super.codeword, chips.current.get(failure.emoji)?.getBoundingClientRect() ?? null);
    else retry();
  };

  return (
    <div className="reactions" data-ui="reactions" ref={fold.ref}>
      {fold.shown.map((count) => (
        <ReactionChip
          key={count.emoji}
          count={count}
          pop={pop && pop.n !== skipPop.current ? pop : null}
          onPick={pick}
          press={superPress(count.emoji, count.codeword)}
          chipRef={(element) => {
            if (element) chips.current.set(count.emoji, element);
            else chips.current.delete(count.emoji);
          }}
        />
      ))}
      {fold.hidden > 0 ? (
        <Chip label={`展开另外 ${fold.hidden} 个表情`} onClick={fold.expand}>
          +{fold.hidden}
        </Chip>
      ) : null}
      {empty ? null : (
        <Chip label="添加回应" tone="add" onClick={onAdd}>
          <Icon name="react-add" />
        </Chip>
      )}
      {fold.expanded ? <Chip onClick={fold.collapse}>收起</Chip> : null}
      {failure ? <RetryState text={failure.text} onRetry={failure.retryable ? retryFailure : undefined} /> : null}
    </div>
  );
}

/** 点上暗号表情时弹出的含义字幕。 */
export function ReactionCaption({ scope }: { scope: ReactionScope }) {
  const { caption } = scope;
  if (!caption) return null;
  return (
    <Caption>
      {caption.emoji} {caption.codeword.meaning}
      {caption.codeword.description ? ` · ${caption.codeword.description}` : null}
    </Caption>
  );
}

function isTargetType(value: string | undefined): value is ReactionTargetType {
  return REACTION_TARGET_TYPES.includes(value as ReactionTargetType);
}

/**
 * D4 回应名单：按表情分组，可以只看某个表情；暗号写出当时的含义。别人那行 ⋯ 举报这个回应。以服务器为准，每次打开重新读。
 * 作者本人看自己内容的名单时，顶部有“关闭回应”“移除某个表情”（FEY-C-29 v1.2 第 2.3 节 C04b）。
 */
export function ReactionsPage() {
  const groupId = useParam("groupId") ?? "";
  const targetType = useParam("targetType");
  const targetId = useParam("targetId") ?? "";
  const valid = isTargetType(targetType);
  const [roster, reload] = useLoad(
    () => fetchRoster(groupId, { type: isTargetType(targetType) ? targetType : "message", id: targetId }),
    `roster/${groupId}/${targetType}/${targetId}`,
  );
  const [me] = useLoad(fetchMe, "me");
  const resolved = useCurrentRoute();
  const { back } = useRouter();
  const [filter, setFilter] = useState<string | null>(null);
  // 作者关闭回应、移除表情以后重读的名单；没有时用打开页面时读到的。
  const [fresh, setFresh] = useState<ReactionRosterResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // 选好要移除的表情后先确认（规范第 6.9 节确认面板）。
  const [removing, setRemoving] = useState<string | null>(null);

  if (!valid) return <MissingPage title="回应">没有这条内容</MissingPage>;
  if (roster.state === "error")
    return <UnavailablePage title="回应" failure={roster.failure} retry={reload} missing="没有这条内容" />;
  if (roster.state === "loading")
    return (
      <Page title="回应">
        <Skeleton leading="avatar-s" lines={1} rows={3} />
      </Page>
    );

  const target = { type: targetType, id: targetId };
  const data = fresh ?? roster.data;
  const { groups, closed, canManage } = data;

  /** 作者的两项管理（v2 D6，入口按 FEY-C-29 v1.2 放在名单页顶部）：提交后以服务器重读的名单为准，失败在按钮下方原位提示。 */
  const manage = async (action: () => Promise<ApiResult<unknown>>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await action();
    if (result.ok) {
      const next = await fetchRoster(groupId, target);
      if (next.ok) setFresh(next.data);
      else reload();
    } else {
      setError(saveFailureText(result));
    }
    setBusy(false);
  };
  const pick = (emoji: string) => {
    setPicking(false);
    setRemoving(emoji);
  };
  const remove = (emoji: string) => {
    setRemoving(null);
    void manage(() => removeReaction(groupId, target, emoji));
  };
  const meId = me.state === "ok" ? me.data.id : null;
  const people = new Set(groups.flatMap((group) => group.users.map((entry) => entry.user.id))).size;
  const visible = groups.filter((group) => filter === null || group.emoji === filter);
  return (
    <Page title="回应" subtitle={people ? `${people} 人` : undefined}>
      {canManage ? (
        <div className="section">
          <div className="actions actions--row">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void manage(() => setReactionsClosed(groupId, target, !closed))}
            >
              {closed ? "打开回应" : "关闭回应"}
            </Button>
            <Button variant="secondary" disabled={busy || groups.length === 0} onClick={() => setPicking(true)}>
              移除某个表情
            </Button>
          </div>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </div>
      ) : null}
      {picking ? (
        <Sheet label="移除某个表情" onClose={() => setPicking(false)}>
          <List>
            {groups.map((group) => (
              <Row
                key={group.emoji}
                leading={<span className="emoji">{group.emoji}</span>}
                title={`${group.count} 人`}
                detail={group.codeword?.meaning}
                onClick={() => pick(group.emoji)}
              />
            ))}
          </List>
        </Sheet>
      ) : null}
      {removing ? (
        <ConfirmSheet
          title={`移除 ${removing}？`}
          confirm="移除"
          busyText="正在移除"
          busy={false}
          error={null}
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      ) : null}
      {groups.length === 0 ? (
        <Empty icon="comment">{closed ? "回应已关闭" : "没有回应"}</Empty>
      ) : (
        <>
          {groups.length > 1 ? (
            <div className="chips">
              <Chip selected={filter === null} onClick={() => setFilter(null)}>
                全部 {people}
              </Chip>
              {groups.map((group) => (
                <Chip key={group.emoji} selected={filter === group.emoji} onClick={() => setFilter(group.emoji)}>
                  {group.emoji} {group.count}
                </Chip>
              ))}
            </div>
          ) : null}
          {visible.map((group) => (
            <Section
              key={group.emoji}
              title={
                group.codeword
                  ? `${group.emoji} ${group.codeword.meaning} · ${group.count}`
                  : `${group.emoji} ${group.count}`
              }
            >
              <List>
                {group.users.map((entry) => {
                  const self = entry.user.id === meId;
                  const report = self ? null : (
                    <NavAction
                      icon="more"
                      label={`举报 ${entry.user.nickname} 的回应`}
                      to={reportPath(groupId, {
                        kind: "reaction",
                        targetType: target.type,
                        id: target.id,
                        emoji: group.emoji,
                        userId: entry.user.id,
                      })}
                    />
                  );
                  // 发了超级回应的人那行多一个 ✦ 和“重播”：回到那条内容所在的页面再播一次。
                  const replayIt = () => {
                    requestReplay({ groupId, target, emoji: group.emoji, who: self ? null : entry.user.nickname });
                    back(resolved ? parentPath(resolved) : pathTo("group", { groupId }));
                  };
                  return (
                    <Row
                      key={entry.user.id}
                      leading={<Avatar name={entry.user.nickname} id={entry.user.id} size="s" />}
                      title={self ? `${entry.user.nickname}（我）` : entry.user.nickname}
                      trailing={
                        entry.superSentAt ? (
                          <span className="super-replay">
                            <span className="super-replay__mark" role="img" aria-label="超级回应">
                              ✦
                            </span>
                            <RowAction onClick={replayIt}>重播</RowAction>
                            {report}
                          </span>
                        ) : (
                          (report ?? undefined)
                        )
                      }
                    />
                  );
                })}
              </List>
            </Section>
          ))}
        </>
      )}
    </Page>
  );
}

/** E1 本群暗号：表情、含义、谁设的、用过几次。能改的人点进去改，没满时右上角新建。 */
export function GroupCodesPage() {
  const groupId = useParam("groupId") ?? "";
  const [group, reloadGroup] = useLoad(() => fetchGroup(groupId), groupId);
  const [list, reloadList] = useLoad(() => fetchCodewords(groupId), `codewords:${groupId}`);
  const failure = group.state === "error" ? group.failure : list.state === "error" ? list.failure : null;
  if (failure) {
    const retry = () => {
      reloadGroup();
      reloadList();
    };
    return <UnavailablePage title="本群暗号" failure={failure} retry={retry} missing={NO_GROUP} />;
  }
  if (group.state !== "ok" || list.state !== "ok")
    return (
      <Page title="本群暗号">
        <Skeleton leading="avatar-s" rows={2} />
      </Page>
    );

  const { codewords, limit, canEdit } = list.data;
  return (
    <Page
      title="本群暗号"
      subtitle={group.data.name}
      actions={
        canEdit && codewords.length < limit ? (
          <NavAction icon="plus" label="新建暗号" to={pathTo("groupCodeNew", { groupId })} />
        ) : undefined
      }
    >
      {codewords.length ? (
        <List>
          {codewords.map((codeword) => (
            <Row
              key={codeword.id}
              leading={<span className="emoji">{codeword.emoji}</span>}
              title={codeword.meaning}
              detail={`${codeword.createdBy.nickname} 设 · 用过 ${codeword.useCount} 次`}
              to={canEdit ? pathTo("groupCodeEdit", { groupId, codeId: codeword.id }) : undefined}
            />
          ))}
        </List>
      ) : (
        <Empty icon="comment">没有暗号</Empty>
      )}
    </Page>
  );
}

/** E2 新建暗号。 */
export function GroupCodeNewPage() {
  return <CodePage />;
}

/** E2 修改暗号：只影响之后的回应，已经点过的仍显示当时的含义。 */
export function GroupCodeEditPage() {
  return <CodePage codeId={useParam("codeId") ?? ""} />;
}

function CodePage({ codeId }: { codeId?: string }) {
  const groupId = useParam("groupId") ?? "";
  const title = codeId === undefined ? "新建暗号" : "修改暗号";
  const [list, reload] = useLoad(() => fetchCodewords(groupId), `codewords:${groupId}`);
  if (list.state === "error")
    return <UnavailablePage title={title} failure={list.failure} retry={reload} missing={NO_GROUP} />;
  if (list.state === "loading") return <Page title={title}>{null}</Page>;
  const code = codeId === undefined ? undefined : list.data.codewords.find((candidate) => candidate.id === codeId);
  if (codeId !== undefined && !code) return <MissingPage title={title}>没有这个暗号</MissingPage>;
  return <CodeForm title={title} groupId={groupId} code={code} canEdit={list.data.canEdit} />;
}

function saveFailureText(failure: ApiFailure): string {
  return failure.error.error === "network" ? "网络连不上，请重试" : failure.error.message;
}

/** 新建和修改暗号的表单：点保存就提交，失败在保存按钮下方原位提示；改了没保存就离开先问一句。 */
function CodeForm({
  title,
  groupId,
  code,
  canEdit,
}: {
  title: string;
  groupId: string;
  code: Codeword | undefined;
  canEdit: boolean;
}) {
  const { back } = useRouter();
  const initial = { emoji: code?.emoji ?? "", meaning: code?.meaning ?? "", description: code?.description ?? "" };
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty =
    form.emoji !== initial.emoji || form.meaning !== initial.meaning || form.description !== initial.description;
  const release = useLeaveGuard(dirty ? "放弃没保存的修改？" : null);
  const ready = canEdit && dirty && !busy && form.emoji.trim() !== "" && form.meaning.trim() !== "";
  const edit = canEdit ? (patch: Partial<typeof form>) => setForm({ ...form, ...patch }) : undefined;

  const leave = () => {
    release();
    back(pathTo("groupCodes", { groupId }));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    const body = {
      emoji: form.emoji.trim(),
      meaning: form.meaning.trim(),
      description: form.description.trim() || null,
    };
    const result = code ? await updateCodeword(groupId, code.id, body) : await createCodeword(groupId, body);
    setBusy(false);
    if (result.ok) leave();
    else setError(saveFailureText(result));
  };

  // 删除先在确认面板里问一句；失败原因写在确认按钮上方，面板不关。
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const remove = async () => {
    if (!code || busy) return;
    setBusy(true);
    setDeleteError(null);
    const result = await deleteCodeword(groupId, code.id);
    setBusy(false);
    if (result.ok) leave();
    else setDeleteError(saveFailureText(result));
  };

  return (
    <Page title={title}>
      <form className="form" onSubmit={save} noValidate>
        <Field
          label="表情"
          name="emoji"
          value={form.emoji}
          placeholder="一个表情"
          onChange={edit ? (emoji) => edit({ emoji }) : undefined}
        />
        {edit ? (
          <EmojiGrid
            emojis={COMMON_EMOJIS}
            selected={new Set([form.emoji.trim()])}
            onPick={(emoji) => edit({ emoji })}
          />
        ) : null}
        <Field
          label="含义"
          name="meaning"
          value={form.meaning}
          placeholder="比如：算我一个"
          maxLength={CODEWORD_MEANING_MAX_LENGTH}
          onChange={edit ? (meaning) => edit({ meaning }) : undefined}
        />
        <Field
          label="说明（选填）"
          name="description"
          value={form.description}
          multiline
          maxLength={CODEWORD_DESCRIPTION_MAX_LENGTH}
          onChange={edit ? (description) => edit({ description }) : undefined}
        />
        {canEdit ? (
          <div className="actions">
            <Button type="submit" disabled={!ready}>
              保存
            </Button>
            {error ? <ErrorText>{error}</ErrorText> : null}
          </div>
        ) : null}
      </form>
      {code && canEdit ? (
        <List>
          <Row
            title="删除暗号"
            tone="danger"
            onClick={() => {
              setDeleteError(null);
              setDeleting(true);
            }}
          />
        </List>
      ) : null}
      {deleting ? (
        <ConfirmSheet
          title="删除这个暗号？"
          confirm="删除"
          busyText="正在删除"
          busy={busy}
          error={deleteError}
          onConfirm={() => void remove()}
          onClose={() => setDeleting(false)}
        />
      ) : null}
    </Page>
  );
}
