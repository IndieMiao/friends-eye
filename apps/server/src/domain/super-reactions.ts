import type { ReactionTarget, SuperReactionQuota, SuperReactionResponse, SuperSeenResponse } from "@friends-eye/shared";
import { and, count, desc, eq, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import type { ReactionSettings } from "../config.js";
import type { Db } from "../db/index.js";
import { superReactions, superReactionViews } from "../db/schema.js";
import type { Q, UserRow } from "./accounts.js";
import { ApiFailure, invalidInput } from "./errors.js";
import { placeReaction, resolveTarget, stateOf } from "./reactions.js";
import { randomId } from "./secrets.js";
import { cleanEmoji } from "./text.js";
import { requireJoinedAt } from "./visibility.js";

/**
 * 每人每天能发几次超级回应从哪来；null 是不限次数。首版是配置里的固定次数；以后要换来源，只换这个实现，
 * 接口和数据不变。
 */
export interface SuperReactionAllowance {
  dailyLimit(q: Q, userId: string, day: string): number | null;
}

/** 人人每天一样多：传 null 就人人不限。 */
export const fixedAllowance = (perDay: number | null): SuperReactionAllowance => ({ dailyLimit: () => perDay });

/** 配置里的次数：关了限制（superReactionsLimited=false）时不限，打开时每天 superReactionsPerDay 次。 */
export const configuredAllowance = (settings: ReactionSettings): SuperReactionAllowance =>
  fixedAllowance(settings.superReactionsLimited ? settings.superReactionsPerDay : null);

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** 某个时刻在这个时区的年、月、日、时、分、秒。 */
function wallClock(timeZone: string, at: Date): number[] {
  let format = dayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dayFormats.set(timeZone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, part.value]));
  return ["year", "month", "day", "hour", "minute", "second"].map((key) => Number(parts[key]));
}

