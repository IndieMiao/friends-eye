import type { CodewordMeaning, ReactionCount } from "@friends-eye/shared";
import { type ReactNode, type RefObject, type UIEvent, useEffect, useMemo, useRef, useState } from "react";
import { fetchRoster } from "../api/reactions.js";
import { pathTo } from "../app/routes.js";
import { noteHint, quickReactionOf, setQuickReaction, useGroupReactions } from "../state/groupReactions.js";
import { meaningOf, type ReactionScope } from "../state/reactions.js";
import { noteEmojiUsed, RECENT_EMOJI_COUNT, recentEmojis, usedEmojis } from "../state/recentEmojis.js";
import { useSuperQuota } from "../state/superReactions.js";
import { Empty, RetryState, SearchField } from "../ui/atoms.js";
import { EmojiGrid } from "../ui/EmojiGrid.js";
import { swallowNextClick } from "../ui/gestures.js";
import { Icon, type IconName } from "../ui/Icon.js";
import { List, Row } from "../ui/List.js";
import { PressCard, PressVeil } from "../ui/PressCard.js";
import type { PressProps } from "../ui/press.js";
import { Section } from "../ui/Section.js";
import { Sheet } from "../ui/Sheet.js";
import { EMOJI_CATEGORIES, searchEmojis } from "./emojiCatalog.js";

/**
 * 长按卡片第一行一共几格（规范第 6.9 节）：常用表情、本群暗号、＋全部表情。
 * 本群有暗号时常用表情 6 个、暗号 1 格；没有暗号时常用表情 7 个。
 */
export const QUICK_ROW_KEYS = 8;

/** 常用表情不够时用这些补（FEY-C-29 v1.2 第 2.2 节；按 FEY-C-70 第 6.9 节补到 7 个）。 */
export const QUICK_EMOJI_DEFAULTS = ["❤️", "😂", "🔥", "👍", "😮", "😭", "🎉"] as const;

/** 被长按的那条推到面板上方时，底边离面板留多少；太高放不下时顶边离导航栏下沿至少留多少（像素）。 */
const REVEAL_ABOVE_PANEL = 12;
const REVEAL_TOP_MIN = 8;

/** 长按面板里的一个操作项。 */
export interface MessageAction {
  key: string;
  icon: IconName;
  label: string;
  tone?: "danger";
  run: () => void;
}

/**
 * 长按卡片第一行：我最近用过的表情在前，再用默认的补，不重复；本群第一个暗号单独一格放在常用表情后面
 * （浅主色底），常用表情里不再重复它。最后一格是“全部表情”，不在这里。
 */
export function quickEmojis(
  codewords: readonly string[],
  used: readonly string[],
): { common: string[]; codeword: string | null } {
  const codeword = codewords[0] ?? null;
  const count = QUICK_ROW_KEYS - 1 - (codeword ? 1 : 0);
  const common = [...new Set([...used, ...QUICK_EMOJI_DEFAULTS])].filter((emoji) => emoji !== codeword);
  return { common: common.slice(0, count), codeword };
}

type View = "actions" | "emoji" | "pick";

interface ReactionSheetProps {
  scope: ReactionScope;
  /** actions：长按消息出的操作面板；emoji：点 🙂＋ 出的全部表情面板。 */
  start: "actions" | "emoji";
  /** 操作项，按组排（每组一张卡片）。 */
  actions?: readonly (readonly MessageAction[])[];
  /** 发送中、没发出去的消息还不能回应：只有操作项，没有表情行。 */
  canReact?: boolean;
  /** 这条能双击快速回应：全部表情面板里有“双击用的表情”一行，点了更改。评论不响应双击，没有这一行。 */
  doubleTap?: boolean;
  /** 被长按的那条：操作卡片贴着它放，后面盖白纱；从卡片换成全部表情面板时把它推到面板上方。 */
  anchor?: RefObject<HTMLElement | null> | undefined;
  onClose: () => void;
}

/**
 * 长按消息的操作卡片（FEY-C-29 v1.2 第 2 节，样子按规范第 6.9 节：贴着消息的卡片，不是底部面板）
 * 和全部表情面板（第 3 节）：卡片里点“＋”直接换成全部表情面板，那一条仍浮在白纱上面；
 * 全部表情面板里点“双击用的表情”进选双击表情，选完回到全部表情面板。
 * 点外面、下滑、按返回都全部关上，什么都不提交。
 */
