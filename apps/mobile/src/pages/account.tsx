import { ACCOUNT_DEFAULTS, EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH } from "@friends-eye/shared";
import { type FormEvent, type ReactNode, useState } from "react";
import {
  authFailureText,
  bindEmail,
  changePassword,
  fetchAccount,
  login,
  logout,
  recover,
  regenerateRecoveryCode,
} from "../api/account.js";
import type { ApiResult } from "../api/client.js";
import { useLoad } from "../api/useLoad.js";
import { Page } from "../app/Page.js";
import { homePath, pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { sessionChanged } from "../state/session.js";
import { Button, ButtonLink, ErrorText, Field } from "../ui/atoms.js";
import { List, Row, RowAction } from "../ui/List.js";
import { Section } from "../ui/Section.js";
import { ConfirmSheet, Sheet } from "../ui/Sheet.js";
import { RecoveryCodeStep } from "./recovery.js";

/** 邮箱一栏：注册、登录、绑定共用。登录时不写占位（和密码栏一致）。 */
export function EmailField({
  value,
  onChange,
  isNew,
}: {
  value: string;
  onChange: (value: string) => void;
  isNew: boolean;
}) {
  return (
    <Field
      label="邮箱"
      name="email"
      type="email"
      value={value}
      onChange={onChange}
      placeholder={isNew ? "常用邮箱" : undefined}
      maxLength={EMAIL_MAX_LENGTH}
      autoComplete="email"
    />
  );
}

/** 密码一栏。设新密码时（注册、绑定、改密码、找回）占位写最短几位，浏览器按新密码处理。 */
export function PasswordField({
  label = "密码",
  name = "password",
  value,
  onChange,
  isNew,
}: {
  label?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  isNew: boolean;
}) {
  return (
    <Field
      label={label}
      name={name}
      type="password"
      value={value}
      onChange={onChange}
      placeholder={isNew ? `至少 ${ACCOUNT_DEFAULTS.passwordMinLength} 位` : undefined}
      maxLength={PASSWORD_MAX_LENGTH}
      autoComplete={isNew ? "new-password" : "current-password"}
    />
  );
}

/** 新账号的邮箱和密码（建群、接受邀请时没登录才填）：两栏都填了才能提交，发给后端时邮箱去掉首尾空白。 */
export function useNewAccount() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const fields = (
    <>
      <EmailField value={email} onChange={setEmail} isNew />
      <PasswordField value={password} onChange={setPassword} isNew />
    </>
  );
  return { fields, filled: email.trim() !== "" && password !== "", credentials: { email: email.trim(), password } };
}

/** 注册页上给已有账号的人：去登录页，登录后回到这一页。 */
export function SignInLink() {
  return (
    <ButtonLink variant="text" to={pathTo("login")}>
      已有账号，去登录
    </ButtonLink>
  );
}

/**
 * 邮箱加密码登录：没登录时读后端的页面原位显示它（代替原来的“没有登录”），单独的登录页也用它。
 * 登录成功后登录状态变了，外壳把当前页面整个重新挂载、群列表等全部重读；输入的密码随之丢掉。
 * 失败（邮箱或密码不对、试太多次、网络）在“登录”按钮下面原位提示，可再点。
 */
export function SignInForm({ onDone }: { onDone?: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = email.trim() !== "" && password !== "";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    const result = await login({ email: email.trim(), password });
    if (!result.ok) {
      setSending(false);
      setError(authFailureText(result));
      return;
    }
    onDone?.();
    sessionChanged();
  };

  return (
    <form className="form" onSubmit={submit} noValidate aria-label="登录">
      <EmailField value={email} onChange={setEmail} isNew={false} />
      <PasswordField value={password} onChange={setPassword} isNew={false} />
      <div className="actions">
        <Button type="submit" disabled={!ready} busy={sending}>
          {sending ? "正在登录" : "登录"}
        </Button>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <ButtonLink variant="text" to={pathTo("recover")}>
          忘记密码？用恢复码找回
        </ButtonLink>
      </div>
    </form>
  );
}

/** 单独的登录页（注册页上点“已有账号，去登录”进来）：登录后回到来的那一页。 */
export function LoginPage() {
  const { back } = useRouter();
  return (
    <Page title="登录" headline>
      <SignInForm onDone={() => back(homePath())} />
    </Page>
  );
}

