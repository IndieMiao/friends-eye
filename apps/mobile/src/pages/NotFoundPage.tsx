import { Page } from "../app/Page.js";
import { HOME_PATH } from "../app/routes.js";
import { ButtonLink, Empty } from "../ui/atoms.js";

export function NotFoundPage() {
  return (
    <Page title="没有这个页面">
      <Empty>没有这个页面</Empty>
      <ButtonLink to={HOME_PATH} variant="secondary">
        回到照片
      </ButtonLink>
    </Page>
  );
}
