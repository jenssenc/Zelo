/** 计划工作台沿公共HTTP、缓存、主题和原操作恢复；选择器只消费原目录，不产生授权事实。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, Input, ListSection, QueryState, Select, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { RecordDetailStack, RecordFacts, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { OrdersPage, type Order } from "../../src/orders/contracts";
import { activeOrderAllocations } from "../../src/orders/contract-obligations";
import { CargoLine, PlansPage, PlansReceiptLookup, PlansReceiptSchema, type PlanRecord, type PlanRecordKind, type TransportPlan } from "../../src/transport-plans/contracts";
import { columnRole, InlineControls, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, modeLabels, useTransportNavigation } from "../transport-resources/shared";
import { unitLabels } from "../transport-resources/shared";
export const planUnit = (unit: string) => unit === "container" ? "箱" : unitLabels[unit as keyof typeof unitLabels] ?? unit;
export { at, destination, modeLabels, options, permit, unitLabels } from "../transport-resources/shared";
export { dateField, noteField, quantityField, textField, ReferenceSelect } from "../transport-resources/fields";
export const usePlansNavigation = useTransportNavigation;
export const planKinds: Record<PlanRecordKind, string> = { plan: "运输计划", reverse_plan: "逆向运输计划", batch: "货物批次", position: "货物位置", movement: "货物移动", reservation: "出库预留", hold: "货物隔离", commission: "分段委托", document: "联运单证草稿" };
export const planStates: Record<string, string> = { draft: "草稿", confirmed: "已确认", superseded: "历史计划", recorded: "已登记", reserved: "有效预留", released: "已解除", consumed: "已转装载", frozen: "已隔离",
  pending: "待对方接受", accepted: "已接受", rejected: "已拒绝", change_requested: "对方建议变更", cancel_pending: "取消待确认", cancelled: "已取消" };
export function usePlanOperation(recordId?: string, enterpriseId?: string) {
  return useMultimodalOriginalOperation({ module: "transport-plans", receipt: PlansReceiptSchema.parse, lookup: PlansReceiptLookup.parse,
    identity: receipt => ({ id: receipt.records.find(value => value.id === recordId)?.id ?? receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, recordId, enterpriseId);
}
export function PlansFeedback({ operation, error }: { operation: ReturnType<typeof usePlanOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="办理结果已记录" description={`原操作 ${operation.receipt.operationId} 已保存。`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核对" description={`请保留操作号 ${operation.operationId}，核清前不能重新提交。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次办理未保存" description={transportOperationFailure(operation.failure || error)} />}</>;
}
export function PlanOrderChoice({ enterpriseId, value, onChange, disabled }: { enterpriseId: string; value?: string; onChange?: (value: string) => void; disabled?: boolean }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: [...queryKey, "plans-order-choice", enterpriseId, offset], queryFn: async ({ signal }) => OrdersPage.parse(await request(`/enterprises/${enterpriseId}/orders`, { signal, params: { kind: "order", state: "customer_confirmed", offset, limit: 20 } })) });
  const choices = query.data?.rows.flatMap(record => record.kind === "order" && record.value.kind === "transport" ? [{ value: record.value.id, label: record.value.internalNumber }] : []) ?? [];
  if (value && !choices.some(option => option.value === value)) choices.push({ value, label: "当前原运输合同" });
  return <><InlineControls><Select aria-label="原运输合同" placeholder="选择原运输合同" value={value} onChange={onChange} disabled={disabled || Boolean(query.error)} options={choices} />
    <Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页合同</Button><Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页合同</Button></InlineControls>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
export function PlanRecordChoice({ enterpriseId, orderId, kind, value, onChange, disabled, state }: { enterpriseId: string; orderId: string; kind: PlanRecordKind;
  value?: string | null; onChange?: (value: string | null) => void; disabled?: boolean; state?: string }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: [...queryKey, "plans-record-choice", enterpriseId, orderId, kind, state, offset], queryFn: async ({ signal }) => PlansPage.parse(await request(`/enterprises/${enterpriseId}/transport-plans`, { signal, params: { kind, orderId, state, offset, limit: 20 } })) });
  const choices = query.data?.rows.map(record => ({ value: record.value.id, label: record.kind === "plan" ? `计划版本 ${record.value.version} · ${planStates[record.value.state]}` : `${planKinds[record.kind]} · ${record.value.id}` })) ?? [];
  if (value && !choices.some(option => option.value === value)) choices.push({ value, label: "原已选资料" });
  return <><InlineControls><Select value={value ?? undefined} onChange={next => onChange?.(next ?? null)} disabled={disabled || Boolean(query.error)} options={choices} allowClear />
    <Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页资料</Button><Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页资料</Button></InlineControls>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
export function CargoLinesEditor({ value = [], onChange, order, source, disabled }: { value?: CargoLine[]; onChange?: (value: CargoLine[]) => void; order?: Order; source?: readonly (CargoLine & { title: string })[]; disabled: boolean }) {
  const payload = order?.payload;
  const cargo = source ?? (order && payload?.kind === "transport" ? activeOrderAllocations(order).map(line => ({ ...CargoLine.parse(line),
    title: payload.cargo.find(original => original.lineId === line.lineId)?.title ?? "原货物名称待核" })) : []);
  return <>{value.map((line, index) => <ListSection key={index} title={`货物 ${index + 1}`}>
    <Select aria-label={`货物 ${index + 1}`} value={line.lineId || undefined} disabled={disabled} options={cargo.map(item => ({ value: item.lineId, label: `${item.title} · ${item.quantity} ${planUnit(item.unit)}` }))}
      onChange={lineId => onChange?.(value.map((item, current) => current === index ? { ...item, lineId, unit: cargo.find(source => source.lineId === lineId)!.unit } : item))} />
    <Input aria-label={`货物 ${index + 1} 数量`} value={line.quantity} disabled={disabled} inputMode="decimal" placeholder="按原单位填写本批数量"
      onChange={event => onChange?.(value.map((item, current) => current === index ? { ...item, quantity: event.target.value } : item))} />
    <Button disabled={disabled} onClick={() => onChange?.(value.filter((_, current) => current !== index))}>移除本行</Button>
  </ListSection>)}<Button disabled={disabled || !cargo.length || value.length >= 100} onClick={() => onChange?.([...value, { lineId: cargo[0].lineId, unit: cargo[0].unit, quantity: "" }])}>添加合同货物</Button></>;
}
const planStateTone = (state: string): DataTableStatusTone => {
  if (["confirmed", "accepted", "recorded", "consumed"].includes(state)) return "success";
  if (["pending", "change_requested", "cancel_pending", "reserved"].includes(state)) return "warning";
  if (["rejected", "cancelled", "frozen"].includes(state)) return "error";
  return "neutral";
};
export function PlanFacts({ plan, origin = "原合同首发量" }: { plan: Pick<TransportPlan, "segments" | "flows">; origin?: string }) {
  return <RecordDetailStack><ListSection title="计划运输段"><Table rowKey="id" dataSource={plan.segments} pagination={false} columns={[
    { title: "运输段", dataIndex: "title", ...columnRole.primary(180) },
    { title: "方式", key: "mode", ...columnRole.compact(84), render: (_, value) => modeLabels[value.mode] },
    { title: "节点版本", key: "nodes", ...columnRole.text(220), render: (_, value) => <TabularText><ShortCode value={value.from.id} />{` v${value.from.version} → `}<ShortCode value={value.to.id} />{` v${value.to.version}`}</TabularText> },
    { title: "时限", key: "time", ...columnRole.text(220), render: (_, value) => <TabularText>{`${shortAt(value.departureFrom)} → ${shortAt(value.arrivalUntil)}`}</TabularText> }
  ]} /></ListSection><ListSection title="拆合与批次来源"><Table rowKey="id" dataSource={plan.flows} pagination={false} columns={[
    { title: "批次", dataIndex: "title", ...columnRole.primary(160) },
    { title: "运输段", key: "segment", ...columnRole.text(160), render: (_, value) => plan.segments.find(segment => segment.id === value.segmentId)?.title ?? "—" },
    { title: "数量", key: "quantity", ...columnRole.code(132), render: (_, value) => <TabularText>{value.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、")}</TabularText> },
    { title: "来源", key: "sources", ...columnRole.text(220), render: (_, value) => value.sources.length ? value.sources.map(source => `${plan.flows.find(flow => flow.id === source.flowId)?.title ?? source.flowId}：${source.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、")}`).join("；") : origin }
  ]} /></ListSection></RecordDetailStack>;
}
export const receivedState = (state: string) => state === "pending" ? "待本方应答" : state === "change_requested" ? "已建议变更"
  : state === "cancel_pending" ? "待本方确认取消" : planStates[state] ?? state;

const movementNames = { receive: "首次接货", receive_reversal: "首接冲回", restructure: "拆并批次", load: "装载", unload: "卸回",
  handover: "交接", deliver: "交付", reverse_delivery: "交付后接回", return: "退回", loss: "损失" };

export function cargoLocation(value: Extract<PlanRecord, { kind: "position" }>["value"]["location"]) {
  if (value.kind === "node") return "在库节点";
  if (value.kind === "waybill") return { loaded: "已装载", in_transit: "运输中", arrived: "已到达" }[value.phase];
  return { delivered: "已交付", returned: "已退回", lost: "已损失" }[value.kind];
}

export function planRecordTitle(record: PlanRecord) {
  switch (record.kind) {
    case "plan": case "reverse_plan": return `${planKinds[record.kind]} v${record.value.version}`;
    case "commission": return record.value.segment.title;
    case "batch": return record.value.title;
    case "position": return cargoLocation(record.value.location);
    case "movement": return movementNames[record.value.movementType];
    case "reservation": return record.value.waybillId ? "运单预留" : record.value.bookingId ? "班期预留" : "计划预留";
    case "hold": return record.value.sourceId ? "业务隔离" : "人工隔离";
    case "document": return record.value.proposedNumber || "待拟单号";
  }
}

export function PlanRecordFacts({ record }: { record: PlanRecord }) {
  const value = record.value;
  return <RecordDetailStack><ListSection title="原业务事实"><RecordFacts items={[{ key: "kind", label: "类型", value: planKinds[record.kind] }, { key: "state", label: "状态", value: <StatusPill tone={planStateTone(value.state)}>{planStates[value.state] ?? value.state}</StatusPill> },
    { key: "id", label: "原对象", value: value.id }, { key: "revision", label: "修订", value: `v${value.revision}` }, { key: "updated", label: "更新时间", value: shortAt(value.updatedAt) }]} /></ListSection>
    {record.kind === "plan" && <PlanFacts plan={record.value} />}
    {record.kind === "reverse_plan" && <><ListSection title="原实际接回与最终接收"><RecordFacts items={[
      { key: "pickup", label: "原接回处置", value: record.value.source.pickupId }, { key: "time", label: "实际接回", value: at(record.value.source.occurredAt) },
      { key: "carrier", label: "逆向承运人", value: record.value.source.carrier.legalName }, { key: "receiver", label: "最终接收人", value: record.value.source.receiver.name },
      { key: "fees", label: "费用承担", value: record.value.source.fees.payer === "customer" ? "客户承担" : "原合同承运方承担" },
      { key: "basis", label: "费用依据", value: record.value.source.fees.basis, wide: true },
      { key: "order", label: "原货物账", value: record.value.source.projectId ? "原项目唯一位置账" : "原合同位置账" }
    ]} /></ListSection><PlanFacts plan={record.value} origin="原实际接回量，不计新首接" /></>}
    {record.kind === "commission" && <ListSection title="委托与责任"><RecordFacts items={[{ key: "supplier", label: "直接受托方", value: record.value.supplier?.legalName ?? "本企业自营" },
      { key: "segment", label: "运输段", value: record.value.segment.title }, { key: "price", label: "原采购含税价", value: record.value.arrangement === "self" ? "自营不生成采购应付" : record.value.calculation?.totals?.gross ?? "待核" },
      { key: "cargo", label: "委托量", value: record.value.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") }, { key: "response", label: "对方应答", value: record.value.responseEvidence ?? "尚无对方接受", wide: true },
      { key: "responsibility", label: "责任", value: record.value.responsibility, wide: true }, { key: "evidence", label: "交接凭证要求", value: record.value.evidenceRequirements, wide: true }]} /></ListSection>}
    {record.kind === "commission" && record.value.externalResponse && <ListSection title="真实外部应答凭证"><RecordFacts items={[{ key: "signer", label: "真实签署人", value: record.value.externalResponse.signedBy },
      { key: "at", label: "实际签署时间", value: at(record.value.externalResponse.signedAt) }, { key: "method", label: "来源", value: "外部凭证代录，未冒充平台内接受" }]} /></ListSection>}
    {record.kind === "position" && <ListSection title="当前货物位置"><RecordFacts items={[{ key: "quantity", label: "当前数量", value: `${record.value.quantity} ${planUnit(record.value.unit)}` },
      { key: "batch", label: "批次号", value: record.value.batchId }, { key: "location", label: "所在环节", value: cargoLocation(record.value.location) },
      { key: "source", label: record.value.location.kind === "node" ? "节点号" : record.value.location.kind === "waybill" ? "运单编号" : "凭证编号",
        value: record.value.location.kind === "node" ? record.value.location.node.id : record.value.location.kind === "waybill" ? record.value.location.waybillId : record.value.location.evidenceId }]} /></ListSection>}
    {record.kind === "movement" && <ListSection title="货物移动明细"><RecordFacts items={[{ key: "type", label: "移动类型", value: planRecordTitle(record) }, { key: "time", label: "实际发生", value: at(record.value.occurredAt) },
      { key: "evidence", label: "来源凭证", value: record.value.evidence, wide: true }, { key: "from", label: "原数量位置", value: record.value.from.map(line => `${line.batchId}：${line.quantity} ${planUnit(line.unit)}`).join("；") || "货主首次交货", wide: true },
      { key: "to", label: "去向位置", value: record.value.to.map(line => `${line.batchId}：${line.quantity} ${planUnit(line.unit)}`).join("；"), wide: true }]} /></ListSection>}
    {record.kind === "batch" && <ListSection title="批次来源"><RecordFacts items={[{ key: "title", label: "名称", value: record.value.title }, { key: "sources", label: "来源数量", value: record.value.sources.map(value => `${value.batchId}：${value.quantity} ${planUnit(record.value.unit)}`).join("；") || "原合同首接", wide: true }]} /></ListSection>}
    {(record.kind === "reservation" || record.kind === "hold") && <ListSection title="货物占用"><RecordFacts items={[{ key: "quantity", label: "数量", value: `${record.value.quantity} ${planUnit(record.value.unit)}` },
      { key: "position", label: "原位置", value: record.value.positionId }, { key: "evidence", label: "依据", value: "reason" in record.value ? record.value.reason : record.value.evidence, wide: true }]} /></ListSection>}
    {record.kind === "document" && <ListSection title="联运单证草稿"><RecordFacts items={[{ key: "issuer", label: "拟签发主体", value: record.value.issuerLegalName }, { key: "number", label: "拟单证编号", value: record.value.proposedNumber || "待拟定" },
      { key: "received", label: "实际接收量", value: record.value.receivedCargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") || "尚未收货" }, { key: "state", label: "效力", value: "尚未签发，电子签章未接入" }]} /></ListSection>}
  </RecordDetailStack>;
}
