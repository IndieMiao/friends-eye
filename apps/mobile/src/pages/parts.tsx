import type { ApiFailure } from "../api/client.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import {
  type Entry,
  groupById,
  LENS,
  type Member,
  memberById,
  type Photo,
  QUOTES,
  STORIES,
  TAGS,
} from "../placeholder/data.js";
import { Link } from "../router/Router.js";
import { Avatar, Button, Chip, Empty, PhotoBox } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { Section } from "../ui/Section.js";

/** 地址里的群、成员、照片等不存在时，整页只显示空状态。 */
export function MissingPage({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string | undefined;
  children: string;
}) {
  return (
    <Page title={title} subtitle={subtitle}>
      <Empty>{children}</Empty>
    </Page>
  );
}

/** 读接口失败时的整页提示：没登录、网络连不上（可重试），其余（不是成员、不存在）按 missing 显示。 */
export function UnavailablePage({
  title,
  subtitle,
  failure,
  retry,
  missing,
}: {
  title: string;
  subtitle?: string | undefined;
  failure: ApiFailure;
  retry: () => void;
  missing: string;
}) {
  const network = failure.error.error === "network";
  const text = network ? "网络连不上" : failure.status === 401 ? "没有登录" : missing;
  return (
    <Page title={title} subtitle={subtitle}>
      <Empty>{text}</Empty>
      {network ? (
        <div className="actions">
          <Button variant="secondary" onClick={retry}>
            重试
          </Button>
        </div>
      ) : null}
    </Page>
  );
}

/** 回应条占位：数字是假数据，点开进回应名单。 */
export function ReactionBar({ groupId, messageId, empty }: { groupId: string; messageId: string; empty?: boolean }) {
  const to = pathTo("reactions", { groupId, messageId });
  return (
    <div className="reactions">
      {empty ? (
        <Chip>🙂＋</Chip>
      ) : (
        <>
          <Chip to={to}>🥢 3</Chip>
          <Chip to={to}>🔥 2</Chip>
          <Chip>🙂＋</Chip>
        </>
      )}
    </div>
  );
}

interface PhotoCardProps {
  photo: Photo;
  /** 照片流里显示群名标签；群聊里不重复显示。 */
  showGroup?: boolean;
  /** 列表里整张卡片可点进讨论页；讨论页里本身不再链接。 */
  linked?: boolean;
}

export function PhotoCard({ photo, showGroup = false, linked = true }: PhotoCardProps) {
  const author = memberById(photo.authorId);
  const group = groupById(photo.groupId);
  const discussion = pathTo("photo", { groupId: photo.groupId, photoId: photo.id });
  const body = (
    <>
      <div className="card__meta">
        {showGroup ? <span className="card__group">{group.name}</span> : null}
        <Avatar name={author.name} size="s" />
        <span>{author.name}</span>
        <span className="card__time">{photo.time}</span>
      </div>
      <PhotoBox label={photo.caption} />
    </>
  );
  return (
    <article className="card" data-ui="photo-card">
      {linked ? (
        <Link to={discussion} className="card__link">
          {body}
        </Link>
      ) : (
        body
      )}
      <div className="card__foot">
        <ReactionBar groupId={photo.groupId} messageId={photo.id} empty={photo.commentCount === 0} />
        {linked ? (
          <Link to={discussion} className="card__comments tap-target">
            💬 {photo.commentCount}
          </Link>
        ) : null}
      </div>
    </article>
  );
}

export function ProfileHead({ member }: { member: Member }) {
  return (
    <div className="profile-head">
      <Avatar name={member.name} size="l" />
      <p className="profile-head__name">{member.name}</p>
      <p className="profile-head__handle">@{member.handle}</p>
    </div>
  );
}

function entryDetail(entry: Entry): string {
  return `${memberById(entry.byId).name} · ${groupById(entry.groupId).name}`;
}

interface ProfileSectionsProps {
  /** 本人看到“我”，访客看到“TA”。 */
  pronoun: "我" | "TA";
  /** 只显示这个群的条目；不传显示全部。 */
  groupId?: string | undefined;
  /** 本人视图里条目可点进 G4 管理。 */
  manageable?: boolean;
}

/** 主页四个区：标签、朋友镜头、他们怎么说、一起经历的事。 */
export function ProfileSections({ pronoun, groupId, manageable = false }: ProfileSectionsProps) {
  const pick = (entries: readonly Entry[]) => entries.filter((entry) => !groupId || entry.groupId === groupId);
  const to = (entry: Entry) => (manageable ? pathTo("entry", { entryId: entry.id }) : undefined);
  const tags = pick(TAGS);
  const lens = pick(LENS);
  const quotes = pick(QUOTES);
  const stories = pick(STORIES);
  return (
    <>
      <Section title={`朋友给${pronoun}的标签`}>
        {tags.length ? (
          <div className="chips">
            {tags.map((entry) => {
              const link = to(entry);
              return link ? (
                <Chip key={entry.id} to={link}>
                  {entry.title}
                </Chip>
              ) : (
                <Chip key={entry.id}>{entry.title}</Chip>
              );
            })}
          </div>
        ) : (
          <p className="muted">没有标签</p>
        )}
      </Section>
      <Section title={`朋友镜头里的${pronoun}`}>
        {lens.length ? (
          <div className="grid">
            {lens.map((entry) => {
              const link = to(entry);
              const label = `${entry.title} · ${memberById(entry.byId).name}`;
              return link ? (
                <Link key={entry.id} to={link} className="grid__item">
                  <PhotoBox label={label} />
                </Link>
              ) : (
                <div key={entry.id} className="grid__item">
                  <PhotoBox label={label} />
                </div>
              );
            })}
          </div>
        ) : (
          <p className="muted">没有照片</p>
        )}
      </Section>
      {[
        { title: "他们怎么说", items: quotes },
        { title: "一起经历的事", items: stories },
      ].map((block) =>
        block.items.length ? (
          <Section key={block.title} title={block.title}>
            <List>
              {block.items.map((entry) => (
                <Row key={entry.id} title={entry.title} detail={entryDetail(entry)} to={to(entry)} />
              ))}
            </List>
          </Section>
        ) : null,
      )}
    </>
  );
}

/** 邀请卡：只露邀请人和群名。A4 打开链接时显示；A3 用 framed 展示“外部看到的样子”。 */
export function InviteHead({
  inviter,
  groupName,
  framed = false,
}: {
  inviter: string;
  groupName: string;
  framed?: boolean;
}) {
  return (
    <div className="invite-head" data-framed={framed || undefined}>
      <Avatar name={inviter} size="l" />
      <p>
        <b>{inviter}</b> 邀请你加入
      </p>
      <p className="invite-head__group">{groupName}</p>
    </div>
  );
}
