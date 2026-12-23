import {
  APP_VERSION,
  type AuthorRef,
  type OwnProfileEntry,
  type PhotoFeedItem,
  type ProfileEntry,
} from "@friends-eye/shared";
import { type ReactNode, useEffect, useState } from "react";
import { fetchMe } from "../api/account.js";
import { fetchMyGroups, fetchPhotoFeed } from "../api/chat.js";
import type { ApiFailure, ApiResult } from "../api/client.js";
import { fetchFriends } from "../api/friends.js";
import { fetchHealth, type HealthState } from "../api/health.js";
import {
  fetchMyReports,
  fetchPrivacy,
  privacyFailureText,
  requestPhotoRemoval,
  setBlocked,
  setGroupSetting,
  setRefused,
} from "../api/privacy.js";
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
import { useLatest, useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { setInboxCount } from "../state/inboxCount.js";
import {
  Avatar,
  Badge,
  Button,
  Chip,
  ChipStrip,
  Empty,
  ErrorText,
  FailableAction,
  Segmented,
  Skeleton,
  useToast,
} from "../ui/atoms.js";
import { List, Row, RowAction } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { ConfirmSheet, MenuSheet } from "../ui/Sheet.js";
import { AccountSection, SignInForm } from "./account.js";
import { PhotoPost } from "./chatParts.js";
import { excerpt, shortDate } from "./chatText.js";
import { MessageActionsProvider } from "./messageRow.js";
import { LoadFailed, MissingPage, UnavailablePage } from "./parts.js";
import { PhotoCacheSection } from "./photoCache.js";
import {
  EntryCard,
  ProfileHead,
  ProfileSections,
  ScopeLine,
  sentStatusText,
  UnavailableBody,
  VisitorView,
} from "./profileParts.js";
import { RecoveryCodeStep } from "./recovery.js";
import { REPORT_KIND_LABELS, REPORT_REASON_LABELS, reportPath } from "./reportTarget.js";

const entryPath = (entry: ProfileEntry) => pathTo("entry", { entryId: entry.id });

/** 读接口时的整页状态：读取中显示和内容同形的骨架（条目卡片或列表行），失败按 UnavailablePage 显示。 */
function loadingOr(
  title: string,
  loaded: { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ok" },
  retry: () => void,
  missing: string,
  skeleton: "cards" | "list" = "cards",
): ReactNode | null {
  if (loaded.state === "loading")
    return (
      <Page title={title}>
        <Skeleton variant={skeleton} rows={skeleton === "list" ? 3 : 2} />
      </Page>
    );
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
  const [loadedProfile, reload, refreshProfile] = useLoad(fetchMyProfile, "profile");
  const [loadedFriends, , refreshFriends] = useLoad(fetchFriends, "friends");
  // 重读时先留着上一次读到的，不闪成骨架。
  const profile = useLatest(loadedProfile);
  const friends = useLatest(loadedFriends);
  const refresh = () => Promise.all([refreshProfile(), refreshFriends()]);
  const [filter, setFilter] = useState<string | null>(null);
  const pending = profile.state === "ok" ? profile.data.pendingCount : null;
  useEffect(() => {
    if (pending !== null) setInboxCount(pending);
  }, [pending]);
  const settings = <NavAction icon="settings" label="设置" to={pathTo("settings")} />;
  if (profile.state === "loading")
    return (
      <Page title="关于我" actions={settings}>
        <Skeleton variant="cards" rows={2} />
      </Page>
    );
  if (profile.state === "error") {
    const network = profile.failure.error.error === "network";
    if (!network && profile.failure.status === 401) {
      return (
        <Page title="关于我" actions={settings}>
          <SignInForm />
        </Page>
      );
    }
    return (
      <Page title="关于我" actions={settings}>
        <LoadFailed network={network} retry={reload}>
          没有读到
        </LoadFailed>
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
    <Page title="关于我" actions={settings} onRefresh={refresh}>
      <ProfileHead name={user.nickname} id={user.id} me />
      <ChipStrip>
        <Chip to={pathTo("inbox")}>待收 {pendingCount ? <Badge count={pendingCount} /> : null}</Chip>
        <Chip to={pathTo("friends")}>{friends.state === "ok" ? `好友 ${friends.data.total}` : "好友"}</Chip>
        <Chip to={pathTo("hidden")}>已隐藏 {hiddenCount}</Chip>
        <Chip to={pathTo("preview")}>预览</Chip>
        <Chip to={pathTo("posts")}>我发过的</Chip>
      </ChipStrip>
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
        <Empty icon="inbox">主页上没有内容</Empty>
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
        <Empty icon="inbox">没有待收的内容</Empty>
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
  const [more, setMore] = useState(false);
  const [toast, showToast] = useToast();
  const early = loadingOr("预览", inbox, reload, "没有这条内容");
  if (early || inbox.state !== "ok") return early;
  const entry = inbox.data.entries.find((candidate) => candidate.id === itemId);
  if (!entry) return <MissingPage title="预览">没有这条内容</MissingPage>;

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
    <Page title="预览" actions={<NavAction icon="more" label="更多操作" onClick={() => setMore(true)} />}>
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
      {more ? <InboxMoreSheet entry={entry} onToast={showToast} onClose={() => setMore(false)} /> : null}
      {toast}
    </Page>
  );
}

/**
 * G3 更多操作：不让这个人送到我主页（跨群；这条一起不收，对方看不出来）、不让（或让）这个群的朋友送到我主页、举报这条。
 * 前两项点了就保存，失败在列表下方原位提示，面板不关。
 */
function InboxMoreSheet({
  entry,
  onToast,
  onClose,
}: {
  entry: ProfileEntry;
  onToast: (text: string) => void;
  onClose: () => void;
}) {
  const { navigate, back } = useRouter();
  const [privacy] = useLoad(fetchPrivacy, `privacy/inbox/${entry.id}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const author = entry.author.nickname;
  const groupName = entry.group.name;
  const open =
    privacy.state === "ok"
      ? (privacy.data.groups.find((setting) => setting.group.id === entry.group.id)?.entriesOpen ?? true)
      : true;

  const refuse = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await setRefused(entry.author.id, true);
    setBusy(false);
    // 拒收以后这条也一起不收了，回到待收。
    if (result.ok) back(pathTo("inbox"));
    else setError(privacyFailureText(result, "保存"));
  };
  const toggleGroup = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await setGroupSetting(entry.group.id, { entriesOpen: !open });
    setBusy(false);
    if (!result.ok) {
      setError(privacyFailureText(result, "保存"));
      return;
    }
    onToast(result.data.entriesOpen ? `${groupName} 的朋友可以送到我主页了` : `${groupName} 的朋友不能再送到我主页`);
    onClose();
  };

  return (
    <MenuSheet
      label="更多操作"
      busy={busy}
      error={error}
      onClose={onClose}
      items={[
        { key: "refuse", label: `不让 ${author} 送到我主页`, onClick: () => void refuse() },
        {
          key: "group",
          label: open ? `不让 ${groupName} 的朋友送到我主页` : `让 ${groupName} 的朋友送到我主页`,
          onClick: () => void toggleGroup(),
        },
        {
          key: "report",
          label: "举报这条",
          tone: "danger",
          onClick: () => navigate(reportPath(entry.group.id, { kind: "entry", id: entry.id, owner: null })),
        },
      ]}
    />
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
  const [removing, setRemoving] = useState(false);
  const [toast, showToast] = useToast();
  const early = loadingOr("条目", profile, reload, "没有这个条目");
  if (early || profile.state !== "ok") return early;
  const loaded = profile.data.entries.find((candidate) => candidate.id === entryId);
  const entry = changed?.id === entryId ? changed : loaded;
  if (!entry) return <MissingPage title="条目">没有这个条目</MissingPage>;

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
        {entry.photo ? (
          <Row title="请求移除群里的原图…" tone="danger" disabled={busy !== null} onClick={() => setRemoving(true)} />
        ) : null}
        <Row title="举报" tone="danger" to={reportPath(entry.group.id, { kind: "entry", id: entry.id, owner: null })} />
      </List>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {removing && entry.photo ? (
        <PhotoRemovalSheet
          groupId={entry.group.id}
          photoId={entry.photo.id}
          onRemoved={() => back(pathTo("me"))}
          onReported={() => {
            setRemoving(false);
            showToast("已举报");
          }}
          onClose={() => setRemoving(false)}
        />
      ) : null}
      {toast}
    </Page>
  );
}

/**
 * 照片条目的“请求移除群里的原图…”（交互稿 v2 G4）：只从主页隐藏不会删群里的原图。
 * 确认后才提交；被拍的人请求后原图立即下架（由它送来的这条也一起下架），失败在确认按钮上方原位提示。
 */
function PhotoRemovalSheet({
  groupId,
  photoId,
  onRemoved,
  onReported,
  onClose,
}: {
  groupId: string;
  photoId: string;
  onRemoved: () => void;
  onReported: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await requestPhotoRemoval(groupId, photoId);
    setBusy(false);
    if (!result.ok) setError(privacyFailureText(result, "请求"));
    else if (result.data.status === "removed") onRemoved();
    else onReported();
  };
  return (
    <ConfirmSheet
      title="请求移除群里的原图？"
      confirm="请求移除"
      busyText="正在请求"
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    />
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
        <Empty icon="eye">没有隐藏的条目</Empty>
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
  if (posts.state === "loading")
    return (
      <Page title="我发过的">
        <Skeleton variant="cards" rows={2} />
      </Page>
    );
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

  // 撤回了的照片不再列出（I3）。
  const withdrawn = (target: { id: string }) =>
    setPosts((now) =>
      now.state === "ok" ? { ...now, photos: now.photos.filter((photo) => photo.id !== target.id) } : now,
    );

  return (
    <Page title="我发过的">
      <MessageActionsProvider value={{ withdrawn }}>
        {posts.photos.map((photo) => (
          <PhotoPost key={photo.id} photo={photo} group={photo.group} mine />
        ))}
      </MessageActionsProvider>
      {posts.photos.length === 0 && !posts.next ? <Empty icon="image">没有照片</Empty> : null}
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

type PreviewViewer = "member" | "newcomer";

const PREVIEW_VIEWERS: { value: PreviewViewer; label: string }[] = [
  { value: "member", label: "现在的成员" },
  { value: "newcomer", label: "新成员" },
];

/**
 * H2 可见范围预览：标题即下拉“以 某群 成员看 ▾”，内容就是那个群的访客视图；只在这里提示别的群被隐去几条。
 * 标题下面切换以现在的成员还是刚进群的新成员看：新成员看不看得到入群前的条目，按我在这个群的设置（FEY-C-41）。
 * 整页换成预览底色，和本人视图区分开。切换群和视角只是查看，不保存。
 */
export function PreviewPage() {
  const [me, reloadMe] = useLoad(fetchMyProfile, "preview/me");
  const [groups, reloadGroups] = useLoad(fetchMyGroups, "preview/groups");
  const [picked, setPicked] = useState<string | null>(null);
  const [viewer, setViewer] = useState<PreviewViewer>("member");
  const early =
    loadingOr("可见范围预览", me, reloadMe, "没有读到") ?? loadingOr("可见范围预览", groups, reloadGroups, "没有读到");
  if (early || me.state !== "ok" || groups.state !== "ok") return early;
  const group = groups.data.groups.find((candidate) => candidate.id === picked) ?? groups.data.groups[0];
  if (!group)
    return (
      <Page title="可见范围预览">
        <Empty icon="chats">没有群聊</Empty>
      </Page>
    );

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
  const userId = me.data.user.id;

  return (
    <Page
      title={`以 ${group.name} ${viewer === "newcomer" ? "新成员" : "成员"}看`}
      subtitle="预览"
      titlePicker={picker}
      toolbar={<Segmented label="以哪种成员看" options={PREVIEW_VIEWERS} value={viewer} onChange={setViewer} />}
      tone="preview"
    >
      <ProfileHead name={me.data.user.nickname} id={me.data.user.id} me />
      {viewer === "newcomer" ? (
        <NewcomerPreview key={group.id} groupId={group.id} userId={userId} note={hiddenText} />
      ) : (
        <VisitorView groupId={group.id} userId={userId} pronoun="我" note={hiddenText} />
      )}
    </Page>
  );
}

/** 以刚进群的新成员看：我在这个群放开了入群前的条目就和现在的成员一样，没放开就一条也看不到。设置以服务器为准，每次切过来重读。 */
function NewcomerPreview({ groupId, userId, note }: { groupId: string; userId: string; note: string }) {
  const [privacy, reload] = useLoad(fetchPrivacy, `preview/privacy/${groupId}`);
  if (privacy.state === "loading") return null;
  if (privacy.state === "error") return <UnavailableBody failure={privacy.failure} retry={reload} />;
  const shared = privacy.data.groups.find((setting) => setting.group.id === groupId)?.newMembersSeeEarlier ?? false;
  return <VisitorView groupId={groupId} userId={userId} pronoun="我" earlierHidden={!shared} note={note} />;
}

/** 设置 › 我送出的：作者自己看投稿状态，可以随时撤回（已收下的也从主页下架）。以服务器为准。 */
export function SentPage() {
  const [sent, reload] = useLoad(fetchSentEntries, "sent");
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const early = loadingOr("我送出的", sent, reload, "没有读到", "list");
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
        <Empty icon="send">没有送出的内容</Empty>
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

/**
 * I1 设置：账号（FEY-C-60）、不让谁送到我主页（跨群）、可见范围预览、屏蔽、记录。各群“让本群朋友把话送到我主页”的开关在
 * 各自的群设置里（所有者 FEY-C-24#63：权限按群设，不叫“投稿”）。以服务器为准，每次进来重读。
 * 刚生成的恢复码整页显示，确认保存后回到设置。
 */
export function SettingsPage() {
  const health = useHealth();
  const [privacy] = useLoad(fetchPrivacy, "privacy");
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const count = (list: (data: { refused: AuthorRef[]; blocked: AuthorRef[] }) => AuthorRef[]) =>
    privacy.state === "ok" ? String(list(privacy.data).length) : undefined;
  if (recoveryCode) return <RecoveryCodeStep code={recoveryCode} onDone={() => setRecoveryCode(null)} />;
  return (
    <Page title="设置">
      <AccountSection onRecoveryCode={setRecoveryCode} />
      <Section title="送到我主页">
        <List>
          <Row title="不让 TA 送到我主页" trailing={count((data) => data.refused)} to={pathTo("refused")} />
        </List>
      </Section>
      <Section title="可见范围">
        <List>
          <Row title="可见范围预览" to={pathTo("preview")} />
        </List>
      </Section>
      <Section title="屏蔽">
        <List>
          <Row title="已屏蔽的人" trailing={count((data) => data.blocked)} to={pathTo("blocked")} />
        </List>
      </Section>
      <Section title="记录">
        <List>
          <Row title="我送出的" to={pathTo("sent")} />
          <Row title="我的举报" to={pathTo("myReports")} />
        </List>
      </Section>
      <PhotoCacheSection />
      <Section title="关于">
        <List>
          <Row title="版本" trailing={APP_VERSION} />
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

/**
 * 不收投稿的人、已屏蔽的人：一人一行，行尾“恢复”“取消屏蔽”点了就生效，成功后从列表去掉；
 * 失败在那一行原位提示，可再点。
 */
function PeoplePage({
  title,
  empty,
  pick,
  action,
  undo,
}: {
  title: string;
  empty: string;
  pick: (data: { refused: AuthorRef[]; blocked: AuthorRef[] }) => AuthorRef[];
  action: string;
  undo: (userId: string) => Promise<ApiResult<unknown>>;
}) {
  const [privacy, reload] = useLoad(fetchPrivacy, `privacy/${title}`);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const early = loadingOr(title, privacy, reload, "没有读到", "list");
  if (early || privacy.state !== "ok") return early;
  const people = pick(privacy.data).filter((person) => !gone.has(person.id));

  const run = async (userId: string) => {
    if (busy) return;
    setBusy(userId);
    setError(null);
    const result = await undo(userId);
    setBusy(null);
    if (result.ok) setGone((now) => new Set([...now, userId]));
    else setError({ id: userId, text: privacyFailureText(result, action) });
  };

  return (
    <Page title={title}>
      {people.length ? (
        <List>
          {people.map((person) => (
            <Row
              key={person.id}
              leading={<Avatar name={person.nickname} id={person.id} size="s" />}
              title={person.nickname}
              detail={error?.id === person.id ? <ErrorText>{error.text}</ErrorText> : undefined}
              trailing={
                <RowAction disabled={busy !== null} onClick={() => void run(person.id)}>
                  {action}
                </RowAction>
              }
            />
          ))}
        </List>
      ) : (
        <Empty icon="me">{empty}</Empty>
      )}
    </Page>
  );
}

/** 不收谁的投稿（G3 里拒收，跨群）：恢复以后他又能给我投稿。 */
export function RefusedPage() {
  return (
    <PeoplePage
      title="不让 TA 送到我主页"
      empty="没有不让送到主页的人"
      pick={(data) => data.refused}
      action="恢复"
      undo={(userId) => setRefused(userId, false)}
    />
  );
}

/** 已屏蔽的人（成员主页 ⋯ 里屏蔽）：取消屏蔽后主页和投稿恢复。 */
export function BlockedPage() {
  return (
    <PeoplePage
      title="已屏蔽的人"
      empty="没有屏蔽的人"
      pick={(data) => data.blocked}
      action="取消屏蔽"
      undo={(userId) => setBlocked(userId, false)}
    />
  );
}

/** 我的举报：举报了什么、原因、在哪个群、哪天，处理进度（首版只有“已收到”）。被举报的人看不到。 */
export function MyReportsPage() {
  const [reports, reload] = useLoad(fetchMyReports, "reports");
  const early = loadingOr("我的举报", reports, reload, "没有读到", "list");
  if (early || reports.state !== "ok") return early;
  const list = reports.data.reports;
  return (
    <Page title="我的举报">
      {list.length ? (
        <List>
          {list.map((report) => (
            <Row
              key={report.id}
              title={
                report.excerpt
                  ? `${REPORT_KIND_LABELS[report.targetKind]} “${excerpt(report.excerpt)}”`
                  : REPORT_KIND_LABELS[report.targetKind]
              }
              detail={`${REPORT_REASON_LABELS[report.reason]} · ${report.group.name} · ${shortDate(report.createdAt)}`}
              trailing="已收到"
            />
          ))}
        </List>
      ) : (
        <Empty icon="flag">没有举报</Empty>
      )}
    </Page>
  );
}
