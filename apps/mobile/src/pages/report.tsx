import {
  type PhotoInfo,
  type PhotoSize,
  type ProfileEntry,
  REPORT_NOTE_MAX_LENGTH,
  type ReactionTarget,
  type ReportReason,
  type ReportTargetInput,
} from "@friends-eye/shared";
import { useState } from "react";
import { fetchGroup, fetchMe } from "../api/account.js";
import { fetchDiscussion, findTimelineItem, photoSrc } from "../api/chat.js";
import type { ApiResult } from "../api/client.js";
import { fetchWelcome } from "../api/friends.js";
import { createReport, privacyFailureText, requestPhotoRemoval } from "../api/privacy.js";
import { fetchInbox, fetchMemberProfile, fetchMyProfile } from "../api/profile.js";
import { fetchRoster } from "../api/reactions.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { Button, Chip, FailableAction, Field, PhotoImage, Quote } from "../ui/atoms.js";
import { List, RadioRow } from "../ui/List.js";
import { Section } from "../ui/Section.js";
import { ConfirmSheet } from "../ui/Sheet.js";
import { excerpt } from "./chatText.js";
import { MissingPage, UnavailablePage } from "./parts.js";
import { parseReportSpec, REPORT_REASON_LABELS, type ReportSpec, reportInput } from "./reportTarget.js";

/** 原因的顺序同交互稿 v2 I2；“未经同意拍我”只在举报照片本身时出现。 */
const REASONS: readonly ReportReason[] = ["offensive", "unconsented_photo", "harassment", "other"];

/** “举报什么？”里的一项：同一张照片可以分别报照片、配文、某个回应（交互稿 v2 I2）。 */
interface ReportOption {
  key: string;
  label: string;
  input: ReportTargetInput;
}

const optionKey = (input: ReportTargetInput) =>
  [input.kind, input.id, input.targetType, input.emoji, input.userId].filter(Boolean).join(":");

function option(label: string, input: ReportTargetInput): ReportOption {
  return { key: optionKey(input), label, input };
}

/** 这条内容上别人点的回应，一人一个表情一项：“回应（🥢 · 阿琪）”。自己点的不能报。 */
async function reactionOptions(
  groupId: string,
  target: ReactionTarget,
  meId: string,
): Promise<ApiResult<ReportOption[]>> {
  const roster = await fetchRoster(groupId, target);
  if (!roster.ok) return roster;
  return {
    ok: true,
    data: roster.data.groups.flatMap((group) =>
      group.users
        .filter((entry) => entry.user.id !== meId)
        .map((entry) =>
          option(`回应（${group.emoji} · ${entry.user.nickname}）`, {
            kind: "reaction",
            targetType: target.type,
            id: target.id,
            emoji: group.emoji,
            userId: entry.user.id,
          }),
        ),
    ),
  };
}

/** 举报页最上面认出要举报的那样东西：照片给缩略图，文字给原话，带上是谁的。 */
interface ReportPreview {
  text: string | null;
  by: string;
  photo: { groupId: string; id: string; thumb: PhotoSize } | null;
}

interface ReportData {
  options: ReportOption[];
  preview: ReportPreview | null;
  /** 我是这张照片的被拍的人（照片送到了我的主页或待收）：选“未经同意拍我”时另给“请求移除群里的原图”。 */
  subject: boolean;
}

const photoPreview = (photo: PhotoInfo): ReportPreview => ({
  text: photo.caption,
  by: photo.author.nickname,
  photo: { groupId: photo.groupId, id: photo.id, thumb: photo.thumb },
});

const entryPreview = (entry: ProfileEntry): ReportPreview => ({
  text: entry.text,
  by: entry.author.nickname,
  photo: entry.photo ? { groupId: entry.group.id, id: entry.photo.id, thumb: entry.photo.thumb } : null,
});

/** 回应挂着的那条内容；评论没有单独读的接口（不知道在哪张照片下），不显示。读不到也不挡举报。 */
async function targetPreview(groupId: string, target: ReactionTarget): Promise<ReportPreview | null> {
  if (target.type === "photo") {
    const discussion = await fetchDiscussion(groupId, target.id);
    return discussion.ok ? photoPreview(discussion.data.photo) : null;
  }
  if (target.type !== "message") return null;
  const found = await findTimelineItem(groupId, target.id);
  if (!found.ok || !found.data) return null;
  const item = found.data;
  if (item.kind === "text") return { text: item.text, by: item.author.nickname, photo: null };
  return item.kind === "photo" ? photoPreview(item.photo) : null;
}

/** 照片送到了我的主页（含已隐藏）或待收里：我就是被拍的人（同后端的判断，不收、移除了的看不到）。 */
async function isSubject(photoId: string): Promise<boolean> {
  const [profile, inbox] = await Promise.all([fetchMyProfile(), fetchInbox()]);
  const hit = (entries: readonly ProfileEntry[]) => entries.some((entry) => entry.photo?.id === photoId);
  return (profile.ok && hit(profile.data.entries)) || (inbox.ok && hit(inbox.data.entries));
}

