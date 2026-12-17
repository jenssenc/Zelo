/** 路线组合的普通企业入口和不可变观察；中心装配后复用原宿主权限及API。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, ListSection, QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { EnterprisePage, type Enterprise } from "@rental-os/multimodal-core/contracts";
import { RouteSearchObservation, RouteSearchPage } from "../../src/optimization/route-contracts";
import { PlanOrderChoice } from "../transport-plans/shared";
import { RouteSearchEditor } from "./route-editor";
import { RouteSearchFacts, routeSorts } from "./route-shared";
import { RoutePlanAssociations, RoutePlanDetail, RoutePlanEditor } from "./route-plan";
import { RoutePreferencesPage } from "./route-preferences";
import { at, destination, permit, useOptimizationNavigation } from "./shared";
function Home() {
  const { navigate, can } = useOptimizationNavigation(), { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "route-search-enterprises", offset, limit], query = useQuery({ queryKey: key, enabled: can("enterprise:read"), queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { offset, limit } })) });
  return <CorePage title="线路组合" summary="按原合同边界比较直达与中转路径。">{can("enterprise:read") ? <CoreList<Enterprise> query={query} queryKey={key} rowKey="id"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "企业", dataIndex: "legalName" }, { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("route-search-list", { enterpriseId: row.id })}>线路组合</Button> }
    ]} /> : <Alert type="info" title="当前需要企业目录读取权限" />}</CorePage>;
}
function List() { const { params } = useOptimizationNavigation(); return <Observations key={params.enterpriseId} />; }
function Observations() {
  const { params, navigate, can } = useOptimizationNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [orderId, setOrderId] = useState<string>();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "route-searches", enterpriseId, orderId, offset, limit];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => RouteSearchPage.parse(await request(`/enterprises/${enterpriseId}/route-search`, { signal, params: { orderId, offset, limit } })) });
  return <CorePage title="企业线路观察" actions={[{ id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("route-searches") }]}>
    <Button onClick={() => navigate("route-preferences", { enterpriseId })}>企业排序默认配置</Button>
    {can("orders:read") && <ListSection title="原已确认运输合同"><PlanOrderChoice enterpriseId={enterpriseId} value={orderId} onChange={value => { setOrderId(value); setOffset(0); }} />
      <Button disabled={!orderId} onClick={() => orderId && navigate("route-search-create", { enterpriseId, orderId })}>搜索原线路组合</Button>
      {orderId && <Button onClick={() => { setOrderId(undefined); setOffset(0); }}>查看全部观察</Button>}
    </ListSection>}
    <CoreList<RouteSearchObservation> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "合同", key: "order", render: (_, row) => <DataTableText primary={row.preview.orderNumber} secondary={`修订 ${row.preview.orderRevision}`} /> },
      { title: "排序", key: "sort", render: (_, row) => routeSorts[row.preview.request.sort] }, { title: "候选数", key: "count", render: (_, row) => row.preview.candidates.length },
      { title: "完整性", key: "coverage", render: (_, row) => row.preview.coverage === "limited" ? "范围有截断" : "本次边界内已读" },
      { title: "观察时间", key: "at", render: (_, row) => at(row.preview.evaluatedAt) },
      { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("route-search-detail", { enterpriseId, routeSearchId: row.id })}>查看路径依据</Button> }
    ]} />
  </CorePage>;
}
function Detail() { const { params } = useOptimizationNavigation(); return <Observation key={`${params.enterpriseId}:${params.routeSearchId}`} />; }
function Observation() {
  const { params, navigate, can } = useOptimizationNavigation(), { enterpriseId, routeSearchId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "route-search", enterpriseId, routeSearchId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = RouteSearchObservation.parse(await request(`/enterprises/${enterpriseId}/route-search/${routeSearchId}`, { signal }));
    if (value.id !== routeSearchId || value.enterpriseId !== enterpriseId) throw new Error("原线路观察范围不符"); return value;
  } });
  const value = query.error ? undefined : query.data;
  return <RecordDetailLayout title="原线路组合与依据" onBack={() => navigate("route-search-list", { enterpriseId })} header={<CorePage title="原线路组合与依据"
    actions={value ? [{ id: "new", kind: "navigate", label: "按原合同重新观察", permissions: permit("optimization:read"), to: destination("route-search-create", { enterpriseId, orderId: value.preview.orderId }) }] : []}>{null}</CorePage>}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
      <RecordFacts items={[{ key: "at", label: "保存时间", value: at(value.createdAt) }, { key: "note", label: "保存依据", value: value.evidence, wide: true }]} />
      <RouteSearchFacts preview={value.preview} preparePlan={can("optimization:adopt") && can("plans:manage") ? candidateKey => navigate("route-plan-prepare", { enterpriseId, routeSearchId, candidateKey }) : undefined} />
      {can("plans:read") && <RoutePlanAssociations enterpriseId={enterpriseId} routeSearchId={routeSearchId} />}
    </>}</QueryState>
  </RecordDetailLayout>;
}
export function routeSearchPages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "route-preferences", path: "/route-searches/:enterpriseId/preferences", title: "企业排序默认配置", parent: "route-searches", permissions: permit("optimization:read"), component: RoutePreferencesPage },
  { id: "route-searches", path: "/route-searches", title: "线路组合", menu: { order: 21 }, permissions: permit("optimization:read"), component: Home },
  { id: "route-search-list", path: "/route-searches/:enterpriseId", title: "企业线路观察", parent: "route-searches", permissions: permit("optimization:read"), component: List },
  { id: "route-search-create", path: "/route-searches/:enterpriseId/orders/:orderId", title: "观察替代线路", parent: "route-searches", permissions: permit("optimization:read"), component: RouteSearchEditor },
  { id: "route-search-detail", path: "/route-searches/:enterpriseId/records/:routeSearchId", title: "原线路组合与依据", parent: "route-searches", permissions: permit("optimization:read"), component: Detail },
  { id: "route-plan-prepare", path: "/route-searches/:enterpriseId/records/:routeSearchId/plans/:candidateKey", title: "准备原计划", parent: "route-searches", permissions: [...permit("optimization:adopt"), ...permit("plans:manage")], component: RoutePlanEditor },
  { id: "route-plan-detail", path: "/route-searches/:enterpriseId/plan-links/:routePlanId", title: "计划实际采用", parent: "route-searches", permissions: [...permit("optimization:read"), ...permit("plans:read")], component: RoutePlanDetail }
]; }
