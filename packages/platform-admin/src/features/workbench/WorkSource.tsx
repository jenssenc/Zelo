/** 每个来源独立读取原目录/范围，失效立即隐藏；不把跨Core选择当成联合授权。 */
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { corePageKey, corePageText, type CoreScopeReference } from "@rental-os/core-contracts";
import { usePlatformApplication } from "../../application-context";
import { useAdminRuntime } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { useCoreScope } from "../../core/useCoreScope";
import { CorePageHostProvider, useCorePageHost } from "../../core/CorePage";
import { useCoreRequest } from "../../core/useCoreRequest";
import { coreWorkLocation, coreWorkReader, validateCoreWorkResult, type CoreWorkSource } from "../../core/work-sources";
import { useLocale } from "../../app/locale";
import { Alert, Button, DataTableText, ListSection, Table } from "../../components/ui";
import { QueryState } from "../../components/QueryState";

type WorkSourceProps = { source: CoreWorkSource; query: string; presentation?: "table" | "summary" };
export function WorkSource({ source, query, presentation = "table" }: WorkSourceProps) {
  const { pages, brandName, getCoreContainer } = usePlatformApplication();
  const runtime = useAdminRuntime(), catalogue = useCoreSession(), { locale } = useLocale(), navigate = useNavigate();
  const containerKey = useSyncExternalStore(runtime.subscribe, () => JSON.stringify(getCoreContainer?.(source.coreId, source.pageId)) ?? "");
  const container: CoreScopeReference["container"] = containerKey ? JSON.parse(containerKey) : undefined;
  const scope = useCoreScope(source.coreId, container);
  const page = pages?.get(corePageKey(source.coreId, source.pageId));
  const granted = catalogue.data?.cores.find(entry => entry.core.id === source.coreId);
  const title = `${granted?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}`;
  if (!page || !pages || !catalogue.canAccess(source.coreId, page.definition.permissions)) return null;
  const lifetimeKey = JSON.stringify([runtime.currentSessionEpoch(), containerKey, granted, scope.data]);
  return <ListSection title={title}>
    <QueryState loading={scope.isPending} error={scope.error} onRetry={scope.refetch} transitionKey={lifetimeKey}>
      {scope.ready && scope.data?.status === "bound"
        ? <CorePageHostProvider host={{ page, pages, brandName, lifetimeKey, binding: scope.data.binding,
          canAccess: (coreId, permissions) => coreId === source.coreId && scope.isCurrent() && scope.ready
            && (JSON.stringify(getCoreContainer?.(source.coreId, source.pageId)) ?? "") === containerKey
            && catalogue.canAccess(coreId, permissions), navigate }}>
          <WorkResults key={JSON.stringify([lifetimeKey, query, locale])} source={source} query={query} presentation={presentation} />
        </CorePageHostProvider>
        : <Alert type="info" title={locale === "en-US" ? "This source is not ready" : "该工作来源尚未就绪"}
          description={locale === "en-US" ? "Open this Core to check its configuration and workspace." : "请进入该 Core 检查配置和当前空间。"} />}
    </QueryState>
  </ListSection>;
}

function WorkResults({ source, query, presentation }: WorkSourceProps) {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), runtime = useAdminRuntime(), { locale } = useLocale();
  const { getCoreContainer } = usePlatformApplication();
  const [position, setPosition] = useState<{ page: number; cursors: Array<string | undefined> }>({ page: 0, cursors: [undefined] });
  const limit = 10, offset = position.page * limit, cursor = position.cursors[position.page], live = useRef(host); live.current = host;
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const current = () => active.current && host.lifetimeKey === live.current.lifetimeKey
    && live.current.canAccess(source.coreId, live.current.page.definition.permissions);
  const href = (to: Parameters<typeof coreWorkLocation>[1]) => current()
    ? coreWorkLocation(source, to, host.pages, page => live.current.canAccess(page.coreId, page.definition.permissions)
      && JSON.stringify(getCoreContainer?.(page.coreId, page.definition.id)) === JSON.stringify(host.binding?.container)) : null;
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
  // 失败时不保留旧摘要，授权变化也不能由旧页面缓存延长。
  const rows = !result.error && current() ? (result.data?.items ?? []).filter(item => href(item.to)) : [];
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  return <QueryState loading={result.isPending} error={result.error} onRetry={result.refetch}
    transitionKey={JSON.stringify([host.lifetimeKey, offset, Boolean(result.error)])}>
    {presentation === "summary" ? <>
      {rows.length ? <ul className="agent-work-list">{rows.slice(0, 5).map(item => <li key={item.id}>
        <div><span>{item.title}</span>{item.description && <p>{item.description}</p>}</div>
        <Button disabled={busy || !href(item.to)} onClick={() => { const target = href(item.to); if (target) host.navigate(target); }}>{text("处理", "Open")}</Button>
      </li>)}</ul> : <p className="agent-source-empty">{text("当前范围没有待处理事项", "No pending work in this scope")}</p>}
      <div className="agent-source-actions"><Button disabled={busy} onClick={() => { void result.refetch(); }}>{text("刷新", "Refresh")}</Button>
        {(rows.length > 5 || result.data?.hasMore) && <Button onClick={() => { if (current()) host.navigate("/work?view=tasks"); }}>{text("查看全部", "View all")}</Button>}</div>
    </> : <><Table rowKey="id" dataSource={rows} loading={result.isPending} refreshing={result.isFetching} onRefresh={result.refetch} pagination={false} sorting={false}
      locale={{ emptyText: text(source.kind === "tasks" ? "当前范围没有待处理事项" : "没有匹配结果", source.kind === "tasks" ? "No pending work in this scope" : "No matching results") }}
      columns={[{ title: text("事项", "Item"), key: "title", render: (_, item) => <DataTableText primary={item.title} secondary={item.description} /> },
        { title: text("操作", "Action"), key: "actions", render: (_, item) => <Button disabled={busy || !href(item.to)}
          onClick={() => { const target = href(item.to); if (target) host.navigate(target); }}>{text("打开", "Open")}</Button> }]} />
    <div className="workbench-pager" aria-label={text("来源分页", "Source pagination")}>
      <Button disabled={busy || !!result.error || offset === 0} onClick={() => setPosition(value => ({ ...value, page: Math.max(0, value.page - 1) }))}>{text("上一页", "Previous")}</Button>
      <span>{text(`第 ${offset / limit + 1} 页`, `Page ${offset / limit + 1}`)}</span>
      <Button disabled={busy || !!result.error || !result.data?.hasMore} onClick={() => {
        if (!current() || !result.data?.hasMore) return;
        const next = result.data.nextCursor;
        setPosition(value => ({ page: value.page + 1, cursors: [...value.cursors.slice(0, value.page + 1), next] }));
      }}>{text("下一页", "Next")}</Button>
    </div></>}
  </QueryState>;
}
