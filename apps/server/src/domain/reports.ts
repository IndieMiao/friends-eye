import {
  type CreateReportRequest,
  type MyReport,
  type MyReportsResponse,
  NOTIFICATION_EXCERPT_LENGTH,
  REPORT_NOTE_MAX_LENGTH,
  type ReportReason,
  type ReportTargetInput,
  type ReportTargetKind,
} from "@friends-eye/shared";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../db/index.js";
import {
  gameAnswerReports,
  groups,
  invites,
  memberships,
  messages,
  photoComments,
  reactions,
  reports,
  users,
} from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { forbidden, invalidInput } from "./errors.js";
import { checkVisiblePhoto } from "./photos.js";
import { findVisibleEntry } from "./profile.js";
import { isActiveReaction } from "./reaction-summary.js";
import { resolveTarget } from "./reactions.js";
import { randomId } from "./secrets.js";
import { cleanEmoji, cleanText } from "./text.js";
import type { Created } from "./timeline.js";
import { joinedAtOf, requireJoinedAt } from "./visibility.js";

/*
 * 举报（FEY-C-23，构想 04 节）：标签、照片、配文、文字、评论、表情回应、主页条目、首条印象、成员、群各自单独记。
 * 只能举报自己看得到的东西，看不到的一律 403（不暴露是否存在）；举报记录只有举报人自己和运营者
 * （主机上的 admin reports export）看得到，被举报的人读不到。
 */

/** 解析出来的举报对象：记哪个编号、被举报的是谁、举报时看到的文字。 */
interface ResolvedReport {
  targetId: string;
  reportedUserId: string | null;
  snapshot: string | null;
}

function requireId(target: ReportTargetInput): string {
  if (target.id === undefined || target.id === "") throw invalidInput("缺少举报对象的编号");
  return target.id;
}

/** 按举报对象的种类找到它本身。group 是地址里的群，举报人已确认是成员、入群时间是 joinedAt。 */
function resolveReportTarget(q: Q, groupId: string, reporterId: string, target: ReportTargetInput): ResolvedReport {
  switch (target.kind) {
    case "photo":
    case "caption": {
      const photo = checkVisiblePhoto(q, groupId, requireId(target), reporterId);
      if (target.kind === "caption" && photo.caption === null) throw invalidInput("这张照片没有配文");
      return {
        targetId: photo.photoId,
        reportedUserId: photo.authorId,
        snapshot: target.kind === "caption" ? photo.caption : null,
      };
    }
    case "message": {
      const id = requireId(target);
      const resolved = resolveTarget(q, groupId, { type: "message", id }, reporterId);
      const row = q.select({ text: messages.text }).from(messages).where(eq(messages.id, id)).get();
      return { targetId: id, reportedUserId: resolved.authorId, snapshot: row?.text ?? null };
    }
    case "comment": {
      const id = requireId(target);
      const resolved = resolveTarget(q, groupId, { type: "comment", id }, reporterId);
      const row = q.select({ text: photoComments.text }).from(photoComments).where(eq(photoComments.id, id)).get();
      return { targetId: id, reportedUserId: resolved.authorId, snapshot: row?.text ?? null };
    }
    case "reaction": {
      if (target.targetType === undefined || target.emoji === undefined || target.userId === undefined) {
        throw invalidInput("举报回应要带内容类型、表情和点的人");
      }
      const id = requireId(target);
      resolveTarget(q, groupId, { type: target.targetType, id }, reporterId);
      const emoji = cleanEmoji(target.emoji);
      // 落在那个人点的那一次回应上，不是表情挂着的内容。
      const row = q
        .select({ id: reactions.id })
        .from(reactions)
        .where(
          and(
            eq(reactions.targetType, target.targetType),
            eq(reactions.targetId, id),
            eq(reactions.userId, target.userId),
            eq(reactions.emoji, emoji),
            isActiveReaction,
          ),
        )
        .get();
      if (!row) throw forbidden();
      return { targetId: row.id, reportedUserId: target.userId, snapshot: emoji };
    }
    case "entry":
    case "tag": {
      const id = requireId(target);
      const entry = findVisibleEntry(q, groupId, id, reporterId);
      if (!entry) throw forbidden();
      if (target.kind === "tag" && entry.tag === null) throw invalidInput("这条没有标签");
      return { targetId: id, reportedUserId: entry.authorId, snapshot: target.kind === "tag" ? entry.tag : entry.text };
    }
    case "impression": {
      // 首条印象记在举报人入群时用的那张邀请上：落在那张邀请和写印象的邀请人身上，不是群。
      const row = q
        .select({ inviteId: invites.id, inviterId: invites.inviterId, impression: invites.impression })
        .from(memberships)
        .innerJoin(invites, eq(invites.id, memberships.inviteId))
        .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, reporterId)))
        .get();
      if (!row || row.impression === null) throw invalidInput("没有可以举报的印象");
      return { targetId: row.inviteId, reportedUserId: row.inviterId, snapshot: row.impression };
    }
    case "member": {
      const id = requireId(target);
      if (joinedAtOf(q, groupId, id) === null) throw forbidden();
      const user = q.select({ nickname: users.nickname }).from(users).where(eq(users.id, id)).get();
      return { targetId: id, reportedUserId: id, snapshot: user?.nickname ?? null };
    }
    case "group": {
      const group = q.select({ name: groups.name }).from(groups).where(eq(groups.id, groupId)).get();
      if (!group) throw forbidden();
      return { targetId: groupId, reportedUserId: null, snapshot: group.name };
    }
  }
}

