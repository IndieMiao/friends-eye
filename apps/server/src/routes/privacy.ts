import {
  type CreateReportRequest,
  type EntryRecipientsResponse,
  type GroupEntrySetting,
  type MyReport,
  type MyReportsResponse,
  type PhotoComment,
  type PhotoRemovalResponse,
  PRIVACY_API_PATHS,
  type PrivacySettingsResponse,
  REACTION_TARGET_TYPES,
  REPORT_NOTE_MAX_LENGTH,
  REPORT_REASONS,
  REPORT_TARGET_KINDS,
  type SetGroupEntriesRequest,
  type TimelineItem,
} from "@friends-eye/shared";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { handleMemberLeftGroup } from "../domain/games.js";
import { leaveGroup } from "../domain/groups.js";
import { batchFileIds } from "../domain/photo-batches.js";
import {
  blockUser,
  getGroupEntrySetting,
  getPrivacySettings,
  listEntryRecipients,
  refuseAuthor,
  setGroupEntrySetting,
  unblockUser,
  unrefuseAuthor,
} from "../domain/privacy.js";
import { createReport, listMyReports } from "../domain/reports.js";
import { requestPhotoRemoval, withdrawComment, withdrawMessage, withdrawPhoto } from "../domain/withdraw.js";
import { requireSession } from "../http/session.js";
import { type RouteContext, textField } from "./context.js";

type GroupParams = { Params: { groupId: string } };
type UserParams = { Params: { userId: string } };
type PhotoParams = { Params: { groupId: string; photoId: string } };

const idField = { type: "string", minLength: 1, maxLength: 64 } as const;
/** 只认 JSON 的 true、false：不写 type，校验时就不会把 "true"、1、null 转成布尔值。 */
const strictBoolean = { enum: [true, false] } as const;

/**
 * 撤回或移除照片后删掉磁盘上的原图和缩略图，一批照片（FEY-C-87）整批删。数据库已经提交，读取早就 403 了；
 * 删文件失败只记日志，不让请求失败（再撤回一次会重试删除）。
 */
async function removePhotoFiles(ctx: RouteContext, photoId: string | null, log: FastifyBaseLogger): Promise<void> {
  if (photoId === null) return;
  for (const fileId of batchFileIds(ctx.db, photoId)) {
    try {
      await ctx.photoStore.remove(fileId);
    } catch (error) {
      log.error({ err: error, photoId, fileId }, "撤回的照片文件没删掉");
    }
  }
}