/** 主页上的一条：别人主页上的从他的访客视图找，自己的从自己的主页和待收里找。 */
async function findEntry(groupId: string, id: string, owner: string | null): Promise<ApiResult<ProfileEntry | null>> {
  if (owner) {
    const view = await fetchMemberProfile(groupId, owner);
    return view.ok ? { ok: true, data: view.data.entries.find((entry) => entry.id === id) ?? null } : view;
  }
  const [profile, inbox] = await Promise.all([fetchMyProfile(), fetchInbox()]);
  if (!profile.ok) return profile;
  const own = profile.data.entries.find((entry) => entry.id === id);
  return {
    ok: true,
    data: own ?? (inbox.ok ? inbox.data.entries.find((entry) => entry.id === id) : undefined) ?? null,
  };
}

const only = (options: ReportOption[], preview: ReportPreview | null = null): ApiResult<ReportData> => ({
  ok: true,
  data: { options, preview, subject: false },
});

/** 按预选的对象列出“举报什么？”的几项（第一项或和预选相同的那项先选上），和认出这样东西的预览。 */
async function loadReport(groupId: string, spec: ReportSpec): Promise<ApiResult<ReportData>> {
  const me = await fetchMe();
  if (!me.ok) return me;
  const meId = me.data.id;
  switch (spec.kind) {
    case "photo":
    case "caption": {
      const discussion = await fetchDiscussion(groupId, spec.id);
      if (!discussion.ok) return discussion;
      const { photo } = discussion.data;
      const [reactions, subject] = await Promise.all([
        reactionOptions(groupId, { type: "photo", id: photo.id }, meId),
        isSubject(photo.id),
      ]);
      if (!reactions.ok) return reactions;
      const options = [
        option("这张照片", { kind: "photo", id: photo.id }),
        ...(photo.caption ? [option(`配文 “${excerpt(photo.caption)}”`, { kind: "caption", id: photo.id })] : []),
        ...reactions.data,
      ];
      return { ok: true, data: { options, preview: photoPreview(photo), subject } };
    }
    case "message":
    case "comment": {
      const target: ReactionTarget = { type: spec.kind, id: spec.id };
      const [reactions, preview] = await Promise.all([
        reactionOptions(groupId, target, meId),
        targetPreview(groupId, target),
      ]);
      if (!reactions.ok) return reactions;
      const label = spec.kind === "message" ? "这条消息" : "这条评论";
      return only([option(label, reportInput(spec)), ...reactions.data], preview);
    }
    case "reaction": {
      const target: ReactionTarget = { type: spec.targetType, id: spec.id };
      const [reactions, preview] = await Promise.all([
        reactionOptions(groupId, target, meId),
        targetPreview(groupId, target),
      ]);
      return reactions.ok ? only(reactions.data, preview) : reactions;
    }
    case "entry": {
      const found = await findEntry(groupId, spec.id, spec.owner);
      if (!found.ok) return found;
      const entry = found.data;
      return only(
        [
          option("这条", { kind: "entry", id: spec.id }),
          ...(entry?.tag ? [option(`标签 “${entry.tag}”`, { kind: "tag", id: spec.id })] : []),
        ],
        entry ? entryPreview(entry) : null,
      );
    }
    case "member": {
      const group = await fetchGroup(groupId);
      if (!group.ok) return group;
      const member = group.data.members.find((candidate) => candidate.id === spec.id && candidate.id !== meId);
      return only(member ? [option(member.nickname, reportInput(spec))] : []);
    }
    case "impression": {
      const welcome = await fetchWelcome(groupId);
      const said = welcome.ok ? welcome.data : null;
      const preview =
        said?.impression && said.inviterNickname
          ? { text: said.impression, by: said.inviterNickname, photo: null }
          : null;
      return only([option("首条印象", reportInput(spec))], preview);
    }
    case "group":
      return only([option("这个群", reportInput(spec))]);
  }
}

/**
 * I2 举报：对象已按入口预选（长按消息和照片、名单 ⋯、主页每条 ⋯、成员主页 ⋯、群设置），
 * 同一样东西还能改选配文、标签、某个回应；选原因、可写补充说明，提交后进 设置 › 我的举报。
 * 最上面认出举报的是什么（照片缩略图、原话和是谁的）。被拍的人举报照片选“未经同意拍我”时另给“请求移除群里的原图”，
 * 请求后照片立即下架。
 * 填了一半离开不保留。
 */
