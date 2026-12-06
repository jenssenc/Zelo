/** 可选客户端视图。公共 UIArc 主题/语言沿正式出口复用，客户/员工认证仍由原宿主注入。 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ComponentType, type ReactNode } from "react";
import { getArcPalette } from "@rental-os/platform-admin/source/app/arcTokens";
import { ADMIN_FONT_FAMILY } from "@rental-os/platform-admin/source/app/designTokens";
import { translateAdminText } from "@rental-os/platform-admin/locale";
import { CLIENT_ENGLISH, ClientError, clientErrorText, type ClientAction, type ClientLocale,
  type ClientMessage, type ClientView, type ClientViewState, type ClientDestination } from "@rental-os/platform-client-contracts";
import { bindClientBrowser, clientHash } from "./browser";

export interface ClientShellProps {
  readonly view: ClientView;
  readonly brand: { readonly name: string; readonly primaryColor?: string };
  readonly initialLocale?: ClientLocale;
  readonly initialDark?: boolean;
  readonly locale?: ClientLocale;
  readonly dark?: boolean;
  readonly embedded?: boolean;
  readonly bindBrowser?: boolean;
  readonly navigation?: { readonly home: string; href(destination: ClientDestination): string; readonly account?: string };
  /** 仅受信宿主按登记routeId装配，不从API数据动态选择或执行组件。 */
  readonly pageViews?: Readonly<Record<string, ComponentType<ClientBusinessViewProps>>>;
  readonly renderLogin?: (props: { view: ClientView; locale: ClientLocale }) => ReactNode;
}
export interface ClientBusinessViewProps { readonly view: ClientView; readonly state: ClientViewState; readonly locale: ClientLocale }
const values = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form)].filter((entry): entry is [string, string] => typeof entry[1] === "string"));

function PasswordForm({ view, locale, busy }: { view: ClientView; locale: ClientLocale; busy: boolean }) {
  const [mismatch, setMismatch] = useState(false), prefix = useId();
  const confirmation = useRef<HTMLInputElement>(null);
  const t = (text: ClientMessage) => translateAdminText(text, locale, undefined, CLIENT_ENGLISH);
  return <form aria-busy={busy} onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    const input = values(event.currentTarget);
    if (input.newPassword !== input.confirmPassword) { setMismatch(true); confirmation.current?.focus(); return; }
    event.currentTarget.reset(); setMismatch(false);
    void view.changePassword({ currentPassword: input.currentPassword, newPassword: input.newPassword });
  }}>
    <label data-client-native-control="" htmlFor={`${prefix}-current`}>{t("当前密码")}<input data-client-native-control="" id={`${prefix}-current`} name="currentPassword" type="password" autoComplete="current-password" maxLength={1024} required disabled={busy} /></label>
    <label data-client-native-control="" htmlFor={`${prefix}-new`}>{t("新密码")}<input data-client-native-control="" id={`${prefix}-new`} name="newPassword" type="password" autoComplete="new-password" maxLength={1024} required disabled={busy} onInput={() => setMismatch(false)} /></label>
    <label data-client-native-control="" htmlFor={`${prefix}-confirm`}>{t("确认新密码")}<input data-client-native-control="" ref={confirmation} id={`${prefix}-confirm`} name="confirmPassword" type="password" autoComplete="new-password" maxLength={1024} required disabled={busy}
      aria-invalid={mismatch || undefined} aria-describedby={mismatch ? `${prefix}-error` : undefined} onInput={() => setMismatch(false)} /></label>
    {mismatch && <p id={`${prefix}-error`} role="alert">{t("两次输入的新密码不一致。")}</p>}
    <div className="zc-controls"><button data-client-native-control="" type="submit" className="zc-primary" disabled={busy}>{t("保存密码并继续")}</button>
      <button data-client-native-control="" type="button" onClick={() => { void view.signOut(); }}>{t("退出登录")}</button></div>
  </form>;
}

function ActionForm({ action, view, locale, disabled }: { action: ClientAction; view: ClientView; locale: ClientLocale; disabled: boolean }) {
  const [open, setOpen] = useState(false), prefix = useId();
  const t = (text: ClientMessage) => translateAdminText(text, locale, undefined, CLIENT_ENGLISH);
  return <section className="zc-action">
    <button data-client-native-control="" type="button" disabled={disabled} aria-expanded={open} aria-controls={`${prefix}-form`} onClick={() => setOpen(!open)}>{action.label[locale]}</button>
    {open && <form id={`${prefix}-form`} onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault(); const input = values(event.currentTarget); event.currentTarget.reset(); setOpen(false);
      void view.execute(action.id, input);
    }}>
      <p>{t("此操作将提交到当前页面所示的业务对象。")}</p>
      {action.fields?.map(field => <label data-client-native-control="" key={field.name} htmlFor={`${prefix}-${field.name}`}>
        {field.label[locale]}
        {field.kind === "textarea" ? <textarea data-client-native-control="" id={`${prefix}-${field.name}`} name={field.name} required={field.required} maxLength={field.maxLength} />
          : <input data-client-native-control="" id={`${prefix}-${field.name}`} name={field.name} required={field.required} maxLength={field.maxLength} />}
      </label>)}
      <div className="zc-controls"><button data-client-native-control="" type="submit" className="zc-primary" disabled={disabled}>{t("确认执行")}</button>
        <button data-client-native-control="" type="button" onClick={() => setOpen(false)}>{t("取消")}</button></div>
    </form>}
  </section>;
}

