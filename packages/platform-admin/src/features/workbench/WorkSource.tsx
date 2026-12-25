/** 每个来源独立读取原目录/范围，失效立即隐藏；不把跨Core选择当成联合授权。 */
import { Building2, ChevronRight, ClipboardList, ListTodo, RefreshCw, Route } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { corePageKey, corePageText, type CoreManifest, type CoreScopeReference } from "@rental-os/core-contracts";
import { usePlatformApplication } from "../../application-context";
import { useAdminRuntime } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { useMemberCoreScope } from "../../core/useCoreScope";
import { CorePageHostProvider, useCorePageHost } from "../../core/CorePage";
import { useCoreRequest } from "../../core/useCoreRequest";
import { coreWorkLocation, coreWorkReader, validateCoreWorkResult, type CoreWorkSource } from "../../core/work-sources";
import { useLocale } from "../../app/locale";
import { Alert, Button, DataTableText, Input, ListSection, Table } from "../../components/ui";
import { QueryState } from "../../components/QueryState";
import { useAgentWorkspaceControls } from "./AgentResultWorkspace";
import { agentTaskContainerKeyForCore } from "./agent-task-sources";

type CandidateSelection = (id: string, container: CoreScopeReference["container"], current: () => boolean, lifetime: AbortSignal) => void;
type WorkSourceProps = { source: CoreWorkSource; query: string; presentation?: "table" | "summary" | "featured";
  sourceTitle?: string; expectedContainer?: string; onCandidate?: CandidateSelection };
function useSourceContainer(source: CoreWorkSource) {
  const { getCoreContainer } = usePlatformApplication();
  const runtime = useAdminRuntime(), catalogue = useCoreSession();
  const scope = catalogue.data?.cores.find(entry => entry.core.id === source.coreId)?.core.scope;
  const read = () => {
    try { return agentTaskContainerKeyForCore(scope, getCoreContainer?.(source.coreId, source.pageId)); }
    catch { return null; }
  };
  return { key: useSyncExternalStore(runtime.subscribe, read), read, catalogue };
}

/** Deliberate lookup on the business side. No result or query becomes model input. */
export function AssistantBusinessLookup({ source, onCandidate }: Pick<WorkSourceProps, "source" | "onCandidate">) {
  const { key, read } = useSourceContainer(source), { locale } = useLocale();
  const [open, setOpen] = useState(false), [, retry] = useState(0);
  const en = locale === "en-US", name = corePageText(source.label, locale);
  const label = en ? "Find " + name : "查找" + name;
  if (source.kind !== "search") return null;
  if (!open) return <Button type="text" onClick={() => setOpen(true)}>{label}</Button>;
  return <section className="agent-business-lookup" aria-label={label}>
    <div className="agent-role-heading"><strong>{label}</strong>
      <Button size="small" type="text" onClick={() => setOpen(false)}>{en ? "Close" : "收起"}</Button></div>
    {key === null ? <Alert type="info" title={en ? "Workspace unavailable" : "业务空间暂不可用"}
      action={<Button onClick={() => retry(n => n + 1)}>{en ? "Retry" : "重试"}</Button>} /> :
      <LookupForm key={key} source={source} label={label} containerKey={key} current={() => read() === key} onCandidate={onCandidate} />}
  </section>;
}

function LookupForm({ source, label, containerKey, current, onCandidate }: {
  source: CoreWorkSource; label: string; containerKey: string; current(): boolean; onCandidate?: CandidateSelection;
}) {
  const [value, setValue] = useState(""), [submitted, setSubmitted] = useState("");
  const en = useLocale().locale === "en-US";
  return <>
    <p className="agent-desk-hint">{onCandidate ? en ? "Select an authorized record to review a possible link." : "选择一条有权查看的记录，核对双方资料后再确认关联。"
      : en ? "Only authorized records are shown. Open a record to continue manually. Nothing is sent to the assistant."
      : "按本人业务权限查找，打开原记录手动办理。查询内容和结果不会传给助手。"}</p>
    <form onSubmit={event => { event.preventDefault(); if (current()) setSubmitted(value.trim()); }}>
      <Input aria-label={label} placeholder={en ? "Enter a keyword" : "输入关键词"} value={value} allowClear maxLength={160}
        onChange={event => { setValue(event.target.value); setSubmitted(""); }} />
      <Button htmlType="submit" disabled={!value.trim()}>{en ? "Find" : "查找"}</Button>
    </form>
    {submitted && <WorkSource source={source} expectedContainer={containerKey} query={submitted} onCandidate={onCandidate} />}
  </>;
}

/** Only mount the original scope reader for a validated container. An absent
 * container on a container-scoped Core must never trigger a tenant-wide query. */
