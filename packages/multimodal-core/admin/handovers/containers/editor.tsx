/** 原箱来源和轨迹登记表单；保留输入、公共未保存保护及原操作核对，不猜测实际时间或外部确认。 */
import { useEffect, useRef, useState } from "react";
import { useEnterpriseWorkAccess } from "../../directory-shared";
import { Alert as RevisionAlert } from "@rental-os/platform-admin/core";
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { ContainerRecordSchema, RecordTrackingPoint, SaveContainer } from "../../../src/handovers/containers/contracts";
import { WaybillRecordSchema } from "../../../src/waybills/contracts";
import { WaybillRecordChoice } from "../../waybills/shared";
import { at, ContainerChoice, ContainerFeedback, dateField, destination, noteField, numericField, options, permit, quantityField, ReferenceSelect, textField, useContainerNavigation, useContainerOperation } from "./shared";

type Values = Record<string, unknown>;
function BoxFields({ disabled }: { disabled: boolean }) {
  return <><FormSection title="唯一箱身份与使用依据">
    {textField(["registry"], "登记体系", 40, disabled)}{textField(["identifier"], "箱号", 40, disabled)}{textField(["containerType"], "箱型", 160, disabled)}{textField(["ownerLegalName"], "箱主名称", 160, disabled)}
    <Form.Item name="controlBasis" label="管理依据" rules={[{ required: true }]}><Select disabled={disabled} options={options({ owned: "自有", contracted: "已签约可用" })} /></Form.Item>
    {noteField(["controlEvidence"], "使用权凭据", disabled)}{dateField(["availableFrom"], "可用开始", disabled)}{dateField(["availableUntil"], "可用结束", disabled)}
  </FormSection><FormSection title="真实箱型容量">
    {quantityField(["maximumWeightTonnes"], "最大装载净重（吨）", disabled)}{quantityField(["maximumVolumeM3"], "最大装载体积（立方米）", disabled)}{quantityField(["teu"], "标准箱位（TEU）", disabled)}
  </FormSection><FormSection title="来源与确认">
    <Form.Item name={["source", "origin"]} label="来源性质" rules={[{ required: true }]}><Select disabled={disabled} options={options({ self_owned: "自有", contracted: "签约", enterprise_report: "企业申报", external_source: "外部资料" })} /></Form.Item>
    <Form.Item name={["source", "method"]} label="采集方式" rules={[{ required: true }]}><Select disabled={disabled} options={options({ manual: "手工登记", document_import: "原文档导入" })} /></Form.Item>
    {textField(["source", "provider"], "提供方", 160, disabled)}{dateField(["source", "observedAt"], "来源时间", disabled)}{textField(["source", "externalReference"], "外部原始编号（可选）", 160, disabled, false)}
    {noteField(["source", "evidence"], "来源凭据", disabled)}<Form.Item name={["source", "confirmation"]} label="确认状态" rules={[{ required: true }]}><Select disabled={disabled} options={options({ unconfirmed: "待确认", confirmed: "已有真实确认", unknown: "确认结果未知" })} /></Form.Item>
    {dateField(["source", "confirmedAt"], "实际确认时间（已确认时必填）", disabled, false)}
  </FormSection></>;
}
function TrackingFields({ enterpriseId, disabled }: { enterpriseId: string; disabled: boolean }) {
  const form = Form.useFormInstance(), kind = Form.useWatch("targetKind", form) ?? "container", pointKind = Form.useWatch("kind", form) ?? "position";
  return <><FormSection title="真实承载对象">
    <Form.Item name="targetKind" label="定位对象" rules={[{ required: true }]}><Select disabled={disabled} options={options({ container: "原箱", resource: "运输实体资源", trip: "运输趟次" })} onChange={() => { form.setFieldValue("selectedTarget", null); form.setFieldValue("tripId", null); }} /></Form.Item>
    {kind === "container" && <Form.Item name="selectedTarget" label="原箱" rules={[{ required: true }]}><ContainerChoice enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>}
    {kind === "resource" && <Form.Item name="selectedTarget" label="原资源发布版本" rules={[{ required: true }]}><ReferenceSelect kind="resource" enterpriseId={enterpriseId} label="定位资源" disabled={disabled} /></Form.Item>}
    {kind === "trip" && <Form.Item name="tripId" label="原趟次" rules={[{ required: true }]}><WaybillRecordChoice enterpriseId={enterpriseId} kind="trip" disabled={disabled} /></Form.Item>}
  </FormSection><FormSection title="来源事件" description="请按凭证填写来源时间和确认状态。">
    <Form.Item name="sourceMethod" label="采集方式" rules={[{ required: true }]}><Select disabled={disabled} options={options({ manual: "手工登记", document_import: "文档资料" })} /></Form.Item>
    {textField(["provider"], "原提供方", 160, disabled)}{textField(["originalEventId"], "原事件编号", 160, disabled)}{dateField(["occurredAt"], "实际采集时间", disabled)}
    <Form.Item name="kind" label="记录类型" rules={[{ required: true }]}><Select disabled={disabled} options={options({ position: "坐标点", station_event: "站点事件", manual: "人工情况记录" })} /></Form.Item>
    {pointKind === "position" && <>{numericField(["coordinates", "latitude"], "原纬度（-90～90）", disabled, false)}{numericField(["coordinates", "longitude"], "原经度（-180～180）", disabled, false)}
      <Form.Item name={["coordinates", "system"]} label="原坐标系" rules={[{ required: true }]}><Select disabled={disabled} options={options({ WGS84: "WGS84", GCJ02: "GCJ02", BD09: "BD09" })} /></Form.Item></>}
    {pointKind === "station_event" && <Form.Item name="node" label="原公共节点版本" rules={[{ required: true }]}><ReferenceSelect kind="node" label="公共节点" disabled={disabled} /></Form.Item>}
    <Form.Item name="quality" label="数据质量" rules={[{ required: true }]}><Select disabled={disabled} options={options({ reported: "来源报告", verified: "已核实", suspect: "待核疑点", invalid: "原数据无效" })} /></Form.Item>
    {noteField(["qualityEvidence"], "数据质量依据", disabled)}{noteField(["evidence"], "原记录凭据", disabled)}
  </FormSection></>;
}
export function ContainerEditorPage() { const { params } = useContainerNavigation(); return <Editor key={`${params.enterpriseId}:${params.mode}:${params.recordId}`} />; }
function Editor() {
  const { params, can } = useContainerNavigation(), { enterpriseId, recordId, mode } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), initialized = useRef(false),
    editing = mode === "container" && recordId !== "new", operation = useContainerOperation(editing ? recordId : undefined, enterpriseId);
  const work = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const writable = work.allowed && can("handovers:manage") && (mode !== "container" || work.active);
  const [openedRevision, setOpenedRevision] = useState<number>();
  const original = useQuery({ queryKey: [...queryKey, "container-edit", enterpriseId, recordId], enabled: editing, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const row = ContainerRecordSchema.parse(await request(`/enterprises/${enterpriseId}/containers/records/container/${recordId}`, { signal }));
    if (row.kind !== "container" || row.value.id !== recordId || row.value.enterpriseId !== enterpriseId || row.value.state === "retired") throw new Error("当前箱档不属于本企业或已退役");
    return row;
  } });
  const tripId = Form.useWatch("tripId", form) as string | undefined, trip = useQuery({ queryKey: [...queryKey, "container-tracking-trip", enterpriseId, tripId], enabled: Boolean(tripId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/trip/${tripId}`, { signal })) });
  const changed = editing && openedRevision !== undefined && original.data && openedRevision !== original.data.value.revision;
  const unavailable = editing && (!original.data || Boolean(original.error) || original.isFetching || original.isPlaceholderData);
  const blocked = !writable || unavailable || editing && (openedRevision === undefined || !!changed) || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: blocked, onSave: async () => {
    if (blocked) throw new Error("当前岗位或资料版本已变化，请重新核对");
    const values = form.getFieldsValue(true), operationId = crypto.randomUUID();
    if (mode === "container") {
      const source = values.source as Record<string, unknown>;
      return operation.execute(`/enterprises/${enterpriseId}/containers`, SaveContainer.parse({ ...values, operationId, expectedRevision: openedRevision ?? 0,
        ...(editing ? { id: recordId } : {}), source: { ...source, externalReference: source.externalReference || null, confirmedAt: source.confirmedAt || null } }));
    }
    const selected = values.selectedTarget as { id: string; revision?: number; version?: number } | undefined, kind = values.targetKind;
    if (kind === "trip" && (trip.error || trip.isFetching || trip.data?.kind !== "trip" || trip.data.value.id !== tripId)) throw new Error("请读取原趟次后登记定位");
    return operation.execute(`/enterprises/${enterpriseId}/transport-tracking`, RecordTrackingPoint.parse({ operationId, target: { kind, id: kind === "trip" ? tripId : selected?.id },
      expectedTargetRevision: kind === "trip" ? trip.data!.value.revision : selected?.revision ?? selected?.version, kind: values.kind, sourceMethod: values.sourceMethod,
      provider: values.provider, originalEventId: values.originalEventId, occurredAt: values.occurredAt, coordinates: values.kind === "position" ? values.coordinates : null,
      node: values.kind === "station_event" ? values.node : null, quality: values.quality, qualityEvidence: values.qualityEvidence, evidence: values.evidence, conversion: null, correctionOfId: null, expectedCorrectedRevision: null }));
  } });
  useEffect(() => {
    if (initialized.current || unavailable) return;
    if (mode === "container") {
      const schema = SaveContainer.omit({ operationId: true, id: true, expectedRevision: true }), value = original.data?.kind === "container" ? original.data.value : undefined;
      setOpenedRevision(value?.revision);
      form.setFieldsValue(value ? schema.parse(Object.fromEntries(Object.keys(schema.shape).map(key => [key, value[key as keyof typeof value]]))) : {
        controlBasis: "owned", source: { origin: "self_owned", method: "manual", confirmation: "unconfirmed", externalReference: null, confirmedAt: null } });
    } else form.setFieldsValue({ targetKind: "container", kind: "position", sourceMethod: "manual", quality: "reported" });
    initialized.current = true; editor.markClean();
  }, [unavailable, original.data]);
  const disabled = blocked || editor.busy, actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: editing ? "返回箱档案" : "返回箱货列表", slot: "navigation", to: editing ? destination("containers-detail", { enterpriseId, kind: "container", recordId }) : destination("containers-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看原结果", to: destination("containers-detail", { enterpriseId, kind: operation.receipt.records[0].kind, recordId: operation.receipt.records[0].id }) });
  else if (writable) actions.push({ id: "save", kind: "command", label: mode === "container" ? "保存箱档案" : "登记原轨迹", permissions: permit("handovers:manage"), disabled, pending: editor.busy, emphasis: "primary",
    confirmation: mode === "container" ? "确认按原箱身份和真实来源保存？保存后需核实启用。" : "确认按真实采集时间登记来源事件？定位不代替货物交接。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (editing && writable && !operation.receipt && !operation.unknown) actions.push({ id: "reload-box", kind: "command", label: "重读箱档案",
    disabled: editor.busy || operation.busy || original.isFetching, confirmation: editor.dirty ? "放弃本次未保存的输入并重新读取箱档案？" : undefined,
    execute: async () => {
      const result = await original.refetch({ throwOnError: true });
      if (!result.data) throw new Error("未能重新读取箱档案");
      const schema = SaveContainer.omit({ operationId: true, id: true, expectedRevision: true }), value = result.data.value;
      form.resetFields(); form.setFieldsValue(schema.parse(Object.fromEntries(Object.keys(schema.shape).map(key => [key, value[key as keyof typeof value]]))));
      setOpenedRevision(value.revision); editor.markClean();
    } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={editing ? "修改箱档案" : mode === "container" ? "登记箱档案" : "登记来源轨迹"} actions={actions}>
      {changed && !operation.unknown && !operation.receipt && <RevisionAlert type="warning" title="箱档案已更新" description="已保留本次输入。请核对后重读箱档案。" />}
      <ContainerFeedback operation={operation} error={editor.error} /><QueryState loading={editing && original.isPending} error={original.error} onRetry={() => original.refetch({ throwOnError: true })}>{null}</QueryState>
      {mode === "container" ? <BoxFields disabled={disabled} /> : <TrackingFields enterpriseId={enterpriseId} disabled={disabled} />}
      {tripId && <QueryState loading={trip.isPending} error={trip.error} onRetry={() => trip.refetch({ throwOnError: true })}>{trip.data?.kind === "trip" && <p>{trip.data.value.number} · {at(trip.data.value.departureAt)}</p>}</QueryState>}
    </CorePage></Form>;
}