const reportColumns = {
  id: reports.id,
  groupId: groups.id,
  groupName: groups.name,
  targetKind: reports.targetKind,
  reason: reports.reason,
  note: reports.note,
  snapshot: reports.snapshot,
  createdAt: reports.createdAt,
};

function reportSelect(q: Q) {
  return q.select(reportColumns).from(reports).innerJoin(groups, eq(groups.id, reports.groupId));
}

type ReportRow = Awaited<ReturnType<ReturnType<typeof reportSelect>["all"]>>[number];

function excerptOf(text: string | null): string | null {
  if (text === null) return null;
  const chars = [...text];
  return chars.length <= NOTIFICATION_EXCERPT_LENGTH
    ? text
    : `${chars.slice(0, NOTIFICATION_EXCERPT_LENGTH).join("")}…`;
}

function toMyReport(row: ReportRow): MyReport {
  return {
    id: row.id,
    group: { id: row.groupId, name: row.groupName },
    targetKind: row.targetKind,
    reason: row.reason,
    note: row.note,
    excerpt: excerptOf(row.snapshot),
    createdAt: row.createdAt.toISOString(),
    status: "received",
  };
}

function cleanNote(note: string | undefined): string | null {
  if (note === undefined || note.trim() === "") return null;
  return cleanText(note, "补充说明", REPORT_NOTE_MAX_LENGTH);
}

/** 记一条举报（在已经开着的事务里）。同一个人举报同一个对象只记一次，再来返回原来那条。 */
export function recordReport(
  tx: Q,
  groupId: string,
  reporter: UserRow,
  input: { target: ReportTargetInput; reason: ReportReason; note: string | null },
  now: Date,
): Created<MyReport> {
  requireJoinedAt(tx, groupId, reporter.id);
  const resolved = resolveReportTarget(tx, groupId, reporter.id, input.target);
  if (resolved.reportedUserId === reporter.id) throw invalidInput("不能举报自己");
  const kind: ReportTargetKind = input.target.kind;
  const existing = tx
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(eq(reports.reporterId, reporter.id), eq(reports.targetKind, kind), eq(reports.targetId, resolved.targetId)),
    )
    .get();
  const id = existing?.id ?? randomId();
  if (!existing) {
    tx.insert(reports)
      .values({
        id,
        reporterId: reporter.id,
        groupId,
        targetKind: kind,
        targetId: resolved.targetId,
        reportedUserId: resolved.reportedUserId,
        reason: input.reason,
        note: input.note,
        snapshot: resolved.snapshot,
        createdAt: now,
      })
      .run();
  }
  const row = reportSelect(tx).where(eq(reports.id, id)).get();
  if (!row) throw new Error(`找不到举报 ${id}`);
  return { value: toMyReport(row), created: !existing };
}

/** 在群里举报一样东西。 */
export function createReport(
  db: Db,
  groupId: string,
  reporter: UserRow,
  input: CreateReportRequest,
  now: Date,
): Created<MyReport> {
  const note = cleanNote(input.note);
  return db.transaction((tx) => recordReport(tx, groupId, reporter, { ...input, note }, now), {
    behavior: "immediate",
  });
}

/** 我的举报，最近的在前。只有举报人自己读得到。 */
export function listMyReports(db: Db, userId: string): MyReportsResponse {
  const rows = reportSelect(db)
    .where(eq(reports.reporterId, userId))
    .orderBy(desc(reports.createdAt), desc(sql`${reports}.rowid`))
    .all();
  return { reports: rows.map(toMyReport) };
}

