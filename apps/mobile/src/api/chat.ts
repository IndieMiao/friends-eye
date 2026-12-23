import {
  API_PATHS,
  CHAT_API_PATHS,
  type CreateCommentRequest,
  type GroupDetail,
  type MyGroupsResponse,
  PHOTO_UPLOAD_FIELDS,
  type PhotoComment,
  type PhotoDiscussionResponse,
  type PhotoFeedQuery,
  type PhotoFeedResponse,
  type PhotoImageInfo,
  type PhotoSize,
  type PhotoUploadResponse,
  type PhotoVariant,
  type SendMessageRequest,
  type SendPhotoBatchRequest,
  type TimelineItem,
  type TimelineQuery,
  type TimelineResponse,
} from "@friends-eye/shared";
import { fetchGroup } from "./account.js";
import { type ApiFailure, type ApiResult, api } from "./client.js";

function withQuery(path: string, query: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

export const fetchMyGroups = (): Promise<ApiResult<MyGroupsResponse>> => api(API_PATHS.myGroups);

/** 我所在的群和各群的成员（发照片选群时要显示人数）。 */
export async function fetchMyGroupDetails(): Promise<ApiResult<GroupDetail[]>> {
  const list = await fetchMyGroups();
  if (!list.ok) return list;
  const details = await Promise.all(list.data.groups.map((group) => fetchGroup(group.id)));
  const failed = details.find((detail) => !detail.ok);
  if (failed && !failed.ok) return failed;
  return { ok: true, data: details.flatMap((detail) => (detail.ok ? [detail.data] : [])) };
}

export const fetchTimeline = (groupId: string, query: TimelineQuery = {}): Promise<ApiResult<TimelineResponse>> =>
  api(withQuery(CHAT_API_PATHS.groupMessages(groupId), { ...query }));

/** 往前最多翻几页时间线找一条消息。 */
const TIMELINE_SEARCH_PAGES = 10;

/** 没有单独读一条消息的接口：从最新的往前翻时间线找这一条，最多翻 TIMELINE_SEARCH_PAGES 页；找不到为 null。 */
export async function findTimelineItem(groupId: string, itemId: string): Promise<ApiResult<TimelineItem | null>> {
  let before: string | undefined;
  for (let page = 0; page < TIMELINE_SEARCH_PAGES; page += 1) {
    const timeline = await fetchTimeline(groupId, before ? { before } : {});
    if (!timeline.ok) return timeline;
    const item = timeline.data.items.find((candidate) => candidate.id === itemId);
    if (item) return { ok: true, data: item };
    before = timeline.data.items[0]?.id;
    if (!timeline.data.hasMore || !before) break;
  }
  return { ok: true, data: null };
}

export const sendMessage = (groupId: string, body: SendMessageRequest): Promise<ApiResult<TimelineItem>> =>
  api(CHAT_API_PATHS.groupMessages(groupId), { body });

export const fetchPhotoFeed = (query: PhotoFeedQuery = {}): Promise<ApiResult<PhotoFeedResponse>> =>
  api(withQuery(CHAT_API_PATHS.photoFeed, { ...query }));

export const fetchDiscussion = (groupId: string, photoId: string): Promise<ApiResult<PhotoDiscussionResponse>> =>
  api(CHAT_API_PATHS.photo(groupId, photoId));

export const sendComment = (
  groupId: string,
  photoId: string,
  body: CreateCommentRequest,
): Promise<ApiResult<PhotoComment>> => api(CHAT_API_PATHS.photoComments(groupId, photoId), { body });

export const photoSrc = (groupId: string, photoId: string, variant: PhotoVariant): string =>
  CHAT_API_PATHS.photoImage(groupId, photoId, variant);

/**
 * 一批照片按顺序的几张（FEY-C-87）。升级前的单张照片、本机存着的旧数据没有 images，就是照片本身一张。
 */
export function batchImages(photo: {
  id: string;
  full: PhotoSize;
  thumb: PhotoSize;
  images?: PhotoImageInfo[] | undefined;
}): PhotoImageInfo[] {
  return photo.images?.length ? photo.images : [{ id: photo.id, full: photo.full, thumb: photo.thumb }];
}

/** 一批里某一张的地址：第一张就是照片本身，沿用原来的地址（本机缓存照旧命中）。 */
export const batchImageSrc = (
  photo: { groupId: string; id: string },
  image: PhotoImageInfo,
  variant: PhotoVariant,
): string =>
  image.id === photo.id
    ? CHAT_API_PATHS.photoImage(photo.groupId, photo.id, variant)
    : CHAT_API_PATHS.photoBatchImage(photo.groupId, photo.id, image.id, variant);

export interface PhotoUpload {
  file: Blob;
  caption?: string | undefined;
  clientId: string;
}

/**
 * 发一个上传表单。用 XMLHttpRequest 是为了拿到上传进度（fetch 拿不到）；
 * 返回的结果和 api() 一样，失败带后端错误码或 network。
 */
function postForm<T>(url: string, form: FormData, onProgress?: (percent: number) => void): Promise<ApiResult<T>> {
  const network: ApiResult<T> = { ok: false, status: 0, error: { error: "network", message: "网络连不上" } };
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.setRequestHeader("accept", "application/json");
    request.withCredentials = true;
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(Math.round((event.loaded / event.total) * 100));
    });
    request.addEventListener("load", () => {
      let body: unknown;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        body = undefined;
      }
      const ok = request.status >= 200 && request.status < 300;
      if (ok && body !== undefined) resolve({ ok: true, data: body as T });
      else if (!ok && body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string")
        resolve({ ok: false, status: request.status, error: body as ApiFailure["error"] });
      else resolve({ ...network, status: request.status });
    });
    request.addEventListener("error", () => resolve(network));
    request.addEventListener("abort", () => resolve(network));
    request.send(form);
  });
}

