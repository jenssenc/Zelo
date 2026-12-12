/** 可选客户端视图。公共 UIArc 主题/语言沿正式出口复用，客户/员工认证仍由原宿主注入。 */
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { getArcPalette } from "@rental-os/platform-admin/source/app/arcTokens";
import { ADMIN_FONT_FAMILY } from "@rental-os/platform-admin/source/app/designTokens";
import { translateAdminText } from "@rental-os/platform-admin/locale";
import { CLIENT_ENGLISH, ClientError, clientErrorText, type ClientAction, type ClientLocale,
  type ClientActionField, type ClientLifetime, type ClientMessage, type ClientPageData, type ClientPageRequest, type ClientView } from "@rental-os/platform-client-contracts";
import { bindClientBrowser, clientHash } from "./browser";

export interface ClientShellProps {
  readonly view: ClientView;
  readonly brand: { readonly name: string; readonly primaryColor?: string };
  readonly initialLocale?: ClientLocale;
  readonly initialDark?: boolean;
  /** 可选业务字段沿当前页面寿命工作；返回undefined时保留原文本字段。 */
  readonly renderActionField?: (context: ClientActionFieldContext) => ReactNode;
  readonly renderPageSupplement?: (context: ClientPageSupplementContext) => ReactNode;
}
export interface ClientEditorActivity { readonly dirty: boolean; readonly busy: boolean }
export interface ClientPageSupplementContext {
  readonly view: ClientView;
  readonly routeId: string;
  readonly generation: number;
  readonly request: ClientPageRequest;
  readonly page: ClientPageData;
  readonly locale: ClientLocale;
  readonly disabled: boolean;
  onActivityChange(activity: ClientEditorActivity): void;
}
export interface ClientActionFieldContext extends ClientPageSupplementContext {
  readonly action: ClientAction;
  readonly field: ClientActionField;
  readonly values: Readonly<Record<string, string>>;
  /** 当前字段的本地受控输入；异步采用业务引用使用setFields和原寿命。 */
  setValue(value: string): void;
  /** 仅写原动作已声明字段。附件选入前须传入原请求寿命；不会自动提交。 */
  setFields(values: Readonly<Record<string, string>>, life: ClientLifetime): void;
}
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
    <label htmlFor={`${prefix}-current`}>{t("当前密码")}<input id={`${prefix}-current`} name="currentPassword" type="password" autoComplete="current-password" maxLength={1024} required disabled={busy} /></label>
    <label htmlFor={`${prefix}-new`}>{t("新密码")}<input id={`${prefix}-new`} name="newPassword" type="password" autoComplete="new-password" maxLength={1024} required disabled={busy} onInput={() => setMismatch(false)} /></label>
    <label htmlFor={`${prefix}-confirm`}>{t("确认新密码")}<input ref={confirmation} id={`${prefix}-confirm`} name="confirmPassword" type="password" autoComplete="new-password" maxLength={1024} required disabled={busy}
      aria-invalid={mismatch || undefined} aria-describedby={mismatch ? `${prefix}-error` : undefined} onInput={() => setMismatch(false)} /></label>
    {mismatch && <p id={`${prefix}-error`} role="alert">{t("两次输入的新密码不一致。")}</p>}
    <div className="zc-controls"><button type="submit" className="zc-primary" disabled={busy}>{t("保存密码并继续")}</button>
      <button type="button" onClick={() => { void view.signOut(); }}>{t("退出登录")}</button></div>
  </form>;
}