/**
 * 忘记密码：凭恢复码登录并设新密码。旧恢复码随之作废，接着显示新的恢复码，确认保存前不能离开。
 * 没绑定邮箱的老账号不能设密码（后端 email_not_set，恢复码不消耗）：照样凭恢复码登录，存好新码后去绑定邮箱。
 */
export function RecoverPage() {
  const { navigate } = useRouter();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ recoveryCode: string; needsEmail: boolean } | null>(null);
  const ready = code.trim() !== "" && password !== "";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    const recoveryCode = code.trim();
    let result = await recover({ recoveryCode, newPassword: password });
    const needsEmail = !result.ok && result.error.error === "email_not_set";
    if (needsEmail) result = await recover({ recoveryCode });
    setSending(false);
    if (!result.ok) {
      setError(authFailureText(result));
      return;
    }
    setPassword("");
    setDone({ recoveryCode: result.data.recoveryCode, needsEmail });
  };

  if (done) {
    return (
      <RecoveryCodeStep
        code={done.recoveryCode}
        onDone={() => {
          navigate(done.needsEmail ? pathTo("bindEmail") : homePath(), { replace: true });
          sessionChanged();
        }}
      />
    );
  }

  return (
    <Page title="用恢复码找回">
      <form className="form" onSubmit={submit} noValidate>
        <Field
          label="恢复码"
          name="recoveryCode"
          value={code}
          onChange={setCode}
          placeholder="16 位恢复码"
          maxLength={24}
          autoComplete="off"
          autoCapitalize="characters"
        />
        <PasswordField label="新密码" name="newPassword" value={password} onChange={setPassword} isNew />
        <div className="actions">
          <Button type="submit" disabled={!ready || sending}>
            {sending ? "正在找回" : "找回"}
          </Button>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </div>
      </form>
    </Page>
  );
}

/** 绑定邮箱和改密码两页共用：两栏、一个提交按钮，成功后回设置页（设置页每次进来重读账号）。 */
function AccountFormPage({
  title,
  submitText,
  busyText,
  ready,
  children,
  send,
}: {
  title: string;
  submitText: string;
  busyText: string;
  ready: boolean;
  children: ReactNode;
  send: () => Promise<ApiResult<unknown>>;
}) {
  const { back } = useRouter();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    const result = await send();
    if (!result.ok) {
      setSending(false);
      setError(authFailureText(result));
      return;
    }
    back(pathTo("settings"));
  };
  return (
    <Page title={title}>
      <form className="form" onSubmit={submit} noValidate>
        {children}
        <div className="actions">
          <Button type="submit" disabled={!ready || sending}>
            {sending ? busyText : submitText}
          </Button>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </div>
      </form>
    </Page>
  );
}

/** 设置 › 账号 › 绑定邮箱：老账号（只有恢复码）补上邮箱和密码，以后换手机用它们登录。 */
export function BindEmailPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <AccountFormPage
      title="绑定邮箱"
      submitText="绑定"
      busyText="正在绑定"
      ready={email.trim() !== "" && password !== ""}
      send={() => bindEmail({ email: email.trim(), password })}
    >
      <EmailField value={email} onChange={setEmail} isNew />
      <PasswordField value={password} onChange={setPassword} isNew />
    </AccountFormPage>
  );
}

/** 设置 › 账号 › 修改密码：要当前密码；改好后别的设备都要重新登录（后端处理）。 */
export function ChangePasswordPage() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  return (
    <AccountFormPage
      title="修改密码"
      submitText="保存"
      busyText="正在保存"
      ready={current !== "" && next !== ""}
      send={() => changePassword({ currentPassword: current, newPassword: next })}
    >
      <PasswordField label="当前密码" name="currentPassword" value={current} onChange={setCurrent} isNew={false} />
      <PasswordField label="新密码" name="newPassword" value={next} onChange={setNext} isNew />
    </AccountFormPage>
  );
}

const BIND_PROMPT_KEY = "fey.bindEmailPrompted";

function bindPromptShown(): boolean {
  try {
    return window.localStorage.getItem(BIND_PROMPT_KEY) === "true";
  } catch {
    return true;
  }
}