export function ReportPage() {
  const groupId = useParam("groupId") ?? "";
  const { location } = useRouter();
  const spec = parseReportSpec(location.search);
  const specKey = location.search;
  const [group, reloadGroup] = useLoad(() => fetchGroup(groupId), groupId);
  const [report, reloadReport] = useLoad(
    () => (spec ? loadReport(groupId, spec) : Promise.resolve(only([]))),
    `report/${groupId}/${specKey}`,
  );
  if (group.state === "error")
    return <UnavailablePage title="举报" failure={group.failure} retry={reloadGroup} missing="没有这个群" />;
  if (report.state === "error")
    return <UnavailablePage title="举报" failure={report.failure} retry={reloadReport} missing="没有这条内容" />;
  if (group.state === "loading" || report.state === "loading") return <Page title="举报">{null}</Page>;
  const { options, preview, subject } = report.data;
  if (!spec || options.length === 0)
    return (
      <MissingPage title="举报" subtitle={group.data.name}>
        没有这条内容
      </MissingPage>
    );
  const preset = optionKey(reportInput(spec));
  const first = options.find((candidate) => candidate.key === preset) ?? options[0];
  return (
    <ReportForm
      groupId={groupId}
      groupName={group.data.name}
      options={options}
      preview={preview}
      subject={subject}
      initial={first?.key ?? ""}
    />
  );
}

function ReportForm({
  groupId,
  groupName,
  options,
  preview,
  subject,
  initial,
}: {
  groupId: string;
  groupName: string;
  options: readonly ReportOption[];
  preview: ReportPreview | null;
  subject: boolean;
  initial: string;
}) {
  const { navigate } = useRouter();
  const [picked, setPicked] = useState(initial);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"report" | "removal" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removalError, setRemovalError] = useState<string | null>(null);
  const target = options.find((candidate) => candidate.key === picked) ?? options[0];
  if (!target) return null;
  const photo = target.input.kind === "photo";
  const reasons = REASONS.filter((item) => photo || item !== "unconsented_photo");
  const chosen = reason && reasons.includes(reason) ? reason : null;

  const submit = async () => {
    if (!chosen || busy) return;
    setBusy("report");
    setError(null);
    const text = note.trim();
    const result = await createReport(groupId, {
      target: target.input,
      reason: chosen,
      ...(text ? { note: text } : {}),
    });
    setBusy(null);
    if (result.ok) navigate(pathTo("myReports"), { replace: true });
    else setError(privacyFailureText(result, "提交"));
  };

  const requestRemoval = async () => {
    if (!target.input.id || busy) return;
    setBusy("removal");
    setRemovalError(null);
    const result = await requestPhotoRemoval(groupId, target.input.id);
    setBusy(null);
    if (!result.ok) {
      setRemovalError(privacyFailureText(result, "请求"));
      return;
    }
    // 被拍的人：照片已下架，回群里看到占位；别人：记成了一条举报。
    if (result.data.status === "removed") navigate(pathTo("group", { groupId }), { replace: true });
    else navigate(pathTo("myReports"), { replace: true });
  };

  return (
    <Page title="举报" subtitle={groupName}>
      {preview ? (
        <Quote
          by={preview.by}
          image={
            preview.photo ? (
              <PhotoImage
                src={photoSrc(preview.photo.groupId, preview.photo.id, "thumb")}
                width={preview.photo.thumb.width}
                height={preview.photo.thumb.height}
                alt={`${preview.by} 的照片`}
              />
            ) : undefined
          }
        >
          {preview.text ? `“${preview.text}”` : null}
        </Quote>
      ) : null}
      <Section title="举报什么？">
        <List>
          {options.map((candidate) => (
            <RadioRow
              key={candidate.key}
              name="report-target"
              title={candidate.label}
              checked={candidate.key === target.key}
              onChange={() => setPicked(candidate.key)}
            />
          ))}
        </List>
      </Section>
      <Section title="原因">
        <div className="chips">
          {reasons.map((item) => (
            <Chip key={item} selected={chosen === item} onClick={() => setReason(item)}>
              {REPORT_REASON_LABELS[item]}
            </Chip>
          ))}
        </div>
      </Section>
      <Field label="补充说明（选填）" multiline value={note} onChange={setNote} maxLength={REPORT_NOTE_MAX_LENGTH} />
      <div className="actions">
        <FailableAction error={error}>
          <Button disabled={!chosen || busy !== null} onClick={() => void submit()}>
            {busy === "report" ? "正在提交" : "提交"}
          </Button>
        </FailableAction>
        {photo && subject && chosen === "unconsented_photo" ? (
          <Button
            variant="secondary"
            disabled={busy !== null}
            onClick={() => {
              setRemovalError(null);
              setConfirming(true);
            }}
          >
            请求移除群里的原图
          </Button>
        ) : null}
      </div>
      {confirming ? (
        <ConfirmSheet
          title="请求移除群里的原图？"
          confirm="请求移除"
          busyText="正在请求"
          busy={busy === "removal"}
          error={removalError}
          onConfirm={() => void requestRemoval()}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </Page>
  );
}
