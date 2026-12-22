import { CAPTION_MAX_LENGTH, type GroupDetail } from "@friends-eye/shared";
import { type ReactNode, useState } from "react";
import { fetchMyGroupDetails } from "../api/chat.js";
import { useLoad } from "../api/useLoad.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { useRouter } from "../router/Router.js";
import { pickPhoto, releasePhoto, usePickedPhoto } from "../state/compose.js";
import { type ComposeDraft, draftKeys, useDraft } from "../state/drafts.js";
import { queuePhoto } from "../state/outbox.js";
import { Avatar, Button, Empty, Field, FilePick, PhotoImage, Skeleton } from "../ui/atoms.js";
import { Icon } from "../ui/Icon.js";
import { List, RadioRow } from "../ui/List.js";
import { Section } from "../ui/Section.js";
import { SignInForm } from "./account.js";
import { LoadFailed } from "./parts.js";

const CAMERA_INPUT = "camera-input";

/** 拍照、从相册选：两个按钮打开系统相机或相册；从群聊进来时把 ?group= 带到下一步。 */
function PhotoPickers({ onPick }: { onPick: (file: File) => void }) {
  return (
    <div className="actions">
      <FilePick id={CAMERA_INPUT} camera onPick={onPick}>
        拍照
      </FilePick>
      <FilePick variant="secondary" onPick={onPick}>
        相册
      </FilePick>
    </div>
  );
}

/**
 * C1 拍摄 / 相册：拍好或选好一张进 C2。取景框下面一行：中间快门打开相机，右边圆钮打开相册（效果图 c70-page-camera）；
 * 两个按钮只露图形，读屏照旧念“拍照”“相册”。
 */
export function CameraPage() {
  const { location, navigate } = useRouter();
  const pick = (file: File) => {
    pickPhoto(file);
    navigate(`${pathTo("compose")}${location.search}`);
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
        <FilePick variant="secondary" shape="round" icon="image" onPick={pick}>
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
 * C2 配文与选群：单选一个群，范围提示常驻在发送按钮上方；从群聊进入时带 ?group= 预选。
 * 点“发送”立即进那个群的时间线，照片带上传进度出现在最下面（C3）。配文和所选群离开后保留草稿。
 */
export function ComposePage() {
  const { location, navigate } = useRouter();
  const preset = new URLSearchParams(location.search).get("group");
  const photo = usePickedPhoto();
  const [groups, reload] = useLoad(fetchMyGroupDetails, "group-details");
  const [draft, setDraft] = useDraft(draftKeys.compose, EMPTY_COMPOSE, isEmptyCompose);
  const [chosen, setChosen] = useState<string | null>(null);

  const list = groups.state === "ok" ? groups.data : [];
  const selected = list.find((group) => group.id === chosen) ?? defaultGroup(list, preset, draft.groupId);

  const choose = (groupId: string) => {
    setChosen(groupId);
    setDraft({ ...draft, groupId });
  };
  const send = () => {
    if (!photo || !selected) return;
    queuePhoto(selected.id, photo.file, draft.caption.trim());
    releasePhoto();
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
      {photo ? null : <PhotoPickers onPick={pickPhoto} />}
      <div className="compose-head">
        {photo ? (
          <div className="compose-head__photo">
            <PhotoImage src={photo.url} alt="要发的照片" />
          </div>
        ) : null}
        <Field
          label="配文"
          hideLabel={Boolean(photo)}
          name="caption"
          value={draft.caption}
          onChange={(caption) => setDraft({ ...draft, caption })}
          placeholder="说点什么"
          maxLength={CAPTION_MAX_LENGTH}
          multiline
        />
      </div>
      <Section title="发到">{targets}</Section>
      <div className="actions">
        {selected ? (
          <p className="scope">
            <Icon name="eye" />
            只有 {selected.name} 的 {selected.members.length} 人能看到
          </p>
        ) : null}
        <Button disabled={!photo || !selected} onClick={send}>
          发送
        </Button>
        {photo ? (
          <FilePick variant="secondary" onPick={pickPhoto}>
            换一张
          </FilePick>
        ) : null}
      </div>
    </Page>
  );
}
