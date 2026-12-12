/** 企业预订处理复用模块详情、公共表单与原操作恢复；提议、客户接受和外部确认分别展示。 */
import { useDispatchAccess } from "./shared";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordFacts, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { bookingGaps, BookingAction, OfferBooking, RecordBookingExternal } from "../../src/waybills/booking-contracts";
import { WaybillRecordSchema } from "../../src/waybills/contracts";
import { columnRole, shortAt, StatusPill, TabularText } from "../list-ui";
import { at, dateField, destination, noteField, options, permit, quantityField, ReferenceSelect, textField, unitLabels, useWaybillOperation, useWaybillsNavigation, WaybillFeedback, waybillStates } from "./shared";
import { RailwayRequestDetailPage } from "./railway-requests";

const bookingTone = (state: string): DataTableStatusTone => {
  if (["confirmed", "accepted", "allocated"].includes(state)) return "success";
  if (["submitted", "offered", "pending_external", "unknown", "cancel_requested", "pending", "cancel_rejected"].includes(state)) return "warning";
  if (["rejected", "cancelled"].includes(state)) return "error";
  return "neutral";
};

type Values = Record<string, unknown>;
export function BookingDetailPage() {
  const { params, can, navigate } = useWaybillsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const [action, setAction] = useState<string>(), [form] = Form.useForm<Values>(), operation = useWaybillOperation(recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "booking-detail", enterpriseId, recordId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/booking/${recordId}`, { signal }));
    if (record.kind !== "booking" || record.value.id !== recordId || record.value.enterpriseId !== enterpriseId) throw new Error("原预订范围不符"); return record.value;
  } });
  const { allowed } = useDispatchAccess(enterpriseId);
  const back = params.sourceCapacityId ? destination("waybills-detail", { enterpriseId, kind: "capacity", recordId: params.sourceCapacityId })
    : destination("waybills-view", { enterpriseId, listView: "booking" });
  const value = query.data, available: Record<string, string> = {};
  if (allowed && value && !value.railwayRequest && can("waybills:manage")) {
    if (["submitted", "offered"].includes(value.state)) Object.assign(available, { offer: "提出可供份额", reject: "拒绝申请" });
    if (["accepted", "pending_external", "unknown", "confirmed", "cancel_requested"].includes(value.state)) available.external = "核对外部原申请";
    if (!["cancelled", "rejected", "allocated", "cancel_requested"].includes(value.state)) available.cancel = "请求取消预订";
  }
  const unavailable = !value || query.isFetching || Boolean(query.error) || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready;
  const editor = useCoreForm({ form, permissions: permit("waybills:manage"), disabled: unavailable, onSave: async () => {
    if (!value || !action || !available[action] || unavailable) throw new Error("请读取当前预订后选择有效动作");
    const fields = form.getFieldsValue(true), base = { operationId: crypto.randomUUID(), expectedRevision: value.revision, evidence: fields.evidence };
    const body = action === "offer" ? OfferBooking.parse({ ...base, schedule: fields.schedule, capacities: fields.capacities, terms: fields.terms, validUntil: fields.validUntil })
      : action === "external" ? RecordBookingExternal.parse({ ...base, status: fields.status, provider: fields.provider, reference: fields.reference, occurredAt: fields.occurredAt }) : BookingAction.parse(base);
    return operation.execute(`/enterprises/${enterpriseId}/bookings/${recordId}/${action}`, body);
  } });
  const disabled = unavailable || editor.busy;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: params.sourceCapacityId ? "返回资源占用" : "返回班期申请", slot: "navigation", to: back }];
  if (value?.state === "allocated" && value.linkedWaybillId && !query.error && !query.isFetching) {
    actions.push({ id: "waybill", kind: "navigate", label: "查看关联运单", permissions: permit("waybills:read"),
      disabled: editor.busy || editor.dirty || operation.unknown,
      to: destination("waybills-booking-waybill", { enterpriseId, sourceBookingId: recordId, recordId: value.linkedWaybillId }) });
  }
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); editor.markClean(); } });
  else if (action && available[action]) actions.push({ id: "execute", kind: "command", label: available[action], permissions: permit("waybills:manage"), disabled, pending: editor.busy, emphasis: "primary",
    confirmation: "确认按本次班次、数量与原凭证办理？企业提议须由原客户接受；外部未知或取消待核期间继续保留份额。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  const gaps = value ? bookingGaps(value) : [];
  if (value?.railwayRequest) return <RailwayRequestDetailPage bookingId={recordId} />;
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={allowed ? "班期预订办理" : "班期申请详情"} status={value ? <StatusPill tone={bookingTone(value.state)}>{waybillStates[value.state] ?? value.state}</StatusPill> : undefined} onBack={() => navigate(back.pageId, back.params)}
      header={<CorePage<Values> title={allowed ? "班期预订办理" : "班期申请详情"} actions={actions}>{null}</CorePage>}>
      <WaybillFeedback operation={operation} error={editor.error} /><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        <ListSection title="班期申请"><RecordFacts items={[
          { key: "id", label: "申请编号", value: value.id },
          { key: "created", label: "申请时间", value: at(value.createdAt) },
          { key: "revision", label: "申请版本", value: "v" + value.revision },
          { key: "schedule", label: "原班次", value: value.requestedSchedule ? `${value.requestedSchedule.title} · ${value.requestedSchedule.code}` : "尚无原班期" }, { key: "time", label: "原发到时间", value: value.requestedSchedule ? `${at(value.requestedSchedule.departureAt)} → ${at(value.requestedSchedule.arrivalAt)}` : "待核原安排" },
          { key: "cutoff", label: "原班期截止", value: value.requestedSchedule?.cutoffAt ? at(value.requestedSchedule.cutoffAt) : "待核实" },
          { key: "quantities", label: "原申请量", value: value.requested.map(line => `${line.quantity} ${unitLabels[line.unit]}`).join("、") }, { key: "contact", label: "联系人", value: allowed ? `${value.contactName} · ${value.contactPhone}` : value.contactName },
          { key: "cargo", label: "货物", value: value.cargoDescription, wide: true }, { key: "requirements", label: "客户要求", value: value.customerRequirements, wide: true }]} /></ListSection>
        {value.contractSource && <ListSection title="客户关联的干线合同"><RecordFacts items={[
          { key: "order", label: "合同", value: value.contractSource.orderNumber }, { key: "project", label: "联运项目", value: value.contractSource.projectNumber },
          { key: "scope", label: "服务范围", value: value.contractSource.scopeTitle }, { key: "period", label: "约定时段", value: `${at(value.contractSource.fromAt)} → ${at(value.contractSource.untilAt)}` }
        ]} /></ListSection>}
        {value.offer && <ListSection title="企业提议与客户决定"><RecordFacts items={[{ key: "offer", label: "提议版本", value: value.offer.version }, { key: "schedule", label: "提议班次", value: `${value.offer.schedule.title} · ${value.offer.schedule.code}` },
          { key: "time", label: "提议发到时间", value: `${at(value.offer.schedule.departureAt)} → ${at(value.offer.schedule.arrivalAt)}` }, { key: "valid", label: "提议有效至", value: at(value.offer.validUntil) },
          { key: "capacity", label: "可供份额", value: value.offer.capacities.map(line => `${line.quantity} ${unitLabels[line.unit]}`).join("、") }, { key: "gap", label: "申请余量缺口", value: gaps.length ? gaps.map(line => `${line.quantity} ${unitLabels[line.unit]}`).join("、") : "本次提议覆盖原申请维度" },
          { key: "terms", label: "提议条件", value: value.offer.terms, wide: true }, { key: "decision", label: "客户决定", value: value.customerDecision ? `${value.customerDecision.decision === "accept" ? "接受" : "拒绝"} · ${at(value.customerDecision.decidedAt)} · ${value.customerDecision.evidence}` : "尚未确认", wide: true }]} /></ListSection>}
        <ListSection title="承运回执"><RecordFacts items={[
          { key: "accepted", label: "客户接受版本", value: value.acceptedOfferVersion ? "v" + value.acceptedOfferVersion : "暂无已接受版本" },
          { key: "observations", label: "回执来源", value: value.observations.length ? "人工登记凭证" : "尚无回执" },
          { key: "waybill", label: "关联运单编号", value: value.linkedWaybillId ?? (value.state === "allocated" ? "待核实" : "尚未转运单") },
          ...(value.cancellationEvidence ? [{ key: "cancellation", label: "取消依据", value: value.cancellationEvidence, wide: true }] : []),
        ]} />
        {value.observations.length > 0 && <Table rowKey="sequence" pagination={false} dataSource={value.observations.map((item, sequence) => ({ ...item, sequence }))}
          columns={[
            { title: "来源", dataIndex: "provider", ...columnRole.text(140) },
            { title: "原申请号", dataIndex: "reference", ...columnRole.code(148), render: value => <TabularText>{value}</TabularText> },
            { title: "状态", dataIndex: "status", ...columnRole.status(112), render: status => <StatusPill tone={bookingTone(status as string)}>{({ pending: "处理中", unknown: "未知", confirmed: "已确认", rejected: "已拒绝", cancelled: "已取消", cancel_rejected: "取消未获准（原占用维持）" }[status as string] ?? status)}</StatusPill> },
            { title: "发生时间", dataIndex: "occurredAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
            { title: "登记时间", dataIndex: "recordedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
            { title: "依据", dataIndex: "evidence", ...columnRole.primary(200) }
          ]} />}</ListSection>
        {value.cancellationEvidence && <ListSection title="原取消申请"><p>{value.cancellationEvidence}</p></ListSection>}
      </>}</QueryState>
      {!operation.receipt && Object.keys(available).length > 0 && <ListSection title="本次办理"><Select aria-label="预订动作" placeholder="请选择预订办理动作" disabled={disabled || editor.dirty} value={action} options={options(available)} onChange={next => {
        setAction(next); form.resetFields(); if (next === "offer" && value) form.setFieldsValue({ schedule: value.offer?.schedule.reference ?? value.requestedSchedule?.reference, capacities: value.offer?.capacities ?? value.requested });
        if (next === "external" && value?.observations[0]) form.setFieldsValue({ provider: value.observations[0].provider, reference: value.observations[0].reference }); editor.markClean();
      }} />{action && <>{noteField(["evidence"], "本次真实依据", disabled)}
        {action === "offer" && <><Form.Item name="schedule" label="提议的公开班期" rules={[{ required: true }]}><ReferenceSelect kind="schedule" enterpriseId={enterpriseId} label="公开班期" disabled={disabled} /></Form.Item>
          <Form.List name="capacities">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`确认份额 ${field.name + 1}`}><Form.Item name={[field.name, "unit"]} label="容量单位" rules={[{ required: true }]}><Select disabled={disabled} options={options(unitLabels)} /></Form.Item>
            {quantityField([field.name, "quantity"], "可供数量", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除此维度</Button></FormSection>)}<Button disabled={disabled || fields.length >= 7} onClick={() => add({ unit: undefined, quantity: null })}>添加班期容量维度</Button></>}</Form.List>
          {dateField(["validUntil"], "提议有效至", disabled)}{noteField(["terms"], "需客户明确接受的条件", disabled)}</>}
        {action === "external" && <><Form.Item name="status" label="原外部结果" rules={[{ required: true }]}><Select disabled={disabled} options={options(
          value?.state === "cancel_requested"
            ? { cancelled: "真实取消", cancel_rejected: "取消未获准（维持原预订与占用）", pending: "处理中", unknown: "结果未知", confirmed: "真实确认",
              ...(value.observations.some(row => row.status === "confirmed") ? {} : { rejected: "真实拒绝" }) }
            : { pending: "处理中", unknown: "结果未知", confirmed: "真实确认", rejected: "真实拒绝" }
        )} /></Form.Item>
          {textField(["provider"], "外部来源", 160, disabled || Boolean(value?.observations.length))}{textField(["reference"], "原申请号", 160, disabled || Boolean(value?.observations.length))}{dateField(["occurredAt"], "原结果发生时间", disabled)}</>}
      </>}</ListSection>}
    </RecordDetailLayout>
  </Form>;
}
