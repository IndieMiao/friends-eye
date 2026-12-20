import {
  CODEWORD_DESCRIPTION_MAX_LENGTH,
  CODEWORD_MEANING_MAX_LENGTH,
  type Codeword,
  type CodewordMeaning,
  REACTION_TARGET_TYPES,
  type ReactionCount,
  type ReactionRosterResponse,
  type ReactionSummary,
  type ReactionTarget,
  type ReactionTargetType,
} from "@friends-eye/shared";
import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { foldCounts, useReactions } from "../state/reactions.js";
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
  useSuperQuota,
} from "../state/superReactions.js";
import { Avatar, Button, Caption, Chip, Empty, ErrorText, Field, RetryState } from "../ui/atoms.js";
import { EmojiGrid } from "../ui/EmojiGrid.js";
import {
  type Charge,
  chargeFx,
  failFx,
  fxSupported,
  hostOf,
  OTHERS_STRENGTH,
  outOfQuotaFx,
  playBurst,
  TAGLINE_MS,
  taglineFx,
  tapFx,
  vanishFx,
  withdrawFx,
} from "../ui/fx.js";
import { List, Row, RowAction } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { preloadNoto } from "../ui/noto.js";
import { type PressProps, pressProps } from "../ui/press.js";
import { reveal } from "../ui/reveal.js";
import { Section } from "../ui/Section.js";
import { Sheet } from "../ui/Sheet.js";
import { MissingPage, UnavailablePage } from "./parts.js";

const NO_GROUP = "没有这个群";

/** 表情面板“常用”一栏，本群暗号另列在前面、这里不重复。完整的表情面板（搜索、分类）由长按菜单卡做（FEY-C-29）。 */
export const COMMON_EMOJIS = ["🔥", "😂", "👍", "❤️", "😭", "👀", "🎉", "🙏", "😮", "👏", "🤔", "🥲"] as const;

/** 点暗号表情后含义字幕停留多久（毫秒）：和回应条右侧弹出的字幕一起收起。 */
export const CAPTION_MS = TAGLINE_MS;

/** 别人发的超级回应：所在内容露出至少 60%，再等 0.2 秒才播（设计说明 FEY-C-16 v2 第 4 节）。 */
export const SEEN_RATIO = 0.6;
export const SEEN_DELAY_MS = 200;
/** 从表情面板发出时，等面板收起再播。 */
const PANEL_CLOSE_MS = 180;

function meaningOf(codeword: Codeword): CodewordMeaning {
  return {
    codewordId: codeword.id,
    versionId: codeword.versionId,
    meaning: codeword.meaning,
    description: codeword.description,
  };
}