/** 隐私设置、屏蔽、举报、撤回与退群（FEY-C-23）。都要登录。 */
export function registerPrivacyRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db } = ctx;

  app.get(PRIVACY_API_PATHS.privacy, async (request): Promise<PrivacySettingsResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return getPrivacySettings(db, user.id);
  });

  app.get<GroupParams>(PRIVACY_API_PATHS.groupEntries(":groupId"), async (request): Promise<GroupEntrySetting> => {
    const { user } = requireSession(db, request, ctx.now());
    return getGroupEntrySetting(db, request.params.groupId, user.id);
  });

  app.put<GroupParams & { Body: SetGroupEntriesRequest }>(
    PRIVACY_API_PATHS.groupEntries(":groupId"),
    {
      schema: {
        body: {
          type: "object",
          properties: { entriesOpen: strictBoolean, newMembersSeeEarlier: strictBoolean },
          anyOf: [{ required: ["entriesOpen"] }, { required: ["newMembersSeeEarlier"] }],
          additionalProperties: false,
        },
      },
    },
    async (request): Promise<GroupEntrySetting> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return setGroupEntrySetting(db, request.params.groupId, user.id, request.body, now);
    },
  );

  app.put<UserParams>(PRIVACY_API_PATHS.refusal(":userId"), async (request, reply) => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    refuseAuthor(db, user.id, request.params.userId, now);
    return reply.code(204).send();
  });

  app.delete<UserParams>(PRIVACY_API_PATHS.refusal(":userId"), async (request, reply) => {
    const { user } = requireSession(db, request, ctx.now());
    unrefuseAuthor(db, user.id, request.params.userId);
    return reply.code(204).send();
  });

  app.put<UserParams>(PRIVACY_API_PATHS.block(":userId"), async (request, reply) => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    blockUser(db, user.id, request.params.userId, now);
    return reply.code(204).send();
  });

  app.delete<UserParams>(PRIVACY_API_PATHS.block(":userId"), async (request, reply) => {
    const { user } = requireSession(db, request, ctx.now());
    unblockUser(db, user.id, request.params.userId);
    return reply.code(204).send();
  });

  app.get<GroupParams>(
    PRIVACY_API_PATHS.entryRecipients(":groupId"),
    async (request): Promise<EntryRecipientsResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      return listEntryRecipients(db, request.params.groupId, user.id);
    },
  );

  app.post<GroupParams>(PRIVACY_API_PATHS.leaveGroup(":groupId"), async (request, reply) => {
    const now = ctx.now();
    const { user } = requireSession(db, request, now);
    const groupId = request.params.groupId;
    leaveGroup(db, groupId, user.id, now, (tx) => handleMemberLeftGroup(tx, ctx.games.env, groupId, user.id, now));
    ctx.games.resumeJudging();
    return reply.code(204).send();
  });

  app.post<{ Params: { groupId: string; messageId: string } }>(
    PRIVACY_API_PATHS.withdrawMessage(":groupId", ":messageId"),
    async (request): Promise<TimelineItem> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = withdrawMessage(db, request.params.groupId, request.params.messageId, user, now);
      await removePhotoFiles(ctx, result.removedPhotoId, request.log);
      return result.item;
    },
  );

  app.post<PhotoParams>(
    PRIVACY_API_PATHS.withdrawPhoto(":groupId", ":photoId"),
    async (request): Promise<TimelineItem> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = withdrawPhoto(db, request.params.groupId, request.params.photoId, user, now);
      await removePhotoFiles(ctx, result.removedPhotoId, request.log);
      return result.item;
    },
  );

  app.post<{ Params: { groupId: string; photoId: string; commentId: string } }>(
    PRIVACY_API_PATHS.withdrawComment(":groupId", ":photoId", ":commentId"),
    async (request): Promise<PhotoComment> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const { groupId, photoId, commentId } = request.params;
      return withdrawComment(db, groupId, photoId, commentId, user, now);
    },
  );

  app.post<PhotoParams>(
    PRIVACY_API_PATHS.photoRemovalRequest(":groupId", ":photoId"),
    async (request): Promise<PhotoRemovalResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = requestPhotoRemoval(db, request.params.groupId, request.params.photoId, user, now);
      await removePhotoFiles(ctx, result.removedPhotoId, request.log);
      return result.response;
    },
  );

  app.post<GroupParams & { Body: CreateReportRequest }>(
    PRIVACY_API_PATHS.groupReports(":groupId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["target", "reason"],
          properties: {
            target: {
              type: "object",
              required: ["kind"],
              properties: {
                kind: { type: "string", enum: [...REPORT_TARGET_KINDS] },
                id: idField,
                targetType: { type: "string", enum: [...REACTION_TARGET_TYPES] },
                emoji: { type: "string", minLength: 1, maxLength: 64 },
                userId: idField,
              },
              additionalProperties: false,
            },
            reason: { type: "string", enum: [...REPORT_REASONS] },
            note: textField(REPORT_NOTE_MAX_LENGTH),
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply): Promise<MyReport> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const result = createReport(db, request.params.groupId, user, request.body, now);
      reply.code(result.created ? 201 : 200);
      return result.value;
    },
  );

  app.get(PRIVACY_API_PATHS.myReports, async (request): Promise<MyReportsResponse> => {
    const { user } = requireSession(db, request, ctx.now());
    return listMyReports(db, user.id);
  });
}
