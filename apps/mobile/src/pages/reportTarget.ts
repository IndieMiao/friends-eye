import type { ReactionTargetType, ReportReason, ReportTargetInput, ReportTargetKind } from "@friends-eye/shared";
import { pathTo } from "../app/routes.js";

/**
 * 举报页预选的对象，写在地址的查询串里（举报都发到这个群：/groups/:groupId/report?kind=…）。
 * 和后端的举报对象一一对应（docs/plans/C-23.md“举报”一节）：
 * photo、caption 带照片编号；message、comment 带消息、评论编号；entry 带条目编号，是别人主页上的条目时带主页主人 owner
 * （举报页按它读出这条的原话和标签，自己的条目从自己的主页和待收里找）；
 * reaction 带表情挂着的内容（type、id）、表情和点的人；member 带用户编号；impression、group 不带编号。
 */
export type ReportSpec =
  | { kind: "photo" | "caption" | "message" | "comment" | "member"; id: string }
  | { kind: "entry"; id: string; owner: string | null }
  | { kind: "reaction"; targetType: ReactionTargetType; id: string; emoji: string; userId: string }
  | { kind: "impression" | "group" };

const TARGET_TYPES: readonly ReactionTargetType[] = ["message", "photo", "comment"];

export function reportSearch(spec: ReportSpec): string {
  const params = new URLSearchParams({ kind: spec.kind });
  if ("id" in spec) params.set("id", spec.id);
  if (spec.kind === "entry" && spec.owner) params.set("owner", spec.owner);
  if (spec.kind === "reaction") {
    params.set("type", spec.targetType);
    params.set("emoji", spec.emoji);
    params.set("user", spec.userId);
  }
  return `?${params.toString()}`;
}

/** 举报页地址：在 groupId 这个群里举报 spec。 */
export function reportPath(groupId: string, spec: ReportSpec): string {
  return `${pathTo("report", { groupId })}${reportSearch(spec)}`;
}

export function parseReportSpec(search: string): ReportSpec | null {
  const params = new URLSearchParams(search);
  const kind = params.get("kind");
  const id = params.get("id") ?? "";
  switch (kind) {
    case "impression":
    case "group":
      return { kind };
    case "photo":
    case "caption":
    case "message":
    case "comment":
    case "member":
      return id ? { kind, id } : null;
    case "entry":
    case "tag":
      return id ? { kind: "entry", id, owner: params.get("owner") || null } : null;
    case "reaction": {
      const targetType = TARGET_TYPES.find((type) => type === params.get("type"));
      const emoji = params.get("emoji");
      const userId = params.get("user");
      return targetType && id && emoji && userId ? { kind, targetType, id, emoji, userId } : null;
    }
    default:
      return null;
  }
}

/** 预选的对象换成提交给后端的样子。 */
export function reportInput(spec: ReportSpec): ReportTargetInput {
  if (spec.kind === "reaction")
    return { kind: "reaction", targetType: spec.targetType, id: spec.id, emoji: spec.emoji, userId: spec.userId };
  if ("id" in spec) return { kind: spec.kind, id: spec.id };
  return { kind: spec.kind };
}

/** 原因的写法同交互稿 v2 I2。 */
export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  offensive: "冒犯 / 起哄",
  unconsented_photo: "未经同意拍我",
  harassment: "骚扰",
  other: "其它",
};

/** 我的举报里写举报的是什么。 */
export const REPORT_KIND_LABELS: Record<ReportTargetKind, string> = {
  photo: "照片",
  caption: "配文",
  message: "消息",
  comment: "评论",
  reaction: "回应",
  entry: "主页条目",
  tag: "标签",
  impression: "首条印象",
  member: "成员",
  group: "群",
};
