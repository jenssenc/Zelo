/** Recovery controls never replay a mutation. Only the original session can
 * verify identity, and the router owns every destination. */
import { useState } from "react";
import { useNavigate, useRouteError } from "react-router-dom";
import { ADMIN_BRAND_NAME, localizeAdminBrandName } from "../app/branding";
import { usePlatformApplication } from "../application-context";
import { useLocale } from "../app/locale";
import { AppearanceSwitcher } from "./AppearanceSwitcher";
import { LoadingState } from "./LoadingState";
import { Button, EmptyScene, Result } from "./ui";

export function SessionCheck({ error }: { error?: unknown }) {
  const { session } = usePlatformApplication();
  const { locale, setLocale } = useLocale(), en = locale === "en-US";
  const [pending, setPending] = useState(false);
  const retry = async () => {
    if (pending) return;
    setPending(true);
    try { await session.bootstrap(); }
    finally { setPending(false); }
  };
  const status = (error as { response?: { status?: number } })?.response?.status;
  const denied = status === 401 || status === 403;
  return <div className="workspace-check">
    <header><strong>{localizeAdminBrandName(ADMIN_BRAND_NAME, locale)}</strong><div>
      <Button type="text" onClick={() => setLocale(en ? "zh-CN" : "en-US")}>{en ? "简体中文" : "English"}</Button>
      <AppearanceSwitcher iconOnly />
    </div></header>
    <main>{!error || pending ? <LoadingState label={en ? "Checking your session" : "正在核对登录状态"} /> :
      <section role="alert">
        {denied ? <Result status="403" title={en ? "Sign in again" : "请重新登录"}
          subTitle={en ? "This session cannot access the workspace." : "当前登录状态无法进入工作台。"} />
          : <EmptyScene scene="offline" title={en ? "Unable to verify your session" : "暂时无法确认登录状态"}
            description={status === 429 ? en ? "Too many requests. Please wait before retrying." : "访问过于频繁，请稍后重新核对。"
              : en ? "Check your connection and try again. Your workspace is hidden until verification succeeds." : "请检查网络后重新核对。确认身份前不会显示工作内容。"} />}
        <div className="workspace-check-actions">
          <Button onClick={() => { void session.signOut().catch(() => undefined); }}>{en ? "Return to sign in" : "返回登录"}</Button>
          {!denied && <Button type="primary" onClick={() => void retry()}>{en ? "Try again" : "重新核对"}</Button>}
        </div>
      </section>}
    </main>
  </div>;
}

export function PageRecovery({ status }: { status: "403" | "404" | "module" | "render" }) {
  const navigate = useNavigate(), { locale } = useLocale(), en = locale === "en-US";
  const titles = {
    "403": en ? "You don’t have access to this page" : "你没有权限查看此页面",
    "404": en ? "Page not found" : "没有找到这个页面",
    module: en ? "This page could not be loaded" : "页面资源没有加载成功",
    render: en ? "This page could not be displayed" : "暂时无法显示这个页面",
  };
  const retry = status === "module" || status === "render";
  return <section className="workspace-recovery" role="alert">
    <Result status={retry ? "500" : status === "403" ? "403" : "404"} title={titles[status]}
      subTitle={status === "403" ? en ? "Ask your administrator to check your permissions." : "如需访问，请联系管理员核对权限。"
        : status === "404" ? en ? "Check the address or return home." : "请检查链接，或从首页重新进入。"
        : en ? "Check the original result before repeating any submitted action." : "如果刚提交过操作，请先核对原结果，避免重复提交。"}
      extra={<div className="workspace-check-actions">
        <Button onClick={() => navigate("/", { replace: true })}>{en ? "Return home" : "返回首页"}</Button>
        {retry && <Button type="primary" onClick={() => window.location.reload()}>{en ? "Reload page" : "重新加载页面"}</Button>}
      </div>} />
  </section>;
}

export function RouteFailure() {
  const issue = useRouteError();
  const chunk = issue instanceof Error && /loading chunk|dynamically imported module|module script/i.test(issue.message);
  return <PageRecovery status={chunk ? "module" : "render"} />;
}