export function WorkSource(props: WorkSourceProps) {
  const { key, read, catalogue } = useSourceContainer(props.source);
  const en = useLocale().locale === "en-US";
  const [, retry] = useState(0);
  if (key === null || props.expectedContainer !== undefined && key !== props.expectedContainer)
    return <Alert type="info" title={en ? "Check the business workspace" : "请核对当前业务空间"}
      action={<Button onClick={() => retry(n => n + 1)}>{en ? "Retry" : "重试"}</Button>} />;
  return <BoundSource key={key} {...props} catalogue={catalogue} containerKey={key} read={read} />;
}
function BoundSource({ source, query, presentation = "table", containerKey, read, catalogue, onCandidate }: WorkSourceProps & {
  containerKey: string; read(): string | null; catalogue: ReturnType<typeof useCoreSession>;
}) {
  const { pages, brandName } = usePlatformApplication();
  const runtime = useAdminRuntime(), { locale } = useLocale(), navigate = useNavigate();
  const container = useMemo<CoreScopeReference["container"]>(() => containerKey ? JSON.parse(containerKey) : undefined, [containerKey]);
  const scope = useMemberCoreScope(catalogue, source.coreId, container);
  const page = pages?.get(corePageKey(source.coreId, source.pageId));
  const granted = catalogue.data?.cores.find(entry => entry.core.id === source.coreId);
  const business = useAgentWorkspaceControls().businessNames?.[source.coreId] ?? granted?.core.name;
  const title = `${business ?? source.coreId} · ${corePageText(source.label, locale)}`;
  const epoch = runtime.currentSessionEpoch();
  const lifetimeKey = useMemo(() => JSON.stringify([epoch, containerKey, granted, scope.data]), [epoch, containerKey, granted, scope.data]);
  if (!page || !pages || !catalogue.canAccess(source.coreId, page.definition.permissions)) return null;
  const content = <>
    <QueryState loading={scope.isPending} error={scope.error} onRetry={scope.refetch} transitionKey={lifetimeKey}>
      {scope.ready && scope.data?.status === "bound"
        ? <CorePageHostProvider host={{ page, pages, brandName, lifetimeKey, binding: scope.data.binding,
          canAccess: (coreId, permissions) => coreId === source.coreId && scope.isCurrent() && scope.ready
            && read() === containerKey
            && catalogue.canAccess(coreId, permissions), navigate }}>
          <WorkResults key={JSON.stringify([lifetimeKey, query, locale])} source={source} query={query} presentation={presentation}
            coreScope={granted?.core.scope} sourceTitle={title} expectedContainer={containerKey} onCandidate={onCandidate} />
        </CorePageHostProvider>
        : <Alert type="info" title={locale === "en-US" ? "This source is not ready" : "该工作来源尚未就绪"}
          description={locale === "en-US" ? "Open this Core to check its configuration and workspace." : "请进入该 Core 检查配置和当前空间。"} />}
    </QueryState>
  </>;
  return presentation === "table" ? <ListSection title={title}>{content}</ListSection> : content;
}

