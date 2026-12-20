import { Page } from "../app/Page.js";
import { pathTo } from "../app/routes.js";
import { findGroup, GROUPS, groupById } from "../placeholder/data.js";
import { useRouter } from "../router/Router.js";
import { Avatar, Button, ButtonLink, Field, PhotoBox } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { Section } from "../ui/Section.js";

/** C1 拍摄 / 相册。 */
export function CameraPage() {
  return (
    <Page title="拍照">
      <div className="viewfinder">
        <PhotoBox label="取景" />
      </div>
      <div className="actions">
        <ButtonLink to={pathTo("compose")}>拍照</ButtonLink>
        <ButtonLink to={pathTo("compose")} variant="secondary">
          相册
        </ButtonLink>
      </div>
    </Page>
  );
}

/** C2 配文与选群：单选一个群，范围提示常驻在发送按钮上方。从群聊进入时带 ?group= 预选。 */
export function ComposePage() {
  const { location } = useRouter();
  const preset = new URLSearchParams(location.search).get("group");
  // 预选的群不存在时按默认选第一个群
  const selected = findGroup(preset ?? undefined) ?? groupById(GROUPS[0]?.id);
  return (
    <Page title="发照片">
      <PhotoBox label="照片" />
      <Field label="配文" placeholder="说点什么" />
      <Section title="发到">
        <List>
          {GROUPS.map((group) => (
            <Row
              key={group.id}
              leading={<Avatar name={group.name} />}
              title={group.name}
              detail={`${group.memberCount} 人`}
              trailing={group.id === selected.id ? <span className="selected">已选</span> : null}
            />
          ))}
        </List>
      </Section>
      <div className="actions">
        <p className="scope">
          只有 {selected.name} 的 {selected.memberCount} 人能看到
        </p>
        <Button disabled>发送</Button>
      </div>
    </Page>
  );
}
