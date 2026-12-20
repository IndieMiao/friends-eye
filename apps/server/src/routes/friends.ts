import {
  type AcceptPullResponse,
  type CreateContactInvitesRequest,
  type CreateContactInvitesResponse,
  type CreatePullsRequest,
  FRIEND_API_PATHS,
  type FriendsResponse,
  type IncomingPullsResponse,
  type PullCandidatesResponse,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import {
  acceptPull,
  createPulls,
  declinePull,
  listFriends,
  listIncomingPulls,
  listPullCandidates,
} from "../domain/friends.js";
import { createContactInvites } from "../domain/invites.js";
import { requireSession } from "../http/session.js";
import type { RouteContext } from "./context.js";

type GroupParams = { Params: { groupId: string } };
type PullParams = { Params: { pullId: string } };

const idField = { type: "string", minLength: 1, maxLength: 64 } as const;

/** 通讯录邀请、好友列表与拉人进群（FEY-C-31）。都要登录；没有搜人、加好友的接口。 */
export function registerFriendRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db, settings } = ctx;

  app.post<GroupParams & { Body: CreateContactInvitesRequest }>(
    FRIEND_API_PATHS.contactInvites(":groupId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["count"],
          properties: { count: { type: "integer" } },
          // 只收份数：带了名字、号码等任何别的字段整个请求 400，不会被悄悄丢掉后照常成功。
          propertyNames: { enum: ["count"] },
        },
      },
    },
    async (request, reply): Promise<CreateContactInvitesResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = createContactInvites(db, request.params.groupId, user.id, request.body.count, settings, now);
      reply.code(201);
      return result;
    },
  );

  app.get(FRIEND_API_PATHS.friends, async (request): Promise<FriendsResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return listFriends(db, user.id);
  });

  app.get<GroupParams>(
    FRIEND_API_PATHS.pullCandidates(":groupId"),
    async (request): Promise<PullCandidatesResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return listPullCandidates(db, request.params.groupId, user.id, settings, now);
    },
  );

  app.post<GroupParams & { Body: CreatePullsRequest }>(
    FRIEND_API_PATHS.groupPulls(":groupId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["userIds"],
          properties: { userIds: { type: "array", minItems: 1, maxItems: 100, items: idField } },
          additionalProperties: false,
        },
      },
    },
    async (request, reply): Promise<PullCandidatesResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = createPulls(db, request.params.groupId, user.id, request.body.userIds, settings, now);
      reply.code(201);
      return result;
    },
  );

  app.get(FRIEND_API_PATHS.myPulls, async (request): Promise<IncomingPullsResponse> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return listIncomingPulls(db, user.id, now);
  });

  app.post<PullParams>(FRIEND_API_PATHS.acceptPull(":pullId"), async (request): Promise<AcceptPullResponse> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return acceptPull(db, request.params.pullId, user.id, now);
  });

  app.post<PullParams>(FRIEND_API_PATHS.declinePull(":pullId"), async (request, reply) => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    declinePull(db, request.params.pullId, user.id, now);
    return reply.code(204).send();
  });
}
