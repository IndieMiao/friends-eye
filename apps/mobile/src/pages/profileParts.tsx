import type { ProfileEntry, SentEntryStatus } from "@friends-eye/shared";
import type { ReactNode } from "react";
import { fetchGroup } from "../api/account.js";
import { fetchMyGroups, photoSrc } from "../api/chat.js";
import type { ApiFailure } from "../api/client.js";
import { fetchMemberProfile } from "../api/profile.js";
import { useLoad } from "../api/useLoad.js";
import { Link } from "../router/Router.js";
import { Avatar, Chip, Empty, PhotoImage } from "../ui/atoms.js";
import { Icon } from "../ui/Icon.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { postTime, shortDate } from "./chatText.js";
import { LoadFailed } from "./parts.js";
import { reportPath } from "./reportTarget.js";

/*
 * “关于我”和朋友投稿的共用部件（交互稿 v2 F、G、H 组）。
 * 主页只显示朋友送来、本人收下的条目；这里没有本人自填简介或标签的入口。
 */

/** 主页头部：头像和名字；自己的主页头像用主色底。 */
export function ProfileHead({ name, id, me = false }: { name: string; id?: string | undefined; me?: boolean }) {
  return (
    <div className="profile-head">
      <Avatar name={name} id={id} me={me} size="l" />
      <p className="profile-head__name">{name}</p>
    </div>
  );
}

const SOURCE_LABEL = { message: "群消息", comment: "照片评论", photo: "照片" } as const;

/** “阿哲 · 深夜食堂”；withSource 时写明出处和送出日期：“阿哲 · 来自 深夜食堂 的照片评论 · 12/20”。 */
export function entryByline(entry: ProfileEntry, withSource = false): string {
  if (!withSource) return `${entry.author.nickname} · ${entry.group.name}`;
  const where = entry.source ? `来自 ${entry.group.name} 的${SOURCE_LABEL[entry.source.kind]}` : entry.group.name;
  const date = shortDate(entry.createdAt);
  return date ? `${entry.author.nickname} · ${where} · ${date}` : `${entry.author.nickname} · ${where}`;
}

/** 条目里朋友的原话：文字加引号，照片条目是照片和配文。整张卡片不是链接时原话能选中复制。 */
function EntryBody({ entry, selectable }: { entry: ProfileEntry; selectable: boolean }) {
  const captionClass = selectable ? "card__caption selectable" : "card__caption";
  if (entry.photo) {
    const label = entry.text ? `${entry.author.nickname} 的照片：${entry.text}` : `${entry.author.nickname} 的照片`;
    return (
      <>
        <PhotoImage
          src={photoSrc(entry.group.id, entry.photo.id, "thumb")}
          width={entry.photo.thumb.width}
          height={entry.photo.thumb.height}
          alt={label}
        />
        {entry.text ? <p className={captionClass}>{entry.text}</p> : null}
      </>
    );
  }
  return <p className={captionClass}>“{entry.text}”</p>;
}

interface EntryCardProps {
  entry: ProfileEntry;
  /** 整张卡片可点（待收进预览、私人视图进管理）。 */
  to?: string | undefined;
  /** 署名行写明出处和日期（预览时）。 */
  withSource?: boolean;
  /** 署名行末尾显示送出时间（待收）。 */
  withTime?: boolean;
  /** 卡片底部的附加内容（作者看到的投稿状态等）。 */
  foot?: ReactNode;
  /** 署名行末尾的 ⋯（访客视图里举报这条，交互稿 v2 H3）；卡片整张可点时不能再放。 */
  more?: { label: string; to: string } | undefined;
}

/** 一条主页条目：标签、原话或照片、署名。待收、预览、私人视图、访客视图都用它。 */
export function EntryCard({ entry, to, withSource = false, withTime = false, foot, more }: EntryCardProps) {
  const body = (
    <>
      {entry.tag ? (
        <div className="chips">
          <Chip>{entry.tag}</Chip>
        </div>
      ) : null}
      <EntryBody entry={entry} selectable={!to} />
      <div className="card__meta">
        <Avatar name={entry.author.nickname} id={entry.author.id} size="xs" />
        <span className="card__author">{entryByline(entry, withSource)}</span>
        {withTime ? <span className="card__time">{postTime(entry.createdAt)}</span> : null}
        {more && !to ? <NavAction icon="more" label={more.label} to={more.to} /> : null}
      </div>
    </>
  );
  return (
    <article className="card" data-ui="entry-card" data-entry-id={entry.id}>
      {to ? (
        <Link to={to} className="card__link">
          {body}
        </Link>
      ) : (
        body
      )}
      {foot}
    </article>
  );
}

interface ProfileSectionsProps {
  entries: readonly ProfileEntry[];
  /** 本人看到“我”，访客看到“TA”。 */
  pronoun: "我" | "TA";
  /** 本人视图里条目可点进 G4 管理。 */
  linkTo?: ((entry: ProfileEntry) => string) | undefined;
  /** 访客视图里每条署名行末尾的 ⋯：举报这条。 */
  moreFor?: ((entry: ProfileEntry) => { label: string; to: string }) | undefined;
}

/**
 * 主页四个区（交互稿 v2 H1、H3）：朋友给的标签、朋友镜头里的照片、他们怎么说（送来的原话）、一起经历的事（直接写的）。
 * 一条带标签的原话同时出现在标签区和它自己的区里。没有内容的区不显示。
 */
