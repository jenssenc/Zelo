/** 模块级优化工作台复用原企业和运单选择；企业权限仍由原服务逐对象复核。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, ListSection, useCoreRequest } from "@rental-os/platform-admin/core";
import { EnterprisePage, type Enterprise } from "@rental-os/multimodal-core/contracts";
import { OptimizationPage, type DispatchRun } from "../../src/optimization/contracts";
import { WaybillRecordChoice } from "../waybills/shared";
import { at, destination, permit, runStates, useOptimizationNavigation } from "./shared";
import { OptimizationEditor } from "./prepare";
import { OptimizationDetail } from "./detail";
export { carrierPolicyPages } from "./policies";
export { capacityForecastPages } from "./forecasts";
export { planEtaPages } from "./eta-pages";
export { routeSearchPages } from "./route-pages";
export { capacityObservationPages } from "./capacity";
function Home() {
  const { can, navigate } = useOptimizationNavigation(), { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "optimization-enterprises", offset, limit], query = useQuery({ queryKey: key, enabled: can("enterprise:read"),
    queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { offset, limit } })) });
  return <CorePage summary="从原合同、货物和资源准备可解释调度方案。">{can("enterprise:read") ? <CoreList<Enterprise> query={query} queryKey={key} rowKey="id"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "企业", key: "name", render: (_, value) => <DataTableText primary={value.legalName} secondary={value.creditCode} /> },
      { title: "操作", key: "actions", render: (_, value) => <Button onClick={() => navigate("optimization-enterprise", { enterpriseId: value.id })}>运输优化</Button> }
    ]} /> : <Alert type="info" title="当前需要原企业目录读取权限" />}</CorePage>;
}
function EnterprisePageView() { const { params } = useOptimizationNavigation(); return <EnterpriseWorkspace key={params.enterpriseId} />; }
function EnterpriseWorkspace() {
  const { params, navigate, can } = useOptimizationNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [waybillId, setWaybillId] = useState<string | null>();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "optimization-runs", enterpriseId, offset, limit];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => OptimizationPage.parse(await request(`/enterprises/${enterpriseId}/transport-optimization`, { signal, params: { offset, limit } })) });
  return <CorePage title="运输优化方案" actions={[{ id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("optimization") }]}>
    {can("waybills:read") && <ListSection title="从本方待安排运单准备"><WaybillRecordChoice enterpriseId={enterpriseId} kind="waybill" state="draft" value={waybillId} onChange={setWaybillId} />
      <Button disabled={!waybillId} onClick={() => waybillId && navigate("optimization-prepare", { enterpriseId, waybillId })}>观察原候选</Button></ListSection>}
    <CoreList<DispatchRun> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "原运单", key: "waybill", render: (_, value) => value.preview.waybillId }, { title: "状态", key: "state", render: (_, value) => runStates[value.state] },
      { title: "更新时间", key: "time", render: (_, value) => at(value.updatedAt) }, { title: "操作", key: "actions", render: (_, value) => <Button onClick={() => navigate("optimization-detail", { enterpriseId, runId: value.id })}>查看方案</Button> }
    ]} />
  </CorePage>;
}
export function optimizationPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "optimization", path: "/optimization", title: "运输优化", menu: { order: 17 }, permissions: permit("optimization:read"), component: Home },
    { id: "optimization-enterprise", path: "/optimization/enterprises/:enterpriseId", title: "企业运输优化", parent: "optimization", permissions: permit("optimization:read"), component: EnterprisePageView },
    { id: "optimization-prepare", path: "/optimization/enterprises/:enterpriseId/waybills/:waybillId", title: "准备调度方案", parent: "optimization", permissions: permit("optimization:read"), component: OptimizationEditor },
    { id: "optimization-detail", path: "/optimization/enterprises/:enterpriseId/runs/:runId", title: "原方案与办理", parent: "optimization", permissions: permit("optimization:read"), component: OptimizationDetail }
  ];
}