export function ClientShell({ view, brand, initialLocale = "zh-CN", initialDark = false, locale: chosenLocale, dark: chosenDark,
  embedded = false, bindBrowser = true, navigation, pageViews, renderLogin }: ClientShellProps) {
  const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
  const [localLocale, setLocale] = useState<ClientLocale>(initialLocale), [localDark, setDark] = useState(initialDark);
  const locale = chosenLocale ?? localLocale, dark = chosenDark ?? localDark;
  const href = navigation?.href ?? clientHash, home = navigation?.home ?? "#/";
  const heading = useRef<HTMLHeadingElement>(null);
  const staff = view.runtime.surface === "staff-web";
  if (view.runtime.surface !== "customer-web" && !staff) throw new ClientError("unavailable");
  const palette = getArcPalette(dark, brand.primaryColor);
  const style = { fontFamily: ADMIN_FONT_FAMILY, colorScheme: dark ? "dark" : "light",
    ...Object.fromEntries(Object.entries(palette).filter(([, value]) => typeof value === "string").map(([key, value]) => [`--zc-${key}`, value])),
  } as CSSProperties;
  const t = (text: ClientMessage) => translateAdminText(text, locale, undefined, CLIENT_ENGLISH);
  useEffect(() => bindBrowser ? bindClientBrowser(view, window) : undefined, [view, bindBrowser]);
  useEffect(() => { if (state.page.status === "ready") heading.current?.focus(); }, [state.destination?.routeId, state.page.status]);
  const route = view.runtime.routes.find(item => item.id === state.destination?.routeId);
  const session = state.session;
  const scanner = route && view.runtime.find(route.id).contribution.scan;
  const feedback = state.feedback;
  const PageView = route ? pageViews?.[route.id] : undefined;
  return <div className={`zc-shell ${staff ? "zc-staff" : "zc-customer"}${embedded ? " zc-embedded" : ""}`} style={style} lang={locale}>
    {!embedded && <header className="zc-header">
      <a className="zc-brand" href={home}>{brand.name}</a>
      <span className="zc-surface">{t(staff ? "门店工作台" : "客户服务")}</span>
      <div className="zc-preferences">
        <label data-client-native-control="" className="zc-sr" htmlFor="zc-locale">{t("语言")}</label>
        <select data-client-native-control="" id="zc-locale" value={locale} onChange={event => setLocale(event.target.value as ClientLocale)}><option value="zh-CN">简体中文</option><option value="en-US">English</option></select>
        <button data-client-native-control="" type="button" onClick={() => setDark(!dark)}>{t(dark ? "浅色外观" : "深色外观")}</button>
      </div>
    </header>}
    {session.status === "authenticated" ? <>
      <aside className="zc-sidebar">
        <div className="zc-identity"><strong>{session.displayName}</strong><span>{session.tenantName}</span>
          {session.workspaceName && <span>{session.workspaceName}</span>}{session.locationName && <span>{session.locationName}</span>}
        </div>
        {state.scopeChoices.length > 0 && <label data-client-native-control="">{t("切换工作范围")}<select data-client-native-control="" value="" onChange={event => { if (event.target.value) void view.selectScope(event.target.value); }}>
          <option value="">{t("选择已授权范围")}</option>{state.scopeChoices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </select></label>}
        <nav aria-label={t("导航")}>{view.runtime.routes.filter(item => item.navigation === true).map(item =>
          <a key={item.id} href={href({ routeId: item.id })} aria-current={route?.id === item.id ? "page" : undefined}>{item.label[locale]}</a>)}</nav>
        {navigation?.account && session.identityKind === "external" && <a href={navigation.account}>{t("账号安全")}</a>}
        <button data-client-native-control="" type="button" className="zc-signout" onClick={() => { void view.signOut(); }}>{t("退出登录")}</button>
      </aside>
      <main className="zc-main" key={state.generation}>
        <div className="zc-page-heading"><div><h1 ref={heading} tabIndex={-1}>{state.page.data?.title ?? route?.label[locale] ?? t("暂时没有可用服务。")}</h1>
          {state.page.data?.description && <p>{state.page.data.description}</p>}</div>
          {route && <button data-client-native-control="" type="button" disabled={state.page.status === "loading"} onClick={() => { void view.reload(); }}>{t("刷新页面")}</button>}
        </div>
        {route && <div className="zc-tools">
          {route.searchable && <form role="search" onSubmit={event => { event.preventDefault(); view.search(values(event.currentTarget).search ?? ""); }}>
            <label data-client-native-control="" htmlFor="zc-search">{t("搜索当前页面")}</label><div className="zc-input-action"><input data-client-native-control="" id="zc-search" name="search" type="search" defaultValue={state.request.search} maxLength={256} /><button data-client-native-control="" type="submit">{t("搜索")}</button></div>
          </form>}
          {staff && scanner && <form onSubmit={event => { event.preventDefault(); const value = values(event.currentTarget).scan; event.currentTarget.reset(); if (value) void view.scan(value).then(destination => { if (destination) window.location.hash = clientHash(destination); }); }}>
            <label data-client-native-control="" htmlFor="zc-scan">{t("扫码或输入编号")}</label><div className="zc-input-action"><input data-client-native-control="" id="zc-scan" name="scan" maxLength={2048} required autoComplete="off" /><button data-client-native-control="" type="submit">{t("打开")}</button></div>
          </form>}
        </div>}
        {state.page.status === "loading" && <p className="zc-status" role="status">{t("正在加载…")}</p>}
        {state.page.status === "error" && <div className="zc-status" role="alert"><p>{clientErrorText(state.page.error ?? "unavailable", locale)}</p><a href={home}>{t("返回首页")}</a></div>}
        {state.page.status === "ready" && <>
          {PageView ? <PageView view={view} state={state} locale={locale} /> : state.page.data?.items.length ? <ul className="zc-items">{state.page.data.items.map(item => <li key={item.id}>
            <div><h2>{item.destination ? <a href={href(item.destination)}>{item.title}</a> : item.title}</h2>{item.detail && <p>{item.detail}</p>}</div>
            {item.status && <span className="zc-item-status">{item.status}</span>}
          </li>)}</ul> : <p className="zc-status">{state.page.data?.emptyText}</p>}
          {!!route?.actions?.length && <section className="zc-actions" aria-label={t("操作")}>
            {!view.writable && <p role="status">{t("当前设备无法保留操作定位，暂不能提交。")}</p>}
            {route.actions.map(action => <ActionForm key={action.id} action={action} view={view} locale={locale}
              disabled={!view.writable || state.busy || !!state.receiptError || state.pending.some(reference => reference.actionId === action.id)} />)}
          </section>}
        </>}
        {feedback && <p className="zc-feedback" role={feedback.status === "error" || feedback.status === "rejected" ? "alert" : "status"}>
          {feedback.status === "error" ? clientErrorText(feedback.code, locale) : feedback.status === "unknown" ? t("结果尚未确认，请核对原结果。") : feedback.message}</p>}
        {state.receiptError && <p role="status">{t("原结果暂时无法核对，请稍后重试读取。")}</p>}
        {state.pending.length > 0 && <section className="zc-receipts"><h2>{t("待核对的操作")}</h2>
          <ul>{state.pending.map(reference => <li key={reference.operationKey}><div><strong>{route?.actions?.find(action => action.id === reference.actionId)?.label[locale] ?? reference.actionId}</strong><span>{reference.targetId}</span></div>
            <button data-client-native-control="" type="button" disabled={state.busy} onClick={() => { void view.readReceipt(reference); }}>{t("读取原结果")}</button></li>)}</ul>
        </section>}
      </main>
    </> : <main className="zc-login" key={state.generation}>
      {!(session.status === "anonymous" && renderLogin) && <h1>{t(session.status === "password_required" ? "更新登录密码" : staff ? "门店工作台" : "客户服务")}</h1>}
      {session.status === "anonymous" ? renderLogin ? renderLogin({ view, locale }) : <><p>{t(staff ? "使用你的员工账号登录。" : "使用你的客户账号登录。")}</p>
        <form aria-busy={state.sessionBusy} onSubmit={event => { event.preventDefault(); if (state.sessionBusy) return; const input = values(event.currentTarget); event.currentTarget.reset(); void view.signIn(input); }}>
          {view.runtime.session.loginFields.map(field => <label data-client-native-control="" key={field.name} htmlFor={`login-${field.name}`}>{field.label[locale]}<input data-client-native-control="" id={`login-${field.name}`} name={field.name} type={field.kind} autoComplete={field.autocomplete} required disabled={state.sessionBusy} /></label>)}
          <button data-client-native-control="" type="submit" className="zc-primary" disabled={state.sessionBusy}>{t("登录")}</button>
        </form></> : session.status === "password_required" ? <>
          <p>{session.displayName} · {session.tenantName}</p><p>{t("继续使用前，请先更新登录密码。")}</p>
          <PasswordForm view={view} locale={locale} busy={state.sessionBusy} />
        </> : <p role="status">{t(session.status === "loading" ? "正在核对会话…" : "当前登录服务不可用。")}</p>}
      {session.status === "unavailable" && <div className="zc-controls"><button data-client-native-control="" type="button" disabled={state.sessionBusy} onClick={() => { void view.refreshSession(); }}>{t("重新连接")}</button>
        <button data-client-native-control="" type="button" disabled={state.sessionBusy} onClick={() => { void view.signOut(); }}>{t("重新登录")}</button></div>}
      {session.status === "loading" && <button data-client-native-control="" type="button" onClick={() => { void view.signOut(); }}>{t("取消")}</button>}
      {feedback?.status === "error" && <p role="alert">{clientErrorText(feedback.code, locale)}</p>}
    </main>}
  </div>;
}
