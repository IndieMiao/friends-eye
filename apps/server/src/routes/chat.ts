import {
  CAPTION_MAX_LENGTH,
  CHAT_API_PATHS,
  CHAT_DEFAULTS,
  COMMENT_MAX_LENGTH,
  type CreateCommentRequest,
  MESSAGE_MAX_LENGTH,
  PHOTO_UPLOAD_FIELDS,
  PHOTO_VARIANTS,
  type PhotoComment,
  type PhotoDiscussionResponse,
  type PhotoFeedQuery,
  type PhotoFeedResponse,
  type PhotoUploadResponse,
  type PhotoVariant,
  REACTION_DEFAULTS,
  type SendMessageRequest,
  type SendPhotoBatchRequest,
  type TimelineItem,
  type TimelineQuery,
  type TimelineResponse,
} from "@friends-eye/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { addPhotoComment, getPhotoDiscussion } from "../domain/comments.js";
import { invalidInput } from "../domain/errors.js";
import {
  listPhotoFeed,
  type PhotoUpload,
  postPhoto,
  postPhotoBatch,
  readPhotoImage,
  stagePhotoUpload,
} from "../domain/photos.js";
import { listTimeline, sendTextMessage } from "../domain/timeline.js";
import { requireJoinedAt } from "../domain/visibility.js";
import { requireSession } from "../http/session.js";
import { photoTooLarge } from "../storage/process-image.js";
import { type RouteContext, textField } from "./context.js";

/** 照片文件的缓存声明：只许本机私有缓存，按不变内容存一年。 */
const PHOTO_CACHE_CONTROL = "private, max-age=31536000, immutable";

type GroupParams = { Params: { groupId: string } };
type PhotoParams = { Params: { groupId: string; photoId: string } };

/** 手机端为每次发送生成的编号，重试时用来去重。 */
const CLIENT_ID_PATTERN = "^[A-Za-z0-9_-]{1,64}$";
const clientIdField = { type: "string", pattern: CLIENT_ID_PATTERN } as const;
const cursorField = { type: "string", minLength: 1, maxLength: 64 } as const;
const limitField = { type: "integer", minimum: 1, maximum: CHAT_DEFAULTS.pageSizeLimit } as const;
/** 提到的群成员编号。 */
const mentionsField = {
  type: "array",
  items: cursorField,
  maxItems: REACTION_DEFAULTS.mentionsPerContent,
} as const;

/**
 * 照片只在登录后按权限下发；同一地址的照片内容不会变，只许本机长期缓存（FEY-C-91），不许代理、CDN 等共享缓存存。
 * 没登录、无权访问时走不到这里，出错的返回仍是 no-store。
 */
function sendPhotoFile(reply: FastifyReply, image: Buffer) {
  reply
    .header("content-type", "image/jpeg")
    .header("cache-control", PHOTO_CACHE_CONTROL)
    .header("x-content-type-options", "nosniff");
  return reply.send(image);
}

/** 新发出的返回 201，按 clientId 认出是重发的返回 200。 */
function respondCreated<T>(reply: FastifyReply, result: { value: T; created: boolean }): T {
  reply.code(result.created ? 201 : 200);
  return result.value;
}

/** multipart 插件的出错码。 */
const MULTIPART_TOO_LARGE = new Set(["FST_REQ_FILE_TOO_LARGE"]);
const MULTIPART_BAD_SHAPE = new Set([
  "FST_FILES_LIMIT",
  "FST_PARTS_LIMIT",
  "FST_FIELDS_LIMIT",
  "FST_PROTO_VIOLATION",
  "FST_INVALID_MULTIPART_CONTENT_TYPE",
]);

/**
 * 读出上传表单：一个文件字段 photo，可选的 caption、clientId，别的字段一律不收。
 * withFields=false（一批照片先传的那一张）只收文件。
 */
