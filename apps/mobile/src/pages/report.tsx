import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { Button, Field } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { Section } from "../ui/Section.js";

const TARGET_LABELS: Record<string, string> = {
  photo: "照片",
  tag: "标签",
  text: "文字",
  reaction: "表情回应",
  member: "成员",
  group: "群",
  impression: "印象",
  contribution: "投稿",
};

const REASONS = ["冒犯或骚扰", "不实内容", "泄露隐私", "其他"];

/** I2 举报：选对象 + 原因。 */
export function ReportPage() {
  const kind = useParam("kind") ?? "";
  return (
    <Page title="举报" subtitle={TARGET_LABELS[kind] ?? "内容"}>
      <Section title="原因">
        <List>
          {REASONS.map((reason) => (
            <Row key={reason} title={reason} />
          ))}
        </List>
      </Section>
      <Field label="补充说明" placeholder="选填" />
      <div className="actions">
        <Button disabled>提交</Button>
      </div>
    </Page>
  );
}
