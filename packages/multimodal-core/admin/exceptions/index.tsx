/** 签收与异常模块工作台；列表选择原合同或本方运单，动作仍由当前原权限及对象关系决定。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterpriseEntry, EnterprisePickerList, modeLabels, options, useMultimodalListState } from "../transport-resources/shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode } from "../list-ui";
import { executionStatus, transportUnit, waybillStates } from "../waybills/shared";
import { Alert, Button, CoreList, CorePage, DataTableText, ListSection, QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { ListFilterItem, Select, Tabs } from "@rental-os/platform-admin/ui";
import { ExceptionsPage, FulfillmentStatusSchema, type ExceptionRecord, type ExceptionRecordKind } from "../../src/exceptions/contracts";
import { WaybillsPage, type WaybillRecord } from "../../src/waybills/contracts";
import { PlanOrderChoice } from "../transport-plans/shared";
import { at, ContractFulfillmentItems, destination, exceptionKinds, exceptionState, permit, useExceptionsNavigation } from "./shared";
import { DeliveryFromWaybillPage, ExceptionCreatePage, UncollectedReturnChangePage } from "./create";
import { ExceptionDetailPage } from "./detail";
import { InsuranceCoveragePanel } from "./insurance";
import { IncidentDraftEditorPage } from "./incident-drafts";
import { DeliveryProxyVerificationPage } from "./proxy-verification";
import { ChangeAgreementPage } from "./change-agreement";
import { ChangeContractPage } from "./change-contract";
import { ChangeCommissionsPage } from "./change-commissions";
import { DispositionReplacementPage } from "./disposition-replacement";
import { ReverseReturnHandoverPage, ReverseReturnHandoverDetailPage } from "./reverse-return-handover";
import { ReverseReturnPage } from "./reverse-return";
import { UncollectedCustodyPage, UncollectedUnloadPage } from "./uncollected-custody";
import { ReverseReceivingPage, ReverseReceivingWaybillPage, ReverseTransferEditorPage } from "./reverse-receiving";
import { ReverseStationTaskPage } from "./reverse-station-task";

import { ReverseCustodyChoicesPage, ReverseCustodyPage } from "./reverse-custody";

function ExceptionsHome() {
  const { can, navigate } = useExceptionsNavigation();
  return <EnterpriseEntry pageId="exceptions-enterprise" render={id => <EnterpriseExceptions direct={id} />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList actions={row => <Button type="text" size="small" onClick={() => navigate("exceptions-enterprise", { enterpriseId: row.id })}>查看签收与异常</Button>} /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function EnterpriseExceptions({ direct }: { direct?: string }) {
  const { params, navigate, can } = useExceptionsNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest(), [orderId, setOrderId] = useState<string>();
  const work = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const [filters, setFilters] = useMultimodalListState([...queryKey, enterpriseId], "exception-waybills",
    { offset: 0, limit: 20, state: undefined as string | undefined, search: "" });
  const { offset, limit, search, state } = filters, key = [...queryKey, "exception-waybills", enterpriseId, filters];
  const query = useQuery({ queryKey: key, enabled: can("waybills:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal,
      params: { kind: "waybill", summary: "dispatch", offset, limit, search: search || undefined, state } })) });
  const summaries = new Map(query.data?.dispatch?.map(item => [item.waybillId, item]));
  const summary = (record: WaybillRecord) => {
    if (record.kind !== "waybill") return;
    const item = summaries.get(record.value.id);
    return item?.revision === record.value.revision && item.segmentId === record.value.segmentId ? item : undefined;
  };
  const locked = query.isFetching || query.isPlaceholderData || !!query.error;
  return <CorePage title="企业签收与异常" actions={direct ? [] : [{ id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("exceptions") }]}>
    {can("orders:read") && <ListSection title="本方销售合同"><PlanOrderChoice enterpriseId={enterpriseId} value={orderId} onChange={setOrderId} />
      <Button disabled={!orderId} onClick={() => orderId && navigate("exceptions-order", { enterpriseId, orderId, side: "owner" })}>打开签收与异常</Button></ListSection>}
    {can("waybills:read") && <MultimodalList<WaybillRecord> caption="运单交付" query={query} queryKey={key} rowKey={record => record.value.id}
      controls={<><ListFilterItem kind="search" active={!!search}><AppliedListSearch key={enterpriseId} value={search} label="查询交付运单" placeholder="运单号、合同号或承运原单号"
        onApply={next => setFilters({ ...filters, search: next, offset: 0 })} /></ListFilterItem>
        <ListFilterItem label="运单状态" width="select" active={!!state}><Select value={state} placeholder="全部状态" allowClear aria-label="运单状态"
          options={options(Object.fromEntries(["draft", "planned", "loaded", "departed", "arrived", "handover", "completed", "cancelled"].map(key => [key, waybillStates[key]])))}
          onChange={state => setFilters({ ...filters, state, offset: 0 })} /></ListFilterItem>
        {(search || state) && <Button data-list-filter-reset="" onClick={() => setFilters({ search: "", state: undefined, offset: 0, limit })}>清除</Button>}</>}
      pagination={{ offset, limit, onChange: (offset, limit) => setFilters({ ...filters, offset, limit }) }} columns={[
        { title: "运单 / 合同", key: "number", ...columnRole.primary(194), render: (_, row) => row.kind === "waybill" &&
          <DataTableText primary={row.value.number} secondary={<ShortCode value={row.value.orderNumber} />} /> },
        { title: "运输段 / 方式", key: "segment", ...columnRole.text(170), render: (_, row) => row.kind === "waybill" &&
          <DataTableText primary={summary(row)?.segmentTitle ?? <ShortCode value={row.value.segmentId} />} secondary={modeLabels[row.value.mode]} /> },
        { title: "货物 / 拟运量", key: "cargo", ...columnRole.text(190), render: (_, row) => row.kind === "waybill" && row.value.cargo.map(item =>
          `${item.title} ${item.quantity} ${transportUnit(item.unit)}`).join("、") },
        { title: "执行企业 / 本方身份", key: "operator", ...columnRole.text(178), render: (_, row) => row.kind === "waybill" &&
          <DataTableText primary={summary(row)?.operatorName ?? <ShortCode value={row.value.operatorEnterpriseId} />}
            secondary={row.value.enterpriseId !== enterpriseId ? "受托执行" : row.value.operatorEnterpriseId === enterpriseId ? "本方自营" : "委托承运"} /> },
        { title: "进度 / 实际到达", key: "progress", ...columnRole.dateTime(155), render: (_, row) => row.kind === "waybill" &&
          <DataTableText primary={executionStatus(row.value.state, summary(row)?.arrivalRoute)} secondary={shortAt(row.value.arrivedAt, "—")} /> },
        { title: "操作", ...columnRole.actions(208), render: (_, row) => {
          if (row.kind !== "waybill") return null;
          const bill = row.value, side = bill.enterpriseId === enterpriseId ? "owner" : "supplier", route = summary(row)?.arrivalRoute;
          return <RowActions>
            {route === "destination" && work.canPlan && can("exceptions:manage") && <RowAction disabled={locked}
              onClick={() => navigate("exceptions-delivery-from-waybill", { enterpriseId, orderId: bill.orderId, side, waybillId: bill.id })}>核对交付</RowAction>}
            {route === "transfer" && work.allowed && bill.operatorEnterpriseId === enterpriseId && can("handovers:manage") && can("handovers:read") && <RowAction disabled={locked}
              onClick={() => navigate("handovers-prepare", { enterpriseId, kind: "handover", sourceId: bill.id })}>中转交接</RowAction>}
            <RowAction disabled={locked} onClick={() => navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: bill.id })}>原运单</RowAction>
            {!["draft", "cancelled", "deleted"].includes(bill.state) && <RowAction disabled={locked}
              onClick={() => navigate("exceptions-order", { enterpriseId, orderId: bill.orderId, side })}>签收与异常</RowAction>}
          </RowActions>;
        } }
      ]} />}
    {!can("orders:read") && !can("waybills:read") && <Alert type="info" title="当前需要原合同或本方运单读取权限" />}
  </CorePage>;
}
function OrderExceptions() { const { params } = useExceptionsNavigation(); return <OrderWorkspace key={`${params.enterpriseId}:${params.orderId}:${params.side}`} />; }
function OrderWorkspace() {
  const { params, navigate, can } = useExceptionsNavigation(), { enterpriseId, orderId, side } = params, owner = side === "owner", { request, queryKey } = useCoreRequest();
  const work = useEnterpriseWorkAccess(enterpriseId, "orders");
  const [{ kind, offset, limit }, setPage] = useMultimodalListState([...queryKey, enterpriseId, orderId, side], "exception-records",
    { kind: "delivery" as ExceptionRecordKind, offset: 0, limit: 20 });
  const key = [...queryKey, "exception-records", enterpriseId, orderId, side, kind, offset, limit], query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    ExceptionsPage.parse(await request(`/enterprises/${enterpriseId}/transport-exceptions`, { signal, params: { orderId, kind, offset, limit } })) });
  const fulfillment = useQuery({ queryKey: [...queryKey, "exception-fulfillment", enterpriseId, orderId], enabled: owner, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = FulfillmentStatusSchema.parse(await request(`/enterprises/${enterpriseId}/transport-fulfillment`, { signal, params: { orderId } }));
    if (result.orderId !== orderId) throw new Error("履约情况不属于当前合同");
    return result;
  } });
  const pendingReturns = !fulfillment.error && !fulfillment.isPlaceholderData && !fulfillment.isFetching && fulfillment.data?.orderId === orderId ? fulfillment.data?.pendingUncollectedReturnDispositionIds ?? [] : [];
  return <CorePage title="签收与异常工作台" actions={[
    { id: "back", kind: "navigate", label: "企业工作台", slot: "navigation", to: destination("exceptions-enterprise", { enterpriseId }) },
    ...(owner && can("orders:read") ? [{ id: "order", kind: "navigate" as const, label: "关联合同", to: destination("orders-detail", { enterpriseId, kind: "order", recordId: orderId }) }] : []),
    ...(owner && can("settlements:read") ? [{ id: "closeout", kind: "navigate" as const, label: "合同结单核对", to: destination("settlement-closeout-business", { enterpriseId, businessKind: "transport", businessId: orderId }) }] : []),
    ...(work.canPlan ? [["offer", "提出本批交付"], ["report", "报告异常"], ["incident-draft", "准备异常材料"], ["emergency-plan", "准备应急预案"],
      ["change", owner ? "准备变更申请" : "准备本方变更申请"], ...(owner ? [["insurance", "登记本合同保单"]] : [])].map(([mode, label]) => ({
        id: mode, kind: "navigate" as const, label, permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode }) })) : []),
    ...(owner && work.allowed ? [{ id: "authority", kind: "navigate" as const, label: "登记客户收货授权", permissions: permit("exceptions:confirm"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "authority" }) }] : [])
  ]}>
    {owner && <ListSection title="原合同数量与未决事项"><QueryState loading={fulfillment.isPending} error={fulfillment.error} onRetry={() => fulfillment.refetch({ throwOnError: true })}>
      {fulfillment.data && <><Alert type="info" title={pendingReturns.length ? "末段货物已实际退回，合同处置待核"
        : fulfillment.data.deliveryTerminationStatus === "transport_cleared" ? "本批交付终止已生效，运输事项已核清"
        : fulfillment.data.deliveryTerminationStatus ? "本批交付终止已生效，其他运输事项待核"
        : fulfillment.data.fulfillmentComplete ? "本合同货物履约已核齐，其他结单条件仍须分别核收" : "本合同仍有待运、待签收或未决异常"}
        description={`${fulfillment.data.projectId ? "后继实收属于本合同交接量，最终交付另列。" : ""}待签收 ${fulfillment.data.pendingDeliveryIds.length} 批；未决异常 ${fulfillment.data.openIncidentIds.length} 项；待处置 ${fulfillment.data.pendingDispositionIds.length} 项；起点退回合同待处置 ${fulfillment.data.pendingOriginReturnDispositionIds?.length ?? 0} 项；末段退回合同待处置 ${pendingReturns.length} 项；待定变更 ${fulfillment.data.pendingChangeRequestIds.length} 项。`}
        action={pendingReturns.length === 1 ? <Button onClick={() => navigate("exceptions-detail", { enterpriseId, kind: "disposition", recordId: pendingReturns[0] })}>查看原退回记录</Button>
          : pendingReturns.length > 1 ? <Button onClick={() => setPage({ kind: "disposition", offset: 0, limit })}>查看数量处置</Button> : undefined} />
        <ContractFulfillmentItems enterpriseId={enterpriseId} status={fulfillment.data} locked={fulfillment.isFetching || !!fulfillment.error} /></>}
    </QueryState></ListSection>}
    {owner && kind === "policy" && <InsuranceCoveragePanel enterpriseId={enterpriseId} orderId={orderId} />}
    <ListSection title="签收与异常记录"><Tabs className="uxd-section-tabs" activeKey={kind} onChange={value => setPage({ kind: value as ExceptionRecordKind, offset: 0, limit })}
      items={Object.entries(exceptionKinds).filter(([key]) => owner || ["delivery", "incident", "emergency", "emergency_plan", "change_request"].includes(key)).map(([key, label]) => ({ key, label }))} />
      <CoreList<ExceptionRecord> query={query} queryKey={key} rowKey={record => record.value.id} pagination={{ offset, limit, onChange: (offset, limit) => setPage({ kind, offset, limit }) }} columns={[
        { title: "业务", key: "kind", render: (_, record) => <DataTableText primary={record.kind === "authority" ? record.value.signerName : exceptionKinds[record.kind]} secondary={`修订 ${record.value.revision}`} /> },
        { title: "状态", key: "state", render: (_, record) => exceptionState(record) }, { title: "更新时间", key: "time", render: (_, record) => at(record.value.updatedAt) },
        { title: "操作", key: "actions", render: (_, record) => <Button onClick={() => navigate("exceptions-detail", { enterpriseId, kind: record.kind, recordId: record.value.id })}>查看办理</Button> }
      ]} />
    </ListSection>
  </CorePage>;
}
export function exceptionsPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "exceptions", path: "/exceptions", title: "签收与异常", menu: { order: 9 }, permissions: permit("exceptions:read"), component: ExceptionsHome },
    { id: "exceptions-enterprise", path: "/exceptions/enterprises/:enterpriseId", title: "企业签收与异常", parent: "exceptions", permissions: permit("exceptions:read"), component: EnterpriseExceptions },
    { id: "exceptions-order", path: "/exceptions/enterprises/:enterpriseId/orders/:orderId/:side", title: "签收与异常工作台", parent: "exceptions", permissions: permit("exceptions:read"), component: OrderExceptions },
    { id: "exceptions-delivery-from-waybill", path: "/exceptions/enterprises/:enterpriseId/orders/:orderId/:side/waybills/:waybillId/delivery", title: "沿原运单准备交付", parent: "exceptions", permissions: permit("exceptions:read"), component: DeliveryFromWaybillPage },
    { id: "exceptions-create", path: "/exceptions/enterprises/:enterpriseId/orders/:orderId/:side/create/:mode", title: "准备签收或异常", parent: "exceptions", permissions: permit("exceptions:read"), component: ExceptionCreatePage },
    { id: "exceptions-uncollected-return-closeout", path: "/exceptions/enterprises/:enterpriseId/orders/:orderId/:side/returned-deliveries/:recordId/closeout",
      title: "准备终止本批未履行交付", parent: "exceptions", permissions: [...permit("exceptions:manage"), ...permit("orders:read")], component: UncollectedReturnChangePage },
    { id: "exceptions-incident-draft-edit", path: "/exceptions/enterprises/:enterpriseId/orders/:orderId/:side/drafts/:recordId/edit", title: "编辑异常草稿", parent: "exceptions", permissions: permit("exceptions:manage"), component: IncidentDraftEditorPage },
    { id: "exceptions-detail", path: "/exceptions/enterprises/:enterpriseId/records/:kind/:recordId", title: "签收与异常办理", parent: "exceptions", permissions: permit("exceptions:read"), component: ExceptionDetailPage },
    { id: "exceptions-disposition-replacement", path: "/exceptions/enterprises/:enterpriseId/dispositions/:recordId/replacement", title: "重新协商同批处置", parent: "exceptions", permissions: permit("exceptions:confirm"), component: DispositionReplacementPage },
    { id: "exceptions-reverse-return-handover-detail", path: "/exceptions/enterprises/:enterpriseId/reverse-return-waybills/:waybillId/records/:recordId", title: "核对实际交出", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseReturnHandoverDetailPage },
    { id: "exceptions-reverse-return-handover", path: "/exceptions/enterprises/:enterpriseId/reverse-return-waybills/:waybillId", title: "最终退回交出", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseReturnHandoverPage },
    { id: "exceptions-uncollected-custody", path: "/exceptions/enterprises/:enterpriseId/uncollected-custody/:deliveryId", title: "本方未提货退运待办", parent: "exceptions", permissions: permit("exceptions:read"), component: UncollectedCustodyPage },
    { id: "exceptions-uncollected-unload", path: "/exceptions/enterprises/:enterpriseId/uncollected-custody/:deliveryId/records/:recordId", title: "原受托方登记卸货", parent: "exceptions", permissions: permit("exceptions:confirm"), component: UncollectedUnloadPage },
    { id: "exceptions-reverse-return", path: "/exceptions/enterprises/:enterpriseId/reverse-returns/:pickupId", title: "准备最终退回", parent: "exceptions", permissions: permit("exceptions:confirm"), component: ReverseReturnPage },
    { id: "exceptions-reverse-commission-receiving", path: "/exceptions/enterprises/:enterpriseId/reverse-plans/:planId/flows/:flowId/commissions/:receiverCommissionId/receiving", title: "逆向受托中转接收", parent: "exceptions", permissions: permit("handovers:read"), component: ReverseReceivingPage },
    { id: "exceptions-reverse-commission-receiving-waybill", path: "/exceptions/enterprises/:enterpriseId/reverse-plans/:planId/flows/:flowId/commissions/:receiverCommissionId/waybills/:waybillId", title: "逆向受托存储与交接", parent: "exceptions", permissions: permit("handovers:read"), component: ReverseReceivingWaybillPage },
    { id: "exceptions-reverse-commission-transfer-edit", path: "/exceptions/enterprises/:enterpriseId/reverse-plans/:planId/flows/:flowId/commissions/:receiverCommissionId/waybills/:waybillId/drafts/:kind/:recordId", title: "逆向受托存储草稿", parent: "exceptions", permissions: permit("handovers:manage"), component: ReverseTransferEditorPage },
    { id: "exceptions-reverse-receiving", path: "/exceptions/enterprises/:enterpriseId/reverse-plans/:planId/flows/:flowId/receiving", title: "逆向中转接收", parent: "exceptions", permissions: permit("handovers:read"), component: ReverseReceivingPage },
    { id: "exceptions-reverse-receiving-waybill", path: "/exceptions/enterprises/:enterpriseId/reverse-plans/:planId/flows/:flowId/waybills/:waybillId", title: "逆向存储与交接", parent: "exceptions", permissions: permit("handovers:read"), component: ReverseReceivingWaybillPage },
    { id: "exceptions-reverse-transfer-edit", path: "/exceptions/enterprises/:enterpriseId/reverse-plans/:planId/flows/:flowId/waybills/:waybillId/drafts/:kind/:recordId", title: "逆向存储或交接草稿", parent: "exceptions", permissions: permit("handovers:manage"), component: ReverseTransferEditorPage },
    { id: "exceptions-reverse-station-task", path: "/exceptions/enterprises/:enterpriseId/reverse-stays/:stayId/tasks/:process/:recordId", title: "原逆向场站作业", parent: "exceptions", permissions: permit("handovers:read"), component: ReverseStationTaskPage },
    { id: "exceptions-delivery-proxy-verification", path: "/exceptions/enterprises/:enterpriseId/deliveries/:recordId/proxy-verification", title: "核验纸质回单", parent: "exceptions", permissions: permit("exceptions:confirm"), component: DeliveryProxyVerificationPage },
    { id: "exceptions-change-agreement", path: "/exceptions/enterprises/:enterpriseId/change-requests/:recordId/agreement", title: "提出变更方案", parent: "exceptions", permissions: permit("exceptions:confirm"), component: ChangeAgreementPage },
    { id: "exceptions-change-contract", path: "/exceptions/enterprises/:enterpriseId/change-requests/:recordId/contract", title: "实施原合同调整", parent: "exceptions", permissions: permit("exceptions:confirm"), component: ChangeContractPage },
    { id: "exceptions-reverse-custody-choices", path: "/exceptions/enterprises/:enterpriseId/commissions/:commissionId/custody", title: "本方保管接续", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseCustodyChoicesPage },
    { id: "exceptions-reverse-custody", path: "/exceptions/enterprises/:enterpriseId/commissions/:commissionId/custody/:recordId", title: "核对保管接续", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseCustodyPage },
    { id: "exceptions-change-commissions", path: "/exceptions/enterprises/:enterpriseId/change-requests/:recordId/commissions", title: "取消未执行委托", parent: "exceptions", permissions: permit("exceptions:read"), component: ChangeCommissionsPage }
  ];
}
