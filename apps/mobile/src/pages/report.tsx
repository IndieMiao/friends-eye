import {
  REPORT_NOTE_MAX_LENGTH,
  type ReactionTarget,
  type ReportReason,
  type ReportTargetInput,
} from "@friends-eye/shared";
import { useState } from "react";
import { fetchGroup, fetchMe } from "../api/account.js";
import { fetchDiscussion } from "../api/chat.js";
import type { ApiResult } from "../api/client.js";
import { createReport, privacyFailureText, requestPhotoRemoval } from "../api/privacy.js";
import { fetchRoster } from "../api/reactions.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { Button, Chip, FailableAction, Field } from "../ui/atoms.js";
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

/** 按预选的对象列出“举报什么？”的几项，第一项或和预选相同的那项先选上。 */
async function loadOptions(groupId: string, spec: ReportSpec): Promise<ApiResult<ReportOption[]>> {
  const me = await fetchMe();
  if (!me.ok) return me;
  const meId = me.data.id;
  switch (spec.kind) {
    case "photo":
    case "caption": {
      const discussion = await fetchDiscussion(groupId, spec.id);
      if (!discussion.ok) return discussion;
      const { photo } = discussion.data;
      const reactions = await reactionOptions(groupId, { type: "photo", id: photo.id }, meId);
      if (!reactions.ok) return reactions;
      return {
        ok: true,
        data: [
          option("这张照片", { kind: "photo", id: photo.id }),
          ...(photo.caption ? [option(`配文 “${excerpt(photo.caption)}”`, { kind: "caption", id: photo.id })] : []),
          ...reactions.data,
        ],
      };
    }
    case "message":
    case "comment": {
      const reactions = await reactionOptions(groupId, { type: spec.kind, id: spec.id }, meId);
      if (!reactions.ok) return reactions;
      const label = spec.kind === "message" ? "这条消息" : "这条评论";
      return { ok: true, data: [option(label, reportInput(spec)), ...reactions.data] };
    }
    case "reaction":
      return reactionOptions(groupId, { type: spec.targetType, id: spec.id }, meId);
    case "entry":
      return {
        ok: true,
        data: [
          option("这条", { kind: "entry", id: spec.id }),
          ...(spec.tag ? [option(`标签 “${spec.tag}”`, { kind: "tag", id: spec.id })] : []),
        ],
      };
    case "member": {
      const group = await fetchGroup(groupId);
      if (!group.ok) return group;
      const member = group.data.members.find((candidate) => candidate.id === spec.id && candidate.id !== meId);
      return { ok: true, data: member ? [option(member.nickname, reportInput(spec))] : [] };
    }
    case "impression":
      return { ok: true, data: [option("首条印象", reportInput(spec))] };
    case "group":
      return { ok: true, data: [option("这个群", reportInput(spec))] };
  }
}

/**
 * I2 举报：对象已按入口预选（长按消息和照片、名单 ⋯、主页每条 ⋯、成员主页 ⋯、群设置），
 * 同一样东西还能改选配文、标签、某个回应；选原因、可写补充说明，提交后进 设置 › 我的举报。
 * 举报照片选“未经同意拍我”时另给“请求移除群里的原图”：被拍的人请求后照片立即下架，别人请求记成举报。
 * 填了一半离开不保留。
 */
export function ReportPage() {
  const groupId = useParam("groupId") ?? "";
  const { location } = useRouter();
  const spec = parseReportSpec(location.search);
  const specKey = location.search;
  const [group, reloadGroup] = useLoad(() => fetchGroup(groupId), groupId);
  const [options, reloadOptions] = useLoad(
    () => (spec ? loadOptions(groupId, spec) : Promise.resolve({ ok: true as const, data: [] })),
    `report/${groupId}/${specKey}`,
  );
  if (group.state === "error")
    return <UnavailablePage title="举报" failure={group.failure} retry={reloadGroup} missing="没有这个群" />;
  if (options.state === "error")
    return <UnavailablePage title="举报" failure={options.failure} retry={reloadOptions} missing="没有这条内容" />;
  if (group.state === "loading" || options.state === "loading") return <Page title="举报">{null}</Page>;
  if (!spec || options.data.length === 0)
    return (
      <MissingPage title="举报" subtitle={group.data.name}>
        没有这条内容
      </MissingPage>
    );
  const preset = optionKey(reportInput(spec));
  const first = options.data.find((candidate) => candidate.key === preset) ?? options.data[0];
  return <ReportForm groupId={groupId} groupName={group.data.name} options={options.data} initial={first?.key ?? ""} />;
}

function ReportForm({
  groupId,
  groupName,
  options,
  initial,
}: {
  groupId: string;
  groupName: string;
  options: readonly ReportOption[];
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
        {photo && chosen === "unconsented_photo" ? (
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
