import type { OwnProfileEntry, PhotoFeedItem, ProfileEntry } from "@friends-eye/shared";
import { type ReactNode, useEffect, useState } from "react";
import { fetchMe } from "../api/account.js";
import { fetchMyGroups, fetchPhotoFeed } from "../api/chat.js";
import type { ApiFailure } from "../api/client.js";
import { fetchFriends } from "../api/friends.js";
import { fetchHealth, type HealthState } from "../api/health.js";
import {
  acceptEntry,
  alreadyDecided,
  declineEntry,
  entryFailureText,
  fetchInbox,
  fetchMyProfile,
  fetchSentEntries,
  hideEntry,
  removeEntry,
  unhideEntry,
  withdrawSentEntry,
} from "../api/profile.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { GROUPS } from "../placeholder/data.js";
import { useRouter } from "../router/Router.js";
import { setInboxCount } from "../state/inboxCount.js";
import { Badge, Button, Chip, Empty, ErrorText, FailableAction } from "../ui/atoms.js";
import { List, Row, RowAction } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { PhotoPost } from "./chatParts.js";
import { excerpt } from "./chatText.js";
import { UnavailablePage } from "./parts.js";
import { EntryCard, ProfileHead, ProfileSections, ScopeLine, sentStatusText, VisitorView } from "./profileParts.js";

const entryPath = (entry: ProfileEntry) => pathTo("entry", { entryId: entry.id });

