/** 运输组织的模块级入口；沿CorePage/CoreList及原主题，不创建管理外壳或独立缓存。 */
import { planUnit } from "./shared";
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Package, Truck } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { EnterpriseEntry, EnterprisePickerList, modeLabels } from "../transport-resources/shared";
import { Alert, Button, CorePage, DataTableText, ListSection, QueryState, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { DataTableMoney, CardBadge, CardFacts, CardSection, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CargoLedger, PlansPage, type PlanRecord, type PlanRecordKind } from "../../src/transport-plans/contracts";
import { SupplierCommissionPage, type SupplierCommission } from "../../src/transport-plans/projections";
import { destination, permit, PlanOrderChoice, planKinds, planStates, usePlansNavigation } from "./shared";
import { TransportPlanEditorPage } from "./editor";
import { CommissionEditorPage } from "./commission-editor";
import { CargoActionPage } from "./cargo";
import { PlanDetailPage } from "./detail";
import { ProjectPlansPage } from "./project";
import { ProjectPlanEditorPage } from "./project-editor";
import { ProjectDirectorySection } from "./project-directory";
import { ProjectCoordinationPage } from "./project-coordination";
import { OrderDocumentSchema } from "../../src/orders/contracts";
import { ReversePlanDetailPage, ReversePlanEditorPage, ReversePlansPage } from "./reverse";
import { ReversePlanChangeEditorPage } from "./reverse-change";
import { ReversePlanProposalPage } from "./reverse-proposal";
import { ShortCode, CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, MultimodalList, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../list-ui";
import type { z } from "zod";

function planStateTone(state: string) {
  if (["active", "confirmed", "accepted", "completed", "approved"].includes(state)) return "success" as const;
  if (["draft", "proposed", "offered", "in_review", "pending"].includes(state)) return "warning" as const;
  if (["rejected", "cancelled", "revoked"].includes(state)) return "error" as const;
  return "neutral" as const;
}

function PlansHome() {
  const { can, navigate } = usePlansNavigation();
  return <EnterpriseEntry pageId="transport-plans-enterprise" render={id => <EnterprisePlans direct={id} />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("transport-plans-enterprise", { enterpriseId: row.id })}>计划与受托任务</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-plans-enterprise", { enterpriseId: row.id }))}>计划与受托任务</NativeButton>
    )}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function EnterprisePlans({ direct }: { direct?: string } = {}) {
  const { params, navigate } = usePlansNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest(), [orderId, setOrderId] = useState<string>(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "received-commissions", enterpriseId, offset, limit], query = useQuery({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => SupplierCommissionPage.parse(await request(`/enterprises/${enterpriseId}/received-commissions`, { signal, params: { kind: "commission", offset, limit } })) });
  const commissionCardView: ListCard<z.infer<typeof SupplierCommission>> & { defaultView: "list" } = {
    defaultView: "list",
    title: value => value.segment.title,
    subtitle: value => `${value.reverseExecution ? "逆向" : "正向"}委托 · v${value.version}`,
    status: value => <>
      <StatusPill tone={planStateTone(value.state)}>{planStates[value.state] ?? value.state}</StatusPill>
      <CardBadge>{modeLabels[value.segment.mode]}</CardBadge>
    </>,
    body: value => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Truck}>运输方式：{modeLabels[value.segment.mode]}</CardMetaRow>
          <CardMetaRow icon={Package} muted>承运量：{value.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") || "未登记"}</CardMetaRow>
        </CardMetaList>
      </CardStack>
    ),
    details: value => (
      <CardSection title="受托任务信息">
        <CardFacts items={[
          { label: "任务段", value: value.segment.title },
          { label: "运输方式", value: modeLabels[value.segment.mode] },
          { label: "委托方向", value: value.reverseExecution ? "逆向委托" : "正向委托" },
          { label: "版本", value: `v${value.version}` },
          { label: "承运量", value: value.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") },
          { label: "状态", value: planStates[value.state] ?? value.state },
        ]} />
      </CardSection>
    ),
    actions: (value, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-plans-received", { enterpriseId, recordId: value.id }))}>读取与应答</NativeButton>
    ),
  };
  return <CorePage title="企业运输组织" actions={[...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "运输组织", slot: "navigation" as const, to: destination("transport-plans") }])]}>
    <ProjectDirectorySection key={enterpriseId} enterpriseId={enterpriseId} />
    <ListSection title="原整单合同" extra={<RowActions><Button disabled={!orderId} onClick={() => orderId && navigate("transport-plans-order", { enterpriseId, orderId })}>打开合同运输工作台</Button>
      <Button disabled={!orderId} onClick={() => orderId && navigate("transport-reverse-plans", { enterpriseId, orderId })}>原合同逆向运输</Button></RowActions>}><PlanOrderChoice enterpriseId={enterpriseId} value={orderId} onChange={setOrderId} /></ListSection>
    <ListSection title="本企业受托任务"><MultimodalList<z.infer<typeof SupplierCommission>> query={query} queryKey={key} rowKey="id" caption="本企业受托任务" cardView={commissionCardView} pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "受托任务", key: "name", ...columnRole.primary(220), render: (_, value) => <DataTableText primary={value.segment.title} secondary={`${value.reverseExecution ? "逆向" : "正向"}委托 · v${value.version}`} /> },
      { title: "运输方式", key: "mode", ...columnRole.compact(88), render: (_, value) => modeLabels[value.segment.mode] },
      { title: "本方承运量", key: "cargo", ...columnRole.text(180), render: (_, value) => value.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") },
      { title: "发运时窗", key: "departureWindow", ...columnRole.dateTime(148), render: (_, value) => <DataTableText primary={shortAt(value.segment.departureFrom)} secondary={"至 " + shortAt(value.segment.departureUntil)} /> },
      { title: "最迟到达", key: "arrivalUntil", ...columnRole.dateTime(144), render: (_, value) => shortAt(value.segment.arrivalUntil) },
      { title: "约定含税额", key: "agreed", ...columnRole.money(128), render: (_, value) => value.agreedPrice ? <DataTableMoney formatted={"CNY " + value.agreedPrice.totals.gross} /> : "未提供" },
      { title: "签发 / 应答", key: "issued", ...columnRole.dateTime(148), render: (_, value) => <DataTableText primary={shortAt(value.issuedAt, "未签发")} secondary={shortAt(value.respondedAt, "未应答")} /> },
      { title: "状态", key: "state", ...columnRole.status(108), render: (_, value) => <StatusPill tone={planStateTone(value.state)}>{planStates[value.state] ?? value.state}</StatusPill> },
      { title: "操作", ...columnRole.actions(108), render: (_, value) => <RowActions><RowAction onClick={() => navigate("transport-plans-received", { enterpriseId, recordId: value.id })}>读取与应答</RowAction></RowActions> },
    ]} /></ListSection>
  </CorePage>;
}
function OrderPlans() {
  const { params } = usePlansNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest();
  const order = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "plan-order-scope", enterpriseId, orderId], queryFn: async ({ signal }) => OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/order/${orderId}`, { signal })) });
  if (!order.data || order.error) return <QueryState loading={order.isPending} error={order.error} onRetry={() => order.refetch({ throwOnError: true })}>{null}</QueryState>;
  if (order.data.kind !== "order" || order.data.value.enterpriseId !== enterpriseId) return <Alert type="error" title="原合同关系不符" />;
  return order.data.value.projectScope ? <ProjectPlansPage projectId={order.data.value.projectScope.projectId} /> : <LegacyOrderPlans />;
}
function LegacyOrderPlans() {
  const { params, navigate } = usePlansNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest(), [kind, setKind] = useState<PlanRecordKind>("plan"), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "plans-records", enterpriseId, orderId, kind, offset, limit], query = useQuery({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => PlansPage.parse(await request(`/enterprises/${enterpriseId}/transport-plans`, { signal, params: { kind, orderId, offset, limit } })) });
  const ledger = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "plans-cargo", enterpriseId, orderId], queryFn: async ({ signal }) => CargoLedger.parse(await request(`/enterprises/${enterpriseId}/transport-orders/${orderId}/cargo`, { signal })) });
  return <CorePage title="合同运输工作台" actions={[
    params.sourceWaybillId
      ? { id: "back", kind: "navigate", label: "返回原运单", slot: "navigation", permissions: permit("waybills:read"),
        to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: params.sourceWaybillId }) }
      : { id: "back", kind: "navigate", label: "企业运输", slot: "navigation", to: destination("transport-plans-enterprise", { enterpriseId }) },
    { id: "plan", kind: "navigate", label: "创建首版计划", permissions: permit("plans:manage"), to: destination("transport-plans-edit", { enterpriseId, orderId, recordId: "new", mode: "new" }) },
    { id: "cargo", kind: "navigate", label: "货物与单证办理", permissions: permit("plans:manage"), to: destination("transport-plans-cargo", { enterpriseId, orderId }) },
    { id: "commission", kind: "navigate", label: "准备分段委托", permissions: permit("plans:manage"), to: destination("transport-plans-commission-edit", { enterpriseId, orderId, recordId: "new", mode: "new" }) }
  ]}>
    <ListSection title="合同与货物守恒"><QueryState loading={ledger.isPending} error={ledger.error} onRetry={() => ledger.refetch({ throwOnError: true })}>{ledger.data && <Table rowKey="lineId" dataSource={ledger.data.balances} pagination={false} columns={[
      { title: "货物行／单位", key: "line", ...columnRole.primary(160), render: (_, value) => `${value.lineId} · ${planUnit(value.unit)}` }, { title: "合同量", dataIndex: "contracted", ...columnRole.compact(84) }, { title: "累计首接", dataIndex: "received", ...columnRole.compact(84) }, { title: "尚未首接", dataIndex: "unreceived", ...columnRole.compact(84) },
      { title: "在库／可分配", key: "node", ...columnRole.compact(108), render: (_, value) => <TabularText>{`${value.atNodes} / ${value.available}`}</TabularText> }, { title: "运单保管", dataIndex: "inCustody", ...columnRole.compact(84) }, { title: "净交付", dataIndex: "delivered", ...columnRole.compact(84) },
      { title: "退回／损失", key: "closed", ...columnRole.compact(96), render: (_, value) => <TabularText>{`${value.returned} / ${value.lost}`}</TabularText> }, { title: "预留／冻结", key: "holds", ...columnRole.compact(96), render: (_, value) => <TabularText>{`${value.reserved} / ${value.frozen}`}</TabularText> }
    ]} />}</QueryState></ListSection>
    <ListSection title="计划、批次与单证"><Tabs activeKey={kind} onChange={next => { setKind(next as PlanRecordKind); setOffset(0); }} items={Object.entries(planKinds).map(([key, label]) => ({ key, label }))} />
      <MultimodalList<PlanRecord> query={query} queryKey={key} rowKey={record => record.value.id} caption={planKinds[kind]}
        cardView={{
          defaultView: "list",
          title: record => record.kind === "plan" ? `计划版本 ${record.value.version}` : record.kind === "batch" ? record.value.title : planKinds[record.kind],
          subtitle: record => `修订 v${record.value.revision}`,
          status: record => <StatusPill tone={planStateTone(record.value.state)}>{planStates[record.value.state] ?? record.value.state}</StatusPill>,
          body: record => (
            <CardStack>
              <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
            </CardStack>
          ),
          details: record => (
            <CardSection title={planKinds[record.kind]}>
              <CardFacts items={[
                { label: "对象", value: record.kind === "plan" ? `计划版本 ${record.value.version}` : record.kind === "batch" ? record.value.title : planKinds[record.kind] },
                { label: "修订版本", value: `v${record.value.revision}` },
                { label: "状态", value: planStates[record.value.state] ?? record.value.state },
                { label: "更新时间", value: shortAt(record.value.updatedAt) },
              ]} />
            </CardSection>
          ),
          actions: (record, afterClose) => (
            <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-plans-detail", { enterpriseId, kind: record.kind, recordId: record.value.id }))}>查看办理</NativeButton>
          ),
        }}
        pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
        { title: "对象", key: "record", ...columnRole.primary(220), render: (_, record) => <DataTableText primary={record.kind === "plan" ? `计划版本 ${record.value.version}` : record.kind === "batch" ? record.value.title : planKinds[record.kind]} secondary={`修订 v${record.value.revision}`} /> },
        { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={planStateTone(record.value.state)}>{planStates[record.value.state] ?? record.value.state}</StatusPill> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, record) => <RowActions><RowAction onClick={() => navigate("transport-plans-detail", { enterpriseId, kind: record.kind, recordId: record.value.id })}>查看办理</RowAction></RowActions> },
      ]} />
    </ListSection>
  </CorePage>;
}
export function transportPlansPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "transport-plans", path: "/transport-plans", title: "运输组织", menu: { order: 6 }, permissions: permit("plans:read"), component: PlansHome },
    { id: "transport-waybill-project", path: "/transport-plans/enterprises/:enterpriseId/waybills/:sourceWaybillId/projects/:projectId", title: "运单项目计划", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("waybills:read")], component: ProjectPlansPage },
    { id: "transport-waybill-order", path: "/transport-plans/enterprises/:enterpriseId/waybills/:sourceWaybillId/orders/:orderId", title: "运单合同运输", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("waybills:read")], component: OrderPlans },
    { id: "transport-project-plans", path: "/transport-plans/enterprises/:enterpriseId/projects/:projectId", title: "项目共同计划", parent: "transport-plans", permissions: permit("plans:read"), component: ProjectPlansPage },
    { id: "transport-project-coordination", path: "/transport-plans/enterprises/:enterpriseId/projects/:projectId/coordination", title: "项目协调授权", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("orders:read")], component: ProjectCoordinationPage },
    { id: "transport-project-plan-edit", path: "/transport-plans/enterprises/:enterpriseId/projects/:projectId/plans/:recordId/:mode", title: "准备共同计划", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("plans:manage")], component: ProjectPlanEditorPage },
    { id: "transport-plans-enterprise", path: "/transport-plans/enterprises/:enterpriseId", title: "企业运输组织", parent: "transport-plans", permissions: permit("plans:read"), component: EnterprisePlans },
    { id: "transport-plans-order", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId", title: "合同运输工作台", parent: "transport-plans", permissions: permit("plans:read"), component: OrderPlans },
    { id: "transport-reverse-plans", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId/reverse", title: "原合同逆向运输", parent: "transport-plans", permissions: permit("plans:read"), component: ReversePlansPage },
    { id: "transport-reverse-plan-proposal", path: "/transport-plans/enterprises/:enterpriseId/reverse/plans/:reversePlanId/change-requests/:recordId/:mode", title: "完整逆向后继提案", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("exceptions:read"), ...permit("exceptions:manage")], component: ReversePlanProposalPage },
    { id: "transport-reverse-plan-change-edit", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId/reverse/pickups/:pickupId/change-requests/:changeRequestId/plans/:recordId/:mode", title: "准备已确认变更的逆向后继", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("plans:manage"), ...permit("exceptions:read")], component: ReversePlanChangeEditorPage },
    { id: "transport-reverse-plan-edit", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId/reverse/pickups/:pickupId/plans/:recordId/:mode", title: "准备原同批逆向计划", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("plans:manage")], component: ReversePlanEditorPage },
    { id: "transport-reverse-commission-edit", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId/reverse/plans/:reversePlanId/flows/:flowId/commissions/:recordId/:mode", title: "准备逆向分段委托", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("plans:manage")], component: CommissionEditorPage },
    { id: "transport-reverse-plan-detail", path: "/transport-plans/enterprises/:enterpriseId/reverse/plans/:recordId", title: "原逆向运输计划", parent: "transport-plans", permissions: permit("plans:read"), component: ReversePlanDetailPage },
    { id: "transport-plans-detail", path: "/transport-plans/enterprises/:enterpriseId/records/:kind/:recordId", title: "运输办理", parent: "transport-plans", permissions: permit("plans:read"), component: PlanDetailPage },
    { id: "transport-plans-edit", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId/plan/:recordId/:mode", title: "准备运输计划", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("plans:manage")], component: TransportPlanEditorPage },
    { id: "transport-plans-cargo", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId/cargo", title: "货物与单证办理", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("plans:manage")], component: CargoActionPage },
    { id: "transport-plans-commission-edit", path: "/transport-plans/enterprises/:enterpriseId/orders/:orderId/commission/:recordId/:mode", title: "准备分段委托", parent: "transport-plans", permissions: [...permit("plans:read"), ...permit("plans:manage")], component: CommissionEditorPage },
    { id: "transport-plans-received", path: "/transport-plans/enterprises/:enterpriseId/received/:recordId", title: "本企业受托任务", parent: "transport-plans", permissions: permit("plans:read"), component: () => <PlanDetailPage supplier /> }
  ];
}
