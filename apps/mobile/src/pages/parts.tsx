import type { ApiFailure } from "../api/client.js";
import { Page } from "../app/Page.js";
import { Avatar, Button, Empty } from "../ui/atoms.js";
import type { IconName } from "../ui/Icon.js";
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
      <Empty icon="alert">{children}</Empty>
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
      <LoadFailed network={network} retry={retry}>
        {missing}
      </LoadFailed>
    </Page>
  );
}

/**
 * 整页出错（规范第 6.12 节）：网络连不上时“网络连不上”加次按钮“重试”；其余只写事实（“没有这个群”）。
 */
export function LoadFailed({
  network,
  retry,
  icon = "alert",
  children,
}: {
  network: boolean;
  retry: () => void;
  /** 不是网络问题时的图标。 */
  icon?: IconName;
  children: string;
}) {
  if (!network) return <Empty icon={icon}>{children}</Empty>;
  return (
    <Empty
      icon="offline"
      action={
        <Button variant="secondary" onClick={retry}>
          重试
        </Button>
      }
    >
      网络连不上
    </Empty>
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
      <span className="invite-head__avatars">
        <Avatar name={inviter} size="l" />
        <Avatar name={groupName} size="l" />
      </span>
      <p>
        <b>{inviter}</b> 邀请你加入
      </p>
      <p className="invite-head__group">{groupName}</p>
    </div>
  );
}
