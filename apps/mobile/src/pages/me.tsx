import { useEffect, useState } from "react";
import { fetchFriends } from "../api/friends.js";
import { fetchHealth, type HealthState } from "../api/health.js";
import { useLoad } from "../api/useLoad.js";
import { useParam } from "../app/current.js";
import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { entryById, GROUPS, groupById, INBOX, ME_ID, memberById, PHOTOS } from "../placeholder/data.js";
import { Button, Chip, Empty } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { NavAction } from "../ui/NavBar.js";
import { Section } from "../ui/Section.js";
import { MissingPage, PhotoCard, ProfileHead, ProfileSections } from "./parts.js";

const ME = memberById(ME_ID);

/** H1 本人私人视图：访客视图的超集，另有待收、好友（FEY-C-30 F1，去重后的人数）、已隐藏、预览、我发过的、设置。 */
export function MePage() {
  const [friends] = useLoad(fetchFriends, "friends");
  return (
    <Page title="关于我" actions={<NavAction icon="settings" label="设置" to={pathTo("settings")} />}>
      <ProfileHead member={ME} />
      <div className="chips chips--center">
        <Chip to={pathTo("inbox")}>待收 {INBOX.length}</Chip>
        <Chip to={pathTo("friends")}>{friends.state === "ok" ? `好友 ${friends.data.total}` : "好友"}</Chip>
        <Chip to={pathTo("hidden")}>已隐藏</Chip>
        <Chip to={pathTo("preview")}>预览</Chip>
        <Chip to={pathTo("posts")}>我发过的</Chip>
      </div>
      <div className="chips">
        <span className="chip" data-selected="true">
          全部
        </span>
        {GROUPS.slice(0, 2).map((group) => (
          <span key={group.id} className="chip">
            {group.name}
          </span>
        ))}
      </div>
      <ProfileSections pronoun="我" manageable />
    </Page>
  );
}

/** G1 待收内容，仅本人可见。 */
export function InboxPage() {
  return (
    <Page title="待收" subtitle={`${INBOX.length} 条`}>
      {INBOX.length ? (
        <List>
          {INBOX.map((item) => (
            <Row
              key={item.id}
              title={item.title}
              detail={`${memberById(item.fromId).name} · ${groupById(item.groupId).name}`}
              to={pathTo("inboxItem", { itemId: item.id })}
            />
          ))}
        </List>
      ) : (
        <Empty>没有待收的内容</Empty>
      )}
    </Page>
  );
}

/** G2 预览署名、文案、可见范围，收下或不收；G3 更多操作（拒收某人、关闭本群投稿、举报）。 */
export function InboxItemPage() {
  const itemId = useParam("itemId") ?? "";
  const item = INBOX.find((candidate) => candidate.id === itemId);
  if (!item) {
    return <MissingPage title="预览">没有这条内容</MissingPage>;
  }
  const from = memberById(item.fromId);
  const group = groupById(item.groupId);
  return (
    <Page
      title="预览"
      actions={
        <NavAction icon="more" label="更多操作" to={pathTo("report", { kind: "contribution", targetId: item.id })} />
      }
    >
      <blockquote className="quote">{item.title}</blockquote>
      <List>
        <Row title="署名" trailing={from.name} />
        <Row title="来自" trailing={group.name} />
        <Row title="可见范围" trailing={`${group.name} 的成员`} />
      </List>
      <div className="actions">
        <Button disabled>收下</Button>
        <Button variant="secondary" disabled>
          不收
        </Button>
      </div>
    </Page>
  );
}

/** G4 已收下的条目：隐藏或移除。 */
export function EntryPage() {
  const entry = entryById(useParam("entryId"));
  if (!entry) {
    return <MissingPage title="条目">没有这个条目</MissingPage>;
  }
  return (
    <Page title="条目">
      <blockquote className="quote">{entry.title}</blockquote>
      <List>
        <Row title="署名" trailing={memberById(entry.byId).name} />
        <Row title="来自" trailing={groupById(entry.groupId).name} />
      </List>
      <List>
        <Row title="隐藏" />
        <Row title="移除" tone="danger" />
      </List>
    </Page>
  );
}

export function HiddenPage() {
  return (
    <Page title="已隐藏">
      <Empty>没有隐藏的条目</Empty>
    </Page>
  );
}

export function PostsPage() {
  const mine = PHOTOS.filter((photo) => photo.authorId === ME_ID);
  return (
    <Page title="我发过的">
      {mine.length ? (
        mine.map((photo) => <PhotoCard key={photo.id} photo={photo} showGroup />)
      ) : (
        <Empty>没有照片</Empty>
      )}
    </Page>
  );
}

/** H2 可见范围预览：选“以哪个群成员看”。 */
export function PreviewPage() {
  const group = GROUPS[0];
  return (
    <Page title="可见范围预览" subtitle={group ? `以 ${group.name} 成员看` : undefined}>
      <div className="chips">
        {GROUPS.map((candidate) => (
          <span key={candidate.id} className="chip" data-selected={candidate.id === group?.id || undefined}>
            {candidate.name}
          </span>
        ))}
      </div>
      <ProfileHead member={ME} />
      <ProfileSections pronoun="TA" groupId={group?.id} />
    </Page>
  );
}

const HEALTH_LABELS: Record<HealthState, string> = {
  checking: "正在连接",
  ok: "正常",
  down: "连不上",
};

function useHealth(): HealthState {
  const [health, setHealth] = useState<HealthState>("checking");
  useEffect(() => {
    let active = true;
    void fetchHealth().then((state) => {
      if (active) setHealth(state);
    });
    return () => {
      active = false;
    };
  }, []);
  return health;
}

/** I1 设置：投稿权限、可见范围、屏蔽、记录。 */
export function SettingsPage() {
  const health = useHealth();
  return (
    <Page title="设置">
      <Section title="投稿权限">
        <List>
          {GROUPS.map((group) => (
            <Row key={group.id} title={group.name} trailing="开" />
          ))}
          <Row title="不收投稿的人" trailing="0" to={pathTo("refused")} />
        </List>
      </Section>
      <Section title="可见范围">
        <List>
          <Row title="新成员能看到入群前的条目" trailing="关" />
          <Row title="可见范围预览" to={pathTo("preview")} />
        </List>
      </Section>
      <Section title="屏蔽">
        <List>
          <Row title="已屏蔽的人" trailing="0" to={pathTo("blocked")} />
        </List>
      </Section>
      <Section title="记录">
        <List>
          <Row title="我送出的" to={pathTo("sent")} />
          <Row title="我的举报" to={pathTo("myReports")} />
        </List>
      </Section>
      <Section title="关于">
        <List>
          <Row
            title="服务器"
            trailing={
              <span className="status" role="status" data-state={health}>
                {HEALTH_LABELS[health]}
              </span>
            }
          />
        </List>
      </Section>
    </Page>
  );
}

/** 不收谁的投稿：在 G3 里拒收某人后出现在这里。 */
export function RefusedPage() {
  return (
    <Page title="不收投稿的人">
      <Empty>没有不收投稿的人</Empty>
    </Page>
  );
}

export function BlockedPage() {
  return (
    <Page title="已屏蔽的人">
      <Empty>没有屏蔽的人</Empty>
    </Page>
  );
}

export function SentPage() {
  return (
    <Page title="我送出的">
      <Empty>没有送出的内容</Empty>
    </Page>
  );
}

export function MyReportsPage() {
  return (
    <Page title="我的举报">
      <Empty>没有举报</Empty>
    </Page>
  );
}
