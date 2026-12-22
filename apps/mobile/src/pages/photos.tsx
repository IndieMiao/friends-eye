import type { PhotoFeedItem } from "@friends-eye/shared";
import { type ReactNode, useEffect, useState } from "react";
import { fetchMe } from "../api/account.js";
import { fetchPhotoFeed } from "../api/chat.js";
import type { ApiFailure } from "../api/client.js";
import { useLoad } from "../api/useLoad.js";
import { Page } from "../app/Page.js";
import { Button, Empty, Skeleton } from "../ui/atoms.js";
import { SignInForm } from "./account.js";
import { PhotoPost } from "./chatParts.js";
import { MessageActionsProvider } from "./messageRow.js";
import { LoadFailed } from "./parts.js";

type FeedState =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ok"; photos: PhotoFeedItem[]; hasMore: boolean; loadingMore: boolean; moreError: boolean };

/** B5 照片：我所在各群、入群后发的照片，从新到旧，群名标签放在左上；点进对应群里的讨论。 */
export function PhotosPage() {
  const [feed, setFeed] = useState<FeedState>({ state: "loading" });
  const [round, setRound] = useState(0);
  const [me] = useLoad(fetchMe, "me");
  const meId = me.state === "ok" ? me.data.id : null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: round 用来手动重读。
  useEffect(() => {
    let live = true;
    setFeed({ state: "loading" });
    fetchPhotoFeed().then((result) => {
      if (!live) return;
      setFeed(
        result.ok
          ? {
              state: "ok",
              photos: result.data.photos,
              hasMore: result.data.hasMore,
              loadingMore: false,
              moreError: false,
            }
          : { state: "error", failure: result },
      );
    });
    return () => {
      live = false;
    };
  }, [round]);

  const loadMore = async () => {
    if (feed.state !== "ok" || feed.loadingMore) return;
    const last = feed.photos.at(-1);
    if (!last) return;
    setFeed({ ...feed, loadingMore: true, moreError: false });
    const result = await fetchPhotoFeed({ before: last.id });
    setFeed((now) => {
      if (now.state !== "ok") return now;
      if (!result.ok) return { ...now, loadingMore: false, moreError: true };
      const known = new Set(now.photos.map((photo) => photo.id));
      return {
        ...now,
        photos: [...now.photos, ...result.data.photos.filter((photo) => !known.has(photo.id))],
        hasMore: result.data.hasMore,
        loadingMore: false,
      };
    });
  };

  let body: ReactNode = <Skeleton variant="cards" rows={2} />;
  if (feed.state === "error" && feed.failure.error.error === "network") {
    body = (
      <LoadFailed network retry={() => setRound((value) => value + 1)} icon="image">
        没有照片
      </LoadFailed>
    );
  } else if (feed.state === "error") {
    body = feed.failure.status === 401 ? <SignInForm /> : <Empty icon="image">没有照片</Empty>;
  } else if (feed.state === "ok" && feed.photos.length === 0) {
    body = <Empty icon="image">没有照片</Empty>;
  } else if (feed.state === "ok") {
    // 撤回了自己的照片：照片流里不再列出（I3）。
    const withdrawn = (target: { id: string }) =>
      setFeed((now) =>
        now.state === "ok" ? { ...now, photos: now.photos.filter((photo) => photo.id !== target.id) } : now,
      );
    body = (
      <MessageActionsProvider value={{ withdrawn }}>
        {feed.photos.map((photo) => (
          <PhotoPost key={photo.id} photo={photo} group={photo.group} mine={photo.author.id === meId} />
        ))}
        {feed.hasMore ? (
          <div className="actions">
            <Button variant="secondary" disabled={feed.loadingMore} onClick={() => void loadMore()}>
              {feed.moreError ? "没读到，重试" : "更早的照片"}
            </Button>
          </div>
        ) : null}
      </MessageActionsProvider>
    );
  }
  return <Page title="照片">{body}</Page>;
}