/**
 * 导出给运营者的一条举报：谁在哪个群举报了什么、被举报的是谁、举报时看到的文字。
 * 群活动里对答案（game_answer）和 AI 结局（game_ending）的举报（FEY-C-105）也在这里，targetId 是答案编号；
 * 它们在游戏面板里点一下就记下，不选原因，reason 为 null。
 */
export interface ReportExport {
  id: string;
  createdAt: string;
  reason: ReportReason | null;
  note: string | null;
  targetKind: ReportTargetKind | "game_answer" | "game_ending";
  targetId: string;
  group: { id: string; name: string };
  reporter: { id: string; nickname: string };
  reportedUser: { id: string; nickname: string } | null;
  snapshot: string | null;
}

const reporter = alias(users, "reporter");
const reported = alias(users, "reported");

/** 群活动答案和结局的举报（FEY-C-105）。 */
function exportGameAnswerReports(db: Db, since: Date | undefined): (ReportExport & { at: number })[] {
  return db
    .select({
      id: gameAnswerReports.id,
      createdAt: gameAnswerReports.createdAt,
      part: gameAnswerReports.part,
      answerId: gameAnswerReports.answerId,
      groupId: groups.id,
      groupName: groups.name,
      reporterId: reporter.id,
      reporterNickname: reporter.nickname,
      reportedId: reported.id,
      reportedNickname: reported.nickname,
      snapshot: gameAnswerReports.snapshot,
    })
    .from(gameAnswerReports)
    .innerJoin(groups, eq(groups.id, gameAnswerReports.groupId))
    .innerJoin(reporter, eq(reporter.id, gameAnswerReports.reporterId))
    .leftJoin(reported, eq(reported.id, gameAnswerReports.reportedUserId))
    .where(since === undefined ? undefined : gte(gameAnswerReports.createdAt, since))
    .all()
    .map((row) => ({
      at: row.createdAt.getTime(),
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      reason: null,
      note: null,
      targetKind: row.part === "answer" ? ("game_answer" as const) : ("game_ending" as const),
      targetId: row.answerId,
      group: { id: row.groupId, name: row.groupName },
      reporter: { id: row.reporterId, nickname: row.reporterNickname },
      reportedUser:
        row.reportedId === null || row.reportedNickname === null
          ? null
          : { id: row.reportedId, nickname: row.reportedNickname },
      snapshot: row.snapshot,
    }));
}

/** 运营者命令行用：按时间从早到晚导出举报（含群活动答案和结局的举报），since 只导出这个时间之后的。 */
export function exportReports(db: Db, options: { since?: Date | undefined } = {}): ReportExport[] {
  const rows = db
    .select({
      id: reports.id,
      createdAt: reports.createdAt,
      reason: reports.reason,
      note: reports.note,
      targetKind: reports.targetKind,
      targetId: reports.targetId,
      groupId: groups.id,
      groupName: groups.name,
      reporterId: reporter.id,
      reporterNickname: reporter.nickname,
      reportedId: reported.id,
      reportedNickname: reported.nickname,
      snapshot: reports.snapshot,
    })
    .from(reports)
    .innerJoin(groups, eq(groups.id, reports.groupId))
    .innerJoin(reporter, eq(reporter.id, reports.reporterId))
    .leftJoin(reported, eq(reported.id, reports.reportedUserId))
    .where(options.since === undefined ? undefined : gte(reports.createdAt, options.since))
    .orderBy(asc(reports.createdAt), asc(sql`${reports}.rowid`))
    .all();
  const general = rows.map((row) => ({
    at: row.createdAt.getTime(),
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    reason: row.reason,
    note: row.note,
    targetKind: row.targetKind,
    targetId: row.targetId,
    group: { id: row.groupId, name: row.groupName },
    reporter: { id: row.reporterId, nickname: row.reporterNickname },
    reportedUser:
      row.reportedId === null || row.reportedNickname === null
        ? null
        : { id: row.reportedId, nickname: row.reportedNickname },
    snapshot: row.snapshot,
  }));
  // 两种举报按时间合在一起；时间相同的保持各自原来的先后（普通举报在前）。
  return [...general, ...exportGameAnswerReports(db, options.since)]
    .sort((a, b) => a.at - b.at)
    .map(({ at: _at, ...rest }) => rest);
}
