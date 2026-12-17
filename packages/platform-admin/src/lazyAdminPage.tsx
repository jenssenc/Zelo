import { use, useReducer, type ComponentType, type ReactNode } from "react";
import { Alert, Button } from "./components/ui";
import { useLocale } from "./app/locale";

function PageLoadError({ retry }: { retry: () => void }) {
  const { locale, t } = useLocale();
  return <Alert type="error" showIcon
    title={locale === "en-US" ? "Could not load this page." : "页面加载失败"}
    action={<Button onClick={retry}>{t("重试")}</Button>} />;
}

/** 只复用页面模块，不缓存会话、权限、页面参数或业务请求。失败时可原地重试，不刷新整个工作区。 */
export function lazyAdminPage<Props extends object | undefined>(
  load: () => Promise<ComponentType<Props>>,
  wrapLoadError?: (message: ReactNode) => ReactNode,
) {
  let pending: Promise<ComponentType<Props> | null> | undefined;
  return function AdminPage(props: NonNullable<Props>) {
    const [, retry] = useReducer((attempt: number) => attempt + 1, 0);
    const Page = use(pending ??= load().catch(() => null));
    if (!Page) {
      const message = <PageLoadError retry={() => { pending = undefined; retry(); }} />;
      return wrapLoadError ? wrapLoadError(message) : message;
    }
    return <Page {...props} />;
  };
}
