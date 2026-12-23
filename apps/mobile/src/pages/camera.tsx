import { CAPTION_MAX_LENGTH, type GroupDetail } from "@friends-eye/shared";
import { type ReactNode, useEffect, useState } from "react";
import { fetchMyGroupDetails } from "../api/chat.js";
import { useLoad } from "../api/useLoad.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useLeaveGuard, useRouter } from "../router/Router.js";
import {
  addPhotos,
  movePhoto,
  PICK_MAX,
  releasePhotos,
  removePhoto,
  usePickedPhotos,
  useReleaseOnLeave,
} from "../state/compose.js";
import { type ComposeDraft, draftKeys, useDraft } from "../state/drafts.js";
import { queuePhotos } from "../state/outbox.js";
import { Avatar, Button, Empty, Field, FilePick, Skeleton, useToast } from "../ui/atoms.js";
import { Icon } from "../ui/Icon.js";
import { List, RadioRow } from "../ui/List.js";
import { PhotoPicks } from "../ui/PhotoBatch.js";
import { Section } from "../ui/Section.js";
import { SignInForm } from "./account.js";
import { LoadFailed } from "./parts.js";

const CAMERA_INPUT = "camera-input";

/** 拍照、从相册选（一次可选几张）：两个按钮打开系统相机或相册；从群聊进来时把 ?group= 带到下一步。 */
function PhotoPickers({ onPick }: { onPick: (files: File[]) => void }) {
  return (
    <div className="actions">
      <FilePick id={CAMERA_INPUT} camera onPick={onPick}>
        拍照
      </FilePick>
      <FilePick variant="secondary" multiple onPick={onPick}>
        相册
      </FilePick>
    </div>
  );
}

/** 多选了超过一批的上限时的提示。 */
const overLimitText = (dropped: number) => `一次最多 ${PICK_MAX} 张，多的 ${dropped} 张没加上`;

/**
 * C1 拍摄 / 相册：拍好一张、或从相册选好几张（最多 9 张）进 C2。取景框下面一行：中间快门打开相机，
 * 右边圆钮打开相册（效果图 c70-page-camera）；两个按钮只露图形，读屏照旧念“拍照”“相册”。
 * 多选超过 9 张时只留前 9 张，到发照片页上提示。
 */
export function CameraPage() {
  const { location, navigate } = useRouter();
  const pick = (files: File[]) => {
    const dropped = addPhotos(files);
    const search = new URLSearchParams(location.search);
    if (dropped) search.set("dropped", String(dropped));
    const query = search.toString();
    navigate(`${pathTo("compose")}${query ? `?${query}` : ""}`);
  };
  return (
    <Page title="拍照">
      <label className="viewfinder photo-box" htmlFor={CAMERA_INPUT} aria-hidden="true">
        <Icon name="camera" />
      </label>
      <div className="camera-row">
        <FilePick id={CAMERA_INPUT} camera shape="shutter" onPick={pick}>
          拍照
        </FilePick>
        <FilePick variant="secondary" shape="round" icon="image" multiple onPick={pick}>
          相册
        </FilePick>
      </div>
    </Page>
  );
}

const EMPTY_COMPOSE: ComposeDraft = { caption: "", groupId: null };
const isEmptyCompose = (draft: ComposeDraft) => draft.caption.trim() === "" && draft.groupId === null;

/** 默认选中的群：从群聊进来的那个群 › 草稿里选过的群 › 第一个群。 */
function defaultGroup(groups: readonly GroupDetail[], preset: string | null, drafted: string | null) {
  return (
    groups.find((group) => group.id === preset) ?? groups.find((group) => group.id === drafted) ?? groups[0] ?? null
  );
}

/**
 * C2 配文与选群：上面是要发的照片（一次最多 9 张，拖动排顺序、✕ 去掉、末尾“＋”接着选），单选一个群，
 * 范围提示常驻在发送按钮上方；从群聊进入时带 ?group= 预选。点“发送”立即进那个群的时间线，
 * 这批照片带上传进度出现在最下面（C3），发出后顺序不能再改。配文和所选群离开后保留草稿；
 * 选了照片还没发就离开，先问一句，确定离开就放弃这批照片（FEY-C-87 状态与保存）。
 */