export function ProfileSections({ entries, pronoun, linkTo, moreFor }: ProfileSectionsProps) {
  const tagged = entries.filter((entry) => entry.tag);
  const photos = entries.filter((entry) => entry.kind === "photo");
  const quotes = entries.filter((entry) => entry.kind === "quote");
  const stories = entries.filter((entry) => entry.kind === "story");
  return (
    <>
      {tagged.length ? (
        <Section size="large" title={`朋友给${pronoun}的标签`}>
          <div className="chips">
            {tagged.map((entry) =>
              linkTo ? (
                <Chip key={entry.id} to={linkTo(entry)}>
                  {entry.tag}
                </Chip>
              ) : (
                <Chip key={entry.id}>{entry.tag}</Chip>
              ),
            )}
          </div>
        </Section>
      ) : null}
      {photos.length ? (
        <Section size="large" title={`朋友镜头里的${pronoun}`}>
          <div className="grid">
            {photos.map((entry) => (
              <LensItem key={entry.id} entry={entry} to={linkTo?.(entry)} />
            ))}
          </div>
        </Section>
      ) : null}
      {[
        { title: "他们怎么说", items: quotes },
        { title: "一起经历的事", items: stories },
      ].map((block) =>
        block.items.length ? (
          <Section key={block.title} size="large" title={block.title}>
            {block.items.map((entry) => (
              <EntryCard key={entry.id} entry={entry} to={linkTo?.(entry)} more={moreFor?.(entry)} />
            ))}
          </Section>
        ) : null,
      )}
    </>
  );
}

function LensItem({ entry, to }: { entry: ProfileEntry; to?: string | undefined }) {
  if (!entry.photo) return null;
  const caption = entry.text ? `${entry.text} · ${entry.author.nickname}` : entry.author.nickname;
  const body = (
    <>
      <PhotoImage
        src={photoSrc(entry.group.id, entry.photo.id, "thumb")}
        width={entry.photo.thumb.width}
        height={entry.photo.thumb.height}
        alt={`${entry.author.nickname} 的照片`}
      />
      <span className="grid__label">{caption}</span>
    </>
  );
  return to ? (
    <Link to={to} className="grid__item" data-entry-id={entry.id}>
      {body}
    </Link>
  ) : (
    <div className="grid__item" data-entry-id={entry.id}>
      {body}
    </div>
  );
}

/** 作者看到的投稿状态（交互稿 v2 F4）：对方不收也一直是“等对方收下”，隐藏和移除不区分。 */
export function sentStatusText(recipient: string, status: SentEntryStatus): string {
  switch (status) {
    case "waiting":
      return `已送给 ${recipient} · 等对方收下`;
    case "shown":
      return `已送给 ${recipient} · 在主页上`;
    case "not_shown":
      return `已送给 ${recipient} · 没在主页上`;
  }
}

/**
 * 某个群的访客视图（H2 预览、H3 同群访客）：只有这个群里、本人已收下没隐藏的条目。本人预览时小标题写“我”。
 * reportable：别人的主页上每条可以举报（署名行末尾 ⋯）。
 * 预览专用：earlierHidden 以刚进群的新成员看、本人没在这个群放开入群前的条目，现有条目都不显示，只数出几条；
 * note 是写在最后的被隐去条数（“404 宿舍 的 2 条不显示”），访客视图里不出现。
 */
export function VisitorView({
  groupId,
  userId,
  pronoun = "TA",
  reportable = false,
  earlierHidden = false,
  note = "",
}: {
  groupId: string;
  userId: string;
  pronoun?: "我" | "TA";
  reportable?: boolean;
  earlierHidden?: boolean;
  note?: string;
}) {
  const [view, reload] = useLoad(() => fetchMemberProfile(groupId, userId), `visitor/${groupId}/${userId}`);
  if (view.state === "loading") return null;
  if (view.state === "error") return <UnavailableBody failure={view.failure} retry={reload} />;
  const { entries } = view.data;
  const shown = earlierHidden ? [] : entries;
  const hiddenText = [earlierHidden && entries.length ? `入群前的 ${entries.length} 条不显示` : "", note]
    .filter(Boolean)
    .join(" · ");
  const moreFor = reportable
    ? (entry: ProfileEntry) => ({
        label: "举报这条",
        to: reportPath(groupId, { kind: "entry", id: entry.id, owner: userId }),
      })
    : undefined;
  return (
    <>
      {shown.length ? (
        <ProfileSections entries={shown} pronoun={pronoun} moreFor={moreFor} />
      ) : (
        <Empty icon="inbox">主页上没有内容</Empty>
      )}
      {hiddenText ? <p className="muted">{hiddenText}</p> : null}
    </>
  );
}

export function UnavailableBody({ failure, retry }: { failure: ApiFailure; retry: () => void }) {
  return (
    <LoadFailed network={failure.error.error === "network"} retry={retry}>
      没有读到
    </LoadFailed>
  );
}

/**
 * 可见范围（交互稿 v2 A5、G2）：就是投稿来源群，不能扩大。
 * 👁 图标加“深夜食堂 的 6 人可见 · 404 宿舍、周三羽毛球看不到”；A5 只写“收下后 深夜食堂 的 6 人可见”。
 */
export function ScopeLine({
  groupId,
  prefix = "",
  others = true,
}: {
  groupId: string;
  prefix?: string;
  others?: boolean;
}) {
  const [group] = useLoad(() => fetchGroup(groupId), `scope/${groupId}`);
  const [mine] = useLoad(fetchMyGroups, "groups");
  if (group.state !== "ok") return null;
  const elsewhere =
    others && mine.state === "ok"
      ? mine.data.groups.filter((candidate) => candidate.id !== groupId).map((candidate) => candidate.name)
      : [];
  const head = `${prefix}${group.data.name} 的 ${group.data.members.length} 人可见`;
  return (
    <p className="scope">
      <Icon name="eye" />
      {elsewhere.length ? `${head} · ${elsewhere.join("、")}看不到` : head}
    </p>
  );
}
