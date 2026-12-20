/** 运输组织的模块级入口；沿CorePage/CoreList及原主题，不创建管理外壳或独立缓存。 */
import { planRecordTitle, planUnit, receivedState } from "./shared";
import type { ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Package, Truck } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { EnterpriseEntry, EnterprisePickerList, modeLabels, useMultimodalListState } from "../transport-resources/shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { Alert, Button, CorePage, DataTableText, ListSection, QueryState, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { DataTableMoney, CardBadge, CardFacts, CardSection, ListFilterItem, Select, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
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
const issuedStates = ["pending", "accepted", "rejected", "change_requested", "cancel_pending", "cancelled"];
const planFilters: Partial<Record<PlanRecordKind, string[]>> = {
  plan: ["draft", "confirmed", "superseded"], reverse_plan: ["draft", "confirmed", "superseded"],
  reservation: ["reserved", "consumed", "released"], hold: ["frozen", "released"], commission: ["draft", ...issuedStates],
};
function stateFilter(states: string[] | undefined, state: string | undefined, change: (value?: string) => void, received = false) {
  if (!states) return;
  return <>
    <ListFilterItem label="业务状态" active={!!state} priority>
      <Select aria-label={received ? "受托状态" : "业务状态"} placeholder="全部状态" value={state} allowClear onChange={change}
        options={states.map(value => ({ value, label: received ? receivedState(value) : planStates[value] }))} />
    </ListFilterItem>
    {state && <Button data-list-filter-reset="" onClick={() => change()}>清除筛选</Button>}
  </>;
}
function EnterprisePlans({ direct }: { direct?: string } = {}) {
  const { params, navigate, can } = usePlansNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest();
  const [orderId, setOrderId] = useMultimodalListState<string | undefined>([...queryKey, enterpriseId], "transport-order-choice", undefined);
  const [filters, update] = useMultimodalListState([...queryKey, enterpriseId], "received-commissions", { offset: 0, limit: 20, state: undefined as string | undefined });
  const { offset, limit, state } = filters;
  const key = [...queryKey, "received-commissions", enterpriseId, filters], query = useQuery({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => SupplierCommissionPage.parse(await request(`/enterprises/${enterpriseId}/received-commissions`, { signal, params: { kind: "commission", ...filters } })) });
  const { canPlan } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const responseLabel = (state: string) => canPlan && can("commissions:respond") && ["pending", "cancel_pending"].includes(state) ? "应答" : "详情";
  const commissionCardView: ListCard<z.infer<typeof SupplierCommission>> & { defaultView: "list" } = {
    defaultView: "list",
    title: value => value.segment.title,
    subtitle: value => `${value.reverseExecution ? "逆向" : "正向"}委托 · v${value.version}`,
    status: value => <>
      <StatusPill tone={planStateTone(value.state)}>{receivedState(value.state)}</StatusPill>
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
          { label: "状态", value: receivedState(value.state) },
        ]} />
      </CardSection>
    ),
    actions: (value, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-plans-received", { enterpriseId, recordId: value.id }))}>{responseLabel(value.state)}</NativeButton>
    ),
  };
  return <CorePage title="企业运输组织" actions={[...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "运输组织", slot: "navigation" as const, to: destination("transport-plans") }])]}>
    <ProjectDirectorySection key={enterpriseId} enterpriseId={enterpriseId} />
    <ListSection title="原整单合同" extra={<RowActions><Button disabled={!orderId} onClick={() => orderId && navigate("transport-plans-order", { enterpriseId, orderId })}>打开合同运输工作台</Button>
      <Button disabled={!orderId} onClick={() => orderId && navigate("transport-reverse-plans", { enterpriseId, orderId })}>原合同逆向运输</Button></RowActions>}><PlanOrderChoice enterpriseId={enterpriseId} value={orderId} onChange={setOrderId} /></ListSection>
    <MultimodalList<z.infer<typeof SupplierCommission>> title="受托任务" query={query} queryKey={key} rowKey="id" caption="本企业受托任务" cardView={commissionCardView}
      controls={stateFilter(issuedStates, state, state => update({ ...filters, state, offset: 0 }), true)}
      pagination={{ offset, limit, onChange: (offset, limit) => update({ ...filters, offset, limit }) }} columns={[
      { title: "受托任务", key: "name", ...columnRole.primary(220), render: (_, value) => <DataTableText primary={value.segment.title} secondary={`${value.reverseExecution ? "逆向" : "正向"}委托 · v${value.version}`} /> },
      { title: "运输方式", key: "mode", ...columnRole.compact(88), render: (_, value) => modeLabels[value.segment.mode] },
      { title: "本方承运量", key: "cargo", ...columnRole.text(180), render: (_, value) => value.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") },
      { title: "发运时窗", key: "departureWindow", ...columnRole.dateTime(148), render: (_, value) => <DataTableText primary={shortAt(value.segment.departureFrom)} secondary={"至 " + shortAt(value.segment.departureUntil)} /> },
      { title: "最迟到达", key: "arrivalUntil", ...columnRole.dateTime(144), render: (_, value) => shortAt(value.segment.arrivalUntil) },
      { title: "约定含税额", key: "agreed", ...columnRole.money(128), render: (_, value) => value.agreedPrice ? <DataTableMoney formatted={"CNY " + value.agreedPrice.totals.gross} /> : "未提供" },
      { title: "签发 / 应答", key: "issued", ...columnRole.dateTime(148), render: (_, value) => <DataTableText primary={shortAt(value.issuedAt, "未签发")} secondary={shortAt(value.respondedAt, "未应答")} /> },
      { title: "状态", key: "state", ...columnRole.status(116), render: (_, value) => <StatusPill tone={planStateTone(value.state)}>{receivedState(value.state)}</StatusPill> },
      { title: "操作", ...columnRole.actions(84), render: (_, value) => <RowActions><RowAction onClick={() => navigate("transport-plans-received", { enterpriseId, recordId: value.id })}>{responseLabel(value.state)}</RowAction></RowActions> },
    ]} />
  </CorePage>;
}
// 货物移动的来源和去向分别列示，跨段数量不累加成合同量。
const fieldLabels: Record<PlanRecordKind, [string, string, string, string]> = {
  plan: ["计划版本", "运输段", "流向数", "确认时间"], reverse_plan: ["逆向版本", "接回编号", "运输段", "确认时间"],
  batch: ["批次名称", "货物行", "来源批次", "入批流水"], position: ["所在环节", "批次号", "当前数量", "节点 / 运单 / 凭证"],
  movement: ["移动类型", "来源数量", "去向数量", "实际发生"], reservation: ["预留类型", "批次号", "预留数量", "关联编号"],
  hold: ["隔离类型", "位置编号", "隔离数量", "解除时间"], commission: ["委托段", "执行方", "委托量", "应答时间"],
  document: ["拟单证号", "拟签发主体", "实收货量", "收货流水数"],
};
function highlights(record: PlanRecord) {
  const code = (value: string) => <ShortCode value={value} />;
  const amounts = (lines: readonly { quantity: string; unit: string }[]) => lines.map(x => `${x.quantity} ${planUnit(x.unit)}`).join("、") || "—";
  const segments = (items: { title: string }[]) => items.length === 1 ? items[0].title : `${items[0].title} 等 ${items.length} 段`;
  switch (record.kind) {
    case "plan": return [segments(record.value.segments), record.value.flows.length, shortAt(record.value.confirmedAt, "未确认")];
    case "reverse_plan": return [code(record.value.source.pickupId), segments(record.value.segments), shortAt(record.value.confirmedAt, "未确认")];
    case "batch": return [code(record.value.lineId), record.value.sources.length ? `${record.value.sources.length} 批` : "首次接货", code(record.value.originMovementId)];
    case "position": {
      const { location, batchId } = record.value;
      return [code(batchId), amounts([record.value]), code(location.kind === "node" ? location.node.id : location.kind === "waybill" ? location.waybillId : location.evidenceId)];
    }
    case "movement": return [amounts(record.value.from), amounts(record.value.to), shortAt(record.value.occurredAt)];
    case "reservation": return [code(record.value.batchId), amounts([record.value]), code(record.value.waybillId ?? record.value.bookingId ?? record.value.planId)];
    case "hold": return [code(record.value.positionId), amounts([record.value]), shortAt(record.value.releasedAt, record.value.state === "released" ? "待核实" : "未解除")];
    case "commission": return [record.value.arrangement === "self" ? "本方自营" : record.value.supplier?.legalName ?? "未指定", amounts(record.value.cargo), shortAt(record.value.respondedAt, "—")];
    case "document": return [record.value.issuerLegalName, amounts(record.value.receivedCargo), record.value.receiptMovementIds.length];
  }
}

