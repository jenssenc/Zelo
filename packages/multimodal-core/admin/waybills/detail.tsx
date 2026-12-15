/** 分派、装卸及发到沿原对象版本和公共确认；未知结果仅核原收据，实际发生时间不从页面猜测。 */
import { useDispatchAccess } from "./shared";
import { CoreAgentReference } from "@rental-os/platform-admin/core";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { AssignWaybill, LoadWaybill, TripCapacityOptions, TripOccurrence, WaybillAction, WaybillCargoOptions, WaybillDocumentsProjection, WaybillRecordSchema, WaybillsPage } from "../../src/waybills/contracts";
import { columnRole, StatusPill, TabularText } from "../list-ui";
import { waybillKinds, transportUnit, dateField, destination, documentTypes, noteField, OccurrenceFields, options, permit, quantityField, textField, unitLabels, useWaybillOperation, useWaybillsNavigation, WaybillFacts, WaybillFeedback, WaybillRecordChoice, waybillStates } from "./shared";
import { BookingDetailPage } from "./bookings";

const detailTone = (state: string): DataTableStatusTone => {
  if (["completed", "arrived", "recorded", "confirmed", "allocated"].includes(state)) return "success";
  if (["departed", "loaded", "scheduled", "occupied"].includes(state)) return "info";
  if (["planned", "handover", "reserved", "unknown", "pending_external"].includes(state)) return "warning";
  if (["cancelled", "deleted", "rejected"].includes(state)) return "error";
  return "neutral";
};