function ActionForm({ action, context, renderField, report, blocked }: { action: ClientAction; context: Omit<ClientPageSupplementContext, "onActivityChange">;
  renderField?: ClientShellProps["renderActionField"]; report(key: string, activity: ClientEditorActivity): void; blocked(): boolean }) {
  const { view, locale, disabled, generation, routeId } = context;
  const [open, setOpen] = useState(false), prefix = useId();
  const [draft, setDraft] = useState<Record<string, string>>({}), [activity, setActivity] = useState<ClientEditorActivity>({ dirty: false, busy: false });
  const fields = useRef(new Map<string, ClientEditorActivity>()), alive = useRef(false), submitting = useRef(false), currentDraft = useRef(draft);
  const editing = useRef(false), editorRevision = useRef(0), revision = editorRevision.current;
  const contextRef = useRef(context); contextRef.current = context;
  currentDraft.current = draft;
  const current = () => alive.current && view.getSnapshot().generation === generation && view.getSnapshot().destination?.routeId === routeId;
  // 同页关闭或成功提交也结束本次编辑；旧字段回调不能写进重新打开的表单。
  const currentEditor = () => current() && editing.current && editorRevision.current === revision;
  const publish = (nextDraft = currentDraft.current) => {
    const next = { dirty: [...fields.current.values()].some(value => value.dirty), busy: submitting.current || [...fields.current.values()].some(value => value.busy) };
    setActivity(next); report(action.id, { dirty: Object.values(nextDraft).some(Boolean) || next.dirty, busy: next.busy });
  };
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; editing.current = false; editorRevision.current++; report(action.id, { dirty: false, busy: false }); }; }, [report, action.id]);
  const update = (patch: Readonly<Record<string, string>>, life?: ClientLifetime) => {
    life?.assertCurrent();
    if (!currentEditor() || contextRef.current.disabled || blocked() || submitting.current) throw new ClientError("stale");
    for (const [name, value] of Object.entries(patch)) {
      const field = action.fields?.find(field => field.name === name);
      if (!field || typeof value !== "string" || field.maxLength !== undefined && value.length > field.maxLength) throw new ClientError("unavailable");
    }
    const next = { ...currentDraft.current, ...patch }; currentDraft.current = next; setDraft(next); publish(next);
  };
  const t = (text: ClientMessage) => translateAdminText(text, locale, undefined, CLIENT_ENGLISH);
  const close = () => {
    const child = [...fields.current.values()];
    if (submitting.current || child.some(value => value.busy)
      || (Object.values(currentDraft.current).some(Boolean) || child.some(value => value.dirty))
        && !window.confirm(translateAdminText("有未保存的改动，确定放弃吗？", locale))) return;
    editing.current = false; editorRevision.current++;
    currentDraft.current = {}; setDraft({}); fields.current.clear(); publish({}); setOpen(false);
  };
  return <section className="zc-action">
    <button type="button" disabled={disabled || activity.busy} aria-expanded={open} aria-controls={`${prefix}-form`} onClick={() => {
      if (open) close(); else { editing.current = true; editorRevision.current++; setOpen(true); }
    }}>{action.label[locale]}</button>
    {open && <form id={`${prefix}-form`} aria-busy={activity.busy} onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault(); if (!currentEditor() || contextRef.current.disabled || blocked() || submitting.current || [...fields.current.values()].some(value => value.busy)) return;
      submitting.current = true; publish();
      void view.execute(action.id, { ...currentDraft.current }).then(() => {
        if (!current()) return;
        const result = view.getSnapshot().feedback;
        // 只有原动作的已记录收据才清输入。拒绝、失应答和准备失败继续保留同一表单。
        if (result?.status === "recorded" && result.reference.actionId === action.id && result.reference.routeId === routeId) {
          editing.current = false; editorRevision.current++;
          currentDraft.current = {}; setDraft({}); fields.current.clear(); setOpen(false);
        }
      }).finally(() => { submitting.current = false; if (current()) publish(); });
    }}>
      <p>{t("此操作将提交到当前页面所示的业务对象。")}</p>
      {action.fields?.map(field => {
        const rendered = renderField?.({ ...context, disabled: disabled || submitting.current || [...fields.current].some(([name, value]) => name !== field.name && value.busy), action, field, values: draft,
          setValue: value => update({ [field.name]: value }), setFields: update,
          onActivityChange: next => { if (currentEditor()) { fields.current.set(field.name, next); publish(); } } });
        return <Fragment key={field.name}>{rendered === undefined ? <label htmlFor={`${prefix}-${field.name}`}>
          {field.label[locale]}
          {field.kind === "textarea" ? <textarea id={`${prefix}-${field.name}`} name={field.name} value={draft[field.name] ?? ""} disabled={disabled || activity.busy}
            onChange={event => update({ [field.name]: event.target.value })} required={field.required} maxLength={field.maxLength} />
            : <input id={`${prefix}-${field.name}`} name={field.name} value={draft[field.name] ?? ""} disabled={disabled || activity.busy}
              onChange={event => update({ [field.name]: event.target.value })} required={field.required} maxLength={field.maxLength} />}
        </label> : rendered}</Fragment>;
      })}
      <div className="zc-controls"><button type="submit" className="zc-primary" disabled={disabled || activity.busy}>{t("确认执行")}</button>
        <button type="button" disabled={activity.busy} onClick={close}>{t("取消")}</button></div>
    </form>}
  </section>;
}