function WorkResults({ source, query, presentation, sourceTitle, expectedContainer, coreScope, onCandidate }: WorkSourceProps & { coreScope?: CoreManifest["scope"] }) {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), runtime = useAdminRuntime(), { locale } = useLocale();
  const { getCoreContainer } = usePlatformApplication();
  const [position, setPosition] = useState<{ page: number; cursors: Array<string | undefined> }>({ page: 0, cursors: [undefined] });
  const [expanded, setExpanded] = useState(false);
  const limit = 10, offset = position.page * limit, cursor = position.cursors[position.page], live = useRef(host); live.current = host;
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const current = () => active.current && host.lifetimeKey === live.current.lifetimeKey
    && live.current.canAccess(source.coreId, live.current.page.definition.permissions);
  const href = (to: Parameters<typeof coreWorkLocation>[1]) => current()
    ? coreWorkLocation(source, to, host.pages, page => {
      try {
        return live.current.canAccess(page.coreId, page.definition.permissions)
          && agentTaskContainerKeyForCore(coreScope, getCoreContainer?.(page.coreId, page.definition.id)) === expectedContainer;
      } catch { return false; }
    }) : null;
  const result = useQuery({ queryKey: [...queryKey, "work-source", source.id, query, offset, cursor, locale],
    queryFn: async ({ signal }) => {
      const combined = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const value = await source.load({ request: coreWorkReader(source, request, combined, current), signal: combined,
        query, offset, cursor, limit, locale, canOpen: to => href(to) !== null });
      if (combined.aborted || !current()) throw new DOMException("原工作查询已失效", "AbortError");
      const checked = validateCoreWorkResult(value, limit);
      if (source.pagination === "cursor" && checked.hasMore && (!checked.nextCursor || checked.nextCursor === cursor))
        throw new Error("工作来源没有提供后续游标");
      return checked;
    }, retry: false, gcTime: 0, meta: { liveRefresh: false } });
  const busy = result.isPending || result.isFetching;
  // 离开本页、原查询重读或失权时，上一批候选依据同步失效。已发出的保存仍沿原键核对。
  const selection = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => {
    if (!onCandidate || busy || result.error || !result.data) return;
    const lifetime = new AbortController();
    selection.current = lifetime;
    return () => { lifetime.abort(); selection.current = undefined; };
  }, [!!onCandidate, busy, result.error, result.data, result.dataUpdatedAt, offset]);
  // 失败时不保留旧摘要，授权变化也不能由旧页面缓存延长。
  const rows = !result.error && current() ? (result.data?.items ?? []).filter(item => href(item.to)) : [];
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  if (presentation !== "table") {
    const featured = presentation === "featured";
    const limitShown = featured ? 2 : 3;
    const more = rows.length > limitShown || result.data?.hasMore;
    return <section className={featured ? "home-priority" : "home-source"} aria-label={sourceTitle}>
      <div className={featured ? "home-section-title" : "home-source-title"}>
        {!featured && <ListTodo aria-hidden="true"/>}
        <h2 title={sourceTitle}>{featured ? text("业务待办", "Pending work") :
          <button type="button" className="home-source-name" disabled={busy} onClick={() => {
            if (current()) host.navigate("/work?view=tasks");
          }}>{sourceTitle}</button>}
          {rows.length > 0 && <small>{rows.length}{result.data?.hasMore ? "+" : ""}</small>}
        </h2>
        <button className="home-reload" type="button" aria-label={text("刷新", "Refresh") + " " + sourceTitle} disabled={busy}
          onClick={() => void result.refetch()}><RefreshCw size={14} /></button>
        {featured && rows.length > limitShown && <button type="button" className="home-expand" aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}>{expanded ? text("收起", "Show less")
            : text(`再看 ${rows.length - limitShown} 项`, `Show ${rows.length - limitShown} more`)}</button>}
        {(featured || more) && <button type="button" className="home-more" onClick={() => {
          if (current()) host.navigate("/work?view=tasks");
        }}>{text("查看全部", "View all")}<ChevronRight size={14} /></button>}
      </div>
      <div className={featured ? "home-work-card" : undefined}>
        <QueryState loading={result.isPending} error={result.error} onRetry={result.refetch}>
          {rows.length ? <ul className="home-business-list">{rows.slice(0, expanded ? rows.length : limitShown).map((item, index) => <li key={item.id}>
            <span className="home-job-icon" aria-hidden="true">{index === 0 ? <Route /> : <ClipboardList />}</span>
            <div><strong>{item.title}</strong>{item.description && <p>{item.description}</p>}
              {featured && <small><span className="home-item-source"><Building2 size={15} aria-hidden="true"/>{sourceTitle}</span></small>}</div>
            <Button size="small" type={index === 0 && featured ? "primary" : "default"} disabled={busy || !href(item.to)}
              onClick={() => { const target = href(item.to); if (target) host.navigate(target); }}>{text("查看详情", "Details")}</Button>
          </li>)}</ul> : <p className="agent-source-empty">{text("当前范围没有待处理事项", "No pending work in this scope")}</p>}
        </QueryState>
      </div>
    </section>;
  }
  return <QueryState loading={result.isPending} error={result.error} onRetry={result.refetch}
    transitionKey={JSON.stringify([host.lifetimeKey, offset, Boolean(result.error)])}>
    <><Table rowKey="id" dataSource={rows} loading={result.isPending} refreshing={result.isFetching} onRefresh={result.refetch} pagination={false} sorting={false}
      locale={{ emptyText: text(source.kind === "tasks" ? "当前范围没有待处理事项" : "没有匹配结果", source.kind === "tasks" ? "No pending work in this scope" : "No matching results") }}
      columns={[{ title: text("事项", "Item"), key: "title", render: (_, item) => <DataTableText primary={item.title} secondary={item.description} /> },
        { title: text("操作", "Action"), key: "actions", render: (_, item) => <>
          <Button disabled={busy} onClick={() => { const target = href(item.to); if (target) host.navigate(target); }}>{text("打开", "Open")}</Button>
          {onCandidate && <Button disabled={busy} onClick={() => {
            if (!selection.current || !href(item.to)) return;
            onCandidate(item.id, getCoreContainer?.(source.coreId, source.pageId), () => !!href(item.to), selection.current.signal);
          }}>{text("核对关联", "Review link")}</Button>}
        </> }]} />
    <div className="workbench-pager" aria-label={text("来源分页", "Source pagination")}>
      <Button disabled={busy || !!result.error || offset === 0} onClick={() => setPosition(value => ({ ...value, page: Math.max(0, value.page - 1) }))}>{text("上一页", "Previous")}</Button>
      <span>{text(`第 ${offset / limit + 1} 页`, `Page ${offset / limit + 1}`)}</span>
      <Button disabled={busy || !!result.error || !result.data?.hasMore} onClick={() => {
        if (!current() || !result.data?.hasMore) return;
        const next = result.data.nextCursor;
        setPosition(value => ({ page: value.page + 1, cursors: [...value.cursors.slice(0, value.page + 1), next] }));
      }}>{text("下一页", "Next")}</Button>
    </div></>
  </QueryState>;
}
