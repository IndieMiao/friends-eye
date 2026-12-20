/**
 * 写进朋友主页时带的原内容，写在地址的查询串里：
 * ?photo=照片 是照片本身，再带 &comment=评论 是那条评论或回复；?message=消息 是群里的一条文字消息。
 */
export type ContributeSource =
  | { kind: "photo"; photoId: string }
  | { kind: "comment"; photoId: string; commentId: string }
  | { kind: "message"; messageId: string };

export function contributeSearch(source: ContributeSource | null): string {
  if (!source) return "";
  const params =
    source.kind === "message"
      ? new URLSearchParams({ message: source.messageId })
      : new URLSearchParams({ photo: source.photoId });
  if (source.kind === "comment") params.set("comment", source.commentId);
  return `?${params.toString()}`;
}

export function parseContributeSource(search: string): ContributeSource | null {
  const params = new URLSearchParams(search);
  const messageId = params.get("message");
  if (messageId) return { kind: "message", messageId };
  const photoId = params.get("photo");
  if (!photoId) return null;
  const commentId = params.get("comment");
  return commentId ? { kind: "comment", photoId, commentId } : { kind: "photo", photoId };
}

/** 同一份原内容的草稿存一份：comment.编号、photo.编号、message.编号。 */
export function contributeSourceKey(source: ContributeSource): string {
  switch (source.kind) {
    case "comment":
      return `comment.${source.commentId}`;
    case "photo":
      return `photo.${source.photoId}`;
    case "message":
      return `message.${source.messageId}`;
  }
}