function markBindPrompt(): void {
  try {
    window.localStorage.setItem(BIND_PROMPT_KEY, "true");
  } catch {
    // 存不下就下次再提示一次。
  }
}

/** 老账号第一次打开设置时提示一次去绑定邮箱；以后在 设置 › 账号 › 绑定邮箱 照样能绑。 */
function BindEmailPrompt() {
  const { navigate } = useRouter();
  const [open, setOpen] = useState(() => !bindPromptShown());
  if (!open) return null;
  const close = () => {
    markBindPrompt();
    setOpen(false);
  };
  return (
    <Sheet title="给账号绑定邮箱" onClose={close}>
      <div className="actions">
        <Button
          onClick={() => {
            markBindPrompt();
            navigate(pathTo("bindEmail"));
          }}
        >
          去绑定
        </Button>
        <Button variant="secondary" onClick={close}>
          以后再说
        </Button>
      </div>
    </Sheet>
  );
}

type AccountSheet = "regenerate" | "logout" | null;

/**
 * 设置里的“账号”一段：邮箱（老账号是“绑定邮箱”）、修改密码、生成恢复码、退出登录。以服务器为准，每次进设置重读。
 * 生成的恢复码交给设置页整页显示（onRecoveryCode），确认保存前不能离开。已有恢复码时重新生成先确认（旧的作废）。
 */
export function AccountSection({ onRecoveryCode }: { onRecoveryCode: (code: string) => void }) {
  const { navigate } = useRouter();
  const [account, reload] = useLoad(fetchAccount, "account");
  const [sheet, setSheet] = useState<AccountSheet>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = (next: AccountSheet) => {
    setError(null);
    setSheet(next);
  };
  const close = () => {
    if (!busy) setSheet(null);
  };

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await regenerateRecoveryCode();
    setBusy(false);
    if (!result.ok) {
      setError(authFailureText(result));
      return;
    }
    setSheet(null);
    onRecoveryCode(result.data.recoveryCode);
  };

  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await logout();
    if (!result.ok) {
      setBusy(false);
      setError(authFailureText(result));
      return;
    }
    navigate(pathTo("me"), { replace: true });
    sessionChanged();
  };

  if (account.state === "loading") {
    return (
      <Section title="账号">
        <List>
          <Row title="邮箱" />
        </List>
      </Section>
    );
  }
  if (account.state === "error") {
    return (
      <Section title="账号">
        <List>
          {account.failure.status === 401 ? (
            <Row title="登录" to={pathTo("login")} />
          ) : (
            <Row
              title="邮箱"
              detail={<ErrorText>{authFailureText(account.failure)}</ErrorText>}
              trailing={<RowAction onClick={reload}>重试</RowAction>}
            />
          )}
        </List>
      </Section>
    );
  }

  const { email, hasRecoveryCode } = account.data;
  return (
    <Section title="账号">
      <List>
        {email === null ? (
          <Row title="绑定邮箱" to={pathTo("bindEmail")} />
        ) : (
          <>
            <Row title="邮箱" trailing={email} />
            <Row title="修改密码" to={pathTo("changePassword")} />
          </>
        )}
        <Row
          title={hasRecoveryCode ? "重新生成恢复码" : "生成恢复码"}
          detail={sheet === null && error ? <ErrorText>{error}</ErrorText> : undefined}
          onClick={() => (hasRecoveryCode ? open("regenerate") : void generate())}
          disabled={busy}
        />
        <Row title="退出登录" tone="danger" onClick={() => open("logout")} />
      </List>
      {email === null ? <BindEmailPrompt /> : null}
      {sheet === "regenerate" ? (
        <ConfirmSheet
          title="重新生成恢复码？"
          detail="旧的恢复码会作废。"
          confirm="重新生成"
          busyText="正在生成"
          busy={busy}
          error={error}
          onConfirm={() => void generate()}
          onClose={close}
        />
      ) : null}
      {sheet === "logout" ? (
        <ConfirmSheet
          title="退出登录？"
          detail={email === null ? "还没绑定邮箱，退出后只能用恢复码登回。" : undefined}
          confirm="退出登录"
          busyText="正在退出"
          busy={busy}
          error={error}
          onConfirm={() => void signOut()}
          onClose={close}
        />
      ) : null}
    </Section>
  );
}
