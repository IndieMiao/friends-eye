import { Page } from "../app/Page.js";
import { PHOTOS } from "../placeholder/data.js";
import { Empty } from "../ui/atoms.js";
import { PhotoCard } from "./parts.js";

/** B5 照片：各群照片按时间排，群名标签放在左上。 */
export function PhotosPage() {
  return (
    <Page title="照片">
      {PHOTOS.length ? (
        PHOTOS.map((photo) => <PhotoCard key={photo.id} photo={photo} showGroup />)
      ) : (
        <Empty>没有照片</Empty>
      )}
    </Page>
  );
}
