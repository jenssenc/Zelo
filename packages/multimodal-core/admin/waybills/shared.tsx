/** 运单页面只消费公共请求、缓存、表单和原操作恢复；选项来自当前受权对象，不自建调度授权。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, Input, ListSection, QueryState, Select, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { WaybillReceiptLookup, WaybillReceiptSchema, WaybillsPage, type WaybillRecord, type WaybillRecordKind } from "../../src/waybills/contracts";
import { columnRole, InlineControls, shortAt, StatusPill, TabularText } from "../list-ui";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, modeLabels, unitLabels } from "../transport-resources/shared";
export { at, destination, modeLabels, options, permit, unitLabels, useTransportNavigation as useWaybillsNavigation } from "../transport-resources/shared";
export { dateField, noteField, quantityField, numericField, textField, ReferenceSelect } from "../transport-resources/fields";
import { useCorePageHost, useCoreSession } from "@rental-os/platform-admin/core";
import { WorkplaceScope } from "../../src/enterprise-workspace/contracts";

// 有运单读取权可以追溯，调度动作还要核对当前企业的实际岗位。
export function useDispatchAccess(enterpriseId: string) {
  const host = useCorePageHost(), session = useCoreSession(), { request, queryKey } = useCoreRequest();
  const enabled = !!session.data && host.canAccess("multimodal", [{ resource: "enterprise", action: "read" }]);
  const scope = useQuery({ queryKey: [...queryKey, "dispatch-workplace"], enabled, gcTime: 0,
    refetchOnMount: "always", refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = WorkplaceScope.parse(await request("/enterprise-workspaces", { signal }));
      if (!session.isCurrent("multimodal") || value.tenantId !== session.data?.tenantId || value.userId !== session.data?.subjectId)
        throw new Error("当前企业岗位已变化，请重新进入");
      return value;
    } });
  const current = enabled && scope.isSuccess && scope.isFetchedAfterMount && !scope.isPlaceholderData ? scope.data : undefined;
  const member = current && !current.platform && current.rows.find(row => row.enterpriseId === enterpriseId);
  return { pending: enabled && scope.isPending, error: scope.error, retry: () => scope.refetch({ throwOnError: true }),
    allowed: !!member && ["administrator", "dispatch", "operations"].includes(member.role) };
}

export function assignedResource(value: import("../../src/waybills/contracts").WaybillAssignment) {
  switch (value.mode) {
    case "water": return { label: "航次", text: value.voyage, id: value.vessel.id, version: value.vessel.version, resource: "船舶" };
    case "air": return { label: "航班", text: value.airline + " " + value.flight, id: value.quota.id, version: value.quota.version, resource: "舱位" };
    case "rail": return { label: "铁路配车", text: value.wagons.length + " 辆", id: value.schedule.id, version: value.schedule.version, resource: "班列" };
    case "road": return { label: "随车驾驶员", text: value.drivers.length + " 人", id: value.vehicle.id, version: value.vehicle.version, resource: "车辆" };
  }
}

export const transportUnit = (unit: string) => unit === "container" ? "箱" : unitLabels[unit as keyof typeof unitLabels] ?? unit;
export const waybillKinds: Record<WaybillRecordKind, string> = { waybill: "运单", trip: "趟次", capacity: "资源占用", document: "承运原单", booking: "班期申请" };
export const waybillStates: Record<string, string> = { draft: "待安排", planned: "待装载", loaded: "已装载待发", departed: "已发运", arrived: "到达待交接", handover: "交接中", completed: "已结束",
  cancelled: "已取消", deleted: "已删除草稿", scheduled: "已安排资源", recorded: "已登记", reserved: "有效预留", occupied: "实际占用", released: "已释放",
  submitted: "待受理", offered: "待客户确认", accepted: "客户已接受", pending_external: "外部处理中", unknown: "外部结果未知", confirmed: "已确认份额", rejected: "已拒绝", cancel_requested: "待核原取消", allocated: "已转运单" };
export const documentTypes = { road_original: "公路原单", rail_original: "铁路原单", water_original: "水运原单", air_master: "航空主单", air_house: "航空分单", related: "其他关联凭据" };
export function useWaybillOperation(recordId?: string, enterpriseId?: string) {
  return useMultimodalOriginalOperation({ module: "waybills", receipt: WaybillReceiptSchema.parse, lookup: WaybillReceiptLookup.parse,
    identity: receipt => ({ id: receipt.records.find(value => value.id === recordId)?.id ?? receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, recordId, enterpriseId);
}
export function WaybillFeedback({ operation, error }: { operation: ReturnType<typeof useWaybillOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="办理已记录" description={`原操作 ${operation.receipt.operationId} 已保存，请读取当前版本。`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核对" description={`保留操作号 ${operation.operationId}，核清前不能重新提交。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次办理未保存" description={transportOperationFailure(operation.failure || error)} />}</>;
}
export function WaybillRecordChoice({ enterpriseId, kind, state, mode, value, onChange, disabled, selectable }: { enterpriseId: string; kind: WaybillRecordKind; state?: string; mode?: string;
  value?: string | null; onChange?: (value: string | null) => void; disabled?: boolean; selectable?: (record: WaybillRecord) => boolean }) {
  const { request, queryKey } = useCoreRequest(), [search, setSearch] = useState(""), [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: [...queryKey, "waybill-choice", enterpriseId, kind, state, mode, search, offset], queryFn: async ({ signal }) =>
    WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind, state, mode, search, offset, limit: 20 } })) });
  const choices = (query.error ? [] : query.data?.rows ?? []).filter(record => !selectable || selectable(record))
    .map(record => ({ value: record.value.id, label: `${"number" in record.value ? record.value.number : record.kind === "booking" ? `${record.value.railwayRequest?.number ?? record.value.requestedSchedule?.code ?? "原申请"} · ${record.value.contactName}` : waybillKinds[kind]} · ${waybillStates[record.value.state]}` }));
  if (value && !choices.some(option => option.value === value)) choices.push({ value, label: "已保存关联" });
  return <><InlineControls><Input aria-label={`搜索${waybillKinds[kind]}`} value={search} disabled={disabled} placeholder="按编号搜索" onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <Select value={value ?? undefined} allowClear options={choices} disabled={disabled || Boolean(query.error)} onChange={next => onChange?.(next ?? null)} />
    <Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button><Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button></InlineControls>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
export function OccurrenceFields({ disabled }: { disabled: boolean }) {
  return <ListSection title="真实发生记录"><Form.Item name={["occurrence", "source"]} label="记录来源" rules={[{ required: true }]}>
    <Select disabled={disabled} options={[{ value: "direct_record", label: "现场直接登记" }, { value: "external_evidence", label: "按外部原凭证补录" }]} /></Form.Item>
    <Form.Item name={["occurrence", "originalReference"]} label="原事件或凭证编号" rules={[{ required: true }, { max: 160 }]}><Input disabled={disabled} /></Form.Item>
  </ListSection>;
}
export function WaybillFacts({ record }: { record: WaybillRecord }) {
  const value = record.value;
  const resource = record.kind === "trip" ? assignedResource(record.value.assignment) : undefined;
  return <RecordDetailStack><ListSection title="基本信息"><RecordFacts items={[{ key: "number", label: "编号", value: "number" in value ? value.number : value.id },
    { key: "revision", label: "当前修订", value: value.revision }, { key: "time", label: "更新时间", value: at(value.updatedAt) }, { key: "created", label: "创建时间", value: at(value.createdAt) }]} /></ListSection>
    {record.kind === "waybill" && <><ListSection title="承运范围"><RecordFacts items={[{ key: "order", label: "原主订单", value: record.value.orderNumber }, { key: "mode", label: "运输方式", value: modeLabels[record.value.mode] },
      { key: "direction", label: "履约方向", value: record.value.reverseExecution ? "原同批货物逆向运输" : "正向运输" },
      { key: "execution", label: "执行企业编号", value: record.value.operatorEnterpriseId },
      { key: "segment", label: "运输段编号", value: record.value.segmentId },
      { key: "trip", label: "关联趟次", value: record.value.tripId ?? "未分派" },
      { key: "loaded", label: "实际装载", value: at(record.value.loadedAt) },
      { key: "from", label: "装货", value: `${record.value.sender.region} ${record.value.sender.address} · ${record.value.sender.contactName} ${record.value.sender.contactPhone}`, wide: true },
      { key: "to", label: "卸货", value: `${record.value.receiver.region} ${record.value.receiver.address} · ${record.value.receiver.contactName} ${record.value.receiver.contactPhone}`, wide: true },
      { key: "departure", label: "实际发运", value: at(record.value.departedAt) }, { key: "arrival", label: "实际到达", value: at(record.value.arrivedAt) }]} /></ListSection>
      <ListSection title="本单货物"><Table rowKey="lineId" pagination={false} dataSource={record.value.cargo} columns={[
        { title: "货物", dataIndex: "title", ...columnRole.primary(180) },
        { title: "数量", key: "quantity", ...columnRole.code(116), render: (_, line) => <TabularText>{`${line.quantity} ${transportUnit(line.unit)}`}</TabularText> },
        { title: "重量（吨）", dataIndex: "weightTonnes", ...columnRole.compact(96), render: value => <TabularText>{value ?? "待核"}</TabularText> },
        { title: "体积（立方米）", dataIndex: "volumeM3", ...columnRole.compact(112), render: value => <TabularText>{value ?? "待核"}</TabularText> },
        { title: "包装", dataIndex: "packaging", ...columnRole.text(140) }
      ]} /></ListSection>
      <ListSection title="发到与装卸记录"><Table rowKey={value => `${value.action}:${value.recordedAt}`} pagination={false} dataSource={record.value.occurrences} columns={[
        { title: "动作", dataIndex: "action", ...columnRole.status(88), render: value => <StatusPill tone={value === "arrive" ? "success" : value === "unload" ? "warning" : "info"}>{({ load: "装载", unload: "卸回", depart: "发运", arrive: "到达" }[value as string] ?? value)}</StatusPill> },
        { title: "实际发生", dataIndex: "occurredAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "记录时间", dataIndex: "recordedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "原凭证", dataIndex: "originalReference", ...columnRole.code(148), render: value => <TabularText>{value}</TabularText> },
        { title: "依据", dataIndex: "evidence", ...columnRole.primary(200) }
      ]} /></ListSection></>}
    {record.kind === "trip" && resource && <ListSection title="趟次安排"><RecordFacts items={[
      { key: "assignment", label: resource.label, value: resource.text },
      { key: "target", label: resource.resource + "编号", value: resource.id + " · v" + resource.version },
      { key: "from", label: "起点编号", value: record.value.from.id },
      { key: "to", label: "终点编号", value: record.value.to.id },
      { key: "observed", label: "来源时间", value: at(record.value.observedAt) },
      { key: "mode", label: "方式", value: modeLabels[record.value.assignment.mode] }, { key: "load", label: "计划开始装载", value: at(record.value.loadFrom) },
      { key: "departure", label: "计划发运", value: at(record.value.departureAt) }, { key: "arrival", label: "计划到达", value: at(record.value.arrivalAt) }, { key: "release", label: "计划资源结束", value: at(record.value.releaseUntil) },
      { key: "actualDeparture", label: "实际发运", value: at(record.value.actualDepartureAt) }, { key: "actualArrival", label: "实际到达", value: at(record.value.actualArrivalAt) }, { key: "evidence", label: "来源凭证", value: record.value.sourceEvidence, wide: true }]} /></ListSection>}
    {record.kind === "capacity" && <ListSection title="占用与释放"><RecordFacts items={[
      { key: "resource", label: "资源编号", value: record.value.target.id },
      { key: "version", label: "资源版本", value: "v" + record.value.target.version },
      { key: "quantity", label: "占用量", value: `${record.value.quantity} ${record.value.unit === "exclusive" ? "实体独占" : unitLabels[record.value.unit]}` },
      { key: "from", label: "计划开始", value: at(record.value.from) }, { key: "until", label: "计划结束", value: at(record.value.until) }, { key: "released", label: "实际释放", value: record.value.releasedAt ? at(record.value.releasedAt) : record.value.state === "released" ? "时间待核实" : "未释放" },
      ...(record.value.tripId ? [{ key: "trip", label: "关联趟次", value: record.value.tripId }] : []),
      ...(record.value.waybillId ? [{ key: "waybill", label: "关联运单", value: record.value.waybillId }] : []),
      ...(record.value.bookingId ? [{ key: "booking", label: "班期申请", value: record.value.bookingId }] : []),
      { key: "evidence", label: "依据", value: record.value.evidence, wide: true }]} /></ListSection>}
    {record.kind === "document" && <ListSection title="原始承运单证"><RecordFacts items={[{ key: "issuer", label: "真实签发方", value: record.value.issuer }, { key: "type", label: "单据类型", value: documentTypes[record.value.documentType] },
      { key: "issued", label: "实际签发", value: at(record.value.issuedAt) }, { key: "allocation", label: "原货物分配", value: record.value.allocations.map(value => `${value.waybillId}：${value.cargo.map(line => `${line.quantity} ${transportUnit(line.unit)}`).join("、")}`).join("；"), wide: true },
      { key: "evidence", label: "签发依据", value: record.value.evidence, wide: true }]} /></ListSection>}
  </RecordDetailStack>;
}
