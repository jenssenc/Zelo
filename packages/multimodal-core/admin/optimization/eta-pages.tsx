/** 普通ETA企业入口、原观察列表及不可变详情；页面贡献由中心沿原宿主注册。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, ListSection, QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { PlanEtaObservation, PlanEtaPage } from "../../src/optimization/eta-contracts";
import { PlanOrderChoice } from "../transport-plans/shared";
import { PlanEtaEditor } from "./eta-editor";
import { EtaFacts, etaStates } from "./eta-shared";
import { EnterpriseEntry, EnterprisePickerList, at, destination, permit, useTransportNavigation as useOptimizationNavigation } from "../transport-resources/shared";
function Home() {
  const { can, navigate } = useOptimizationNavigation();
  return <EnterpriseEntry pageId="plan-eta-list" render={id => <Observations direct={id} />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList actions={row => <Button type="text" size="small" onClick={() => navigate("plan-eta-list", { enterpriseId: row.id })}>查看到达观察</Button>} /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function List() { const { params } = useOptimizationNavigation(); return <Observations key={params.enterpriseId} />; }
function Observations({ direct }: { direct?: string }) {
  const { params, navigate, can } = useOptimizationNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest(), [orderId, setOrderId] = useState<string>();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "plan-etas", enterpriseId, orderId, offset, limit];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => PlanEtaPage.parse(await request(`/enterprises/${enterpriseId}/plan-etas`, { signal, params: { orderId, offset, limit } })) });
  return <CorePage title="企业到达观察" actions={direct ? [] : [{ id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("plan-etas") }]}>
    {can("orders:read") && <ListSection title="原已确认运输合同"><PlanOrderChoice enterpriseId={enterpriseId} value={orderId} onChange={value => { setOrderId(value); setOffset(0); }} />
      <Button disabled={!orderId || !can("plans:read")} onClick={() => orderId && navigate("plan-eta-create", { enterpriseId, orderId })}>观察当前到达</Button>
      {orderId && <Button onClick={() => { setOrderId(undefined); setOffset(0); }}>查看全部观察</Button>}
    </ListSection>}
    <CoreList<PlanEtaObservation> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "原合同与计划", key: "order", render: (_, row) => <DataTableText primary={row.preview.orderNumber} secondary={`计划版本 ${row.preview.planVersion}`} /> },
      { title: "结果", key: "status", render: (_, row) => etaStates[row.preview.status] },
      { title: "承诺到达", key: "promise", render: (_, row) => row.preview.visibility === "coordination" ? "分属各合同" : at(row.preview.promisedArrivalAt) },
      { title: "计划到达上限", key: "plan", render: (_, row) => at(row.preview.plannedArrivalAt) },
      { title: "观察到达", key: "eta", render: (_, row) => at(row.preview.latestEstimatedArrivalAt) },
      { title: "观察时间", key: "time", render: (_, row) => at(row.preview.evaluatedAt) },
      { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("plan-eta-detail", { enterpriseId, etaId: row.id })}>查看衔接依据</Button> }
    ]} />
  </CorePage>;
}
function Detail() { const { params } = useOptimizationNavigation(); return <Observation key={`${params.enterpriseId}:${params.etaId}`} />; }
function Observation() {
  const { params, navigate } = useOptimizationNavigation(), { enterpriseId, etaId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "plan-eta", enterpriseId, etaId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = PlanEtaObservation.parse(await request(`/enterprises/${enterpriseId}/plan-etas/${etaId}`, { signal }));
    if (value.id !== etaId || value.enterpriseId !== enterpriseId) throw new Error("原到达观察范围不符"); return value;
  } });
  const value = query.error ? undefined : query.data;
  return <RecordDetailLayout title="原到达观察与衔接依据" onBack={() => navigate("plan-eta-list", { enterpriseId })}
    header={<CorePage title="原到达观察与衔接依据" actions={value ? [{ id: "observe", kind: "navigate", label: "按原合同重新观察", permissions: permit("optimization:read"),
      to: destination("plan-eta-create", { enterpriseId, orderId: value.preview.orderId }) }] : []}>{null}</CorePage>}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
      <RecordFacts items={[{ key: "saved", label: "保存时间", value: at(value.createdAt) }, { key: "note", label: "保存说明", value: value.evidence, wide: true }]} />
      <EtaFacts preview={value.preview} />
    </>}</QueryState>
  </RecordDetailLayout>;
}
export function planEtaPages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "plan-etas", path: "/plan-etas", title: "预计到达", menu: { order: 20 }, permissions: permit("optimization:read"), component: Home },
  { id: "plan-eta-list", path: "/plan-etas/:enterpriseId", title: "企业到达观察", parent: "plan-etas", permissions: permit("optimization:read"), component: List },
  { id: "plan-eta-create", path: "/plan-etas/:enterpriseId/orders/:orderId", title: "观察预计到达", parent: "plan-etas", permissions: permit("optimization:read"), component: PlanEtaEditor },
  { id: "plan-eta-detail", path: "/plan-etas/:enterpriseId/records/:etaId", title: "原到达观察与衔接依据", parent: "plan-etas", permissions: permit("optimization:read"), component: Detail }
]; }
