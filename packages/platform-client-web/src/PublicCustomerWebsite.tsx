/** 同源双区官网。公开内容按登记组件呈现，私有页面沿原ClientView和会话寿命，不接受HTML/任意跳转。 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type CSSProperties, type MouseEvent } from "react";
import { QueryClient } from "@tanstack/react-query";
import { AdminUiProvider } from "@rental-os/platform-admin/ui-provider";
import { ActionButton, Button, Modal, Select } from "@rental-os/platform-admin/ui";
import type { ExternalClientPolicySummary } from "@rental-os/platform-contracts/external-client";
import { useLocale } from "@rental-os/platform-admin/locale";
import { useAppearance } from "@rental-os/platform-admin/theme";
import { getArcPalette } from "@rental-os/platform-admin/source/app/arcTokens";
import { ADMIN_FONT_FAMILY } from "@rental-os/platform-admin/source/app/designTokens";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientLocale, type ClientPageRequest } from "@rental-os/platform-client-contracts";
import { ClientShell, type ClientShellProps } from "./Shell";
import { bindClientHistory, clientPath } from "./browser";
import { ExternalCustomerAccount, ExternalCustomerAuth } from "./ExternalClientForms";

export interface PublicWebsitePage {
  readonly id: string;
  readonly coreId: string;
  readonly path: string;
  readonly label: { readonly "zh-CN": string; readonly "en-US": string };
  readonly navigation?: boolean;
  /** 只记明确登记的公开筛选字段；办理token、原收据证明等不得进入公开历史。 */
  readonly historyParameters?: readonly string[];
  /** 所属Core调用已登记公开API并校验发布投影；静态公开内容亦须由宿主明确装配。 */
  load(request: ClientPageRequest, lifetime: ClientLifetime): Promise<{ readonly title: string; readonly description?: string; readonly content: unknown }>;
  readonly View: ComponentType<{ readonly content: unknown; readonly request: ClientPageRequest; readonly locale: ClientLocale }>;
}
export interface PublicCustomerWebsiteProps extends ClientShellProps {
  readonly publicPages: readonly PublicWebsitePage[];
  /** 只用于公开区定位和筛选；不保存任何私有字段、查询凭证或Auth。 */
  readonly publicHistoryNamespace: string;
}
const pathPattern = /^\/(?:[a-zA-Z0-9_-]+|:[a-z][a-zA-Z0-9]*)(?:\/(?:[a-zA-Z0-9_-]+|:[a-z][a-zA-Z0-9]*))*$/u;
function pagesFor(pages: readonly PublicWebsitePage[]) {
  const keys = new Set<string>(), shapes = new Set<string>();
  return pages.map(page => {
    if (!/^[a-z][a-z0-9.-]{0,127}$/u.test(page.id) || !/^[a-z][a-z0-9.-]{0,127}$/u.test(page.coreId)
      || page.path !== "/" && !pathPattern.test(page.path) || /^\/(?:account|customer|api)(?:\/|$)/u.test(page.path)
      || typeof page.load !== "function" || !(typeof page.View === "function" || typeof page.View === "object" && page.View !== null
        && [Symbol.for("react.memo"), Symbol.for("react.forward_ref"), Symbol.for("react.lazy")].includes((page.View as { $$typeof?: symbol }).$$typeof!)) || keys.has(page.id)
      || page.historyParameters?.some(key => !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/u.test(key) || /token|proof|grant|invitation|password|code/iu.test(key))) throw new ClientError("unavailable");
    const shape = page.path.replace(/:[a-z][a-zA-Z0-9]*/gu, ":parameter");
    const parameters = page.path.split("/").filter(part => part.startsWith(":"));
    if (shapes.has(shape) || new Set(parameters).size !== parameters.length) throw new ClientError("unavailable");
    shapes.add(shape); keys.add(page.id); return page;
  }).map((page, index, all) => {
    const parts = page.path.split("/"), dynamic = parts.filter(part => part.startsWith(":")).length;
    if (all.slice(0, index).some(other => { const compared = other.path.split("/");
      return parts.length === compared.length && dynamic === compared.filter(part => part.startsWith(":")).length
        && parts.every((part, position) => part.startsWith(":") || compared[position].startsWith(":") || part === compared[position]);
    })) throw new ClientError("unavailable");
    return page;
  }).sort((left, right) => left.path.split("/").filter(part => part.startsWith(":")).length - right.path.split("/").filter(part => part.startsWith(":")).length);
}
function matchPage(pages: readonly PublicWebsitePage[], pathname: string) {
  if (/^\/(?:account|customer|api)(?:\/|$)/u.test(pathname)) return undefined;
  for (const page of pages) {
    const expected = page.path.split("/"), actual = pathname.split("/");
    if (expected.length !== actual.length) continue;
    const params: Record<string, string> = {};
    let matches = true;
    for (let index = 0; index < expected.length; index++) {
      if (expected[index].startsWith(":")) {
        let value: string; try { value = decodeURIComponent(actual[index]); } catch { matches = false; break; }
        if (!value || value.length > 191 || /[\u0000-\u001f\u007f/\\]/u.test(value)) { matches = false; break; }
        params[expected[index].slice(1)] = value;
      } else if (expected[index] !== actual[index]) { matches = false; break; }
    }
    if (matches) return { page, params };
  }
  return undefined;
}
/** 只读已登记的同源协议，不切路由、不保存注册输入，也不替客户勾选同意。 */
function WebsiteAgreement({ agreement, pages, locale }: {
  agreement: ExternalClientPolicySummary["agreement"]; pages: readonly PublicWebsitePage[]; locale: ClientLocale;
}) {
  const en = locale === "en-US", selected = useMemo(() => matchPage(pages, agreement.path), [pages, agreement.path]);
  const [open, setOpen] = useState(false), [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ status: "loading" | "ready" | "error"; content?: unknown; description?: string }>({ status: "loading" });
  useEffect(() => {
    if (!open) return;
    const cancel = new AbortController();
    const life: ClientLifetime = { current: () => !cancel.signal.aborted, assertCurrent() { if (cancel.signal.aborted) throw new ClientError("stale"); },
      onCancel(listener) { if (cancel.signal.aborted) { listener(); return () => {}; }
        cancel.signal.addEventListener("abort", listener, { once: true }); return () => cancel.signal.removeEventListener("abort", listener); } };
    setResult({ status: "loading" });
    if (!selected) setResult({ status: "error" });
    else void Promise.resolve().then(() => { life.assertCurrent(); return selected.page.load({ params: selected.params, search: "" }, life); }).then(value => {
      life.assertCurrent();
      if (!value || typeof value.title !== "string" || value.title.length > 300
        || value.description !== undefined && (typeof value.description !== "string" || value.description.length > 2000)) throw new ClientError("unavailable");
      setResult({ status: "ready", content: value.content, description: value.description });
    }).catch(() => { if (life.current()) setResult({ status: "error" }); });
    return () => cancel.abort();
  }, [open, attempt, selected]);
  return <><a href={agreement.path} onClick={event => { event.preventDefault(); setOpen(true); }}>{en ? "Read agreement" : "阅读协议"}</a>
    <Modal presentation="side" open={open} title={agreement.title} onCancel={() => setOpen(false)} destroyOnHidden
      footer={<Button onClick={() => setOpen(false)}>{en ? "Return to registration" : "返回注册"}</Button>}>
      {result.status === "loading" ? <p role="status">{en ? "Loading agreement…" : "正在读取协议…"}</p>
        : result.status === "error" ? <><p role="alert">{en ? "The registered agreement could not be read. Your form is unchanged." : "当前登记的协议暂不可读取，已填写的注册内容保留。"}</p>
          <Button onClick={() => setAttempt(value => value + 1)}>{en ? "Reload agreement" : "重新读取协议"}</Button></>
          : selected && <>{result.description && <p>{result.description}</p>}<selected.page.View content={result.content}
            request={{ params: selected.params, search: "" }} locale={locale} /></>}
    </Modal></>;
}
export function PublicCustomerWebsite(props: PublicCustomerWebsiteProps) {
  if (!/^[a-zA-Z0-9_.:-]{1,128}$/u.test(props.publicHistoryNamespace)) throw new ClientError("unavailable");
  const state = useSyncExternalStore(props.view.subscribe, props.view.getSnapshot, props.view.getSnapshot);
  const [queries] = useState(() => new QueryClient());
  const prefix = useId(), identity = state.session.status === "authenticated" ? clientScopeKey(state.session.scope) : `public:${prefix}`;
  useEffect(() => { queries.clear(); }, [identity, queries]);
  useEffect(() => () => queries.clear(), [queries]);
  return <AdminUiProvider queryClient={queries} soundScope={null} scope={{ identity,
    currentIdentity: () => { const current = props.view.runtime.getSnapshot(); return current.status === "authenticated" ? clientScopeKey(current.scope) : `public:${prefix}`; } }}>
    <WebsiteFrame {...props} />
  </AdminUiProvider>;
}
function WebsiteFrame({ view, brand, publicPages, publicHistoryNamespace, pageViews }: PublicCustomerWebsiteProps) {
  const pages = useMemo(() => pagesFor(publicPages), [publicPages]), { locale, setLocale } = useLocale(), { mode, setMode } = useAppearance();
  const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot), en = locale === "en-US", dark = mode === "dark";
  const [location, setLocation] = useState(() => ({ pathname: window.location.pathname, search: window.location.search }));
  const [publicState, setPublicState] = useState<{ status: "loading" | "ready" | "error"; href?: string; title?: string; description?: string; content?: unknown }>({ status: "loading" });
  const [publicEpoch, setPublicEpoch] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null), selected = matchPage(pages, location.pathname);
  const historyKey = `zelo:public-history:${publicHistoryNamespace}`;
  function rememberedHref(url: URL) {
    const page = matchPage(pages, url.pathname)?.page, query = new URLSearchParams();
    for (const name of page?.historyParameters ?? []) { const value = url.searchParams.get(name);
      if (value && value.length <= 256 && url.searchParams.getAll(name).length === 1) query.set(name, value); }
    return url.pathname + (query.size ? `?${query}` : "");
  }
  const [lastPublic, setLastPublic] = useState(() => {
    try { const value = window.sessionStorage.getItem(historyKey), url = value ? new URL(value, window.location.origin) : undefined;
      return url && url.origin === window.location.origin && (url.pathname === "/" || matchPage(pages, url.pathname)) ? rememberedHref(url) : "/"; }
    catch { return "/"; }
  });
  const [invitation, setInvitation] = useState(() => {
    if (window.location.pathname !== "/account/register") return undefined;
    const value = new URLSearchParams(window.location.hash.slice(1)).get("invitation");
    if (!value || !/^[A-Za-z0-9_-]{43,128}$/u.test(value)) return undefined;
    return value;
  });
  useEffect(() => { if (location.pathname !== "/account/register") setInvitation(undefined); }, [location.pathname]);
  useEffect(() => {
    const inspect = () => {
      if (window.location.pathname !== "/account/register") return;
      const value = new URLSearchParams(window.location.hash.slice(1)).get("invitation");
      setInvitation(value && /^[A-Za-z0-9_-]{43,128}$/u.test(value) ? value : undefined);
      if (value !== null) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    // 在同一注册路径打开另一份邀请只触发hashchange；重新绑定原邀请并清除旧表单，不能沿用首次挂载的凭证。
    window.addEventListener("hashchange", inspect);
    return () => window.removeEventListener("hashchange", inspect);
  }, []);
  // StrictMode会再次调用初始化器。提交后才移除地址栏的私有片段，避免第二次初始化丢失本人邀请。
  useEffect(() => {
    if (invitation && window.location.pathname === "/account/register"
      && new URLSearchParams(window.location.hash.slice(1)).get("invitation") === invitation)
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, [invitation]);
  function navigate(href: string, replace = false) {
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin || url.hash || url.username || url.password) throw new ClientError("route_missing");
    if (!(url.pathname === "/" || matchPage(pages, url.pathname) || /^\/account(?:\/(?:login|register|recovery))?$/u.test(url.pathname)
      || /^\/customer(?:\/[a-z][a-z0-9.-]{0,127})?$/u.test(url.pathname))) throw new ClientError("route_missing");
    if (replace) window.history.replaceState(null, "", url.pathname + url.search); else window.history.pushState(null, "", url.pathname + url.search);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
  useEffect(() => {
    const update = () => setLocation({ pathname: window.location.pathname, search: window.location.search });
    window.addEventListener("popstate", update); const unbind = bindClientHistory(view, window, update);
    return () => { window.removeEventListener("popstate", update); unbind(); };
  }, [view]);
  useEffect(() => {
    if (state.session.status === "authenticated" && location.pathname === "/account/login") navigate(clientPath(state.destination), true);
  }, [state.session.status, location.pathname]);
  useEffect(() => {
    if (!selected) return;
    const { page, params } = selected, cancel = new AbortController();
    const life: ClientLifetime = { current: () => !cancel.signal.aborted, assertCurrent() { if (cancel.signal.aborted) throw new ClientError("stale"); },
      onCancel(listener) { if (cancel.signal.aborted) { listener(); return () => {}; }
        cancel.signal.addEventListener("abort", listener, { once: true }); return () => cancel.signal.removeEventListener("abort", listener); } };
    const href = location.pathname + location.search, publicHref = rememberedHref(new URL(href, window.location.origin));
    setLastPublic(publicHref); try { window.sessionStorage.setItem(historyKey, publicHref); } catch { /* 不影响公开读取。 */ }
    setPublicState({ status: "loading", href });
    void Promise.resolve().then(() => { life.assertCurrent(); return page.load({ params, search: location.search }, life); }).then(value => {
      life.assertCurrent(); if (!value || typeof value.title !== "string" || value.title.length > 300
        || value.description !== undefined && (typeof value.description !== "string" || value.description.length > 2000)) throw new ClientError("unavailable");
      setPublicState({ status: "ready", href, title: value.title, description: value.description, content: value.content });
    }).catch(() => { if (life.current()) setPublicState({ status: "error", href }); });
    const hide = () => { if (document.visibilityState !== "visible") { cancel.abort(); setPublicState({ status: "loading" }); } };
    const pageHide = () => { cancel.abort(); setPublicState({ status: "loading" }); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", pageHide);
    return () => { cancel.abort(); document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", pageHide); };
  }, [location.pathname, location.search, publicPages, historyKey, publicEpoch]);
  useEffect(() => {
    const foreground = () => { if (document.visibilityState === "visible") setPublicEpoch(value => value + 1); };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) setPublicEpoch(value => value + 1); };
    document.addEventListener("visibilitychange", foreground); window.addEventListener("pageshow", restored);
    return () => { document.removeEventListener("visibilitychange", foreground); window.removeEventListener("pageshow", restored); };
  }, []);
  useEffect(() => { if (publicState.status === "ready") heading.current?.focus(); }, [publicState.status, location.pathname]);
  const palette = getArcPalette(dark, brand.primaryColor), style = { fontFamily: ADMIN_FONT_FAMILY, colorScheme: dark ? "dark" : "light",
    ...Object.fromEntries(Object.entries(palette).filter(([, value]) => typeof value === "string").map(([key, value]) => [`--zc-${key}`, value])) } as CSSProperties;
  const accountPath = /^\/account(?:\/(?:login|register|recovery))?$/u.test(location.pathname), customerPath = /^\/customer(?:\/|$)/u.test(location.pathname);
  const renderAgreement = (agreement: ExternalClientPolicySummary["agreement"]) => <WebsiteAgreement key={`${agreement.path}:${agreement.version}`}
    agreement={agreement} pages={pages} locale={locale} />;
  const intercept = (event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target && link.target !== "_self" || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (url.origin !== window.location.origin || url.hash || !(url.pathname === "/" || matchPage(pages, url.pathname)
      || /^\/account(?:\/(?:login|register|recovery))?$/u.test(url.pathname) || /^\/customer(?:\/[a-z][a-z0-9.-]{0,127})?$/u.test(url.pathname))) return;
    event.preventDefault(); navigate(url.pathname + url.search);
  };
  return <div className="zc-shell zc-public-website" lang={locale} style={style} onClick={intercept}>
    <header className="zc-header"><a className="zc-brand" href={lastPublic}>{brand.name}</a>
      <nav className="zc-public-navigation" aria-label={en ? "Website navigation" : "官网导航"}><a href={lastPublic} aria-current={!accountPath && !customerPath ? "page" : undefined}>{en ? "Website" : "官网"}</a>
        {pages.filter(page => page.navigation && !page.path.includes(":" )).map(page => <a href={page.path} key={page.id}>{page.label[locale]}</a>)}
        <a href="/customer" aria-current={customerPath ? "page" : undefined}>{en ? "Customer centre" : "客户中心"}</a>
      </nav><div className="zc-preferences"><Select className="zc-language-control" value={locale} aria-label={en ? "Language" : "语言"} options={[{ value: "zh-CN", label: "简体中文" }, { value: "en-US", label: "English" }]} onChange={value => setLocale(value)} />
        <Button onClick={() => setMode(dark ? "default" : "dark")}>{en ? dark ? "Light" : "Dark" : dark ? "浅色" : "深色"}</Button>
        <a className="zc-account-link" href={state.session.status === "authenticated" ? "/account" : "/account/login"}
          title={state.session.status === "authenticated" ? state.session.displayName : undefined}><span>{state.session.status === "authenticated" ? state.session.displayName : en ? "Sign in" : "登录"}</span></a>
      </div></header>
    {customerPath || location.pathname === "/account/login" ? <ClientShell view={view} brand={brand} locale={locale} dark={dark} embedded bindBrowser={false}
      navigation={{ home: lastPublic, href: clientPath, account: "/account" }} pageViews={pageViews}
      renderLogin={view.runtime.session.externalCustomer ? props => <ExternalCustomerAuth {...props} renderAgreement={renderAgreement} /> : undefined} />
      : accountPath ? <main className="zc-main zc-account-main" key={state.generation}>
        {location.pathname === "/account" && state.session.status === "authenticated" && state.session.identityKind === "external"
          ? <ExternalCustomerAccount view={view} locale={locale} />
          : view.runtime.session.externalCustomer && ["anonymous", "authenticated"].includes(state.session.status)
            ? state.session.status === "authenticated" ? <><p>{en ? "You are already signed in." : "你已登录客户账号。"}</p><a href="/customer">{en ? "Open customer centre" : "进入客户中心"}</a>
                <ActionButton variant="secondary" label={en ? "Sign out" : "退出登录"} onAction={() => view.signOut()} /></>
              : <ExternalCustomerAuth key={location.pathname} view={view} locale={locale} initialMode={location.pathname === "/account/register" ? "register" : location.pathname === "/account/recovery" ? "reset" : "password"} invitation={invitation} renderAgreement={renderAgreement} />
            : <ClientShell view={view} brand={brand} locale={locale} dark={dark} embedded bindBrowser={false} />}
      </main> : selected ? <main className="zc-main">
        {publicState.status === "loading" || publicState.href !== location.pathname + location.search ? <p role="status">{en ? "Loading published content…" : "正在读取已发布内容…"}</p>
            : publicState.status === "error" ? <><h1>{en ? "Content unavailable" : "内容暂不可读取"}</h1><p role="alert">{en ? "The content may be withdrawn or temporarily unavailable." : "内容可能已撤回或暂不可用，请重新打开核对。"}</p><Button onClick={() => setPublicEpoch(value => value + 1)}>{en ? "Reload" : "重新读取"}</Button></>
            : <><h1 ref={heading} tabIndex={-1}>{publicState.title}</h1>{publicState.description && <p>{publicState.description}</p>}
              <selected.page.View content={publicState.content} request={{ params: selected.params, search: location.search }} locale={locale} /></>}
      </main> : location.pathname === "/" ? <main className="zc-main"><h1>{brand.name}</h1><p>{en ? "Browse published services or sign in to your customer centre." : "浏览已发布的服务，或登录客户中心办理业务。"}</p>
        <div className="zc-controls"><a href="/customer">{en ? "Open customer centre" : "进入客户中心"}</a><a href="/account/register">{en ? "Register" : "客户注册"}</a></div></main>
        : <main className="zc-main"><h1>{en ? "Page not found" : "找不到此页面"}</h1><a href={lastPublic}>{en ? "Return to website" : "返回官网"}</a></main>}
  </div>;
}
