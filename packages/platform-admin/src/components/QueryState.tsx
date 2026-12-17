import { ActionButton, Alert, EmptyScene } from "./ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isTransientRefreshError } from "../runtime/query-errors";
import { useLocale } from "../app/locale";
import { LoadingState } from "./LoadingState";
import { useTableRefresh } from "./ui/data-table/TableRefreshContext";
import { ContentTransition } from "./workspace/ContentTransition";

export function QueryState({ loading, error, onRetry, children, transitionKey = "", hasData }: { loading: boolean; error?: unknown; onRetry?: () => unknown; children: ReactNode; transitionKey?: string; hasData?: boolean }) {
  const { t, locale } = useLocale();
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const reader = useTableRefresh();
  const retry = onRetry ?? reader.onRefresh;
  const loaded = useRef({ key: transitionKey, ready: false });
  if (loaded.current.key !== transitionKey) loaded.current = { key: transitionKey, ready: false };
  const issue = error as { response?: { status?: number }; code?: string } | undefined;
  const status = issue?.response?.status;
  const en = locale === "en-US";
  const timeout = status === 408 || status === 504 || issue?.code === "ECONNABORTED" || issue?.code === "ETIMEDOUT";
  const reason = timeout ? en ? "The read timed out. Try loading again." : "这次读取超时，请重新加载。"
    : status === 429 ? en ? "Too many requests. Try again later." : "访问过于频繁，请稍后重试。"
    : status === 404 ? en ? "The requested record could not be found." : "未找到请求的记录。"
    : status === 401 ? en ? "Verify your session to continue." : "请重新核对登录状态。"
    : status && status >= 500 ? en ? "The service is temporarily unavailable." : "服务暂时不可用，请稍后重试。"
    : undefined;
  if (hasData === false || (error && !isTransientRefreshError(error))) loaded.current.ready = false;
  else if (!loading && !error) loaded.current.ready = true;
  const transient = Boolean(error && loaded.current.ready && isTransientRefreshError(error));
  const disconnected = !online && isTransientRefreshError(error) && !(error as { response?: { status?: number } } | undefined)?.response?.status;
  const blocking = loading && !loaded.current.ready;
  const phase = blocking ? "loading" : error && !transient ? "error" : "ready";
  const retryAction = retry && <ActionButton variant="secondary" label={t("重试")} pending={reader.busy} onAction={async () => {
    const result = await retry();
    // Query.refetch may resolve to an error result; that is not a successful retry.
    const failed = (value: unknown): boolean => Array.isArray(value) ? value.some(failed) : Boolean(value && typeof value === "object" && "isError" in value && value.isError);
    if (failed(result)) throw new Error(t("数据暂不可用，请稍后重试"));
  }} />;
  return <ContentTransition value={`${transitionKey}:${phase}`}>{blocking
    ? <div className="query-state-loading"><LoadingState /></div>
    : error && !transient
      ? status === 403 ? <Alert type="warning" showIcon title={locale === 'en-US' ? 'You no longer have access to this content.' : '当前无权查看此内容。'} />
        : disconnected ? <EmptyScene scene="offline" title={t("网络连接已断开")} action={retryAction} />
        : <Alert type={status === 429 ? "warning" : "error"} showIcon title={reason ?? t("数据暂不可用，请稍后重试")} action={retryAction} />
      : <>
        {transient ? <Alert type="warning" showIcon title={disconnected ? t('网络连接已断开')
          : reason ?? (en ? 'Could not refresh. Try again later.' : '刷新失败，请稍后重试。')} action={retryAction} /> : null}
        {children}
      </>}</ContentTransition>;
}
// ListSection may inspect the ready body's first child without mounting or
// reimplementing this component. Loading/error branches keep their visible title.
QueryState.listSectionPassthrough = true;
