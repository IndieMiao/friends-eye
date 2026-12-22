import {
  INVITE_CODE_LENGTH,
  type InviteAcceptResponse,
  type InvitePreviewResponse,
  NICKNAME_MAX_LENGTH,
} from "@friends-eye/shared";
import { type FormEvent, useState } from "react";
import { acceptFailureText, acceptInvite, fetchMe, isInviteGone, previewInvite } from "../api/account.js";
import { acceptEntry, alreadyDecided, entryFailureText } from "../api/profile.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { markInvitePrompt } from "../state/contacts.js";
import { Button, Empty, ErrorText, FailableAction, Field, Quote } from "../ui/atoms.js";
import { NavAction } from "../ui/NavBar.js";
import { SignInLink, useNewAccount } from "./account.js";
import { InviteHead } from "./parts.js";
import { ScopeLine } from "./profileParts.js";
import { RecoveryCodeStep } from "./recovery.js";
import { reportPath } from "./reportTarget.js";

/** 内测码里允许的分隔符（空格、连字符）不算长度。 */
const codeLength = (code: string) => code.replace(/[\s-]/g, "").length;

type Step = { kind: "join" } | { kind: "recovery" } | { kind: "impression" } | { kind: "joined"; accepted: boolean };

/**
 * 打开邀请链接 /i/<令牌>：A4 输内测码（没登录时同时填昵称、邮箱、密码，注册新账号）→ A5 首条印象（有才显示，收下写进主页，
 * 跳过留在待收）→ A6 进群。邮箱账号不再先保存恢复码（FEY-C-60），要的话在设置里自己生成；
 * 后端仍按老做法给了恢复码时（只靠恢复码的账号），照旧先显示它，确认已保存之前不能离开。
 * 整个流程只存在这个页面的内存里：中途离开再打开同一链接从头开始，已输入的码和密码不保留。
 */
export function InvitePage() {
  const token = useParam("token") ?? "";
  const [preview, reloadPreview] = useLoad(() => previewInvite(token), `invite/${token}`);
  const [joined, setJoined] = useState<InviteAcceptResponse | null>(null);
  const [step, setStep] = useState<Step>({ kind: "join" });

  if (joined && step.kind !== "join") {
    const afterRecovery = () =>
      setStep(joined.impression ? { kind: "impression" } : { kind: "joined", accepted: false });
    if (step.kind === "recovery" && joined.recoveryCode) {
      return <RecoveryCodeStep code={joined.recoveryCode} onDone={afterRecovery} />;
    }
    if (step.kind === "impression")
      return <ImpressionStep joined={joined} onDecide={(accepted) => setStep({ kind: "joined", accepted })} />;
    return <JoinedStep joined={joined} accepted={step.kind === "joined" && step.accepted} />;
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
      onJoined={(result, newAccount) => {
        setJoined(result);
        // 新账号第一次进群：进群后提示一次“邀请几位朋友”（FEY-C-30 P1 / Q1）。
        if (newAccount) markInvitePrompt(result.group.id);
        if (result.recoveryCode) setStep({ kind: "recovery" });
        else setStep(result.impression ? { kind: "impression" } : { kind: "joined", accepted: false });
      }}
    />
  );
}

/**
 * A4 接受邀请：只看到邀请人和群名；输内测码，没登录时再填昵称、邮箱和密码，点“加入”一次提交。
 * 已有账号的人点“已有账号，去登录”，登录后回到这一页，只输内测码。
 */
function JoinStep({
  token,
  preview,
  onJoined,
}: {
  token: string;
  preview: InvitePreviewResponse;
  onJoined: (result: InviteAcceptResponse, newAccount: boolean) => void;
}) {
  const [me] = useLoad(fetchMe, "me");
  const [code, setCode] = useState("");
  const [nickname, setNickname] = useState("");
  const account = useNewAccount();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 撤销、过期、用完、锁定后再提交也只会得到同一条提示，按钮置灰；码错和网络失败仍可重试。
  const [gone, setGone] = useState(false);
  const signedIn = me.state === "ok";
  const needsNickname = me.state === "error";
  const ready =
    me.state !== "loading" &&
    codeLength(code) >= INVITE_CODE_LENGTH &&
    (!needsNickname || (nickname.trim() !== "" && account.filled));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || sending || gone) return;
    setSending(true);
    setError(null);
    const result = await acceptInvite(
      signedIn ? { token, code } : { token, code, nickname: nickname.trim(), ...account.credentials },
    );
    setSending(false);
    if (result.ok) {
      onJoined(result.data, !signedIn);
      return;
    }
    setError(acceptFailureText(result));
    setGone(isInviteGone(result));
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
        {needsNickname ? account.fields : null}
        <div className="actions">
          <Button type="submit" disabled={!ready || gone} busy={sending}>
            {sending ? "正在加入" : "加入"}
          </Button>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {needsNickname ? <SignInLink /> : null}
        </div>
      </form>
    </Page>
  );
}

/**
 * A5 首条印象：它已作为邀请人写的一条送到了你的待收（FEY-C-22）。
 * “收下”点了就提交，成功后放进主页；失败紧挨在“收下”上方原位提示，可重试。“先跳过”就留在待收，以后在 关于我 › 待收 再处理。
 */
function ImpressionStep({ joined, onDecide }: { joined: InviteAcceptResponse; onDecide: (accepted: boolean) => void }) {
  const { group, inviterNickname, impressionEntryId } = joined;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keep = async () => {
    if (!impressionEntryId || sending) return;
    setSending(true);
    setError(null);
    const result = await acceptEntry(impressionEntryId);
    // 上一次其实已经收下、只是回包没收到时，再点按收下处理，不报错。
    const done = result.ok || (result.status === 400 && (await alreadyDecided(impressionEntryId, "accept")));
    setSending(false);
    if (done) onDecide(true);
    else if (!result.ok) setError(entryFailureText(result, "收下"));
  };
  return (
    <Page
      title={`${inviterNickname}写给你`}
      // 举报的是这张邀请上的首条印象：后端按我自己的成员关系找到那张邀请，不传群编号当对象（FEY-C-24#2）。
      actions={<NavAction icon="more" label="举报" to={reportPath(group.id, { kind: "impression" })} />}
    >
      <Quote by={`${inviterNickname} · ${group.name}`}>“{joined.impression}”</Quote>
      {impressionEntryId ? <ScopeLine groupId={group.id} prefix="收下后 " others={false} /> : null}
      <div className="actions">
        {impressionEntryId ? (
          <>
            <FailableAction error={error}>
              <Button disabled={sending} onClick={() => void keep()}>
                {sending ? "正在收下" : "收下"}
              </Button>
            </FailableAction>
            <Button variant="secondary" disabled={sending} onClick={() => onDecide(false)}>
              先跳过
            </Button>
          </>
        ) : (
          <Button onClick={() => onDecide(false)}>继续</Button>
        )}
      </div>
    </Page>
  );
}

/** A6 已进群：收下了首条印象时如实写“已收下，放在你的主页”。 */
function JoinedStep({ joined, accepted }: { joined: InviteAcceptResponse; accepted: boolean }) {
  const { navigate } = useRouter();
  return (
    <Page title={`已加入 ${joined.group.name}`} hideBack>
      {accepted ? <p className="lead">已收下，放在你的主页</p> : null}
      <div className="actions">
        <Button onClick={() => navigate(pathTo("group", { groupId: joined.group.id }), { replace: true })}>
          进群看看
        </Button>
      </div>
    </Page>
  );
}