function OrderPlans() {
  const { params } = usePlansNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest();
  const order = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "plan-order-scope", enterpriseId, orderId], queryFn: async ({ signal }) => OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/order/${orderId}`, { signal })) });
  if (!order.data || order.error) return <QueryState loading={order.isPending} error={order.error} onRetry={() => order.refetch({ throwOnError: true })}>{null}</QueryState>;
  if (order.data.kind !== "order" || order.data.value.enterpriseId !== enterpriseId || order.data.value.id !== orderId || order.data.value.kind !== "transport") return <Alert type="error" title="原运输合同关系不符" />;
  return order.data.value.projectScope ? <ProjectPlansPage projectId={order.data.value.projectScope.projectId} /> : <LegacyOrderPlans />;
}
function LegacyOrderPlans() {
  const { params, navigate } = usePlansNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest();
  const scope = [...queryKey, enterpriseId, orderId];
  const [kind, setKind] = useMultimodalListState<PlanRecordKind>(scope, "plan-kind", "plan");
  const [filters, update] = useMultimodalListState([...scope, kind], "plan-list", { offset: 0, limit: 20, state: undefined as string | undefined });
  const { offset, limit, state } = filters, [first, ...fields] = fieldLabels[kind];
  const { canPlan, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const key = [...scope, "plans-records", kind, filters], query = useQuery({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => {
    const page = PlansPage.parse(await request(`/enterprises/${enterpriseId}/transport-plans`, { signal, params: { kind, orderId, ...filters } }));
    if (page.rows.some(row => row.kind !== kind || row.value.orderId !== orderId || row.value.enterpriseId !== enterpriseId || (state && row.value.state !== state)))
      throw new Error("运输记录与当前合同或筛选条件不符");
    return page;
  } });
  const ledger = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "plans-cargo", enterpriseId, orderId], queryFn: async ({ signal }) => CargoLedger.parse(await request(`/enterprises/${enterpriseId}/transport-orders/${orderId}/cargo`, { signal })) });
  return <CorePage title="合同运输工作台" actions={[
    params.sourceWaybillId
      ? { id: "back", kind: "navigate", label: "返回原运单", slot: "navigation", permissions: permit("waybills:read"),
        to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: params.sourceWaybillId }) }
      : { id: "back", kind: "navigate", label: "企业运输", slot: "navigation", to: destination("transport-plans-enterprise", { enterpriseId }) },
    ...(canPlan && active ? [
      { id: "plan", kind: "navigate" as const, label: "创建首版计划", permissions: permit("plans:manage"), to: destination("transport-plans-edit", { enterpriseId, orderId, recordId: "new", mode: "new" }) },
      { id: "cargo", kind: "navigate" as const, label: "货物与单证办理", permissions: permit("plans:manage"), to: destination("transport-plans-cargo", { enterpriseId, orderId }) },
      { id: "commission", kind: "navigate" as const, label: "准备分段委托", permissions: permit("plans:manage"), to: destination("transport-plans-commission-edit", { enterpriseId, orderId, recordId: "new", mode: "new" }) }
    ] : [])
  ]}>
    <ListSection title="合同与货物守恒"><QueryState loading={ledger.isPending} error={ledger.error} onRetry={() => ledger.refetch({ throwOnError: true })}>{ledger.data && <Table rowKey="lineId" dataSource={ledger.data.balances} pagination={false} columns={[
      { title: "货物行／单位", key: "line", ...columnRole.primary(160), render: (_, value) => `${value.lineId} · ${planUnit(value.unit)}` }, { title: "合同量", dataIndex: "contracted", ...columnRole.compact(84) }, { title: "累计首接", dataIndex: "received", ...columnRole.compact(84) }, { title: "尚未首接", dataIndex: "unreceived", ...columnRole.compact(84) },
      { title: "在库／可分配", key: "node", ...columnRole.compact(108), render: (_, value) => <TabularText>{`${value.atNodes} / ${value.available}`}</TabularText> }, { title: "运单保管", dataIndex: "inCustody", ...columnRole.compact(84) }, { title: "净交付", dataIndex: "delivered", ...columnRole.compact(84) },
      { title: "退回／损失", key: "closed", ...columnRole.compact(96), render: (_, value) => <TabularText>{`${value.returned} / ${value.lost}`}</TabularText> }, { title: "预留／冻结", key: "holds", ...columnRole.compact(96), render: (_, value) => <TabularText>{`${value.reserved} / ${value.frozen}`}</TabularText> }
    ]} />}</QueryState></ListSection>
    <Tabs className="uxd-section-tabs" activeKey={kind} onChange={next => setKind(next as PlanRecordKind)} items={Object.entries(planKinds).map(([key, label]) => ({ key, label }))} />
      <MultimodalList<PlanRecord> key={kind} query={query} queryKey={key} rowKey={record => record.value.id} caption={planKinds[kind]}
        controls={stateFilter(planFilters[kind], state, state => update({ ...filters, state, offset: 0 }))}
        cardView={{
          defaultView: "list",
          title: planRecordTitle,
          subtitle: record => record.value.id,
          status: record => <StatusPill tone={planStateTone(record.value.state)}>{planStates[record.value.state] ?? record.value.state}</StatusPill>,
          body: record => (
            <CardStack>
              {highlights(record).map((value, i) => <CardDividerRow key={fields[i]} label={fields[i]} value={value} />)}
              <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
            </CardStack>
          ),
          details: record => (
            <CardSection title={planKinds[record.kind]}>
              <CardFacts items={[
                { label: first, value: planRecordTitle(record) },
                ...highlights(record).map((value, i) => ({ label: fields[i], value })),
                { label: "修订版本", value: `v${record.value.revision}` },
                { label: "状态", value: planStates[record.value.state] ?? record.value.state },
                { label: "更新时间", value: shortAt(record.value.updatedAt) },
              ]} />
            </CardSection>
          ),
          actions: (record, afterClose) => (
            <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-plans-detail", { enterpriseId, kind: record.kind, recordId: record.value.id }))}>详情</NativeButton>
          ),
        }}
        pagination={{ offset, limit, onChange: (offset, limit) => update({ ...filters, offset, limit }) }} columns={[
        { title: first, key: "record", ...columnRole.primary(180), render: (_, record) => <DataTableText primary={planRecordTitle(record)} secondary={<ShortCode value={record.value.id} />} /> },
        ...fields.map((title, i) => ({ title, key: `${kind}-${i}`, ...columnRole.text(138), render: (_: unknown, record: PlanRecord) => highlights(record)[i] })),
        { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={planStateTone(record.value.state)}>{planStates[record.value.state] ?? record.value.state}</StatusPill> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(84), render: (_, record) => <RowActions><RowAction onClick={() => navigate("transport-plans-detail", { enterpriseId, kind: record.kind, recordId: record.value.id })}>详情</RowAction></RowActions> },
      ]} />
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