/** 读接口时的整页状态：读取中只显示标题，失败按 UnavailablePage 显示。 */
function loadingOr(
  title: string,
  loaded: { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ok" },
  retry: () => void,
  missing: string,
): ReactNode | null {
  if (loaded.state === "loading") return <Page title={title}>{null}</Page>;
  if (loaded.state === "error")
    return <UnavailablePage title={title} failure={loaded.failure} retry={retry} missing={missing} />;
  return null;
}

/** 按群分组时的群：按条目里出现的先后（条目从新到旧）。 */
function groupsOf(entries: readonly ProfileEntry[]): { id: string; name: string }[] {
  const seen = new Map<string, string>();
  for (const entry of entries) if (!seen.has(entry.group.id)) seen.set(entry.group.id, entry.group.name);
  return [...seen].map(([id, name]) => ({ id, name }));
}

/**
 * H1 本人私人视图：访客视图的超集（各群已收下的条目），另有待收、好友（FEY-C-30 F1，去重后的人数）、已隐藏、预览、我发过的、设置。
 * 没有自己编辑简介、标签的入口。
 */
export function MePage() {
  const [profile, reload] = useLoad(fetchMyProfile, "me");
  const [friends] = useLoad(fetchFriends, "friends");
  const [filter, setFilter] = useState<string | null>(null);
  const pending = profile.state === "ok" ? profile.data.pendingCount : null;
  useEffect(() => {
    if (pending !== null) setInboxCount(pending);
  }, [pending]);
  const settings = <NavAction icon="settings" label="设置" to={pathTo("settings")} />;
  if (profile.state === "loading")
    return (
      <Page title="关于我" actions={settings}>
        {null}
      </Page>
    );
  if (profile.state === "error") {
    const network = profile.failure.error.error === "network";
    return (
      <Page title="关于我" actions={settings}>
        <Empty>{network ? "网络连不上" : profile.failure.status === 401 ? "没有登录" : "没有读到"}</Empty>
        {network ? (
          <div className="actions">
            <Button variant="secondary" onClick={reload}>
              重试
            </Button>
          </div>
        ) : null}
      </Page>
    );
  }
  const { user, pendingCount, entries } = profile.data;
  const shown = entries.filter((entry) => !entry.hidden);
  const hiddenCount = entries.length - shown.length;
  const groups = groupsOf(shown);
  const current = filter && groups.some((group) => group.id === filter) ? filter : null;
  const visible = current ? shown.filter((entry) => entry.group.id === current) : shown;
  return (
    <Page title="关于我" actions={settings}>
      <ProfileHead name={user.nickname} />
      <div className="chips chips--center">
        <Chip to={pathTo("inbox")}>待收 {pendingCount ? <Badge count={pendingCount} /> : null}</Chip>
        <Chip to={pathTo("friends")}>{friends.state === "ok" ? `好友 ${friends.data.total}` : "好友"}</Chip>
        <Chip to={pathTo("hidden")}>已隐藏 {hiddenCount}</Chip>
        <Chip to={pathTo("preview")}>预览</Chip>
        <Chip to={pathTo("posts")}>我发过的</Chip>
      </div>
      {groups.length > 1 ? (
        <div className="chips">
          <Chip selected={current === null} onClick={() => setFilter(null)}>
            全部
          </Chip>
          {groups.map((group) => (
            <Chip key={group.id} selected={current === group.id} onClick={() => setFilter(group.id)}>
              {group.name}
            </Chip>
          ))}
        </div>
      ) : null}
      {visible.length ? (
        <ProfileSections entries={visible} pronoun="我" linkTo={entryPath} />
      ) : (
        <Empty>主页上没有内容</Empty>
      )}
    </Page>
  );
}

/** G1 待收：朋友送来、还没决定的条目，只有本人看得到；点进去预览。 */
export function InboxPage() {
  const [inbox, reload] = useLoad(fetchInbox, "inbox");
  const loadedCount = inbox.state === "ok" ? inbox.data.entries.length : null;
  useEffect(() => {
    if (loadedCount !== null) setInboxCount(loadedCount);
  }, [loadedCount]);
  const early = loadingOr("待收", inbox, reload, "没有读到");
  if (early || inbox.state !== "ok") return early;
  const { entries } = inbox.data;
  return (
    <Page title="待收" subtitle={entries.length ? `${entries.length} 条` : undefined}>
      {entries.length ? (
        entries.map((entry) => (
          <EntryCard key={entry.id} entry={entry} withTime to={pathTo("inboxItem", { itemId: entry.id })} />
        ))
      ) : (
        <Empty>没有待收的内容</Empty>
      )}
    </Page>
  );
}

type Decision = "accept" | "decline";

/**
 * G2 预览署名、文案、可见范围，收下或不收；点了就提交。
 * 失败提示紧挨在出错的那个按钮上方（交互稿 v2 S2），可重试；重试时上一次其实已经办成的，按办成处理，不会多出一条。
 */
export function InboxItemPage() {
  const itemId = useParam("itemId") ?? "";
  const [inbox, reload] = useLoad(fetchInbox, `inbox/${itemId}`);
  const { navigate, back } = useRouter();
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState<{ action: Decision; text: string } | null>(null);
  const early = loadingOr("预览", inbox, reload, "没有这条内容");
  if (early || inbox.state !== "ok") return early;
  const entry = inbox.data.entries.find((candidate) => candidate.id === itemId);
  if (!entry) return <UnavailablePageMissing title="预览">没有这条内容</UnavailablePageMissing>;

  const decide = async (action: Decision) => {
    if (busy) return;
    setBusy(action);
    setError(null);
    const result = action === "accept" ? await acceptEntry(entry.id) : await declineEntry(entry.id);
    const done = result.ok || (result.status === 400 && (await alreadyDecided(entry.id, action)));
    setBusy(null);
    if (!done) {
      if (!result.ok) setError({ action, text: entryFailureText(result, action === "accept" ? "收下" : "处理") });
      return;
    }
    if (action === "accept") navigate(pathTo("me"), { replace: true });
    else back(pathTo("inbox"));
  };
  const failure = (action: Decision) => (error?.action === action ? error.text : null);

  return (
    <Page
      title="预览"
      actions={<NavAction icon="more" label="举报" to={pathTo("report", { kind: "entry", targetId: entry.id })} />}
    >
      <Section title="在你主页上会是这样">
        <EntryCard entry={entry} withSource />
      </Section>
      <ScopeLine groupId={entry.group.id} />
      <div className="actions">
        <FailableAction error={failure("accept")}>
          <Button disabled={busy !== null} onClick={() => void decide("accept")}>
            {busy === "accept" ? "正在收下" : "收下"}
          </Button>
        </FailableAction>
        <FailableAction error={failure("decline")}>
          <Button variant="secondary" disabled={busy !== null} onClick={() => void decide("decline")}>
            不收
          </Button>
        </FailableAction>
      </div>
    </Page>
  );
}

function UnavailablePageMissing({ title, children }: { title: string; children: string }) {
  return (
    <Page title={title}>
      <Empty>{children}</Empty>
    </Page>
  );
}

type EntryAction = "hide" | "unhide" | "remove";
const ACTION_TEXT: Record<EntryAction, string> = { hide: "隐藏", unhide: "恢复", remove: "移除" };

/** G4 已收下的条目：从主页隐藏（只有自己看得到，可恢复）或移除；点了立即生效，不通知作者，不能改写原话。 */
export function EntryPage() {
  const entryId = useParam("entryId") ?? "";
  const [profile, reload] = useLoad(fetchMyProfile, `entry/${entryId}`);
  const { back } = useRouter();
  const [busy, setBusy] = useState<EntryAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<OwnProfileEntry | null>(null);
  const early = loadingOr("条目", profile, reload, "没有这个条目");
  if (early || profile.state !== "ok") return early;
  const loaded = profile.data.entries.find((candidate) => candidate.id === entryId);
  const entry = changed?.id === entryId ? changed : loaded;
  if (!entry) return <UnavailablePageMissing title="条目">没有这个条目</UnavailablePageMissing>;

  const run = async (action: EntryAction) => {
    if (busy) return;
    setBusy(action);
    setError(null);
    const result =
      action === "hide"
        ? await hideEntry(entry.id)
        : action === "unhide"
          ? await unhideEntry(entry.id)
          : await removeEntry(entry.id);
    setBusy(null);
    if (!result.ok) {
      setError(entryFailureText(result, ACTION_TEXT[action]));
      return;
    }
    if (action === "remove") back(pathTo("me"));
    else setChanged(result.data as OwnProfileEntry);
  };

  return (
    <Page title={entry.hidden ? "已隐藏的条目" : "条目"}>
      <EntryCard entry={entry} />
      <List>
        {entry.hidden ? (
          <Row title="恢复到主页" disabled={busy !== null} onClick={() => void run("unhide")} />
        ) : (
          <Row title="从主页隐藏" disabled={busy !== null} onClick={() => void run("hide")} />
        )}
        <Row title="移除" tone="danger" disabled={busy !== null} onClick={() => void run("remove")} />
        <Row title="举报" to={pathTo("report", { kind: "entry", targetId: entry.id })} />
      </List>
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Page>
  );
}

/** 已从主页隐藏的条目，只有本人看得到；点进去可以恢复。 */
export function HiddenPage() {
  const [profile, reload] = useLoad(fetchMyProfile, "hidden");
  const early = loadingOr("已隐藏", profile, reload, "没有读到");
  if (early || profile.state !== "ok") return early;
  const hidden = profile.data.entries.filter((entry) => entry.hidden);
  return (
    <Page title="已隐藏">
      {hidden.length ? (
        hidden.map((entry) => <EntryCard key={entry.id} entry={entry} to={entryPath(entry)} />)
      ) : (
        <Empty>没有隐藏的条目</Empty>
      )}
    </Page>
  );
}

type PostsState =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ok"; photos: PhotoFeedItem[]; next: string | null; loadingMore: boolean; moreError: boolean };

/** 我发过的照片（私人记录）：从照片流里挑自己发的，按页往前翻。 */
export function PostsPage() {
  const [me] = useLoad(fetchMe, "me");
  const [posts, setPosts] = useState<PostsState>({ state: "loading" });
  const [round, setRound] = useState(0);
  const meId = me.state === "ok" ? me.data.id : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: round 用来手动重读。
  useEffect(() => {
    if (!meId) return;
    let live = true;
    setPosts({ state: "loading" });
    fetchPhotoFeed().then((result) => {
      if (!live) return;
      setPosts(
        result.ok
          ? {
              state: "ok",
              photos: result.data.photos.filter((photo) => photo.author.id === meId),
              next: result.data.hasMore ? (result.data.photos.at(-1)?.id ?? null) : null,
              loadingMore: false,
              moreError: false,
            }
          : { state: "error", failure: result },
      );
    });
    return () => {
      live = false;
    };
  }, [meId, round]);

  if (me.state === "error")
    return (
      <UnavailablePage title="我发过的" failure={me.failure} retry={() => setRound((r) => r + 1)} missing="没有读到" />
    );
  if (posts.state === "loading") return <Page title="我发过的">{null}</Page>;
  if (posts.state === "error")
    return (
      <UnavailablePage
        title="我发过的"
        failure={posts.failure}
        retry={() => setRound((r) => r + 1)}
        missing="没有读到"
      />
    );

  const loadMore = async () => {
    if (posts.loadingMore || !posts.next || !meId) return;
    setPosts({ ...posts, loadingMore: true, moreError: false });
    const result = await fetchPhotoFeed({ before: posts.next });
    setPosts((now) => {
      if (now.state !== "ok") return now;
      if (!result.ok) return { ...now, loadingMore: false, moreError: true };
      const known = new Set(now.photos.map((photo) => photo.id));
      const mine = result.data.photos.filter((photo) => photo.author.id === meId && !known.has(photo.id));
      return {
        ...now,
        photos: [...now.photos, ...mine],
        next: result.data.hasMore ? (result.data.photos.at(-1)?.id ?? null) : null,
        loadingMore: false,
      };
    });
  };

  return (
    <Page title="我发过的">
      {posts.photos.map((photo) => (
        <PhotoPost key={photo.id} photo={photo} group={photo.group} mine />
      ))}
      {posts.photos.length === 0 && !posts.next ? <Empty>没有照片</Empty> : null}
      {posts.next ? (
        <div className="actions">
          <Button variant="secondary" disabled={posts.loadingMore} onClick={() => void loadMore()}>
            {posts.moreError ? "没读到，重试" : "更早的照片"}
          </Button>
        </div>
      ) : null}
    </Page>
  );
}

/**
 * H2 可见范围预览：标题即下拉“以 某群 成员看 ▾”，内容就是那个群的访客视图；只在这里提示别的群被隐去几条。
 * 整页换成预览底色，和本人视图区分开。切换群只是查看，不保存。
 */
export function PreviewPage() {
  const [me, reloadMe] = useLoad(fetchMyProfile, "preview/me");
  const [groups, reloadGroups] = useLoad(fetchMyGroups, "preview/groups");
  const [picked, setPicked] = useState<string | null>(null);
  const early =
    loadingOr("可见范围预览", me, reloadMe, "没有读到") ?? loadingOr("可见范围预览", groups, reloadGroups, "没有读到");
  if (early || me.state !== "ok" || groups.state !== "ok") return early;
  const group = groups.data.groups.find((candidate) => candidate.id === picked) ?? groups.data.groups[0];
  if (!group) return <UnavailablePageMissing title="可见范围预览">没有群聊</UnavailablePageMissing>;

  // 别的群里收下的条目在这个群看不到：按群数出来，只在预览里提示。
  const elsewhere = new Map<string, { name: string; count: number }>();
  for (const entry of me.data.entries) {
    if (entry.hidden || entry.group.id === group.id) continue;
    const row = elsewhere.get(entry.group.id) ?? { name: entry.group.name, count: 0 };
    row.count += 1;
    elsewhere.set(entry.group.id, row);
  }
  const hiddenText = [...elsewhere.values()].map((row) => `${row.name} 的 ${row.count} 条不显示`).join(" · ");

  const picker =
    groups.data.groups.length > 1
      ? {
          label: "以哪个群的成员看",
          value: group.id,
          options: groups.data.groups.map((candidate) => ({ value: candidate.id, label: candidate.name })),
          onChange: setPicked,
        }
      : undefined;

  return (
    <Page title={`以 ${group.name} 成员看`} subtitle="预览" titlePicker={picker} tone="preview">
      <ProfileHead name={me.data.user.nickname} />
      <VisitorView groupId={group.id} userId={me.data.user.id} pronoun="我" />
      {hiddenText ? <p className="muted">{hiddenText}</p> : null}
    </Page>
  );
}

/** 设置 › 我送出的：作者自己看投稿状态，可以随时撤回（已收下的也从主页下架）。以服务器为准。 */
export function SentPage() {
  const [sent, reload] = useLoad(fetchSentEntries, "sent");
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const early = loadingOr("我送出的", sent, reload, "没有读到");
  if (early || sent.state !== "ok") return early;
  const entries = sent.data.entries.filter((entry) => !gone.has(entry.id));

  const withdraw = async (entryId: string) => {
    if (busy) return;
    setBusy(entryId);
    setError(null);
    const result = await withdrawSentEntry(entryId);
    setBusy(null);
    if (result.ok) setGone((now) => new Set([...now, entryId]));
    else setError({ id: entryId, text: entryFailureText(result, "撤回") });
  };

  return (
    <Page title="我送出的">
      {entries.length ? (
        <List>
          {entries.map((entry) => (
            <Row
              key={entry.id}
              title={`给 ${entry.recipient.nickname} · ${entry.tag ?? excerpt(entry.text ?? "照片")}`}
              detail={
                error?.id === entry.id ? (
                  <ErrorText>{error.text}</ErrorText>
                ) : (
                  `${sentStatusText(entry.recipient.nickname, entry.status)} · ${entry.group.name}`
                )
              }
              trailing={
                <RowAction tone="danger" disabled={busy !== null} onClick={() => void withdraw(entry.id)}>
                  撤回
                </RowAction>
              }
            />
          ))}
        </List>
      ) : (
        <Empty>没有送出的内容</Empty>
      )}
    </Page>
  );
}

const HEALTH_LABELS: Record<HealthState, string> = {
  checking: "正在连接",
  ok: "正常",
  down: "连不上",
};

function useHealth(): HealthState {
  const [health, setHealth] = useState<HealthState>("checking");
  useEffect(() => {
    let active = true;
    void fetchHealth().then((state) => {
      if (active) setHealth(state);
    });
    return () => {
      active = false;
    };
  }, []);
  return health;
}

/** I1 设置：投稿权限、可见范围、屏蔽、记录。 */
export function SettingsPage() {
  const health = useHealth();
  return (
    <Page title="设置">
      <Section title="投稿权限">
        <List>
          {GROUPS.map((group) => (
            <Row key={group.id} title={group.name} trailing="开" />
          ))}
          <Row title="不收投稿的人" trailing="0" to={pathTo("refused")} />
        </List>
      </Section>
      <Section title="可见范围">
        <List>
          <Row title="新成员能看到入群前的条目" trailing="关" />
          <Row title="可见范围预览" to={pathTo("preview")} />
        </List>
      </Section>
      <Section title="屏蔽">
        <List>
          <Row title="已屏蔽的人" trailing="0" to={pathTo("blocked")} />
        </List>
      </Section>
      <Section title="记录">
        <List>
          <Row title="我送出的" to={pathTo("sent")} />
          <Row title="我的举报" to={pathTo("myReports")} />
        </List>
      </Section>
      <Section title="关于">
        <List>
          <Row
            title="服务器"
            trailing={
              <span className="status" role="status" data-state={health}>
                {HEALTH_LABELS[health]}
              </span>
            }
          />
          {/* Noto 动态表情的许可（CC BY 4.0）要求署名（FEY-C-38）。 */}
          <Row title="动态表情" detail="Animated Noto Emoji © Google · CC BY 4.0" />
        </List>
      </Section>
    </Page>
  );
}

/** 不收谁的投稿：在 G3 里拒收某人后出现在这里。 */
export function RefusedPage() {
  return (
    <Page title="不收投稿的人">
      <Empty>没有不收投稿的人</Empty>
    </Page>
  );
}

export function BlockedPage() {
  return (
    <Page title="已屏蔽的人">
      <Empty>没有屏蔽的人</Empty>
    </Page>
  );
}

export function MyReportsPage() {
  return (
    <Page title="我的举报">
      <Empty>没有举报</Empty>
    </Page>
  );
}