export function ComposePage() {
  const { location, navigate } = useRouter();
  const params = new URLSearchParams(location.search);
  const preset = params.get("group");
  const photos = usePickedPhotos();
  const [groups, reload] = useLoad(fetchMyGroupDetails, "group-details");
  const [draft, setDraft] = useDraft(draftKeys.compose, EMPTY_COMPOSE, isEmptyCompose);
  const [chosen, setChosen] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const release = useLeaveGuard(photos.length ? "放弃已选的照片？" : null);

  // 从拍照页带来的“多选超过 9 张”：提示一次，地址里去掉这个参数。
  const dropped = Number(params.get("dropped") ?? 0);
  useEffect(() => {
    if (!dropped) return;
    showToast(overLimitText(dropped));
    const search = new URLSearchParams(location.search);
    search.delete("dropped");
    const query = search.toString();
    navigate(`${location.pathname}${query ? `?${query}` : ""}`, { replace: true, confirmed: true });
  }, [dropped, location.pathname, location.search, navigate, showToast]);

  useReleaseOnLeave();

  const list = groups.state === "ok" ? groups.data : [];
  const selected = list.find((group) => group.id === chosen) ?? defaultGroup(list, preset, draft.groupId);

  const choose = (groupId: string) => {
    setChosen(groupId);
    setDraft({ ...draft, groupId });
  };
  const add = (files: File[]) => {
    const over = addPhotos(files);
    if (over) showToast(overLimitText(over));
  };
  const send = () => {
    if (photos.length === 0 || !selected) return;
    queuePhotos(
      selected.id,
      photos.map((photo) => photo.file),
      draft.caption.trim(),
    );
    release();
    releasePhotos();
    setDraft(EMPTY_COMPOSE);
    navigate(pathTo("group", { groupId: selected.id }), { replace: true });
  };

  let targets: ReactNode = <Skeleton rows={2} />;
  if (groups.state === "error") {
    const network = groups.failure.error.error === "network";
    targets =
      !network && groups.failure.status === 401 ? (
        <SignInForm />
      ) : (
        <LoadFailed network={network} retry={reload} icon="chats">
          没有群聊
        </LoadFailed>
      );
  } else if (groups.state === "ok" && list.length === 0) {
    targets = <Empty icon="chats">没有群聊</Empty>;
  } else if (groups.state === "ok") {
    targets = (
      <List label="发到">
        {list.map((group) => (
          <RadioRow
            key={group.id}
            name="group"
            leading={<Avatar name={group.name} id={group.id} size="s" />}
            title={group.name}
            detail={`${group.members.length} 人`}
            checked={group.id === selected?.id}
            onChange={() => choose(group.id)}
          />
        ))}
      </List>
    );
  }

  return (
    <Page title="发照片">
      {photos.length ? (
        <PhotoPicks
          photos={photos.map((photo) => ({ key: photo.key, src: photo.url }))}
          max={PICK_MAX}
          onMove={movePhoto}
          onRemove={removePhoto}
          onAdd={add}
        />
      ) : (
        <PhotoPickers onPick={add} />
      )}
      <Field
        label="配文"
        hideLabel={photos.length > 0}
        name="caption"
        value={draft.caption}
        onChange={(caption) => setDraft({ ...draft, caption })}
        placeholder="说点什么"
        maxLength={CAPTION_MAX_LENGTH}
        multiline
      />
      <Section title="发到">{targets}</Section>
      <div className="actions">
        {selected ? (
          <p className="scope">
            <Icon name="eye" />
            只有 {selected.name} 的 {selected.members.length} 人能看到
          </p>
        ) : null}
        <Button disabled={photos.length === 0 || !selected} onClick={send}>
          发送
        </Button>
      </div>
      {toast}
    </Page>
  );
}
