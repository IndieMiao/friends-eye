import { useState } from "react";
import { privacyFailureText, setGroupSetting } from "../api/privacy.js";
import { ErrorText } from "../ui/atoms.js";
import { SwitchRow } from "../ui/List.js";

/** 群设置里按群设的开关：送到我主页（FEY-C-24）、新成员能看到我入群前的主页条目（FEY-C-40）。 */
export type GroupSwitchField = "entriesOpen" | "newMembersSeeEarlier";

/**
 * 我在某个群的一项设置（交互稿 v2 I1、I4）：点了就保存，先按点的样子变，以服务器返回为准；
 * 失败回到原来的状态，原因写在这一行里，再点就是重试。
 * value 是读到的服务器值；服务器值变了时由调用方换 key 重新挂载。
 */
export function GroupSwitchRow({
  groupId,
  field,
  title,
  value,
}: {
  groupId: string;
  field: GroupSwitchField;
  title: string;
  value: boolean;
}) {
  const [checked, setChecked] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (next: boolean) => {
    if (busy) return;
    setChecked(next);
    setBusy(true);
    setError(null);
    const result = await setGroupSetting(groupId, { [field]: next });
    setBusy(false);
    if (result.ok) {
      setChecked(result.data[field]);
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
