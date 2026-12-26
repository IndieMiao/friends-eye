/**
 * 群活动「这关怎么过？」里围绕已揭晓答案的互动（FEY-C-105）：表情回应、本局笑点、引用到群聊、举报和隐藏的读取部分。
 * 写操作（贴表情、隐藏、举报）在 games.ts，和对局的版本号一起改；这里只有不依赖对局推进的查询，时间线也会用到。
 *
 * - 回应只有 GAME_ANSWER_REACTIONS 那四个表情，不影响计分，不发通知。
 * - 本局笑点按“不同群友”算：同一人贴几个表情只算一人，作者自己的不算；结算时定下来，之后不重排。
 * - 引用只存答案编号，读的时候按答案当时的状态给内容：原答案被隐藏、对局过了回看期后只剩占位，旧消息也拿不到原文。
 */
import {
  type AuthorRef,
  GAME_ANSWER_REACTIONS,
  type GameAnswerReaction,
  type GameAnswerReactionEmoji,
  type GameQuote,
} from "@friends-eye/shared";
import { eq, inArray, sql } from "drizzle-orm";
import { gameAnswerReactions, gameAnswers, gameRounds, gameSeats, games, users } from "../db/schema.js";
import type { Q } from "./accounts.js";
import { ApiFailure } from "./errors.js";

export const isGameAnswerEmoji = (emoji: string): emoji is GameAnswerReactionEmoji =>
  (GAME_ANSWER_REACTIONS as readonly string[]).includes(emoji);

/** 四个表情都列出来（没人贴的计 0），按固定顺序。 */
export function emptyReactions(): GameAnswerReaction[] {
  return GAME_ANSWER_REACTIONS.map((emoji) => ({ emoji, count: 0, mine: false }));
}

/** 若干份答案上的回应计数；viewerId 用来标出哪些是我贴的。 */
export function loadAnswerReactions(
  q: Q,
  answerIds: readonly string[],
  viewerId: string,
): Map<string, GameAnswerReaction[]> {
  const out = new Map<string, GameAnswerReaction[]>();
  if (answerIds.length === 0) return out;
  const rows = q
    .select({
      answerId: gameAnswerReactions.answerId,
      emoji: gameAnswerReactions.emoji,
      count: sql<number>`count(*)`,
      mine: sql<number>`sum(case when ${gameAnswerReactions.userId} = ${viewerId} then 1 else 0 end)`,
    })
    .from(gameAnswerReactions)
    .where(inArray(gameAnswerReactions.answerId, [...answerIds]))
    .groupBy(gameAnswerReactions.answerId, gameAnswerReactions.emoji)
    .all();
  for (const row of rows) {
    if (!isGameAnswerEmoji(row.emoji)) continue;
    const list = out.get(row.answerId) ?? emptyReactions();
    const item = list.find((reaction) => reaction.emoji === row.emoji);
    if (item) {
      item.count = Number(row.count);
      item.mine = Number(row.mine) > 0;
    }
    out.set(row.answerId, list);
  }
  return out;
}

/**
 * 选本局笑点：已揭晓各轮里交了卷、没被隐藏的答案，按回应过它的不同群友人数（作者自己不算）取最多的；
 * 一样多时取轮次在前、座位靠前的。一个回应都没有时为 null。
 */
export function pickHighlight(q: Q, gameId: string): { answerId: string; reactors: number } | null {
  const row = q.get<{ answerId: string; reactors: number }>(sql`
    select ${gameAnswers.id} as answerId, count(distinct ${gameAnswerReactions.userId}) as reactors
    from ${gameAnswers}
    inner join ${gameRounds} on ${gameRounds.id} = ${gameAnswers.roundId}
    inner join ${gameAnswerReactions} on ${gameAnswerReactions.answerId} = ${gameAnswers.id}
      and ${gameAnswerReactions.userId} <> ${gameAnswers.userId}
    left join ${gameSeats} on ${gameSeats.gameId} = ${gameRounds.gameId} and ${gameSeats.userId} = ${gameAnswers.userId}
    where ${gameRounds.gameId} = ${gameId} and ${gameRounds.status} = 'revealed'
      and ${gameAnswers.status} = 'submitted' and ${gameAnswers.hiddenAt} is null
    group by ${gameAnswers.id}
    order by reactors desc, ${gameRounds.roundNo} asc, ${gameSeats.seatNo} asc
    limit 1`);
  if (!row || Number(row.reactors) === 0) return null;
  return { answerId: row.answerId, reactors: Number(row.reactors) };
}