type Values = Record<string, unknown>;
export function WaybillDetailPage() { const { params } = useWaybillsNavigation(); return params.kind === "booking" ? <BookingDetailPage key={`${params.enterpriseId}:${params.recordId}`} /> : <WaybillDetail key={`${params.enterpriseId}:${params.kind}:${params.recordId}`} />; }
function WaybillDetail() {
  const { params, can, navigate } = useWaybillsNavigation(), { enterpriseId, recordId, sourceWaybillId, sourceCapacityId, sourceBookingId } = params, kind = sourceWaybillId ? "trip" : sourceBookingId ? "waybill" : params.kind, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [action, setAction] = useState<string>(), capacityBasis = useRef<string | undefined>(undefined), operation = useWaybillOperation(recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "waybill-detail", enterpriseId, kind, recordId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/${kind}/${recordId}`, { signal }));
    if (record.kind !== kind || record.value.id !== recordId) throw new Error("原运输对象不符"); return record;
  } });
  const { allowed } = useDispatchAccess(enterpriseId);
  const record = query.data, value = record?.value, operator = value && ("operatorEnterpriseId" in value ? value.operatorEnterpriseId : value.enterpriseId) === enterpriseId;
  const documents = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "waybill-documents", enterpriseId, recordId], enabled: kind === "waybill", queryFn: async ({ signal }) =>
    WaybillDocumentsProjection.parse(await request(`/enterprises/${enterpriseId}/waybills/${recordId}/documents`, { signal })) });
  const cargo = useQuery({ queryKey: [...queryKey, "waybill-cargo-options", enterpriseId, recordId], enabled: action === "assign", meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    WaybillCargoOptions.parse(await request(`/enterprises/${enterpriseId}/waybills/${recordId}/cargo-options`, { signal })) });
  const tripId = Form.useWatch("tripId", form) as string | undefined;
  const capacities = useQuery({ queryKey: [...queryKey, "waybill-capacity-options", enterpriseId, tripId], enabled: action === "assign" && Boolean(tripId), meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    TripCapacityOptions.parse(await request(`/enterprises/${enterpriseId}/trips/${tripId}/capacity-options`, { signal })) });
  useEffect(() => {
    if (action !== "assign" || !capacities.data || capacities.data.tripId !== tripId) return;
    const key = `${tripId}:${capacities.data.revision}`; if (capacityBasis.current === key) return;
    form.setFieldValue("capacities", capacities.data.rows.flatMap(value => value.dimensions.map(dimension => ({ target: value.target, unit: dimension.unit, quantity: null })))); capacityBasis.current = key;
  }, [action, tripId, capacities.data]);
  // 只在准备结束趟次时核对原运单。局部页可以证明有未完成项，最终放行仍由服务端逐单核实。
  const finishCheck = useQuery({ queryKey: [...queryKey, "finish-trip-waybills", enterpriseId, recordId, value?.revision],
    enabled: action === "finish" && record?.kind === "trip" && record.value.state === "arrived" && !operation.receipt,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const page = WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`,
        { params: { kind: "waybill", tripId: recordId, offset: 0, limit: 100 }, signal }));
      if (page.rows.length !== Math.min(100, page.total) || page.rows.some(row => row.kind !== "waybill" || row.value.tripId !== recordId))
        throw new Error("趟次关联运单不一致，请刷新后核对");
      return { more: page.total > page.rows.length, pending: page.rows.flatMap(row => row.kind === "waybill"
        && !["completed", "cancelled", "deleted"].includes(row.value.state) ? [row.value] : []) };
    } });
  const finishBlocked = action === "finish" && (!finishCheck.data || finishCheck.isFetching || Boolean(finishCheck.error) || finishCheck.data.pending.length > 0);
  const available: Record<string, string> = {};
  if (allowed && operator && record?.kind === "waybill") {
    if (record.value.state === "draft" && can("waybills:manage")) Object.assign(available, { assign: "分派货物与趟次", cancel: "取消本运单", "delete-draft": "删除未使用草稿" });
    if (record.value.state === "planned") { if (can("waybills:execute")) available.load = "确认实际装载"; if (can("waybills:manage")) available.cancel = "取消并释放预留"; }
    if (record.value.state === "loaded" && can("waybills:execute")) available.unload = "未发货物卸回原节点";
  }
  if (allowed && operator && record?.kind === "trip") {
    if (record.value.state === "draft" && can("waybills:manage")) available.schedule = "确认资源预留";
    if (can("waybills:execute")) {
      if (["draft", "scheduled"].includes(record.value.state)) available.cancel = "取消未发趟次";
      if (record.value.state === "scheduled") available.depart = "登记实际发运";
      if (record.value.state === "departed") available.arrive = "登记实际到达";
      if (record.value.state === "arrived") available.finish = "结束趟次并释放资源";
    }
  }
  const permission = ["assign", "schedule", "delete-draft"].includes(action ?? "") || kind === "waybill" && action === "cancel" ? "waybills:manage" : "waybills:execute";
  const unavailable = !record || Boolean(query.error) || query.isFetching || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready;
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: unavailable, onSave: async () => {
    if (!record || !action || !available[action] || unavailable) throw new Error("当前对象或动作不可办理");
    const values = form.getFieldsValue(true), base = { operationId: crypto.randomUUID(), expectedRevision: record.value.revision, evidence: values.evidence };
    const path = `/enterprises/${enterpriseId}/${kind === "waybill" ? "waybills" : "trips"}/${recordId}/${action}`;
    if (action === "assign") {
      if (!cargo.data || cargo.error || cargo.isFetching || cargo.data.revision !== record.value.revision || !capacities.data || capacities.error || capacities.isFetching) throw new Error("请读取当前货物和趟次容量后分派");
      return operation.execute(path, AssignWaybill.parse({ ...base, tripId, bookingId: values.bookingId ?? null, expectedTripRevision: capacities.data.revision, capacities: values.capacities,
        allocations: (values.allocations as Array<{ positionId: string; quantity: string }>).map(allocation => { const position = cargo.data!.rows.find(value => value.positionId === allocation.positionId);
          return { ...allocation, expectedRevision: position?.revision, lineId: position?.lineId }; }) }));
    }
    if (["load", "unload", "depart", "arrive"].includes(action)) {
      const occurrence = { ...values.occurrence as object, evidence: values.evidence };
      return operation.execute(path, action === "load" ? LoadWaybill.parse({ ...base, occurrence, measurements: values.measurements }) : TripOccurrence.parse({ ...base, occurrence }));
    }
    return operation.execute(path, WaybillAction.parse(base));
  } });
  const disabled = unavailable || editor.busy;
  const back = sourceBookingId ? destination("waybills-detail", { enterpriseId, kind: "booking", recordId: sourceBookingId })
    : sourceCapacityId ? destination("waybills-detail", { enterpriseId, kind: "capacity", recordId: sourceCapacityId }) : sourceWaybillId
    ? destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: sourceWaybillId })
    : destination("waybills-view", { enterpriseId, listView: kind });
  const title = record ? waybillKinds[record.kind] + "详情" : "运输执行办理";
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: sourceBookingId ? "返回原班期申请" : sourceCapacityId ? "返回资源占用" : sourceWaybillId ? "返回原运单" : record ? "返回" + waybillKinds[record.kind] + "列表" : "返回运单与调度", slot: "navigation", to: back }];
  if (record?.kind === "capacity" && !query.error && !query.isFetching && record.value.enterpriseId === enterpriseId) {
    const reference = (kind: "waybill" | "booking" | "trip", id: string | null) => {
      if (id) actions.push({ id: "source-" + kind, kind: "navigate", label: "查看关联" + waybillKinds[kind],
        permissions: permit("waybills:read"), to: destination("waybills-capacity-source", {
          enterpriseId, sourceCapacityId: record.value.id, kind, recordId: id
        }) });
    };
    reference("waybill", record.value.waybillId);
    reference("trip", record.value.tripId);
    reference("booking", record.value.bookingId);
  }
  if (record?.kind === "waybill") {
    if (record.value.enterpriseId === enterpriseId) actions.push({ id: "order", kind: "navigate", label: "关联合同", permissions: permit("orders:read"), to: destination("orders-detail", { enterpriseId, kind: "order", recordId: record.value.orderId }) },
      { id: "plan", kind: "navigate", label: "运输计划与货物", permissions: permit("plans:read"), to: record.value.projectExecution
        ? destination("transport-waybill-project", { enterpriseId, sourceWaybillId: record.value.id, projectId: record.value.projectExecution.projectId })
        : destination("transport-waybill-order", { enterpriseId, sourceWaybillId: record.value.id, orderId: record.value.orderId }) });
    if (record.value.commissionId) actions.push({ id: "commission", kind: "navigate", label: "原分段委托", permissions: permit("plans:read"), to: destination(record.value.enterpriseId === enterpriseId ? "transport-plans-detail" : "transport-plans-received", { enterpriseId, kind: "commission", recordId: record.value.commissionId }) });
    if (operator && record.value.tripId) actions.push({ id: "trip", kind: "navigate", label: "查看原趟次", to: destination("waybills-linked-trip", { enterpriseId, sourceWaybillId: record.value.id, recordId: record.value.tripId }) });
  }
  if (allowed && operator && value?.state === "draft" && (kind === "waybill" || kind === "trip")) actions.push({ id: "edit", kind: "navigate", label: "编辑草稿", permissions: permit("waybills:manage"), to: destination("waybills-edit", { enterpriseId, kind, recordId, commissionId: record?.kind === "waybill" ? record.value.commissionId ?? "none" : "none" }) });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本继续办理", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); capacityBasis.current = undefined; editor.markClean(); } });
  else if (action && available[action]) actions.push({ id: "execute", kind: "command", label: available[action], permissions: permit(permission), disabled: finishBlocked || disabled, pending: editor.busy, emphasis: "primary",
    confirmation: `确认${available[action]}？请核对实际对象、数量、时间及原凭证。到达不代替交接，已装载占用不会因计划到期自动释放。`, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={title} status={value ? <StatusPill tone={detailTone(value.state)}>{waybillStates[value.state] ?? value.state}</StatusPill> : undefined} onBack={() => navigate(back.pageId, back.params)}
      header={<CorePage<Values> title={title} actions={actions}>{null}</CorePage>}>
      <WaybillFeedback operation={operation} error={editor.error} /><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        <div data-agent-reference-scope="">
        {!query.error && !query.isPlaceholderData && record?.kind === "waybill" && record.value.id === recordId && record.value.enterpriseId === enterpriseId &&
          <CoreAgentReference kind="record" id={record.value.id} revision={record.value.revision} skills={["freight-plan"]}
            label={"运单 · " + ("number" in record.value ? record.value.number : recordId)}
            facts={[{ label: "状态", value: waybillStates[record.value.state] ?? record.value.state }]} />}
        {record && <WaybillFacts record={record} />}</div>
      </QueryState>
      {kind === "waybill" && <ListSection title="本运单承运原始单据"><QueryState loading={documents.isPending} error={documents.error} onRetry={() => documents.refetch({ throwOnError: true })}>
        <Table rowKey="id" pagination={false} dataSource={documents.data?.rows ?? []} columns={[
          { title: "原单号", dataIndex: "number", ...columnRole.code(152), render: value => <TabularText>{value}</TabularText> },
          { title: "类型", dataIndex: "documentType", ...columnRole.compact(100), render: value => documentTypes[value as keyof typeof documentTypes] },
          { title: "真实签发方", dataIndex: "issuer", ...columnRole.text(160) },
          { title: "本单分配", key: "cargo", ...columnRole.primary(200), render: (_, value) => <TabularText>{value.allocations.flatMap(value => value.cargo).map(line => `${line.quantity} ${transportUnit(line.unit)}`).join("、")}</TabularText> }
        ]} />
      </QueryState></ListSection>}
      {!operation.receipt && Object.keys(available).length > 0 && <ListSection title="本次办理"><Select aria-label="运输动作" placeholder="请选择运输办理动作" disabled={disabled || editor.dirty} value={action} options={options(available)} onChange={next => {
        setAction(next); form.resetFields(); capacityBasis.current = undefined;
        form.setFieldsValue(next === "load" && record?.kind === "waybill" ? { measurements: record.value.cargo.map(line => ({ lineId: line.lineId,
          measurement: { gross: null, tare: null, net: null, weightUnit: "tonne", volumeM3: null, source: "", externalReference: "", evidence: "" } })) } : next === "assign" ? { allocations: [], capacities: [] } : {}); editor.markClean();
      }} />
        {action === "finish" && <QueryState loading={finishCheck.isPending} error={finishCheck.error} onRetry={() => finishCheck.refetch({ throwOnError: true })}>
          {!finishCheck.error && finishCheck.data && (finishCheck.data.pending.length
            ? <Alert type="warning" title="本趟还有未结束运单" description={finishCheck.data.pending.slice(0, 5)
              .map(bill => bill.number + " · " + waybillStates[bill.state]).join("、") + "。请先完成卸货交接或核对取消结果。"} />
            : <Alert type="info" title={finishCheck.data.more ? "仅核对前 100 份运单，提交时将核对全部运单" : "结束趟次将释放本趟占用的资源"} />)}
        </QueryState>}
        {action && <>{noteField(["evidence"], "办理依据", disabled || finishBlocked)}
          {["load", "unload", "depart", "arrive"].includes(action) && <><OccurrenceFields disabled={disabled} />{dateField(["occurrence", "occurredAt"], "实际发生时间", disabled)}</>}
          {action === "assign" && <><Form.Item name="tripId" label="已预留资源的趟次" rules={[{ required: true }]}><WaybillRecordChoice enterpriseId={enterpriseId} kind="trip" state="scheduled" mode={record?.kind === "waybill" ? record.value.mode : undefined} disabled={disabled} /></Form.Item>
            <Form.Item name="bookingId" label="复用本客户已确认班期预订（可选）" extra="选择后沿用已确认份额，不再重复占用班期；客户、班次和数量由原服务核对。"><WaybillRecordChoice enterpriseId={enterpriseId} kind="booking" state="confirmed" mode={record?.kind === "waybill" ? record.value.mode : undefined} disabled={disabled} /></Form.Item>
            <QueryState loading={cargo.isPending} error={cargo.error} onRetry={() => cargo.refetch({ throwOnError: true })}>{null}</QueryState>
            <Form.List name="allocations">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`实际货物领用 ${field.name + 1}`}>
              <Form.Item name={[field.name, "positionId"]} label="起点实存" rules={[{ required: true }]}><Select disabled={disabled || !cargo.data || Boolean(cargo.error)} options={cargo.data?.rows.map(value => ({ value: value.positionId, label: `${value.title} · 批次 ${value.batchId} · 可用 ${value.available} ${value.unit}` }))} /></Form.Item>
              {quantityField([field.name, "quantity"], "本次领用量", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除此领用</Button>
            </FormSection>)}<Button disabled={disabled || !cargo.data || fields.length >= 100} onClick={() => add({ positionId: undefined, quantity: null })}>添加领用位置</Button></>}</Form.List>
            {tripId && <QueryState loading={capacities.isPending} error={capacities.error} onRetry={() => capacities.refetch({ throwOnError: true })}>{null}</QueryState>}
            <Form.List name="capacities">{fields => <>{fields.map(field => { const item = form.getFieldValue(["capacities", field.name]), target = capacities.data?.rows.find(value => value.target.id === item?.target?.id), dimension = target?.dimensions.find(value => value.unit === item.unit);
              return <FormSection key={field.key} title={`${target?.title ?? "原资源"} · ${unitLabels[item?.unit as keyof typeof unitLabels] ?? "容量"}`}>
                {dimension && <p>原确认 {dimension.confirmed ?? "未知"}，已有占用 {dimension.occupied}</p>}{quantityField([field.name, "quantity"], "本运单占用量", disabled)}
              </FormSection>; })}</>}</Form.List></>}
          {action === "load" && <Form.List name="measurements">{fields => <>{fields.map(field => <FormSection key={field.key} title={`真实装载计量 ${field.name + 1}`}>
            <Form.Item name={[field.name, "measurement", "weightUnit"]} label="重量单位" rules={[{ required: true }]}><Select disabled={disabled} options={options({ kg: "千克", tonne: "吨" })} /></Form.Item>
            {quantityField([field.name, "measurement", "gross"], "毛重", disabled)}{quantityField([field.name, "measurement", "tare"], "皮重", disabled)}{quantityField([field.name, "measurement", "net"], "净重", disabled)}{quantityField([field.name, "measurement", "volumeM3"], "实测体积（立方米）", disabled)}
            {dateField([field.name, "measurement", "measuredAt"], "实际计量时间", disabled)}{textField([field.name, "measurement", "source"], "计量来源", 160, disabled)}{textField([field.name, "measurement", "externalReference"], "原计量凭证号", 160, disabled)}{noteField([field.name, "measurement", "evidence"], "计量依据", disabled)}
          </FormSection>)}</>}</Form.List>}
        </>}
      </ListSection>}
    </RecordDetailLayout>
  </Form>;
}