export function ClientShell({ view, brand, initialLocale = "zh-CN", initialDark = false, renderActionField, renderPageSupplement }: ClientShellProps) {
  const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
  const [locale, setLocale] = useState<ClientLocale>(initialLocale), [dark, setDark] = useState(initialDark);
  const heading = useRef<HTMLHeadingElement>(null);
  const editors = useRef(new Map<string, ClientEditorActivity>()), editorGeneration = useRef(state.generation);
  const retainedPage = useRef<{ generation: number; data?: ClientPageData }>({ generation: state.generation });
  const [, renderActivity] = useState(0);
  if (editorGeneration.current !== state.generation) { editors.current.clear(); editorGeneration.current = state.generation; }
  const pageDenied = state.page.status === "error" && ["anonymous", "denied", "disabled", "route_missing"].includes(state.page.error ?? "");
  if (retainedPage.current.generation !== state.generation || pageDenied) retainedPage.current = { generation: state.generation };
  if (state.page.status === "ready" && state.page.data) retainedPage.current.data = state.page.data;
  // 同页办理后的读取会暂时没有data。保留编辑组件，隐藏和停用旧依据，避免拒绝后丢输入。
  const editorPage = retainedPage.current.data;
  const report = useCallback((key: string, value: ClientEditorActivity) => {
    if (view.getSnapshot().generation !== state.generation) return;
    const previous = editors.current.get(key);
    if (previous?.dirty === value.dirty && previous.busy === value.busy) return;
    editors.current.set(key, value); renderActivity(count => count + 1);
  }, [view, state.generation]);
  const activity = () => editorGeneration.current === view.getSnapshot().generation
    ? { dirty: [...editors.current.values()].some(value => value.dirty), busy: view.getSnapshot().busy || [...editors.current.values()].some(value => value.busy) }
    : { dirty: false, busy: false };
  const otherBusy = (key: string) => [...editors.current].some(([name, value]) => name !== key && value.busy);
  const activityRef = useRef(activity); activityRef.current = activity;
  const leave = () => { const value = activity(); return !value.busy && (!value.dirty || window.confirm(translateAdminText("有未保存的改动，确定放弃吗？", locale))); };
  const leaveRef = useRef(leave); leaveRef.current = leave;
  const staff = view.runtime.surface === "staff-web";
  if (view.runtime.surface !== "customer-web" && !staff) throw new ClientError("unavailable");
  const palette = getArcPalette(dark, brand.primaryColor);
  const style = { fontFamily: ADMIN_FONT_FAMILY, colorScheme: dark ? "dark" : "light",
    ...Object.fromEntries(Object.entries(palette).filter(([, value]) => typeof value === "string").map(([key, value]) => [`--zc-${key}`, value])),
  } as CSSProperties;
  const t = (text: ClientMessage) => translateAdminText(text, locale, undefined, CLIENT_ENGLISH);
  useEffect(() => {
    const hash = (event: HashChangeEvent) => {
      if (leaveRef.current()) return;
      event.stopImmediatePropagation();
      const destination = view.getSnapshot().destination;
      window.history.replaceState(null, "", destination ? clientHash(destination) : "#/");
    };
    const unload = (event: BeforeUnloadEvent) => { const value = activityRef.current(); if (value.dirty || value.busy) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("hashchange", hash, true); window.addEventListener("beforeunload", unload);
    const stop = bindClientBrowser(view, window);
    return () => { stop(); window.removeEventListener("hashchange", hash, true); window.removeEventListener("beforeunload", unload); };
  }, [view]);
  useEffect(() => { if (state.page.status === "ready") heading.current?.focus(); }, [state.destination?.routeId, state.page.status]);
  const route = view.runtime.routes.find(item => item.id === state.destination?.routeId);
  const pageActions = route?.actions?.filter(action => editorPage?.availableActionIds?.includes(action.id) !== false) ?? [];
  const session = state.session;
  const scanner = route && view.runtime.find(route.id).contribution.scan;
  const feedback = state.feedback;
  return <div className={`zc-shell ${staff ? "zc-staff" : "zc-customer"}`} style={style} lang={locale}>
    <header className="zc-header">
      <a className="zc-brand" href="#/">{brand.name}</a>
      <span className="zc-surface">{t(staff ? "门店工作台" : "客户服务")}</span>
      <div className="zc-preferences">
        <label className="zc-sr" htmlFor="zc-locale">{t("语言")}</label>
        <select id="zc-locale" value={locale} onChange={event => setLocale(event.target.value as ClientLocale)}><option value="zh-CN">简体中文</option><option value="en-US">English</option></select>
        <button type="button" onClick={() => setDark(!dark)}>{t(dark ? "浅色外观" : "深色外观")}</button>
      </div>
    </header>
    {session.status === "authenticated" ? <>
      <aside className="zc-sidebar">
        <div className="zc-identity"><strong>{session.displayName}</strong><span>{session.tenantName}</span>
          {session.workspaceName && <span>{session.workspaceName}</span>}{session.locationName && <span>{session.locationName}</span>}
        </div>
        {state.scopeChoices.length > 0 && <label>{t("切换工作范围")}<select value="" disabled={activity().busy} onChange={event => { if (event.target.value && leave()) void view.selectScope(event.target.value); }}>
          <option value="">{t("选择已授权范围")}</option>{state.scopeChoices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
        </select></label>}
        <nav aria-label={t("导航")}>{view.runtime.routes.filter(item => item.navigation === true).map(item =>
          <a key={item.id} href={clientHash({ routeId: item.id })} aria-current={route?.id === item.id ? "page" : undefined}>{item.label[locale]}</a>)}</nav>
        <button type="button" className="zc-signout" disabled={activity().busy} onClick={() => { if (leave()) void view.signOut(); }}>{t("退出登录")}</button>
      </aside>
      <main className="zc-main" key={state.generation}>
        <div className="zc-page-heading"><div><h1 ref={heading} tabIndex={-1}>{state.page.data?.title ?? route?.label[locale] ?? t("暂时没有可用服务。")}</h1>
          {state.page.data?.description && <p>{state.page.data.description}</p>}</div>
          {route && <button type="button" disabled={state.page.status === "loading" || activity().busy} onClick={() => { if (leave()) view.navigate(state.destination); }}>{t("刷新页面")}</button>}
        </div>
        {route && <div className="zc-tools">
          {route.searchable && <form role="search" onSubmit={event => { event.preventDefault(); if (leave()) view.search(values(event.currentTarget).search ?? ""); }}>
            <label htmlFor="zc-search">{t("搜索当前页面")}</label><div className="zc-input-action"><input id="zc-search" name="search" type="search" defaultValue={state.request.search} maxLength={256} /><button type="submit">{t("搜索")}</button></div>
          </form>}
          {staff && scanner && <form onSubmit={event => { event.preventDefault(); const value = values(event.currentTarget).scan; if (value && leave()) { event.currentTarget.reset(); void view.scan(value).then(destination => { if (destination) window.location.hash = clientHash(destination); }); } }}>
            <label htmlFor="zc-scan">{t("扫码或输入编号")}</label><div className="zc-input-action"><input id="zc-scan" name="scan" maxLength={2048} required autoComplete="off" /><button type="submit">{t("打开")}</button></div>
          </form>}
        </div>}
        {state.page.status === "loading" && <p className="zc-status" role="status">{t("正在加载…")}</p>}
        {state.page.status === "error" && <div className="zc-status" role="alert"><p>{clientErrorText(state.page.error ?? "unavailable", locale)}</p><a href="#/">{t("返回首页")}</a></div>}
        {state.page.status === "ready" && <>
          {state.page.data?.items.length ? <ul className="zc-items">{state.page.data.items.map(item => <li key={item.id}>
            <div><h2>{item.destination ? <a href={clientHash(item.destination)}>{item.title}</a> : item.title}</h2>{item.detail && <p>{item.detail}</p>}</div>
            {item.status && <span className="zc-item-status">{item.status}</span>}
          </li>)}</ul> : <p className="zc-status">{state.page.data?.emptyText}</p>}
        </>}
        {route && editorPage && <div hidden={state.page.status !== "ready"}>{renderPageSupplement?.({ view, routeId: route.id, generation: state.generation, request: state.request,
          page: editorPage, locale, disabled: state.page.status !== "ready" || state.busy || otherBusy("page"), onActivityChange: value => report("page", value) })}</div>}
          {route && editorPage && pageActions.length > 0 && <div hidden={state.page.status !== "ready"}><section className="zc-actions" aria-label={t("操作")}>
            {!view.writable && <p role="status">{t("当前设备无法保留操作定位，暂不能提交。")}</p>}
            {pageActions.map(action => <ActionForm key={action.id} action={action} renderField={renderActionField} report={report}
              blocked={() => { const current = view.getSnapshot(); return current.generation !== state.generation || current.page.status !== "ready" || !view.writable
                || current.page.data?.availableActionIds?.includes(action.id) === false
                || current.busy || !!current.receiptError || otherBusy(action.id) || current.pending.some(reference => reference.actionId === action.id); }}
              context={{ view, routeId: route.id, generation: state.generation, request: state.request, page: editorPage ?? { title: "", emptyText: "", items: [] }, locale,
                disabled: state.page.status !== "ready" || !view.writable || state.busy || otherBusy(action.id) || !!state.receiptError || state.pending.some(reference => reference.actionId === action.id) }} />)}
          </section></div>}
        {feedback && <p className="zc-feedback" role={feedback.status === "error" || feedback.status === "rejected" ? "alert" : "status"}>
          {feedback.status === "error" ? clientErrorText(feedback.code, locale) : feedback.status === "unknown" ? t("结果尚未确认，请核对原结果。") : feedback.message}</p>}
        {state.receiptError && <p role="status">{t("原结果暂时无法核对，请稍后重试读取。")}</p>}
        {state.pending.length > 0 && <section className="zc-receipts"><h2>{t("待核对的操作")}</h2>
          <ul>{state.pending.map(reference => <li key={reference.operationKey}><div><strong>{route?.actions?.find(action => action.id === reference.actionId)?.label[locale] ?? reference.actionId}</strong><span>{reference.targetId}</span></div>
            <button type="button" disabled={activity().busy} onClick={() => { if (!activityRef.current().busy) void view.readReceipt(reference); }}>{t("读取原结果")}</button></li>)}</ul>
        </section>}
      </main>
    </> : <main className="zc-login" key={state.generation}>
      <h1>{t(session.status === "password_required" ? "更新登录密码" : staff ? "门店工作台" : "客户服务")}</h1>
      {session.status === "anonymous" ? <><p>{t(staff ? "使用你的员工账号登录。" : "使用你的客户账号登录。")}</p>
        <form aria-busy={state.sessionBusy} onSubmit={event => { event.preventDefault(); if (state.sessionBusy) return; const input = values(event.currentTarget); event.currentTarget.reset(); void view.signIn(input); }}>
          {view.runtime.session.loginFields.map(field => <label key={field.name} htmlFor={`login-${field.name}`}>{field.label[locale]}<input id={`login-${field.name}`} name={field.name} type={field.kind} autoComplete={field.autocomplete} required disabled={state.sessionBusy} /></label>)}
          <button type="submit" className="zc-primary" disabled={state.sessionBusy}>{t("登录")}</button>
        </form></> : session.status === "password_required" ? <>
          <p>{session.displayName} · {session.tenantName}</p><p>{t("继续使用前，请先更新登录密码。")}</p>
          <PasswordForm view={view} locale={locale} busy={state.sessionBusy} />
        </> : <p role="status">{t(session.status === "loading" ? "正在核对会话…" : "当前登录服务不可用。")}</p>}
      {session.status === "unavailable" && <div className="zc-controls"><button type="button" disabled={state.sessionBusy} onClick={() => { void view.refreshSession(); }}>{t("重新连接")}</button>
        <button type="button" disabled={state.sessionBusy} onClick={() => { void view.signOut(); }}>{t("重新登录")}</button></div>}
      {session.status === "loading" && <button type="button" onClick={() => { void view.signOut(); }}>{t("取消")}</button>}
      {feedback?.status === "error" && <p role="alert">{clientErrorText(feedback.code, locale)}</p>}
    </main>}
  </div>;
}
