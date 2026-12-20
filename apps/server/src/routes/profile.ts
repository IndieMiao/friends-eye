import {
  type MemberProfileResponse,
  type MyProfileResponse,
  type OwnProfileEntry,
  PROFILE_API_PATHS,
  PROFILE_STORY_MAX_LENGTH,
  PROFILE_TAG_MAX_LENGTH,
  type ProfileInboxResponse,
  type SendProfileEntryRequest,
  type SentEntriesResponse,
  type SentProfileEntry,
} from "@friends-eye/shared";
import type { FastifyInstance } from "fastify";
import {
  acceptEntry,
  declineEntry,
  getMemberProfile,
  getMyProfile,
  hideEntry,
  listInbox,
  listSentEntries,
  removeEntry,
  sendProfileEntry,
  unhideEntry,
  withdrawSentEntry,
} from "../domain/profile.js";
import { requireSession } from "../http/session.js";
import { type RouteContext, textField } from "./context.js";

type MemberParams = { Params: { groupId: string; userId: string } };
type EntryParams = { Params: { entryId: string } };

const idField = { type: "string", minLength: 1, maxLength: 64 } as const;
const clientIdField = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" } as const;

/**
 * 朋友投稿与“关于我”（FEY-C-21）。都要登录。
 * 本人这边只有收下、不收、隐藏、恢复、移除；没有自填简介、标签或改写朋友原话的接口。
 */
export function registerProfileRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db } = ctx;

  app.post<MemberParams & { Body: SendProfileEntryRequest }>(
    PROFILE_API_PATHS.memberProfileEntries(":groupId", ":userId"),
    {
      schema: {
        body: {
          type: "object",
          properties: {
            text: textField(PROFILE_STORY_MAX_LENGTH),
            source: {
              type: "object",
              required: ["kind", "id"],
              properties: { kind: { type: "string", enum: ["message", "comment", "photo"] }, id: idField },
              additionalProperties: false,
            },
            tag: textField(PROFILE_TAG_MAX_LENGTH),
            clientId: clientIdField,
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply): Promise<SentProfileEntry> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const { groupId, userId } = request.params;
      const result = sendProfileEntry(db, groupId, userId, user, request.body ?? {}, now);
      reply.code(result.created ? 201 : 200);
      return result.value;
    },
  );

  app.get<MemberParams>(
    PROFILE_API_PATHS.memberProfile(":groupId", ":userId"),
    async (request): Promise<MemberProfileResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      return getMemberProfile(db, request.params.groupId, request.params.userId, user.id);
    },
  );

  app.get(PROFILE_API_PATHS.myProfile, async (request): Promise<MyProfileResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return getMyProfile(db, user);
  });

  app.get(PROFILE_API_PATHS.myInbox, async (request): Promise<ProfileInboxResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return listInbox(db, user.id);
  });

  app.post<EntryParams>(PROFILE_API_PATHS.acceptEntry(":entryId"), async (request): Promise<OwnProfileEntry> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return acceptEntry(db, user.id, request.params.entryId, now);
  });

  app.post<EntryParams>(PROFILE_API_PATHS.declineEntry(":entryId"), async (request, reply) => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    declineEntry(db, user.id, request.params.entryId, now);
    return reply.code(204).send();
  });

  app.post<EntryParams>(PROFILE_API_PATHS.hideEntry(":entryId"), async (request): Promise<OwnProfileEntry> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return hideEntry(db, user.id, request.params.entryId, now);
  });

  app.post<EntryParams>(PROFILE_API_PATHS.unhideEntry(":entryId"), async (request): Promise<OwnProfileEntry> => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    return unhideEntry(db, user.id, request.params.entryId, now);
  });

  app.delete<EntryParams>(PROFILE_API_PATHS.removeEntry(":entryId"), async (request, reply) => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    removeEntry(db, user.id, request.params.entryId, now);
    return reply.code(204).send();
  });

  app.get(PROFILE_API_PATHS.sentEntries, async (request): Promise<SentEntriesResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return listSentEntries(db, user.id);
  });

  app.delete<EntryParams>(PROFILE_API_PATHS.withdrawSentEntry(":entryId"), async (request, reply) => {
    const { user } = requireSession(db, request, ctx.now());
    withdrawSentEntry(db, user.id, request.params.entryId);
    return reply.code(204).send();
  });
}