/** 这个时刻在这个时区是哪一天（YYYY-MM-DD）。 */
export function dayIn(timeZone: string, at: Date): string {
  const [year = 0, month = 1, day = 1] = wallClock(timeZone, at);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** 这个时区在某个时刻比 UTC 快多少毫秒。 */
function offsetAt(timeZone: string, at: number): number {
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = wallClock(timeZone, new Date(at));
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(at / 1000) * 1000;
}

/** 这一天的下一天 0 点（这个时区）是什么时刻。夏令时切换当天按切换后的时差再算一遍。 */
export function nextDayStart(timeZone: string, day: string): Date {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const wall = Date.UTC(year, month - 1, date + 1);
  const guess = wall - offsetAt(timeZone, wall);
  return new Date(wall - offsetAt(timeZone, guess));
}

/** 我今天的超级回应次数：已用的按当天发出的次数数，撤回、被作者移除的也算（次数不退）。不限次数时照样数已用的。 */
export function superReactionQuota(
  q: Q,
  userId: string,
  settings: ReactionSettings,
  allowance: SuperReactionAllowance,
  now: Date,
): SuperReactionQuota {
  const day = dayIn(settings.superReactionTimeZone, now);
  const limit = allowance.dailyLimit(q, userId, day);
  const used =
    q
      .select({ n: count() })
      .from(superReactions)
      .where(and(eq(superReactions.userId, userId), eq(superReactions.day, day)))
      .get()?.n ?? 0;
  return {
    limit,
    used,
    remaining: limit === null ? null : Math.max(0, limit - used),
    day,
    resetsAt: nextDayStart(settings.superReactionTimeZone, day).toISOString(),
  };
}

/**
 * 发一个超级回应：同时算一次这个表情的普通回应（之前点过的计数不变），用掉今天的一次。
 * 这条回应上已经有超级回应时原样返回、不再扣次数（created=false），客户端重试不会多扣。
 * 次数用完、作者关了回应或移除了这个表情、种数到上限都拒绝，整个事务回滚，什么都不写、不扣次数。
 */
export function sendSuperReaction(
  db: Db,
  groupId: string,
  target: ReactionTarget,
  user: UserRow,
  emojiInput: string,
  settings: ReactionSettings,
  allowance: SuperReactionAllowance,
  now: Date,
): { value: SuperReactionResponse; created: boolean } {
  const emoji = cleanEmoji(emojiInput);
  return db.transaction(
    (tx) => {
      const resolved = resolveTarget(tx, groupId, target, user.id);
      const { reactionId } = placeReaction(tx, resolved, user, emoji, settings, now);
      const existing = tx
        .select({ id: superReactions.id })
        .from(superReactions)
        .where(eq(superReactions.reactionId, reactionId))
        .get();
      const respond = () => ({
        ...stateOf(tx, user.id, resolved),
        quota: superReactionQuota(tx, user.id, settings, allowance, now),
      });
      if (existing) return { value: respond(), created: false };
      const quota = superReactionQuota(tx, user.id, settings, allowance, now);
      if (quota.remaining !== null && quota.remaining <= 0) {
        throw new ApiFailure(409, "super_reaction_limit", "今天的超级回应用完了", {
          remaining: 0,
          resetsAt: quota.resetsAt,
        });
      }
      tx.insert(superReactions)
        .values({ id: randomId(), reactionId, groupId, userId: user.id, day: quota.day, createdAt: now })
        .run();
      return { value: respond(), created: true };
    },
    { behavior: "immediate" },
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** 问到的编号里我看过的那些：记过看过的，加上自己发的。按问的先后排，重复的只留一个。 */
function seenAmong(q: Q, groupId: string, userId: string, ids: readonly string[]): string[] {
  const unique = [...new Set(ids)];
  const viewed = q
    .select({ id: superReactionViews.superReactionId })
    .from(superReactionViews)
    .where(
      and(
        eq(superReactionViews.userId, userId),
        eq(superReactionViews.groupId, groupId),
        inArray(superReactionViews.superReactionId, unique),
      ),
    )
    .all();
  const mine = q
    .select({ id: superReactions.id })
    .from(superReactions)
    .where(
      and(eq(superReactions.userId, userId), eq(superReactions.groupId, groupId), inArray(superReactions.id, unique)),
    )
    .all();
  const seen = new Set([...viewed, ...mine].map((row) => row.id));
  return unique.filter((id) => seen.has(id));
}

/** 这个群里我看过其中哪些超级回应（FEY-C-37）。不是成员 403；没有的编号当作没看过。 */
export function superSeen(q: Q, groupId: string, userId: string, ids: readonly string[]): SuperSeenResponse {
  requireJoinedAt(q, groupId, userId);
  return { seen: seenAmong(q, groupId, userId, ids) };
}

/**
 * 记下我在这个群看过这些超级回应，跟着账号存：换手机、清缓存后不再自动播（FEY-C-37）。
 * 已记过的不重复记、不改时间。不是成员 403；有一个编号不是这个群的超级回应就 400，一条都不记。
 * 记完顺带清掉我超过保留天数、超过保留条数的旧记录。
 */
export function markSuperSeen(
  db: Db,
  groupId: string,
  userId: string,
  ids: readonly string[],
  settings: ReactionSettings,
  now: Date,
): SuperSeenResponse {
  const unique = [...new Set(ids)];
  return db.transaction(
    (tx) => {
      requireJoinedAt(tx, groupId, userId);
      const found =
        tx
          .select({ n: count() })
          .from(superReactions)
          .where(and(eq(superReactions.groupId, groupId), inArray(superReactions.id, unique)))
          .get()?.n ?? 0;
      if (found !== unique.length) throw invalidInput("没有这条超级回应");
      tx.insert(superReactionViews)
        .values(unique.map((id) => ({ userId, superReactionId: id, groupId, seenAt: now })))
        .onConflictDoNothing()
        .run();
      pruneSuperSeen(tx, userId, settings, now);
      return { seen: seenAmong(tx, groupId, userId, unique) };
    },
    { behavior: "immediate" },
  );
}

/** 只留我最近 superSeenDays 天、最新的 superSeenPerUser 条“看过”的记录。 */
function pruneSuperSeen(q: Q, userId: string, settings: ReactionSettings, now: Date): void {
  const keep = q
    .select({ rowid: sql<number>`${superReactionViews}.rowid` })
    .from(superReactionViews)
    .where(eq(superReactionViews.userId, userId))
    .orderBy(desc(superReactionViews.seenAt), desc(sql`${superReactionViews}.rowid`))
    .limit(settings.superSeenPerUser);
  q.delete(superReactionViews)
    .where(
      and(
        eq(superReactionViews.userId, userId),
        or(
          lt(superReactionViews.seenAt, new Date(now.getTime() - settings.superSeenDays * DAY_MS)),
          notInArray(sql`${superReactionViews}.rowid`, keep),
        ),
      ),
    )
    .run();
}

/** 退群时删掉我在这个群“看过”的记录；重新入群按没看过算。 */
export function deleteSuperSeen(q: Q, groupId: string, userId: string): void {
  q.delete(superReactionViews)
    .where(and(eq(superReactionViews.groupId, groupId), eq(superReactionViews.userId, userId)))
    .run();
}