async function readPhotoUpload(request: FastifyRequest, maxBytes: number, withFields = true): Promise<PhotoUpload> {
  if (!request.isMultipart()) throw invalidInput("请用 multipart/form-data 上传照片");
  let image: Buffer | undefined;
  let caption: string | undefined;
  let clientId: string | undefined;
  const fields = withFields ? 2 : 0;
  try {
    const parts = request.parts({
      limits: { fileSize: maxBytes, files: 1, fields, parts: fields + 1, fieldSize: CAPTION_MAX_LENGTH * 4 },
    });
    for await (const part of parts) {
      if (part.type === "file") {
        if (part.fieldname !== PHOTO_UPLOAD_FIELDS.file) throw invalidInput("上传表单里有不认识的文件");
        image = await part.toBuffer();
        continue;
      }
      if (part.valueTruncated || typeof part.value !== "string") throw invalidInput("上传表单的字段太长");
      if (part.fieldname === PHOTO_UPLOAD_FIELDS.caption) caption = part.value;
      else if (part.fieldname === PHOTO_UPLOAD_FIELDS.clientId) clientId = part.value;
      else throw invalidInput("上传表单里有不认识的字段");
    }
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code !== undefined && MULTIPART_TOO_LARGE.has(code)) throw photoTooLarge();
    if (code !== undefined && MULTIPART_BAD_SHAPE.has(code)) throw invalidInput("上传表单格式不对");
    throw error;
  }
  if (!image || image.length === 0) throw invalidInput("没有收到照片");
  if (clientId !== undefined && !new RegExp(CLIENT_ID_PATTERN).test(clientId)) throw invalidInput("clientId 格式不对");
  return { image, caption, clientId };
}

