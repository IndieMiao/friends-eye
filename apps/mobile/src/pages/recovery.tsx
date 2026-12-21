import { useState } from "react";
import { Page } from "../app/Page.js";
import { useLeaveGuard } from "../router/Router.js";
import { Button, CodeBlock, ErrorText } from "../ui/atoms.js";
import { useCopy } from "../ui/copy.js";
import { CheckRow, List } from "../ui/List.js";
import { groupCode } from "./inviteText.js";

/**
 * 刚生成的恢复码（设置里自愿生成、凭恢复码找回后换的新码）：只显示这一次，可以复制；勾选“已保存”后才能继续。
 * 这一步不显示返回按钮；应用内返回、系统返回、关页面或刷新前都会先确认。
 */
export function RecoveryCodeStep({ code, onDone }: { code: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copyState, copy] = useCopy();
  const shown = groupCode(code);
  const release = useLeaveGuard("恢复码只显示这一次，还没保存，确定离开？");

  return (
    <Page title="保存恢复码" hideBack>
      <p className="lead">恢复码只显示这一次，忘记密码时用它找回账号。</p>
      <CodeBlock>{shown}</CodeBlock>
      <div className="actions">
        <Button variant="secondary" onClick={() => copy(shown)}>
          {copyState === "copied" ? "已复制" : "复制恢复码"}
        </Button>
        {copyState === "failed" ? <ErrorText>没复制上，请手动抄下</ErrorText> : null}
      </div>
      <List>
        <CheckRow title="我已保存恢复码" checked={saved} onChange={setSaved} />
      </List>
      <div className="actions">
        <Button
          disabled={!saved}
          onClick={() => {
            release();
            onDone();
          }}
        >
          继续
        </Button>
      </div>
    </Page>
  );
}
