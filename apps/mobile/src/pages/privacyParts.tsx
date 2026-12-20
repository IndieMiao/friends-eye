import { useState } from "react";
import { privacyFailureText, setGroupEntriesOpen } from "../api/privacy.js";
import { ErrorText } from "../ui/atoms.js";
import { SwitchRow } from "../ui/List.js";

/**
 * 某个群的投稿开关（交互稿 v2 I1 投稿权限、I4“允许本群朋友给我投稿”）：点了就保存，先按点的样子变，
 * 以服务器返回为准；失败回到原来的状态，原因写在这一行里，再点就是重试。
 * open 是读到的服务器值；服务器值变了时由调用方换 key 重新挂载。
 */
export function EntriesSwitchRow({ groupId, title, open }: { groupId: string; title: string; open: boolean }) {
  const [checked, setChecked] = useState(open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (next: boolean) => {
    if (busy) return;
    setChecked(next);
    setBusy(true);
    setError(null);
    const result = await setGroupEntriesOpen(groupId, next);
    setBusy(false);
    if (result.ok) {
      setChecked(result.data.entriesOpen);
      return;
    }
    setChecked(!next);
    setError(privacyFailureText(result, "保存"));
  };
  return (
    <SwitchRow
      title={title}
      checked={checked}
      detail={error ? <ErrorText>{error}</ErrorText> : undefined}
      onChange={(next) => void change(next)}
    />
  );
}
