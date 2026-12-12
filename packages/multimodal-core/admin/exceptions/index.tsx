/** 签收与异常模块工作台；列表选择原合同或本方运单，动作仍由当前原权限及对象关系决定。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { EnterprisePickerList } from "../transport-resources/shared";
import { Alert, Button, CoreList, CorePage, DataTableText, ListSection, QueryState, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { Tabs } from "@rental-os/platform-admin/ui";
import { ExceptionsPage, FulfillmentStatusSchema, type ExceptionRecord, type ExceptionRecordKind } from "../../src/exceptions/contracts";
import { WaybillsPage, type WaybillRecord } from "../../src/waybills/contracts";
import { PlanOrderChoice } from "../transport-plans/shared";
import { at, destination, exceptionKinds, exceptionState, permit, useExceptionsNavigation } from "./shared";
import { DeliveryFromWaybillPage, ExceptionCreatePage } from "./create";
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
import { ReverseReceivingPage, ReverseReceivingWaybillPage, ReverseTransferEditorPage } from "./reverse-receiving";
import { ReverseStationTaskPage } from "./reverse-station-task";

import { ReverseCustodyChoicesPage, ReverseCustodyPage } from "./reverse-custody";

function ExceptionsHome() {
  const { can, navigate } = useExceptionsNavigation();
  return <CorePage>{can("enterprise:read") ? <EnterprisePickerList actions={row => <Button type="text" size="small" onClick={() => navigate("exceptions-enterprise", { enterpriseId: row.id })}>查看签收与异常</Button>} /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>;
}
function EnterpriseExceptions() {
  const { params, navigate, can } = useExceptionsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [orderId, setOrderId] = useState<string>();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "exception-waybills", enterpriseId, offset, limit];
  const query = useQuery({ queryKey: key, enabled: can("waybills:read"), queryFn: async ({ signal }) => WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind: "waybill", offset, limit } })) });
  return <CorePage title="企业签收与异常" actions={[{ id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("exceptions") }]}>
    {can("orders:read") && <ListSection title="本方销售合同"><PlanOrderChoice enterpriseId={enterpriseId} value={orderId} onChange={setOrderId} />
      <Button disabled={!orderId} onClick={() => orderId && navigate("exceptions-order", { enterpriseId, orderId, side: "owner" })}>打开签收与异常</Button></ListSection>}
    {can("waybills:read") && <ListSection title="本方执行运单"><CoreList<WaybillRecord> query={query} queryKey={key} rowKey={record => record.value.id}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
        { title: "运单", key: "number", render: (_, record) => record.kind === "waybill" ? <DataTableText primary={record.value.number} secondary={record.value.orderNumber} /> : "" },
        { title: "操作", key: "actions", render: (_, record) => record.kind === "waybill" && <Button onClick={() => navigate("exceptions-order", { enterpriseId, orderId: record.value.orderId,
          side: record.value.enterpriseId === enterpriseId ? "owner" : "supplier" })}>办理签收与异常</Button> }
      ]} /></ListSection>}
    {!can("orders:read") && !can("waybills:read") && <Alert type="info" title="当前需要原合同或本方运单读取权限" />}
  </CorePage>;
}
function OrderExceptions() { const { params } = useExceptionsNavigation(); return <OrderWorkspace key={`${params.enterpriseId}:${params.orderId}:${params.side}`} />; }
function OrderWorkspace() {
  const { params, navigate } = useExceptionsNavigation(), { enterpriseId, orderId, side } = params, owner = side === "owner", { request, queryKey } = useCoreRequest();
  const [kind, setKind] = useState<ExceptionRecordKind>("delivery"), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "exception-records", enterpriseId, orderId, kind, offset, limit], query = useQuery({ queryKey: key, queryFn: async ({ signal }) =>
    ExceptionsPage.parse(await request(`/enterprises/${enterpriseId}/transport-exceptions`, { signal, params: { orderId, kind, offset, limit } })) });
  const fulfillment = useQuery({ queryKey: [...queryKey, "exception-fulfillment", enterpriseId, orderId], enabled: owner, queryFn: async ({ signal }) =>
    FulfillmentStatusSchema.parse(await request(`/enterprises/${enterpriseId}/transport-fulfillment`, { signal, params: { orderId } })) });
  return <CorePage title="签收与异常工作台" actions={[
    { id: "back", kind: "navigate", label: "企业工作台", slot: "navigation", to: destination("exceptions-enterprise", { enterpriseId }) },
    { id: "offer", kind: "navigate", label: "提出本批交付", permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "offer" }) },
    { id: "report", kind: "navigate", label: "报告异常", permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "report" }) },
    { id: "draft", kind: "navigate", label: "准备异常材料", permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "incident-draft" }) },
    { id: "emergency-plan", kind: "navigate", label: "准备应急预案", permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "emergency-plan" }) },
    ...(!owner ? [{ id: "supplier-change", kind: "navigate" as const, label: "准备本方变更申请", permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "change" }) }] : []),
    ...(owner ? [{ id: "authority", kind: "navigate" as const, label: "登记客户收货授权", permissions: permit("exceptions:confirm"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "authority" }) },
      { id: "change", kind: "navigate" as const, label: "准备变更申请", permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "change" }) },
      { id: "policy", kind: "navigate" as const, label: "登记本合同保单", permissions: permit("exceptions:manage"), to: destination("exceptions-create", { enterpriseId, orderId, side, mode: "insurance" }) }] : [])
  ]}>
    {owner && <ListSection title="原合同数量与未决事项"><QueryState loading={fulfillment.isPending} error={fulfillment.error} onRetry={() => fulfillment.refetch({ throwOnError: true })}>
      {fulfillment.data && <><Alert type="info" title={fulfillment.data.fulfillmentComplete ? "本合同货物履约已核齐，其他结单条件仍须分别核收" : "本合同仍有待运、待签收或未决异常"}
        description={`${fulfillment.data.projectId ? "后继实收属于本合同交接量，最终交付另列。" : ""}待签收 ${fulfillment.data.pendingDeliveryIds.length} 批；未决异常 ${fulfillment.data.openIncidentIds.length} 项；待处置 ${fulfillment.data.pendingDispositionIds.length} 项；起点退回合同待处置 ${fulfillment.data.pendingOriginReturnDispositionIds?.length ?? 0} 项；待定变更 ${fulfillment.data.pendingChangeRequestIds.length} 项。`} />
        <Table rowKey="lineId" dataSource={fulfillment.data.balances} pagination={false} columns={[{ title: "货物行", dataIndex: "lineId" }, { title: "单位", dataIndex: "unit" },
          { title: "合同量", dataIndex: "contracted" }, { title: fulfillment.data.projectId ? "尚未本方实收" : "尚未首接", dataIndex: "unreceived" },
          ...(fulfillment.data.projectId ? [{ title: "后继已实收", dataIndex: "handedOver" }] : []), { title: "净交付", dataIndex: "delivered" },
          { title: "运单保管", dataIndex: "inCustody" }, { title: "在库", dataIndex: "atNodes" }, { title: "退回", dataIndex: "returned" }, { title: "确认损失", dataIndex: "lost" }]} /></>}
    </QueryState></ListSection>}
    {owner && kind === "policy" && <InsuranceCoveragePanel enterpriseId={enterpriseId} orderId={orderId} />}
    <ListSection title="签收与异常记录"><Tabs activeKey={kind} onChange={value => { setKind(value as ExceptionRecordKind); setOffset(0); }}
      items={Object.entries(exceptionKinds).filter(([key]) => owner || ["delivery", "incident", "emergency", "emergency_plan", "change_request"].includes(key)).map(([key, label]) => ({ key, label }))} />
      <CoreList<ExceptionRecord> query={query} queryKey={key} rowKey={record => record.value.id} pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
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
    { id: "exceptions-incident-draft-edit", path: "/exceptions/enterprises/:enterpriseId/orders/:orderId/:side/drafts/:recordId/edit", title: "编辑异常草稿", parent: "exceptions", permissions: permit("exceptions:manage"), component: IncidentDraftEditorPage },
    { id: "exceptions-detail", path: "/exceptions/enterprises/:enterpriseId/records/:kind/:recordId", title: "签收与异常办理", parent: "exceptions", permissions: permit("exceptions:read"), component: ExceptionDetailPage },
    { id: "exceptions-disposition-replacement", path: "/exceptions/enterprises/:enterpriseId/dispositions/:recordId/replacement", title: "重新协商同批处置", parent: "exceptions", permissions: permit("exceptions:confirm"), component: DispositionReplacementPage },
    { id: "exceptions-reverse-return-handover-detail", path: "/exceptions/enterprises/:enterpriseId/reverse-return-waybills/:waybillId/records/:recordId", title: "核对实际交出", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseReturnHandoverDetailPage },
    { id: "exceptions-reverse-return-handover", path: "/exceptions/enterprises/:enterpriseId/reverse-return-waybills/:waybillId", title: "最终退回交出", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseReturnHandoverPage },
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
    { id: "exceptions-change-contract", path: "/exceptions/enterprises/:enterpriseId/change-requests/:recordId/contract", title: "实施未履行减量", parent: "exceptions", permissions: permit("exceptions:confirm"), component: ChangeContractPage },
    { id: "exceptions-reverse-custody-choices", path: "/exceptions/enterprises/:enterpriseId/commissions/:commissionId/custody", title: "本方保管接续", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseCustodyChoicesPage },
    { id: "exceptions-reverse-custody", path: "/exceptions/enterprises/:enterpriseId/commissions/:commissionId/custody/:recordId", title: "核对保管接续", parent: "exceptions", permissions: permit("exceptions:read"), component: ReverseCustodyPage },
    { id: "exceptions-change-commissions", path: "/exceptions/enterprises/:enterpriseId/change-requests/:recordId/commissions", title: "取消未执行委托", parent: "exceptions", permissions: permit("exceptions:read"), component: ChangeCommissionsPage }
  ];
}
