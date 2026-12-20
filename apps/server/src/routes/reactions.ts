import {
  CODEWORD_DESCRIPTION_MAX_LENGTH,
  CODEWORD_MEANING_MAX_LENGTH,
  type Codeword,
  type CodewordListResponse,
  type MarkSuperSeenRequest,
  REACTION_API_PATHS,
  REACTION_DEFAULTS,
  REACTION_TARGET_TYPES,
  type ReactionRosterResponse,
  type ReactionStateResponse,
  type ReactionTargetType,
  type ReactRequest,
  type SaveCodewordRequest,
  type SetReactionsClosedRequest,
  type SuperReactionQuota,
  type SuperReactionResponse,
  type SuperSeenResponse,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { createCodeword, deleteCodeword, listCodewords, updateCodeword } from "../domain/codewords.js";
import { invalidInput } from "../domain/errors.js";
import {
  addReaction,
  getReactionRoster,
  removeEmoji,
  setReactionsClosed,
  withdrawReaction,
} from "../domain/reactions.js";
import { markSuperSeen, sendSuperReaction, superReactionQuota, superSeen } from "../domain/super-reactions.js";
import { requireSession } from "../http/session.js";
import { type RouteContext, textField } from "./context.js";

type TargetParams = { Params: { groupId: string; targetType: ReactionTargetType; targetId: string } };
type CodewordParams = { Params: { groupId: string; codewordId: string } };

const TARGET_PATH = [":groupId", ":targetType" as ReactionTargetType, ":targetId"] as const;
const idField = { type: "string", minLength: 1, maxLength: 64 } as const;
const targetParams = {
  type: "object",
  properties: {
    groupId: { type: "string" },
    targetType: { type: "string", enum: [...REACTION_TARGET_TYPES] },
    targetId: idField,
  },
} as const;
/** 表情：最长的组合表情（如带肤色的多人组合）也在 64 个 UTF-16 单位以内。 */
const emojiBody = {
  type: "object",
  required: ["emoji"],
  properties: { emoji: { type: "string", minLength: 1, maxLength: 64 } },
} as const;
const codewordBody = {
  type: "object",
  required: ["emoji", "meaning"],
  properties: {
    emoji: { type: "string", minLength: 1, maxLength: 64 },
    meaning: textField(CODEWORD_MEANING_MAX_LENGTH),
    description: { anyOf: [textField(CODEWORD_DESCRIPTION_MAX_LENGTH), { type: "null" }] },
  },
} as const;

const SUPER_SEEN_MAX = REACTION_DEFAULTS.superSeenPerRequest;
const superSeenBody = {
  type: "object",
  required: ["ids"],
  properties: { ids: { type: "array", minItems: 1, maxItems: SUPER_SEEN_MAX, items: idField } },
} as const;
const superSeenQuery = {
  type: "object",
  required: ["ids"],
  properties: { ids: { type: "string", minLength: 1, maxLength: SUPER_SEEN_MAX * (idField.maxLength + 1) } },
  additionalProperties: false,
} as const;

/** 地址里逗号分开的超级回应编号：1 到 superSeenPerRequest 个，每个 1 到 64 个字符。 */
function superSeenIds(raw: string): string[] {
  const ids = raw.split(",");
  if (ids.length > SUPER_SEEN_MAX || ids.some((id) => id.length < 1 || id.length > idField.maxLength)) {
    throw invalidInput(`一次最多问 ${SUPER_SEEN_MAX} 条超级回应`);
  }
  return ids;
}

const targetOf = (params: TargetParams["Params"]) => ({ type: params.targetType, id: params.targetId });

/** 表情回应、超级回应和本群暗号接口。都要求登录、是该群成员，内容要对当前用户可见。 */
export function registerReactionRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db } = ctx;

  app.get<TargetParams>(
    REACTION_API_PATHS.reactions(...TARGET_PATH),
    { schema: { params: targetParams } },
    async (request): Promise<ReactionRosterResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      return getReactionRoster(db, request.params.groupId, targetOf(request.params), user.id);
    },
  );

  // 新点的返回 201，之前已经点过的返回 200（重复点只计一次）。
  app.post<TargetParams & { Body: ReactRequest }>(
    REACTION_API_PATHS.reactions(...TARGET_PATH),
    { schema: { params: targetParams, body: emojiBody } },
    async (request, reply): Promise<ReactionStateResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const { groupId } = request.params;
      const result = addReaction(
        db,
        groupId,
        targetOf(request.params),
        user,
        request.body.emoji,
        ctx.reactionSettings,
        now,
      );
      reply.code(result.created ? 201 : 200);
      return result.value;
    },
  );

  // 新用掉一次的返回 201；这条回应上已经有超级回应的返回 200，不再扣次数。次数用完 409 super_reaction_limit。
  app.post<TargetParams & { Body: ReactRequest }>(
    REACTION_API_PATHS.superReaction(...TARGET_PATH),
    { schema: { params: targetParams, body: emojiBody } },
    async (request, reply): Promise<SuperReactionResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = sendSuperReaction(
        db,
        request.params.groupId,
        targetOf(request.params),
        user,
        request.body.emoji,
        ctx.reactionSettings,
        ctx.superReactionAllowance,
        now,
      );
      reply.code(result.created ? 201 : 200);
      return result.value;
    },
  );

  app.get(REACTION_API_PATHS.mySuperReactions, async (request): Promise<SuperReactionQuota> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return superReactionQuota(db, user.id, ctx.reactionSettings, ctx.superReactionAllowance, now);
  });

  // 我在这个群看过哪些超级回应，跟着账号存（FEY-C-37）。
  app.get<{ Params: { groupId: string }; Querystring: { ids: string } }>(
    REACTION_API_PATHS.superSeen(":groupId"),
    { schema: { querystring: superSeenQuery } },
    async (request): Promise<SuperSeenResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      return superSeen(db, request.params.groupId, user.id, superSeenIds(request.query.ids));
    },
  );

  app.post<{ Params: { groupId: string }; Body: MarkSuperSeenRequest }>(
    REACTION_API_PATHS.superSeen(":groupId"),
    { schema: { body: superSeenBody } },
    async (request): Promise<SuperSeenResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return markSuperSeen(db, request.params.groupId, user.id, request.body.ids, ctx.reactionSettings, now);
    },
  );

  app.post<TargetParams & { Body: ReactRequest }>(
    REACTION_API_PATHS.withdraw(...TARGET_PATH),
    { schema: { params: targetParams, body: emojiBody } },
    async (request): Promise<ReactionStateResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return withdrawReaction(db, request.params.groupId, targetOf(request.params), user, request.body.emoji, now);
    },
  );

  app.post<TargetParams & { Body: ReactRequest }>(
    REACTION_API_PATHS.remove(...TARGET_PATH),
    { schema: { params: targetParams, body: emojiBody } },
    async (request): Promise<ReactionStateResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return removeEmoji(db, request.params.groupId, targetOf(request.params), user, request.body.emoji, now);
    },
  );

  app.put<TargetParams & { Body: SetReactionsClosedRequest }>(
    REACTION_API_PATHS.closed(...TARGET_PATH),
    {
      schema: {
        params: targetParams,
        body: { type: "object", required: ["closed"], properties: { closed: { type: "boolean" } } },
      },
    },
    async (request): Promise<ReactionStateResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const { groupId } = request.params;
      return setReactionsClosed(db, groupId, targetOf(request.params), user, request.body.closed, now);
    },
  );

  app.get<{ Params: { groupId: string } }>(
    REACTION_API_PATHS.codewords(":groupId"),
    async (request): Promise<CodewordListResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      return listCodewords(db, request.params.groupId, user.id, ctx.reactionSettings);
    },
  );

  app.post<{ Params: { groupId: string }; Body: SaveCodewordRequest }>(
    REACTION_API_PATHS.codewords(":groupId"),
    { schema: { body: codewordBody } },
    async (request, reply): Promise<Codeword> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      reply.code(201);
      return createCodeword(db, request.params.groupId, user, request.body, ctx.reactionSettings, now);
    },
  );

  app.put<CodewordParams & { Body: SaveCodewordRequest }>(
    REACTION_API_PATHS.codeword(":groupId", ":codewordId"),
    { schema: { body: codewordBody } },
    async (request): Promise<Codeword> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const { groupId, codewordId } = request.params;
      return updateCodeword(db, groupId, codewordId, user, request.body, ctx.reactionSettings, now);
    },
  );

  app.delete<CodewordParams>(REACTION_API_PATHS.codeword(":groupId", ":codewordId"), async (request, reply) => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    const { groupId, codewordId } = request.params;
    deleteCodeword(db, groupId, codewordId, user, ctx.reactionSettings, now);
    return reply.code(204).send();
  });
}