/** 群聊时间线、照片、照片评论接口。都要求登录，读写前先查是不是成员、内容是不是发在入群之后。 */
export function registerChatRoutes(app: FastifyInstance, ctx: RouteContext): void {
  const { db } = ctx;

  app.get<GroupParams & { Querystring: TimelineQuery }>(
    CHAT_API_PATHS.groupMessages(":groupId"),
    {
      schema: {
        querystring: {
          type: "object",
          properties: { before: cursorField, after: cursorField, limit: limitField },
          additionalProperties: false,
        },
      },
    },
    async (request): Promise<TimelineResponse> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const { before, after, limit = CHAT_DEFAULTS.pageSize } = request.query;
      return listTimeline(db, request.params.groupId, user.id, { before, after, limit }, now);
    },
  );

  app.post<GroupParams & { Body: SendMessageRequest }>(
    CHAT_API_PATHS.groupMessages(":groupId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["text"],
          properties: {
            text: textField(MESSAGE_MAX_LENGTH),
            clientId: clientIdField,
            mentions: mentionsField,
            gameQuote: {
              type: "object",
              required: ["gameId", "answerId"],
              additionalProperties: false,
              properties: { gameId: cursorField, answerId: cursorField },
            },
          },
        },
      },
    },
    async (request, reply): Promise<TimelineItem> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return respondCreated(reply, sendTextMessage(db, request.params.groupId, user, request.body, now));
    },
  );

  app.post<GroupParams>(CHAT_API_PATHS.groupPhotos(":groupId"), async (request, reply): Promise<TimelineItem> => {
    const { user } = requireSession(db, request, ctx.now());
    // 先查成员身份再读上传内容，不是成员的请求不处理图片。
    requireJoinedAt(db, request.params.groupId, user.id);
    const upload = await readPhotoUpload(request, ctx.photoSettings.maxBytes);
    const result = await postPhoto(
      db,
      ctx.photoStore,
      request.params.groupId,
      user,
      upload,
      ctx.photoSettings,
      ctx.now,
    );
    return respondCreated(reply, result);
  });

  app.post<GroupParams>(
    CHAT_API_PATHS.photoUploads(":groupId"),
    async (request, reply): Promise<PhotoUploadResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      requireJoinedAt(db, request.params.groupId, user.id);
      const upload = await readPhotoUpload(request, ctx.photoSettings.maxBytes, false);
      const staged = await stagePhotoUpload(
        db,
        ctx.photoStore,
        request.params.groupId,
        user,
        upload.image,
        ctx.photoSettings,
        ctx.now,
      );
      reply.code(201);
      return staged;
    },
  );

  app.post<GroupParams & { Body: SendPhotoBatchRequest }>(
    CHAT_API_PATHS.photoBatches(":groupId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["uploads"],
          properties: {
            uploads: { type: "array", items: cursorField, minItems: 1, maxItems: CHAT_DEFAULTS.photoBatchMax },
            caption: textField(CAPTION_MAX_LENGTH),
            clientId: clientIdField,
          },
          additionalProperties: false,
        },
      },
    },
    async (request, reply): Promise<TimelineItem> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      return respondCreated(reply, postPhotoBatch(db, request.params.groupId, user, request.body, now));
    },
  );

  app.get<{ Querystring: PhotoFeedQuery }>(
    CHAT_API_PATHS.photoFeed,
    {
      schema: {
        querystring: {
          type: "object",
          properties: { before: cursorField, limit: limitField },
          additionalProperties: false,
        },
      },
    },
    async (request): Promise<PhotoFeedResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      const { before, limit = CHAT_DEFAULTS.pageSize } = request.query;
      return listPhotoFeed(db, user.id, { before, limit });
    },
  );

  app.get<PhotoParams>(
    CHAT_API_PATHS.photo(":groupId", ":photoId"),
    async (request): Promise<PhotoDiscussionResponse> => {
      const { user } = requireSession(db, request, ctx.now());
      return getPhotoDiscussion(db, request.params.groupId, request.params.photoId, user.id);
    },
  );

  app.get<{ Params: { groupId: string; photoId: string; variant: PhotoVariant } }>(
    CHAT_API_PATHS.photoImage(":groupId", ":photoId", ":variant" as PhotoVariant),
    {
      schema: {
        params: {
          type: "object",
          properties: {
            groupId: { type: "string" },
            photoId: { type: "string" },
            variant: { type: "string", enum: [...PHOTO_VARIANTS] },
          },
        },
      },
    },
    async (request, reply) => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, photoId, variant } = request.params;
      return sendPhotoFile(reply, await readPhotoImage(db, ctx.photoStore, { groupId, photoId }, variant, user.id));
    },
  );

  app.get<{ Params: { groupId: string; photoId: string; imageId: string; variant: PhotoVariant } }>(
    CHAT_API_PATHS.photoBatchImage(":groupId", ":photoId", ":imageId", ":variant" as PhotoVariant),
    {
      schema: {
        params: {
          type: "object",
          properties: {
            groupId: { type: "string" },
            photoId: { type: "string" },
            imageId: { type: "string" },
            variant: { type: "string", enum: [...PHOTO_VARIANTS] },
          },
        },
      },
    },
    async (request, reply) => {
      const { user } = requireSession(db, request, ctx.now());
      const { groupId, photoId, imageId, variant } = request.params;
      const image = await readPhotoImage(db, ctx.photoStore, { groupId, photoId, imageId }, variant, user.id);
      return sendPhotoFile(reply, image);
    },
  );

  app.post<PhotoParams & { Body: CreateCommentRequest }>(
    CHAT_API_PATHS.photoComments(":groupId", ":photoId"),
    {
      schema: {
        body: {
          type: "object",
          required: ["text"],
          properties: {
            text: textField(COMMENT_MAX_LENGTH),
            replyTo: cursorField,
            clientId: clientIdField,
            mentions: mentionsField,
          },
        },
      },
    },
    async (request, reply): Promise<PhotoComment> => {
      const now = ctx.now();
      const { user } = requireSession(db, request, now);
      const { groupId, photoId } = request.params;
      return respondCreated(reply, addPhotoComment(db, groupId, photoId, user, request.body, now));
    },
  );
}