/**
 * 回应条超过两行时折叠成两行，末尾“+N”展开，展开后末尾“收起”（交互稿 v2 D5）。
 * 按实际排版量：先全部摆出来，数前两行有几个表情，从这个数开始一个一个往回收，直到连“+N”和 🙂＋ 只剩两行。
 * 屏幕宽度或表情种类变了重新量。
 */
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
      if (limit !== null) {
        setLimit(null);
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
      // 从前两行摆得下的表情数开始试，加上“+N”和 🙂＋ 还超两行就再少一个。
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
  onPick,
  press,
  chipRef,
}: {
  count: ReactionCount;
  onPick: (emoji: string, codeword: CodewordMeaning | null) => void;
  press: PressProps;
  chipRef: (element: HTMLButtonElement | null) => void;
}) {
  // 新人前几次看到这个暗号时，表情后面直接带含义。
  const hint = useCodewordHint(count.codeword?.codewordId ?? null);
  return (
    <Chip selected={count.mine} onClick={() => onPick(count.emoji, count.codeword)} press={press} ref={chipRef}>
      {/* 包成一个排版单元：胶囊是 flex，分开的子元素之间会换成 gap，宽度就和原来不一样了。 */}
      <span>
        <span className="chip__emoji">{count.emoji}</span> <span className="chip__count">{count.count}</span>
        {hint && count.codeword ? ` · ${count.codeword.meaning}` : null}
      </span>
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

interface ReactionBarProps {
  groupId: string;
  target: ReactionTarget;
  /** 页面从服务器读到的这条内容的回应条。 */
  summary: ReactionSummary;
}

/**
 * 一条内容下的回应条（文字消息、照片、评论和回复）。没有回应时什么都不显示；
 * 有回应时末尾一个 🙂＋ 打开表情面板（FEY-C-27 所有者规则）。点已有的表情跟上，再点撤回；
 * 点暗号表情时弹出它的含义字幕。长按表情蓄力，蓄满松手发超级回应（FEY-Q-16，FEY-C-26）。
 * 点了就提交，动画先播不等服务器；失败时动画播完再恢复原状并原位提示，不扣次数。
 * 别人发的超级回应在这条内容第一次露出时播一次；名单里点“重播”回来后再播一次。
 */
export function ReactionBar({ groupId, target, summary }: ReactionBarProps) {
  const stable = useMemo(() => ({ type: target.type, id: target.id }), [target.type, target.id]);
  const { reactions, failure, toggle, retry, sendSuper, noteAnimation } = useReactions(groupId, stable, summary);
  const fold = useFold(reactions.counts);
  const [panel, setPanel] = useState(false);
  // 每点一次换一个对象：连点同一个暗号也重新弹字幕。
  const [caption, setCaption] = useState<{ emoji: string; codeword: CodewordMeaning } | null>(null);
  const chips = useRef(new Map<string, HTMLButtonElement>());
  const pendingFx = useRef<{ emoji: string; kind: "new" | "follow" | "withdraw" } | null>(null);
  const charge = useRef<Charge | null>(null);
  const [replay, setReplay] = useState<ReplayRequest | null>(null);
  const unseen = unseenSupers(reactions.counts);
  const unseenKey = unseen.map((mark) => mark.id).join(" ");
  const latestUnseen = useRef(unseen);
  latestUnseen.current = unseen;

  useEffect(() => {
    if (!caption) return;
    const timer = window.setTimeout(() => setCaption(null), CAPTION_MS);
    return () => window.clearTimeout(timer);
  }, [caption]);

  // 暗号含义字幕：等这次点击的结果画出来以后（首个回应的按钮这时才有），从回应条右侧弹出。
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
    const done = pending.kind === "withdraw" ? withdrawFx(chip) : tapFx(chip, pending.emoji, pending.kind === "new");
    noteAnimation(pending.emoji, done);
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
    const request = takeReplay(groupId, stable);
    if (request) setReplay(request);
  }, [groupId, stable]);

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

  if (reactions.closed || (reactions.counts.length === 0 && !failure)) return null;

  const meaningFor = (emoji: string, codeword: CodewordMeaning | null) =>
    codeword ?? reactions.counts.find((count) => count.emoji === emoji)?.codeword ?? null;

  const pick = (emoji: string, codeword: CodewordMeaning | null) => {
    const meaning = meaningFor(emoji, codeword);
    const current = reactions.counts.find((count) => count.emoji === emoji);
    if (!current?.mine) pendingFx.current = { emoji, kind: current ? "follow" : "new" };
    else if (current.count > 1) pendingFx.current = { emoji, kind: "withdraw" };
    else {
      // 撤回后没人了，按钮马上拿掉：原处放一个替身缩小消失。
      const chip = chips.current.get(emoji);
      if (chip) vanishFx(chip);
    }
    toggle(emoji, meaning);
    setCaption(meaning ? { emoji, codeword: meaning } : null);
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

  /** 回应条上的表情（inPanel 为 false）和表情面板里的表情都能长按蓄力。 */
  const superPress = (emoji: string, codeword: CodewordMeaning | null, inPanel: boolean): PressProps =>
    pressProps({
      onDown: () => {
        ensureQuota();
        // 按下就开始加载 Noto 动态表情：点按的小表情、蓄满后的大表情用得上。
        void preloadNoto(emoji);
      },
      onChargeStart: (element) => {
        const quota = currentQuota();
        const parts = inPanel || !fold.ref.current ? null : hostOf(fold.ref.current);
        const panelRow = inPanel
          ? (document.querySelector('[data-ui="super-quota"]')?.closest<HTMLElement>(".row") ?? null)
          : null;
        if (quota && quota.remaining <= 0) {
          outOfQuotaFx(element, parts, panelRow);
          return false;
        }
        charge.current = chargeFx(element, emoji, parts, quota, panelRow);
        return true;
      },
      onChargeFull: () => charge.current?.full(),
      onChargeEnd: (sent) => {
        charge.current?.stop(sent);
        charge.current = null;
      },
      onSend: (element) => {
        if (inPanel) {
          setPanel(false);
          fire(emoji, codeword, null);
        } else {
          fire(emoji, codeword, element.getBoundingClientRect());
        }
      },
    });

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
          onPick={pick}
          press={superPress(count.emoji, count.codeword, false)}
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
      <Chip label="添加回应" onClick={() => setPanel(true)}>
        🙂＋
      </Chip>
      {fold.expanded ? <Chip onClick={fold.collapse}>收起</Chip> : null}
      {failure ? <RetryState text={failure.text} onRetry={failure.retryable ? retryFailure : undefined} /> : null}
      {caption ? (
        <Caption>
          {caption.emoji} {caption.codeword.meaning}
          {caption.codeword.description ? ` · ${caption.codeword.description}` : null}
        </Caption>
      ) : null}
      {panel ? (
        <EmojiPanel
          groupId={groupId}
          target={stable}
          counts={reactions.counts}
          onClose={() => setPanel(false)}
          onPick={(emoji, codeword) => {
            setPanel(false);
            pick(emoji, codeword);
          }}
          pressFor={(emoji, codeword) => superPress(emoji, codeword, true)}
        />
      ) : null}
    </div>
  );
}

