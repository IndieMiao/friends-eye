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
import { type FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useLeaveGuard, useRouter } from "../router/Router.js";
import { useCodewordHint } from "../state/codewordHints.js";
import { foldCounts, useReactions } from "../state/reactions.js";
import { Avatar, Button, Caption, Chip, Empty, ErrorText, Field, RetryState } from "../ui/atoms.js";
import { EmojiGrid } from "../ui/EmojiGrid.js";
import { List, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { Sheet } from "../ui/Sheet.js";
import { MissingPage, UnavailablePage } from "./parts.js";

const NO_GROUP = "没有这个群";

/** 表情面板“常用”一栏，本群暗号另列在前面、这里不重复。完整的表情面板（搜索、分类）由长按菜单卡做（FEY-C-29）。 */
export const COMMON_EMOJIS = ["🔥", "😂", "👍", "❤️", "😭", "👀", "🎉", "🙏", "😮", "👏", "🤔", "🥲"] as const;

/** 点暗号表情后含义字幕停留多久（毫秒）。 */
export const CAPTION_MS = 3000;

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
}: {
  count: ReactionCount;
  onPick: (emoji: string, codeword: CodewordMeaning | null) => void;
}) {
  // 新人前几次看到这个暗号时，表情后面直接带含义。
  const hint = useCodewordHint(count.codeword?.codewordId ?? null);
  return (
    <Chip selected={count.mine} onClick={() => onPick(count.emoji, count.codeword)}>
      {count.emoji} {count.count}
      {hint && count.codeword ? ` · ${count.codeword.meaning}` : null}
    </Chip>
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
 * 点上暗号表情时弹出它的含义字幕。长按表情留给超级回应（FEY-Q-16），这里不绑定。
 */
export function ReactionBar({ groupId, target, summary }: ReactionBarProps) {
  const stable = useMemo(() => ({ type: target.type, id: target.id }), [target.type, target.id]);
  const { reactions, failure, toggle, retry } = useReactions(groupId, stable, summary);
  const fold = useFold(reactions.counts);
  const [panel, setPanel] = useState(false);
  const [caption, setCaption] = useState<{ emoji: string; codeword: CodewordMeaning } | null>(null);

  useEffect(() => {
    if (!caption) return;
    const timer = window.setTimeout(() => setCaption(null), CAPTION_MS);
    return () => window.clearTimeout(timer);
  }, [caption]);

  if (reactions.closed || (reactions.counts.length === 0 && !failure)) return null;

  const pick = (emoji: string, codeword: CodewordMeaning | null) => {
    const current = reactions.counts.find((count) => count.emoji === emoji);
    const meaning = codeword ?? current?.codeword ?? null;
    toggle(emoji, meaning);
    // 点上暗号时弹含义字幕，撤回时不弹。
    setCaption(meaning && !current?.mine ? { emoji, codeword: meaning } : null);
  };

  return (
    <div className="reactions" data-ui="reactions" ref={fold.ref}>
      {fold.shown.map((count) => (
        <ReactionChip key={count.emoji} count={count} onPick={pick} />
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
      {failure ? <RetryState text={failure.text} onRetry={failure.retryable ? retry : undefined} /> : null}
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
        />
      ) : null}
    </div>
  );
}

/** 表情面板：第一行“查看回应”进名单，先列本群暗号和含义，再列常用表情（交互稿 v2 D1）。 */
function EmojiPanel({
  groupId,
  target,
  counts,
  onClose,
  onPick,
}: {
  groupId: string;
  target: ReactionTarget;
  counts: readonly ReactionCount[];
  onClose: () => void;
  onPick: (emoji: string, codeword: CodewordMeaning | null) => void;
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
                  return (
                    <Row
                      key={entry.user.id}
                      leading={<Avatar name={entry.user.nickname} size="s" />}
                      title={self ? `${entry.user.nickname}（我）` : entry.user.nickname}
                      trailing={
                        self ? undefined : (
                          <NavAction
                            icon="more"
                            label={`举报 ${entry.user.nickname} 的回应`}
                            to={pathTo("report", {
                              kind: "reaction",
                              targetId: `${targetType}-${targetId}-${entry.user.id}`,
                            })}
                          />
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