/** 一份答案连同它所在的轮次和对局。 */
function answerWithGame(q: Q, answerId: string) {
  return q
    .select({ answer: gameAnswers, round: gameRounds, game: games })
    .from(gameAnswers)
    .innerJoin(gameRounds, eq(gameRounds.id, gameAnswers.roundId))
    .innerJoin(games, eq(games.id, gameRounds.gameId))
    .where(eq(gameAnswers.id, answerId))
    .get();
}

const answerNotFound = () => new ApiFailure(404, "not_found", "找不到这份答案");

/**
 * 群里某局某份已揭晓、交了卷的答案（回应、举报、隐藏、引用都只对这样的答案）：
 * 对局不在这个群、过了回看期、这一轮没揭晓、跳过的，一律 404。调用前先确认请求的人是群成员。
 */
export function revealedAnswerIn(q: Q, groupId: string, gameId: string, answerId: string, now: Date) {
  const found = answerWithGame(q, answerId);
  if (!found || found.game.id !== gameId || found.game.groupId !== groupId) throw answerNotFound();
  if (found.game.expiresAt !== null && found.game.expiresAt.getTime() <= now.getTime()) throw answerNotFound();
  if (found.round.status !== "revealed" || found.answer.status !== "submitted") throw answerNotFound();
  return found;
}

/** 引用前的检查：发的人看得到这份答案、没被隐藏。返回答案编号存进消息。 */
export function quotableAnswer(q: Q, groupId: string, ref: { gameId: string; answerId: string }, now: Date): string {
  const { answer } = revealedAnswerIn(q, groupId, ref.gameId, ref.answerId, now);
  if (answer.hiddenAt !== null) throw new ApiFailure(409, "game_answer_hidden", "这条内容已被隐藏");
  return answer.id;
}

/**
 * 消息上挂着的引用小卡：按答案和对局现在的状态给内容。
 * 被隐藏的只给题名和占位；对局过了回看期的（FEY-C-111）和面板一样按“不存在”处理，也只给题名和占位，不给作者、原文和结局。
 */
export function loadGameQuotes(q: Q, answerIds: readonly string[], now: Date): Map<string, GameQuote> {
  const out = new Map<string, GameQuote>();
  if (answerIds.length === 0) return out;
  const rows = q
    .select({ answer: gameAnswers, round: gameRounds, expiresAt: games.expiresAt, nickname: users.nickname })
    .from(gameAnswers)
    .innerJoin(gameRounds, eq(gameRounds.id, gameAnswers.roundId))
    .innerJoin(games, eq(games.id, gameRounds.gameId))
    .innerJoin(users, eq(users.id, gameAnswers.userId))
    .where(inArray(gameAnswers.id, [...new Set(answerIds)]))
    .all();
  for (const { answer, round, expiresAt, nickname } of rows) {
    const hidden = answer.hiddenAt !== null || answer.status !== "submitted";
    const expired = expiresAt !== null && expiresAt.getTime() <= now.getTime();
    const shown = !hidden && !expired;
    const author: AuthorRef = { id: answer.userId, nickname };
    out.set(answer.id, {
      gameId: round.gameId,
      roundId: round.id,
      roundNo: round.roundNo,
      answerId: answer.id,
      title: round.scenarioTitle,
      hidden,
      expired,
      author: shown ? author : null,
      text: shown ? answer.text : null,
      verdict: shown ? answer.verdict : null,
      ending: shown ? answer.ending : null,
    });
  }
  return out;
}
