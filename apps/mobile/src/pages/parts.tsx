import type { ApiFailure } from "../api/client.js";
import { Page } from "../app/Page.js";
import { Avatar, Button, Empty } from "../ui/atoms.js";
import { SignInForm } from "./account.js";

/** 地址里的群、成员、照片等不存在时，整页只显示空状态。 */
export function MissingPage({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string | undefined;
  children: string;
}) {
  return (
    <Page title={title} subtitle={subtitle}>
      <Empty>{children}</Empty>
    </Page>
  );
}

/** 读接口失败时的整页提示：没登录时原位显示登录表单，网络连不上可重试，其余（不是成员、不存在）按 missing 显示。 */
export function UnavailablePage({
  title,
  subtitle,
  failure,
  retry,
  missing,
}: {
  title: string;
  subtitle?: string | undefined;
  failure: ApiFailure;
  retry: () => void;
  missing: string;
}) {
  const network = failure.error.error === "network";
  if (!network && failure.status === 401) {
    return (
      <Page title={title} subtitle={subtitle}>
        <SignInForm />
      </Page>
    );
  }
  return (
    <Page title={title} subtitle={subtitle}>
      <Empty>{network ? "网络连不上" : missing}</Empty>
      {network ? (
        <div className="actions">
          <Button variant="secondary" onClick={retry}>
            重试
          </Button>
        </div>
      ) : null}
    </Page>
  );
}

/** 邀请卡：只露邀请人和群名。A4 打开链接时显示；A3 用 framed 展示“外部看到的样子”。 */
export function InviteHead({
  inviter,
  groupName,
  framed = false,
}: {
  inviter: string;
  groupName: string;
  framed?: boolean;
}) {
  return (
    <div className="invite-head" data-framed={framed || undefined}>
      <Avatar name={inviter} size="l" />
      <p>
        <b>{inviter}</b> 邀请你加入
      </p>
      <p className="invite-head__group">{groupName}</p>
    </div>
  );
}