/** 表情面板第二行：今天还剩几次超级回应（以服务器为准，打开面板时重新读）。右边固定留 72×28 的空位，现在是空的。 */
function SuperQuotaRow() {
  const quota = useSuperQuota(true);
  let title: ReactNode = "✦ 超级回应";
  if (quota && quota.remaining > 0) {
    title = (
      <>
        ✦ 超级回应{" "}
        <span className="quota-dots" data-ui="super-quota" aria-hidden="true">
          {Array.from({ length: quota.limit }, (_, index) => (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: 次数点只按位置区分。
              key={index}
              data-used={index >= quota.remaining || undefined}
              data-next-dot={index === quota.remaining - 1 || undefined}
            />
          ))}
        </span>{" "}
        剩 {quota.remaining} 次
      </>
    );
  } else if (quota) {
    // 一行放不下（右边留着空位），按设计说明第 7 节换成两行。
    return (
      <Row
        title={<span data-ui="super-quota">✦ 超级回应 今天用完了</span>}
        detail="明天 0 点恢复"
        trailing={<span className="quota-slot" aria-hidden="true" />}
      />
    );
  }
  return <Row title={title} trailing={<span className="quota-slot" aria-hidden="true" />} />;
}

/** 表情面板：第一行“查看回应”进名单，先列本群暗号和含义，再列常用表情（交互稿 v2 D1）。 */
function EmojiPanel({
  groupId,
  target,
  counts,
  onClose,
  onPick,
  pressFor,
}: {
  groupId: string;
  target: ReactionTarget;
  counts: readonly ReactionCount[];
  onClose: () => void;
  onPick: (emoji: string, codeword: CodewordMeaning | null) => void;
  /** 面板里的暗号和常用表情也能长按发超级回应。 */
  pressFor: (emoji: string, codeword: CodewordMeaning | null) => PressProps;
}) {
  const [list] = useLoad(() => fetchCodewords(groupId), `codewords:${groupId}`);
  // 读不到暗号（网络等）时普通表情照常可用。
  const codewords = list.state === "ok" ? list.data.codewords : [];
  const mine = new Set(counts.filter((count) => count.mine).map((count) => count.emoji));
  const taken = new Set(codewords.map((codeword) => codeword.emoji));
  return (
    <Sheet label="回应" onClose={onClose}>
      <List>
        <Row title="查看回应" to={pathTo("reactions", { groupId, targetType: target.type, targetId: target.id })} />
        <SuperQuotaRow />
      </List>
      {codewords.length ? (
        <Section title="本群暗号">
          <List>
            {codewords.map((codeword) => (
              <Row
                key={codeword.id}
                leading={<span className="emoji">{codeword.emoji}</span>}
                title={codeword.meaning}
                detail={codeword.description ?? undefined}
                selected={mine.has(codeword.emoji)}
                onClick={() => onPick(codeword.emoji, meaningOf(codeword))}
                press={pressFor(codeword.emoji, meaningOf(codeword))}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <Section title="常用">
        <EmojiGrid
          emojis={COMMON_EMOJIS.filter((emoji) => !taken.has(emoji))}
          selected={mine}
          onPick={(emoji) => onPick(emoji, null)}
          pressFor={(emoji) => pressFor(emoji, null)}
        />
      </Section>
    </Sheet>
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
    `${groupId}/${targetType}/${targetId}`,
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

  if (!valid) return <MissingPage title="回应">没有这条内容</MissingPage>;
  if (roster.state === "error")
    return <UnavailablePage title="回应" failure={roster.failure} retry={reload} missing="没有这条内容" />;
  if (roster.state === "loading") return <Page title="回应">{null}</Page>;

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
  const remove = (emoji: string) => {
    setPicking(false);
    if (!window.confirm(`移除 ${emoji}？`)) return;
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
                onClick={() => remove(group.emoji)}
              />
            ))}
          </List>
        </Sheet>
      ) : null}
      {groups.length === 0 ? (
        <Empty>{closed ? "回应已关闭" : "没有回应"}</Empty>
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
                      to={pathTo("report", {
                        kind: "reaction",
                        targetId: `${targetType}-${targetId}-${entry.user.id}`,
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
                      leading={<Avatar name={entry.user.nickname} size="s" />}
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
  if (group.state !== "ok" || list.state !== "ok") return <Page title="本群暗号">{null}</Page>;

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
        <Empty>没有暗号</Empty>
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

  const remove = async () => {
    if (!code || busy || !window.confirm("删除这个暗号？")) return;
    setBusy(true);
    setError(null);
    const result = await deleteCodeword(groupId, code.id);
    setBusy(false);
    if (result.ok) leave();
    else setError(saveFailureText(result));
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
          <Row title="删除暗号" tone="danger" onClick={() => void remove()} />
        </List>
      ) : null}
    </Page>
  );
}