/** 发一张照片（带配文和 clientId，一次发出）。 */
export function uploadPhoto(
  groupId: string,
  upload: PhotoUpload,
  onProgress?: (percent: number) => void,
): Promise<ApiResult<TimelineItem>> {
  const form = new FormData();
  if (upload.caption) form.append(PHOTO_UPLOAD_FIELDS.caption, upload.caption);
  form.append(PHOTO_UPLOAD_FIELDS.clientId, upload.clientId);
  form.append(PHOTO_UPLOAD_FIELDS.file, upload.file, "photo");
  return postForm(CHAT_API_PATHS.groupPhotos(groupId), form, onProgress);
}

/** 一批照片先传上去一张（FEY-C-87），拿到上传编号；全部传完再用 sendPhotoBatch 一起发出。 */
export function stagePhoto(
  groupId: string,
  file: Blob,
  onProgress?: (percent: number) => void,
): Promise<ApiResult<PhotoUploadResponse>> {
  const form = new FormData();
  form.append(PHOTO_UPLOAD_FIELDS.file, file, "photo");
  return postForm(CHAT_API_PATHS.photoUploads(groupId), form, onProgress);
}

export const sendPhotoBatch = (groupId: string, body: SendPhotoBatchRequest): Promise<ApiResult<TimelineItem>> =>
  api(CHAT_API_PATHS.photoBatches(groupId), { body });

/** 每次发送生成一个编号；重试带同一个，后端不会重复发出。 */
export function newClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** 网络断了、服务器出错或太频繁，重试有用；内容本身不对（太大、不是图片）重试也没用。 */
export function isRetryable(failure: ApiFailure): boolean {
  return failure.error.error === "network" || failure.status >= 500 || failure.status === 429;
}

/** 发送失败时那条内容旁边的原位提示。 */
export function sendFailureText(failure: ApiFailure): string {
  if (isRetryable(failure)) return "没发出去";
  if (failure.status === 401) return "没发出去，没有登录";
  return `没发出去，${failure.error.message}`;
}
