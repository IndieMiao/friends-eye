import { Page } from "../app/Page.js";
import { homeTab } from "../app/routes.js";
import { ButtonLink, Empty } from "../ui/atoms.js";

export function NotFoundPage() {
  const home = homeTab();
  return (
    <Page title="没有这个页面">
      <Empty
        icon="alert"
        action={
          <ButtonLink to={home.path} variant="secondary">
            回到{home.label}
          </ButtonLink>
        }
      >
        没有这个页面
      </Empty>
    </Page>
  );
}