export function ReactionSheet({
  scope,
  start,
  actions = [],
  canReact = true,
  doubleTap = true,
  anchor,
  onClose,
}: ReactionSheetProps) {
  const { groupId, target } = scope;
  const group = useGroupReactions(groupId);
  const [view, setView] = useState<View>(start);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [people, setPeople] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const refresh = useRef(scope.refresh);
  refresh.current = scope.refresh;

  const meanings = useMemo(
    () => new Map<string, CodewordMeaning>(group.codewords.map((codeword) => [codeword.emoji, meaningOf(codeword)])),
    [group.codewords],
  );
  const mine = new Set(scope.reactions.counts.filter((count) => count.mine).map((count) => count.emoji));

  // 打开时重新读这条的回应：名单行的人数，回应条也以它为准。
  useEffect(() => {
    if (!canReact) return;
    let live = true;
    fetchRoster(groupId, target).then((result) => {
      if (!live || !result.ok) return;
      const { groups, closed } = result.data;
      setPeople(new Set(groups.flatMap((entry) => entry.users.map((user) => user.user.id))).size);
      if (!touched.current) {
        const counts: ReactionCount[] = groups.map(({ users: _users, ...count }) => count);
        refresh.current({ closed, counts });
      }
    });
    return () => {
      live = false;
    };
  }, [canReact, groupId, target]);

  // 切到后台再回来，面板已经关上。
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") onClose();
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [onClose]);

  const size = searching || expanded ? "full" : "tall";

  // 从长按卡片换成全部表情面板后，被长按的那条会被面板挡住时把时间线往上推，让它的底边停在面板上方。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 面板变高（搜索时展开）后再推一次。
  useEffect(() => {
    if (view === "actions") return;
    const element = anchor?.current;
    const panel = root.current?.closest(".sheet__panel");
    if (!element || !(panel instanceof HTMLElement)) return;
    const frame = window.requestAnimationFrame(() => {
      const rect = element.getBoundingClientRect();
      const panelTop = window.innerHeight - panel.offsetHeight;
      // 顶边最多推到导航栏下沿再留 8，不和调淡的标题叠在一起。
      const top = (document.querySelector(".navbar")?.getBoundingClientRect().bottom ?? 0) + REVEAL_TOP_MIN;
      const below = rect.bottom + REVEAL_ABOVE_PANEL - panelTop;
      if (below > 0) window.scrollBy(0, Math.min(below, rect.top - top));
      else if (rect.top < top) window.scrollBy(0, rect.top - top);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [anchor, size, view]);

  const react = (emoji: string) => {
    touched.current = true;
    (scope.fx.current?.pick ?? scope.pick)(emoji, meanings.get(emoji) ?? null);
    noteEmojiUsed(emoji);
    if (start === "actions") void noteHint(groupId, "used");
    onClose();
  };

  const choose = (emoji: string) => {
    void setQuickReaction(groupId, emoji);
    setQuery("");
    setSearching(false);
    setView("emoji");
  };

  const search = (value: string) => {
    setQuery(value);
    setSearching(value !== "");
  };

  // 面板里的表情长按蓄力，蓄满松手发超级回应（FEY-C-16 第 3 节）：发出前关面板，在回应条那里播。
  // 面板关掉后松手补发的 click 会落到后面的时间线上（进讨论页、点上回应），先吞掉。
  const fx = scope.fx.current;
  const pressFor =
    canReact && fx
      ? (emoji: string) =>
          fx.press(emoji, meanings.get(emoji) ?? null, () => {
            touched.current = true;
            noteEmojiUsed(emoji);
            if (start === "actions") void noteHint(groupId, "used");
            swallowNextClick();
            onClose();
          })
      : undefined;

  const quick = quickReactionOf(group);

  if (view === "actions") {
    const flat = actions.flat();
    const rows = (list: readonly MessageAction[]) =>
      list.length ? (
        <List>
          {list.map((action) => (
            <Row
              key={action.key}
              title={action.label}
              trailing={<Icon name={action.icon} />}
              tone={action.tone ?? "default"}
              onClick={action.run}
            />
          ))}
        </List>
      ) : null;
    const row = quickEmojis(
      group.codewords.map((codeword) => codeword.emoji),
      usedEmojis(),
    );
    return (
      <>
        <PressVeil onClose={onClose} />
        <PressCard
          label="操作"
          anchor={anchor ?? root}
          onClose={onClose}
          danger={rows(flat.filter((action) => action.tone === "danger"))}
        >
          {canReact ? (
            <EmojiGrid
              variant="quick"
              emojis={row.codeword ? [...row.common, row.codeword] : row.common}
              captions={new Map([...meanings].map(([emoji, meaning]) => [emoji, meaning.meaning]))}
              accented={row.codeword ? new Set([row.codeword]) : undefined}
              selected={mine}
              onPick={react}
              pressFor={pressFor}
              more={{ caption: "全部表情", onClick: () => setView("emoji") }}
            />
          ) : null}
          {rows(flat.filter((action) => action.tone !== "danger"))}
        </PressCard>
      </>
    );
  }

  const label = view === "pick" ? "双击用的表情" : "全部表情";
  return (
    <>
      {anchor ? <PressVeil onClose={onClose} covered /> : null}
      <Sheet
        label={label}
        ui="emoji-panel"
        scrim={anchor ? "clear" : "dim"}
        size={size}
        onClose={onClose}
        onExpand={() => setExpanded(true)}
      >
        <div className="reaction-sheet" ref={root} data-view={view}>
          <EmojiBrowser
            mode={view}
            current={quick}
            selected={view === "pick" ? new Set([quick]) : mine}
            codewords={group.codewords.map((codeword) => ({ emoji: codeword.emoji, meaning: codeword.meaning }))}
            extra={
              new Map(
                group.codewords.map((codeword) => [
                  codeword.emoji,
                  [codeword.meaning, ...(codeword.description ? [codeword.description] : [])],
                ]),
              )
            }
            roster={
              view === "emoji" && scope.reactions.counts.length > 0
                ? {
                    to: pathTo("reactions", { groupId, targetType: target.type, targetId: target.id }),
                    people,
                  }
                : null
            }
            quickRow={
              view === "emoji" && doubleTap && canReact
                ? {
                    current: quick,
                    failure: group.quickFailure
                      ? {
                          previous: group.quickFailure.previous,
                          retry: () => {
                            if (group.quickFailure) void setQuickReaction(groupId, group.quickFailure.emoji);
                          },
                        }
                      : null,
                    onChange: () => setView("pick"),
                  }
                : null
            }
            searching={searching}
            pressFor={view === "emoji" ? pressFor : undefined}
            query={query}
            onQuery={search}
            onSearchFocus={() => setSearching(true)}
            onPick={view === "pick" ? choose : react}
          />
        </div>
      </Sheet>
    </>
  );
}

/**
 * 全部表情面板里“回应”下面一行：今天还剩几次超级回应（以服务器为准，打开面板时重新读）。右边固定留 72×28 的空位（FEY-C-26）。
 * 后端关了次数限制时写“∞”（FEY-C-85）。
 */
function SuperQuotaRow() {
  const quota = useSuperQuota(true);
  const limit = quota?.limit;
  const remaining = quota?.remaining;
  let title: ReactNode = "✦ 超级回应";
  if (quota && (limit === null || remaining === null)) {
    title = (
      <>
        ✦ 超级回应 <span data-ui="super-quota">∞</span>
      </>
    );
  } else if (limit != null && remaining != null && remaining > 0) {
    title = (
      <>
        ✦ 超级回应{" "}
        <span className="quota-dots" data-ui="super-quota" aria-hidden="true">
          {Array.from({ length: limit }, (_, index) => (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: 次数点只按位置区分。
              key={index}
              data-used={index >= remaining || undefined}
              data-next-dot={index === remaining - 1 || undefined}
            />
          ))}
        </span>{" "}
        剩 {remaining} 次
      </>
    );
  } else if (quota) {
    // 一行放不下（右边留着空位），按 FEY-C-16 设计说明第 7 节换成两行。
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

interface EmojiBrowserProps {
  mode: "emoji" | "pick";
  /** 当前双击用的表情（选择模式的标题里显示）。 */
  current: string;
  selected: ReadonlySet<string>;
  codewords: readonly { emoji: string; meaning: string }[];
  /** 额外能搜到的词：暗号的含义和说明。 */
  extra: ReadonlyMap<string, readonly string[]>;
  /** “回应 · N 人 查看回应 ›”一行；这条还没有回应时不显示。 */
  roster: { to: string; people: number | null } | null;
  /** “双击用的表情”一行：点了更改；没改成时原位“⚠ 没改成 原表情 重试”。评论、选择模式里没有。 */
  quickRow: {
    current: string;
    failure: { previous: string; retry: () => void } | null;
    onChange: () => void;
  } | null;
  /** 点了搜索框：名单行和超级回应次数行收起，把位置让给结果和键盘。 */
  searching: boolean;
  /** 表情长按发超级回应（选双击表情时没有）。 */
  pressFor?: ((emoji: string) => PressProps) | undefined;
  query: string;
  onQuery: (query: string) => void;
  onSearchFocus: () => void;
  onPick: (emoji: string) => void;
}

/** 全部表情：搜索、常用、本群暗号、系统表情分类，底部分类栏点了跳到那一节，滚动时跟着高亮（第 3 节）。 */
function EmojiBrowser({
  mode,
  current,
  selected,
  codewords,
  extra,
  roster,
  quickRow,
  searching,
  pressFor,
  query,
  onQuery,
  onSearchFocus,
  onPick,
}: EmojiBrowserProps) {
  const body = useRef<HTMLDivElement>(null);
  const sections = [
    { id: "recent", name: "常用", icon: "🕘" },
    ...(codewords.length ? [{ id: "codewords", name: "本群暗号", icon: codewords[0]?.emoji ?? "" }] : []),
    ...EMOJI_CATEGORIES.map((category) => ({ id: category.id, name: category.name, icon: category.icon })),
  ];
  const [active, setActive] = useState("recent");
  const results = query ? searchEmojis(query, extra) : [];

  const jump = (id: string) => {
    const container = body.current;
    const section = container?.querySelector<HTMLElement>(`[data-section="${id}"]`);
    if (!container || !section) return;
    container.scrollTo?.({ top: section.offsetTop - container.offsetTop });
    setActive(id);
  };

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const container = event.currentTarget;
    let now = sections[0]?.id ?? "recent";
    for (const section of container.querySelectorAll<HTMLElement>("[data-section]")) {
      if (section.offsetTop - container.offsetTop <= container.scrollTop + 1) now = section.dataset.section ?? now;
    }
    setActive(now);
  };

  return (
    <div className="emoji-browser">
      {mode === "pick" ? (
        <p className="emoji-browser__title">
          双击用的表情 <span className="quick-hint__emoji">{current}</span>
        </p>
      ) : searching ? null : (
        <List>
          {roster ? (
            <Row
              title={roster.people === null ? "回应" : `回应 · ${roster.people} 人`}
              trailing="查看回应"
              to={roster.to}
            />
          ) : null}
          <SuperQuotaRow />
          {quickRow ? (
            quickRow.failure ? (
              <Row
                title="双击用的表情"
                detail={<RetryState text={`没改成 ${quickRow.failure.previous}`} onRetry={quickRow.failure.retry} />}
              />
            ) : (
              <Row
                title="双击用的表情"
                trailing={<span className="quick-hint__emoji">{quickRow.current}</span>}
                onClick={quickRow.onChange}
              />
            )
          ) : null}
        </List>
      )}
      <SearchField value={query} placeholder="搜索表情" onChange={onQuery} onFocus={onSearchFocus} />
      <div className="emoji-browser__body" ref={body} onScroll={onScroll}>
        {query ? (
          results.length ? (
            <Section title="搜索结果">
              <EmojiGrid variant="dense" emojis={results} selected={selected} onPick={onPick} pressFor={pressFor} />
            </Section>
          ) : (
            <Empty>没有找到</Empty>
          )
        ) : (
          <>
            <div data-section="recent">
              <Section title="常用">
                <EmojiGrid
                  variant="dense"
                  emojis={recentEmojis(RECENT_EMOJI_COUNT)}
                  selected={selected}
                  onPick={onPick}
                  pressFor={pressFor}
                />
              </Section>
            </div>
            {codewords.length ? (
              <div data-section="codewords">
                <Section title="本群暗号">
                  <EmojiGrid
                    variant="labeled"
                    emojis={codewords.map((codeword) => codeword.emoji)}
                    captions={new Map(codewords.map((codeword) => [codeword.emoji, codeword.meaning]))}
                    selected={selected}
                    onPick={onPick}
                    pressFor={pressFor}
                  />
                </Section>
              </div>
            ) : null}
            {EMOJI_CATEGORIES.map((category) => (
              <div key={category.id} data-section={category.id}>
                <Section title={category.name}>
                  <EmojiGrid
                    variant="dense"
                    emojis={category.emojis}
                    selected={selected}
                    onPick={onPick}
                    pressFor={pressFor}
                  />
                </Section>
              </div>
            ))}
          </>
        )}
      </div>
      {query ? null : (
        <nav className="emoji-tabs" aria-label="表情分类">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              className="emoji-tab"
              aria-label={section.name}
              aria-current={active === section.id ? "true" : undefined}
              onClick={() => jump(section.id)}
            >
              {section.icon}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
