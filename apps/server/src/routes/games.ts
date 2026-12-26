import {
  GAME_ANSWER_REACTIONS,
  GAME_API_PATHS,
  type GameAnswerReactionRequest,
  type GameAnswerReportRequest,
  type GameAnswerReportResponse,
  type GameAnswerRequest,
  type GameAnswerResponse,
  type GameScenarioReportRequest,
  type GameScenarioReportResponse,
  type GameSnapshot,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { requireSession } from "../http/session.js";
import { type RouteContext, textField } from "./context.js";

type GroupParams = { Params: { groupId: string } };
type GameParams = { Params: { groupId: string; gameId: string } };
type AnswerParams = { Params: { groupId: string; gameId: string; answerId: string } };

/** 手机端为每次提交生成的编号，重发时用来认出同一次提交。 */
const requestIdField = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } as const;
const idField = { type: "string", minLength: 1, maxLength: 64 } as const;

/**
 * 群活动「这关怎么过？」的接口（FEY-C-100）。都要求登录且是该群成员，不是成员（含群不存在）一律 403。
 * 写操作返回操作后的快照；快照只含请求者有权看的内容（见 domain/games.ts 的 getGameSnapshot）。
 */
export function registerGameRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db, games } = ctx;

  app.get<GroupParams>(GAME_API_PATHS.groupGame(":groupId"), async (request): Promise<GameSnapshot> => {
    const { user } = requireSession(db, request, ctx.now());
    return games.snapshot(request.params.groupId, null, user.id);
  });

  app.post<GroupParams>(GAME_API_PATHS.groupGame(":groupId"), async (request, reply): Promise<GameSnapshot> => {
    const { user } = requireSession(db, request, ctx.now());
    const result = games.create(request.params.groupId, user.id);
    reply.code(result.created ? 201 : 200);
    return games.snapshot(request.params.groupId, result.gameId, user.id);
  });

  app.get<GameParams>(GAME_API_PATHS.game(":groupId", ":gameId"), async (request): Promise<GameSnapshot> => {
    const { user } = requireSession(db, request, ctx.now());
    return games.snapshot(request.params.groupId, request.params.gameId, user.id);
  });

  /** 报名、退出、开始、取消、中止：做完返回最新快照。 */
  const action = (
    path: (groupId: string, gameId: string) => string,
    run: (groupId: string, gameId: string, userId: string) => unknown,
  ) =>
    app.post<GameParams>(path(":groupId", ":gameId"), async (request): Promise<GameSnapshot> => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, gameId } = request.params;
      run(groupId, gameId, user.id);
      return games.snapshot(groupId, gameId, user.id);
    });
  action(GAME_API_PATHS.join, (groupId, gameId, userId) => games.join(groupId, gameId, userId));
  action(GAME_API_PATHS.leave, (groupId, gameId, userId) => games.leave(groupId, gameId, userId));
  action(GAME_API_PATHS.start, (groupId, gameId, userId) => games.start(groupId, gameId, userId));
  action(GAME_API_PATHS.cancel, (groupId, gameId, userId) => games.cancel(groupId, gameId, userId));
  action(GAME_API_PATHS.abort, (groupId, gameId, userId) => games.abort(groupId, gameId, userId));

  app.post<GameParams & { Body: GameAnswerRequest }>(
    GAME_API_PATHS.answers(":groupId", ":gameId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["roundId", "requestId"],
          additionalProperties: false,
          properties: {
            roundId: idField,
            requestId: requestIdField,
            text: textField(ctx.games.env.rules.answerMaxLength),
            skip: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply): Promise<GameAnswerResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, gameId } = request.params;
      const result = games.answer(groupId, gameId, user.id, request.body);
      reply.code(result.created ? 201 : 200);
      return { receipt: result.receipt, snapshot: games.snapshot(groupId, gameId, user.id) };
    },
  );

  /** 举报某一轮的题目（FEY-C-106）：新题被举报到门槛就下架。 */
  app.post<GameParams & { Body: GameScenarioReportRequest }>(
    GAME_API_PATHS.scenarioReports(":groupId", ":gameId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["roundId"],
          additionalProperties: false,
          properties: { roundId: idField },
        },
      },
    },
    async (request, reply): Promise<GameScenarioReportResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, gameId } = request.params;
      const result = games.reportScenario(groupId, gameId, user.id, request.body.roundId);
      reply.code(result.created ? 201 : 200);
      return { reported: true };
    },
  );

  /** 给已揭晓的答案贴表情或撤回（FEY-C-105）：按要的状态写，返回最新快照。 */
  app.post<AnswerParams & { Body: GameAnswerReactionRequest }>(
    GAME_API_PATHS.answerReactions(":groupId", ":gameId", ":answerId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["emoji", "active"],
          additionalProperties: false,
          properties: { emoji: { type: "string", enum: [...GAME_ANSWER_REACTIONS] }, active: { type: "boolean" } },
        },
      },
    },
    async (request): Promise<GameSnapshot> => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, gameId, answerId } = request.params;
      games.react(groupId, gameId, answerId, user.id, request.body);
      return games.snapshot(groupId, gameId, user.id);
    },
  );

  /** 群创建者隐藏一份已揭晓的答案（FEY-C-105），返回最新快照。 */
  app.post<AnswerParams>(
    GAME_API_PATHS.answerHide(":groupId", ":gameId", ":answerId"),
    async (request): Promise<GameSnapshot> => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, gameId, answerId } = request.params;
      games.hide(groupId, gameId, answerId, user.id);
      return games.snapshot(groupId, gameId, user.id);
    },
  );

  /** 举报已揭晓的答案或它的 AI 结局（FEY-C-105）：新记下 201，同一人重复举报同一处 200。 */
  app.post<AnswerParams & { Body: GameAnswerReportRequest }>(
    GAME_API_PATHS.answerReports(":groupId", ":gameId", ":answerId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["part"],
          additionalProperties: false,
          properties: { part: { type: "string", enum: ["answer", "ending"] } },
        },
      },
    },
    async (request, reply): Promise<GameAnswerReportResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, gameId, answerId } = request.params;
      const result = games.reportAnswer(groupId, gameId, answerId, user.id, request.body.part);
      reply.code(result.created ? 201 : 200);
      return { reported: true };
    },
  );
}
