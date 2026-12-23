import {
  API_PATHS,
  type CreateGroupRequest,
  type CreateGroupResponse,
  type CreateInviteRequest,
  type CreateInviteResponse,
  GROUP_NAME_MAX_LENGTH,
  type GroupCreationResponse,
  type GroupDetail,
  type GroupWelcomeResponse,
  IMPRESSION_MAX_LENGTH,
  type InviteListResponse,
  type InviteSummary,
  type MyGroupsResponse,
  NICKNAME_MAX_LENGTH,
  type RenameGroupRequest,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import { createGroup, getGroupDetail, getWelcome, listMyGroups, renameGroup } from "../domain/groups.js";
import { createInvite, listMyInvites, revokeInvite } from "../domain/invites.js";
import { readNewCredentials } from "../domain/passwords.js";
import { currentSession, requireSession, setSessionCookie } from "../http/session.js";
import { codeField, emailField, passwordField, type RouteContext, textField } from "./context.js";

type GroupParams = { Params: { groupId: string } };

/** 群相关接口。除了建群和读建群设置，其余都要求登录且是该群成员（见 requireMember）。 */
export function registerGroupRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db, settings } = ctx;

  app.get(
    API_PATHS.groupCreation,
    async (): Promise<GroupCreationResponse> => ({
      groupCodeRequired: settings.groupCodeRequired,
    }),
  );

  app.post<{ Body: CreateGroupRequest }>(
    API_PATHS.createGroup,
    {
      schema: {
        body: {
          type: "object",
          required: settings.groupCodeRequired ? ["groupCode", "name"] : ["name"],
          properties: {
            groupCode: codeField,
            name: textField(GROUP_NAME_MAX_LENGTH),
            nickname: textField(NICKNAME_MAX_LENGTH),
            email: emailField,
            password: passwordField,
          },
        },
      },
    },
    async (request, reply): Promise<CreateGroupResponse> => {
      const now = ctx.now();
      ctx.limiter.hit(request.ip, now.getTime());
      const session = currentSession(db, request, now);
      const credentials = session ? null : await readNewCredentials(request.body, settings);
      const result = createGroup(
        db,
        {
          groupCode: settings.groupCodeRequired ? (request.body.groupCode ?? "") : null,
          name: request.body.name,
          nickname: request.body.nickname,
          currentUser: session?.user ?? null,
          credentials,
        },
        now,
        settings.sessionTtlDays,
      );
      if (result.sessionToken) setSessionCookie(reply, result.sessionToken, settings);
      reply.code(201);
      return result.response;
    },
  );

  app.get(API_PATHS.myGroups, async (request): Promise<MyGroupsResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return { groups: listMyGroups(db, user.id) };
  });

  app.get<GroupParams>(API_PATHS.group(":groupId"), async (request): Promise<GroupDetail> => {
    const { user } = requireSession(db, request, ctx.now());
    return getGroupDetail(db, request.params.groupId, user.id);
  });

  app.put<GroupParams & { Body: RenameGroupRequest }>(
    API_PATHS.groupName(":groupId"),
    {
      schema: {
        body: { type: "object", required: ["name"], properties: { name: textField(GROUP_NAME_MAX_LENGTH) } },
      },
    },
    async (request): Promise<GroupDetail> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return renameGroup(db, request.params.groupId, user, request.body.name, now);
    },
  );

  app.get<GroupParams>(API_PATHS.groupWelcome(":groupId"), async (request): Promise<GroupWelcomeResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return getWelcome(db, request.params.groupId, user.id);
  });

  app.get<GroupParams>(API_PATHS.groupInvites(":groupId"), async (request): Promise<InviteListResponse> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return { invites: listMyInvites(db, request.params.groupId, user.id, now) };
  });

  app.post<GroupParams & { Body: CreateInviteRequest | undefined }>(
    API_PATHS.groupInvites(":groupId"),
    {
      schema: {
        body: {
          type: ["object", "null"],
          properties: {
            maxUses: { type: "integer" },
            ttlDays: { type: "integer" },
            impression: textField(IMPRESSION_MAX_LENGTH),
          },
        },
      },
    },
    async (request, reply): Promise<CreateInviteResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = createInvite(db, request.params.groupId, user.id, request.body ?? {}, settings, now);
      reply.code(201);
      return result;
    },
  );

  app.post<{ Params: { groupId: string; inviteId: string } }>(
    API_PATHS.revokeInvite(":groupId", ":inviteId"),
    async (request): Promise<InviteSummary> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return revokeInvite(db, request.params.groupId, request.params.inviteId, user.id, now);
    },
  );
}
