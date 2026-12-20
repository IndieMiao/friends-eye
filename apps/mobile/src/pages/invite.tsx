import {
  INVITE_CODE_LENGTH,
  type InviteAcceptResponse,
  type InvitePreviewResponse,
  NICKNAME_MAX_LENGTH,
} from "@friends-eye/shared";
import { type FormEvent, useState } from "react";
import { acceptFailureText, acceptInvite, fetchGroup, fetchMe, previewInvite } from "../api/account.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { Button, Empty, ErrorText, Field, Quote } from "../ui/atoms.js";
import { NavAction } from "../ui/NavBar.js";
import { InviteHead } from "./parts.js";
import { RecoveryCodeStep } from "./recovery.js";

/** 内测码里允许的分隔符（空格、连字符）不算长度。 */
const codeLength = (code: string) => code.replace(/[\s-]/g, "").length;

type Step =
  { kind: "join" } | { kind: "impression" } | { kind: "recovery"; kept: boolean } | { kind: "joined"; kept: boolean };

/**
 * 打开邀请链接 /i/<令牌>：A4 输内测码和昵称 → A5 首条印象（有才显示）→ 新账号保存恢复码 → A6 进群。
 * 整个流程只存在这个页面的内存里：中途离开再打开同一链接从头开始，已输入的码不保留。
 */
export function InvitePage() {
  const token = useParam("token") ?? "";
  const [preview, reloadPreview] = useLoad(() => previewInvite(token), token);
  const [joined, setJoined] = useState<InviteAcceptResponse | null>(null);
  const [step, setStep] = useState<Step>({ kind: "join" });

  if (joined && step.kind !== "join") {
    const afterImpression = (kept: boolean) =>
      setStep(joined.recoveryCode ? { kind: "recovery", kept } : { kind: "joined", kept });
    if (step.kind === "impression") return <ImpressionStep joined={joined} onDecide={afterImpression} />;
    if (step.kind === "recovery" && joined.recoveryCode) {
      return (
        <RecoveryCodeStep code={joined.recoveryCode} onDone={() => setStep({ kind: "joined", kept: step.kept })} />
      );
    }
    return <JoinedStep joined={joined} kept={step.kind === "joined" && step.kept} />;
  }

  if (preview.state === "loading") return <Page title="邀请">{null}</Page>;
  if (preview.state === "error") {
    const network = preview.failure.error.error === "network";
    return (
      <Page title="邀请">
        <Empty>{network ? "网络连不上" : preview.failure.error.message}</Empty>
        {network ? (
          <div className="actions">
            <Button variant="secondary" onClick={reloadPreview}>
              重试
            </Button>
          </div>
        ) : null}
      </Page>
    );
  }
  return (
    <JoinStep
      token={token}
      preview={preview.data}
      onJoined={(result) => {
        setJoined(result);
        if (result.impression) setStep({ kind: "impression" });
        else setStep(result.recoveryCode ? { kind: "recovery", kept: false } : { kind: "joined", kept: false });
      }}
    />
  );
}

/** A4 接受邀请：只看到邀请人和群名；输内测码、设昵称，点“加入”一次提交。 */
function JoinStep({
  token,
  preview,
  onJoined,
}: {
  token: string;
  preview: InvitePreviewResponse;
  onJoined: (result: InviteAcceptResponse) => void;
}) {
  const [me] = useLoad(fetchMe, "me");
  const [code, setCode] = useState("");
  const [nickname, setNickname] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = me.state === "ok";
  const needsNickname = me.state === "error";
  const ready =
    me.state !== "loading" && codeLength(code) >= INVITE_CODE_LENGTH && (!needsNickname || nickname.trim() !== "");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    const result = await acceptInvite(signedIn ? { token, code } : { token, code, nickname: nickname.trim() });
    setSending(false);
    if (result.ok) onJoined(result.data);
    else setError(acceptFailureText(result));
  };

  return (
    <Page title={`加入 ${preview.groupName}`}>
      <InviteHead inviter={preview.inviterNickname} groupName={preview.groupName} />
      <form className="form" onSubmit={submit} noValidate>
        <Field
          label="内测码"
          name="code"
          value={code}
          onChange={setCode}
          placeholder={`${INVITE_CODE_LENGTH} 位内测码`}
          maxLength={INVITE_CODE_LENGTH + 4}
          autoComplete="one-time-code"
          autoCapitalize="characters"
        />
        {needsNickname ? (
          <Field
            label="昵称"
            name="nickname"
            value={nickname}
            onChange={setNickname}
            placeholder="朋友怎么叫你"
            maxLength={NICKNAME_MAX_LENGTH}
            autoComplete="nickname"
          />
        ) : null}
        <div className="actions">
          <Button type="submit" disabled={!ready || sending}>
            {sending ? "正在加入" : "加入"}
          </Button>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </div>
      </form>
    </Page>
  );
}

/** A5 首条印象：写明收下后谁能看到；收下或先跳过。 */
function ImpressionStep({ joined, onDecide }: { joined: InviteAcceptResponse; onDecide: (kept: boolean) => void }) {
  const { group, inviterNickname } = joined;
  const [detail] = useLoad(() => fetchGroup(group.id), group.id);
  const count = detail.state === "ok" ? detail.data.members.length : null;
  return (
    <Page
      title={`${inviterNickname}写给你`}
      actions={<NavAction icon="more" label="举报" to={pathTo("report", { kind: "impression", targetId: group.id })} />}
    >
      <Quote by={`${inviterNickname} · ${group.name}`}>“{joined.impression}”</Quote>
      <p className="scope">
        👁 收下后 {group.name} 的{count === null ? "成员" : ` ${count} 人`}可见
      </p>
      <div className="actions">
        <Button onClick={() => onDecide(true)}>收下</Button>
        <Button variant="secondary" onClick={() => onDecide(false)}>
          先跳过
        </Button>
      </div>
    </Page>
  );
}

/** A6 已进群。 */
function JoinedStep({ joined, kept }: { joined: InviteAcceptResponse; kept: boolean }) {
  const { navigate } = useRouter();
  return (
    <Page title={`已加入 ${joined.group.name}`} hideBack>
      {kept ? <p className="lead">已收下，放在你的主页</p> : null}
      <div className="actions">
        <Button onClick={() => navigate(pathTo("group", { groupId: joined.group.id }), { replace: true })}>
          进群看看
        </Button>
      </div>
    </Page>
  );
}
