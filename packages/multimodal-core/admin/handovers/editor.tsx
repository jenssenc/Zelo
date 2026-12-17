/** 五类草稿只准备原服务命令；保存不提交、不确认、不排程，不计算容量或实收量。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { HandoverRecordKind, HandoverRecordSchema } from "../../src/handovers/contracts";
import { MULTIMODAL_HANDOVERS_HTTP } from "../../src/handovers/http";
import { MULTIMODAL_STATIONS_HTTP } from "../../src/handovers/station-http";
import { WaybillRecordSchema } from "../../src/waybills/contracts";
import { Id } from "../../src/enterprise-contracts";
import { WaybillRecordChoice } from "../waybills/shared";
import { HandoverChoice } from "./choices";
import type { StationTask } from "../../src/handovers/station-contracts";
import { ProjectReceivingChoice } from "./project-receiving";
import { verifyProjectReceiving } from "./project-selection";
import { projectDestinationKey, readProjectSending, verifyProjectSending } from "./project-sending";
import { ProjectExecutionFacts } from "./project-facts";
import { ProjectOutboundChoice, ProjectTaskCargoFields } from "./project-task";
import { CapacityFields, CargoFields, dateField, noteField, numericField, ObservationFields, QualityStandardSelect, quantityField, ReferenceSelect, SourceRevisionChoice, StaffingFields, StationFields,
  textField, WholeBoxFields, wholeBoxObservationFields, wholeBoxObservationsInput } from "./fields";
import { cargoUnitOptions, createLabels, destination, HandoverFeedback, kinds, modeLabels, options, permit, processes, recordPath, useHandoverNavigation, useHandoverOperation } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { OriginWeighingFields, useWeighingAttachmentActivity } from "./weighing/fields";
import { PickupHandoverEditor } from "./pickup-editor";
type Values = Record<string, unknown>;
const saveRoutes = { handover: MULTIMODAL_HANDOVERS_HTTP.handoversSave, quality: MULTIMODAL_HANDOVERS_HTTP.cargoQualitySave,
  station: MULTIMODAL_STATIONS_HTTP.stationsSave, stay: MULTIMODAL_STATIONS_HTTP.stationStaysSave, task: MULTIMODAL_STATIONS_HTTP.stationTasksSave };
export function HandoverEditorPage() {
  const { params } = useHandoverNavigation(), { queryKey } = useCoreRequest();
  if (params.kind === "pickup_handover") return <PickupHandoverEditor key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)}
    id={params.recordId && params.recordId !== "new" ? Id.parse(params.recordId) : "new"} sourceId={params.sourceId ? Id.parse(params.sourceId) : undefined} />;
  return <Editor key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={params.recordId && params.recordId !== "new" ? Id.parse(params.recordId) : "new"} kind={HandoverRecordKind.exclude(["pickup_handover"]).parse(params.kind)} />;
}
function Editor({ enterpriseId, id, kind }: { enterpriseId: string; id: string; kind: Exclude<HandoverRecordKind, "pickup_handover"> }) {
  const attachments = useWeighingAttachmentActivity();
  const { request, queryKey } = useCoreRequest(), { can, params } = useHandoverNavigation(), [form] = Form.useForm<Values>(), initialized = useRef(false), [basisRevision, setBasisRevision] = useState<number>(), isNew = id === "new";
  const contract = saveRoutes[kind], permission = kind === "quality" ? "handovers:inspect" : "handovers:manage", operation = useHandoverOperation(enterpriseId, kind, isNew ? undefined : id);
  const record = useQuery({ queryKey: [...queryKey, "handover-editor", enterpriseId, kind, id], enabled: !isNew, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const row = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, kind, id), { signal })); if (row.kind !== kind || row.value.id !== id) throw new Error("原资料与页面不符"); return row;
  } });
  const previous = record.error ? undefined : record.data, waybillId = Form.useWatch("waybillId", form) as string | undefined, stationId = Form.useWatch("stationId", form) as string | undefined;
  const receivingMode = Form.useWatch("receivingMode", form) as string | undefined, [destinationOffset, setDestinationOffset] = useState(0);
  const stayId = Form.useWatch("stayId", form) as string | undefined, process = Form.useWatch("process", form) as StationTask["process"] | undefined;
  const selectedStay = Form.useWatch("stationStayId", form) as string | undefined;
  const boxMode = Form.useWatch("boxMode", form) === "whole_box";
  const origin = useQuery({ queryKey: [...queryKey, "handover-prepare-source", enterpriseId, kind, params.sourceId], enabled: isNew && Boolean(params.sourceId), meta: { liveRefresh: false }, queryFn: async ({ signal }): Promise<{ fields: Values; label: string }> => {
    // 地址仅定位来源；回读当前范围下的原对象后再准备草稿，不能从URL传入经营授权或数量。
    if (kind === "handover") {
      const row = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${Id.parse(params.sourceId)}`, { signal }));
      if (row.kind !== "waybill" || row.value.id !== params.sourceId || row.value.operatorEnterpriseId !== enterpriseId || row.value.state !== "arrived") throw new Error("须从本企业已到达原运单准备交接");
      return { fields: { waybillId: row.value.id, expectedWaybillRevision: row.value.revision }, label: `原运单 ${row.value.number}` };
    }
    const sourceKind = kind === "stay" ? "station" : kind === "task" ? "stay" : kind === "quality" ? "quality" : undefined;
    if (!sourceKind) throw new Error("当前草稿没有该来源入口");
    const row = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, sourceKind, params.sourceId), { signal }));
    if (row.kind !== sourceKind || row.value.id !== params.sourceId || row.value.operatorEnterpriseId !== enterpriseId) throw new Error("原资料不属于当前办理企业");
    if (row.kind === "station" && row.value.state === "active") return { fields: { stationId: row.value.id, expectedStationRevision: row.value.revision }, label: `原场站 ${row.value.title}` };
    if (row.kind === "stay" && ["reserved", "received"].includes(row.value.state)) return { fields: { stayId: row.value.id }, label: `原存储 ${row.value.locationCode}` };
    if (row.kind === "quality" && row.value.state === "recorded" && row.value.evaluation?.outcome !== "passed" && row.value.holdId) return {
      fields: { orderId: row.value.orderId, positionId: row.value.positionId, quantity: row.value.quantity, mode: row.value.mode, previousQualityId: row.value.id, sourceHoldId: row.value.holdId },
      label: `复检沿原检验 ${row.value.id} 的同份隔离量；当前货物版本、标准和本次样本须重新核实` };
    throw new Error("原状态不能准备此草稿，请返回原资料核对");
  } });
  const waybill = useQuery({ queryKey: [...queryKey, "handover-source-waybill", enterpriseId, waybillId], enabled: kind === "handover" && Boolean(waybillId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const row = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${Id.parse(waybillId)}`, { signal })); if (row.kind !== "waybill" || row.value.id !== waybillId) throw new Error("原运单不符"); return row.value;
  } });
  const projectSending = kind === "handover" && Boolean(waybill.data?.projectExecution || waybill.data?.reverseExecution);
  const destinations = useQuery({ queryKey: [...queryKey, "project-handover-preparation", enterpriseId, waybillId, destinationOffset], enabled: projectSending, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    readProjectSending(request, enterpriseId, waybillId!, destinationOffset, signal, Boolean(waybill.data?.reverseExecution)) });
  const station = useQuery({ queryKey: [...queryKey, "handover-source-station", enterpriseId, stationId], enabled: kind === "stay" && Boolean(stationId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const row = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, "station", stationId!), { signal })); if (row.kind !== "station" || row.value.id !== stationId) throw new Error("原场站不符"); return row.value;
  } });
  const stay = useQuery({ queryKey: [...queryKey, "handover-source-stay", enterpriseId, stayId], enabled: kind === "task" && Boolean(stayId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const row = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, "stay", stayId!), { signal })); if (row.kind !== "stay" || row.value.id !== stayId) throw new Error("原存储任务不符"); return row.value;
  } });
  const editing = previous?.value.state === "draft" || kind === "station" && previous?.value.state === "suspended";
  const changedRevision = Boolean(previous && initialized.current && basisRevision !== previous.value.revision);
  const work = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const canEdit = work.allowed && can(permission) && (work.active || (kind !== "station" && kind !== "stay"));
  const unavailable = !canEdit || !isNew && (!previous || record.isFetching || !editing || previous.value.operatorEnterpriseId !== enterpriseId)
    || Boolean(params.sourceId) && (origin.isFetching || !origin.data || Boolean(origin.error))
    || changedRevision || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: unavailable || attachments.busy, onSave: async (values: Values) => {
    if (unavailable || attachments.busy) throw new Error("当前资料不可保存");
    const current = { ...form.getFieldsValue(true), ...values };
    const fields = Object.fromEntries(Object.keys(contract.body.shape).filter(key => key in current).map(key => [key, current[key]]));
    for (const key of ["receiverCommissionId", "previousQualityId", "sourceHoldId", "outboundWaybillId", "qualityId"]) {
      if (key in contract.body.shape) fields[key] = typeof fields[key] === "string" ? (fields[key] as string).trim() || null : fields[key] ?? null;
    }
    if (kind === "handover") {
      if (!waybill.data || waybill.isFetching || waybill.error || waybill.data.state !== "arrived") throw new Error("须重新读取本企业已到达的原运单");
      if (current.expectedWaybillRevision !== waybill.data.revision) throw new Error("请明确核对并采用当前原运单版本");
      fields.expectedWaybillRevision = current.expectedWaybillRevision;
      if (projectSending) {
        const target = destinations.data?.rows.find(row => projectDestinationKey(destinations.data!, row) === current.stationStayId);
        if (!target || destinations.isFetching || destinations.error || destinations.data?.waybillRevision !== waybill.data.revision) throw new Error("请重新选择本运单的当前接收预留");
        if (previous?.kind === "handover" && target.id !== previous.value.stationStayId) throw new Error("原交接草稿不能更换存储关系");
        Object.assign(fields, await verifyProjectSending(request, enterpriseId, waybill.data, current.stationStayId, destinationOffset));
      } else delete fields.receiverExecution;
      if (boxMode && !projectSending) {
        fields.sealedBoxes = wholeBoxObservationsInput(current.sealedBoxes); fields.lines = [];
      } else {
        delete fields.sealedBoxes;
        if (Array.isArray(fields.lines)) fields.lines = fields.lines.map((line: Values) => {
        const origin = line.originWeighing as { measurement: unknown; receiptFileId: unknown } | undefined;
        return { ...line, containerMarks: line.containerMarks ?? [], ...(origin ? { originWeighing: { measurement: origin.measurement, receiptFileId: origin.receiptFileId } } : {}) };
        });
      }
    }
    if (kind === "stay") {
      if (!station.data || station.isFetching || station.error || station.data.state !== "active") throw new Error("须重新读取本企业已启用的场站");
      if (current.expectedStationRevision !== station.data.revision) throw new Error("请明确核对并采用当前原场站版本");
      fields.expectedStationRevision = current.expectedStationRevision;
      if (current.receivingMode === "project") {
        if (!current.projectReceiving) throw new Error("请选择本方项目合同或原委托与真实上段运单");
        delete fields.sharedBoxId;
        Object.assign(fields, await verifyProjectReceiving(request, enterpriseId, current.projectReceiving, station.data.node));
      } else {
        if (previous?.kind === "stay" && previous.value.projectTransfer) throw new Error("原项目存储不能改用历史单合同来源");
        delete fields.receiverExecution;
        const sharedBoxId = typeof fields.sharedBoxId === "string" ? fields.sharedBoxId.trim() : "";
        if (sharedBoxId) fields.sharedBoxId = Id.parse(sharedBoxId); else delete fields.sharedBoxId;
      }
    }
    if (kind === "task" && (!stay.data || stay.error || stay.isFetching)) throw new Error("须先读取原存储任务");
    if (kind === "task" && stay.data?.projectTransfer && current.process === "rework") throw new Error("项目检验及原隔离来源尚未接通，不能准备项目返工");
    return operation.execute(`/${contract.path.replace(":enterpriseId", enterpriseId)}`, contract.body.parse({ ...fields, operationId: crypto.randomUUID(), expectedRevision: isNew ? 0 : basisRevision, ...(isNew ? {} : { id }) }));
  } });
  const disabled = unavailable || editor.busy;
  const populate = (row: NonNullable<typeof previous>) => {
    const value = row.value as unknown as Values;
    const fields = Object.fromEntries(Object.keys(contract.body.shape).filter(key => key in value).map(key => [key, value[key]]));
    if (row.kind === "quality") fields.expectedPositionRevision = row.value.positionRevision;
    if (row.kind === "handover") {
      fields.expectedWaybillRevision = row.value.waybillRevision;
      if (row.value.wholeBoxTransfer) { fields.boxMode = "whole_box"; fields.sealedBoxes = row.value.wholeBoxTransfer.boxes.map(box => wholeBoxObservationFields(box.sent)); }
    }
    if (row.kind === "stay") {
      if (row.value.sharedBox) fields.sharedBoxId = row.value.sharedBox.container.id;
      fields.expectedStationRevision = row.value.stationRevision;
      fields.receivingMode = row.value.projectTransfer ? "project" : "legacy";
      if (row.value.projectTransfer) fields.projectReceiving = { waybillId: row.value.waybillId, receiverExecution: row.value.projectTransfer.receiver };
    }
    form.setFieldsValue(fields); setBasisRevision(row.value.revision); initialized.current = true; editor.markClean();
  };
  useEffect(() => {
    if (initialized.current || !isNew && !previous || params.sourceId && !origin.data || operation.unknown) return;
    if (previous) { populate(previous); return; }
    form.setFieldsValue({ receivingMode: "project", receiverCommissionId: null, lines: [], photos: [], observations: [], previousQualityId: null, sourceHoldId: null,
      windows: [], storage: [], handling: [], reservedCapacity: [], assignedUserIds: [], equipment: [], training: [], predecessorIds: [], outboundWaybillId: null, qualityId: null, priority: 3, ...origin.data?.fields });
    initialized.current = true; editor.markClean();
  }, [previous, origin.data, operation.unknown]);
  const selectedDestination = destinations.data?.rows.find(row => projectDestinationKey(destinations.data!, row) === selectedStay);
  const destinationOptions = destinations.data?.rows.filter(row => previous?.kind !== "handover" || row.id === previous.value.stationStayId)
    .map(row => ({ value: projectDestinationKey(destinations.data!, row), label: `${row.receiverLegalName} · ${row.locationCode} · 预留版本 ${row.revision}`, disabled: false })) ?? [];
  if (selectedStay && !destinationOptions.some(option => option.value === selectedStay)) destinationOptions.push({ value: selectedStay, label: "已选原预留 · 请定位当前页并核对版本", disabled: true });
  const adoptPosition = (index: number, revision: number) => {
    form.setFieldValue(["lines", index, "expectedRevision"], revision);
    editor.formProps.onValuesChange?.({}, form.getFieldsValue());
  };
  const source = isNew && Id.safeParse(params.sourceId).success ? params.sourceId : undefined;
  const back = !isNew ? destination("handovers-detail", { enterpriseId, kind, recordId: id })
    : source && kind === "handover" ? destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: source })
    : source ? destination("handovers-detail", { enterpriseId, kind: kind === "stay" ? "station" : kind === "task" ? "stay" : "quality", recordId: source })
    : destination("handovers-enterprise", { enterpriseId });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", to: back,
    label: !isNew ? "返回资料详情" : source ? ({ handover: "返回原运单", stay: "返回场站资料", task: "返回存储预留", quality: "返回原检验" } as Record<string, string>)[kind] : "返回交接与场站列表" }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存", execute: async () => { const receipt = await operation.reconcile(); editor.markClean(); return receipt; } });
  else if (canEdit && !operation.receipt) actions.push({ id: "save", kind: "save", label: "保存草稿", emphasis: "primary", form, onSave: editor.submit, disabled: disabled || attachments.busy, permissions: permit(permission) });
  if (!operation.unknown && !operation.receipt && (kind === "handover" && waybillId || kind === "stay" && stationId || kind === "task" && stayId))
    actions.push({ id: "refresh-sources", kind: "command", label: "重新读取办理来源", disabled: editor.busy || operation.busy || attachments.busy,
      execute: async () => {
        if (kind === "handover") { const result = await waybill.refetch({ throwOnError: true }); if (result.data?.projectExecution) await destinations.refetch({ throwOnError: true }); }
        if (kind === "stay") await station.refetch({ throwOnError: true });
        if (kind === "task") await stay.refetch({ throwOnError: true });
      } });
  if (!isNew && !operation.unknown && !operation.receipt) actions.push({ id: "reload-draft", kind: "command", label: "重新读取草稿", disabled: operation.busy || editor.busy || attachments.busy || record.isFetching,
    confirmation: editor.dirty || attachments.dirty ? "放弃未保存输入并重新读取当前草稿？" : undefined, execute: async () => {
      const result = await record.refetch({ throwOnError: true }); if (!result.data) throw new Error("未取得当前草稿"); form.resetFields(); populate(result.data);
    } });
  const sourceError = waybill.error || station.error || stay.error;
  return <Form form={form} layout="vertical" disabled={disabled} {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || attachments.dirty || operation.unknown} busy={editor.busy || attachments.busy || operation.busy} />
    <CorePage<Values> title={isNew ? createLabels[kind] : `修改${kinds[kind]}`} actions={actions}>
      <HandoverFeedback operation={operation} error={editor.error} />
      {!canEdit && !operation.unknown && !operation.receipt && <QueryState loading={work.pending} error={work.error} onRetry={work.retry}>
        <Alert type="warning" title="当前企业或岗位不能保存这份资料" />
      </QueryState>}
      <QueryState loading={!isNew && (record.isPending || record.isPlaceholderData)} error={record.error} onRetry={() => record.refetch({ throwOnError: true })}>
      {changedRevision && <Alert type="warning" title="原草稿版本已变化" description="当前输入仍保留。请重新读取草稿，核对后再填写；不会把旧输入自动提交到新版本。" />}
      {params.sourceId && <QueryState loading={origin.isPending || origin.isFetching} error={origin.error} onRetry={() => origin.refetch({ throwOnError: true })}>{!origin.error && origin.data && <Alert type="info" title="草稿来源" description={origin.data.label} />}</QueryState>}
      {sourceError && <QueryState loading={false} error={sourceError} onRetry={async () => { if (waybillId && kind === "handover") await waybill.refetch({ throwOnError: true }); if (stationId && kind === "stay") await station.refetch({ throwOnError: true }); if (stayId && kind === "task") await stay.refetch({ throwOnError: true }); }}>{null}</QueryState>}
      {kind === "handover" && <><FormSection title="原运单与接收关系"><Form.Item name="waybillId" label="已到达运单" rules={[{ required: true }]}><WaybillRecordChoice enterpriseId={enterpriseId} kind="waybill" state="arrived" disabled={disabled || !isNew} /></Form.Item>
        {waybill.data && !waybill.error && <><p>原运单 {waybill.data.number} · 版本 {waybill.data.revision} · 原合同 {waybill.data.orderNumber}</p>
          {waybill.data.projectExecution && <ProjectExecutionFacts reference={waybill.data.projectExecution} title="原交出执行依据" />}</>}
        <Form.Item name="expectedWaybillRevision" label="原运单依据版本" rules={[{ required: true }]}><SourceRevisionChoice currentRevision={!waybill.error ? waybill.data?.revision : undefined} disabled={disabled || waybill.isFetching} /></Form.Item>
        {projectSending ? <QueryState loading={destinations.isPending || destinations.isFetching} error={destinations.error} onRetry={() => destinations.refetch({ throwOnError: true })}>
          <Form.Item name="stationStayId" label="本运单已获确认的接收预留" rules={[{ required: true }]}><Select disabled={disabled || destinations.isFetching || Boolean(destinations.error)}
            options={destinationOptions} /></Form.Item>
          {previous?.kind === "handover" && <p>原预留 {previous.value.stationStayId}；保存前须明确选择当前同一预留版本。</p>}
          {selectedDestination && ("kind" in selectedDestination.receiverExecution
            ? <p>逆向接收 · 委托 {selectedDestination.receiverCommissionId ?? "责任企业自接"} · 计划版本 {selectedDestination.receiverExecution.planVersion}</p>
            : <ProjectExecutionFacts reference={selectedDestination.receiverExecution} title="原接收合同执行" />)}
          <Button disabled={disabled || !destinationOffset} onClick={() => setDestinationOffset(destinationOffset - 20)}>上一页预留</Button>
          <Button disabled={disabled || destinationOffset + 20 >= (destinations.data?.total ?? 0)} onClick={() => setDestinationOffset(destinationOffset + 20)}>下一页预留</Button>
        </QueryState> : <>{textField(["receiverEnterpriseId"], "原接收企业", 36, disabled)}{textField(["receiverCommissionId"], "下一段已接受委托（整单企业自行接收可留空）", 36, disabled, false)}
          {textField(["stationStayId"], "接收方已预留存储任务", 36, disabled || !isNew)}</>}{dateField(["occurredAt"], "实际交出时间", disabled)}
        <Alert type="info" title="按原运输关系填写" description="接收方须先预留仓位。交出引用本运单已到达保管位置和准确版本；未入驻方由原业务关系指定代录方，不能自行指定外部签署方式。" />
        {!projectSending && waybill.data && <Form.Item name="boxMode" label="交出方式"><Select disabled={disabled || Boolean(previous?.kind === "handover" && previous.value.wholeBoxTransfer)}
          options={options({ loose: "按货物行交出", whole_box: "整箱未拆封，场站暂存" })} /></Form.Item>}
      </FormSection>{boxMode && !projectSending ? <WholeBoxFields disabled={disabled} /> : <CargoFields measured disabled={disabled || attachments.busy} extra={index => <OriginWeighingFields index={index} handoverId={isNew ? undefined : id} enterpriseId={enterpriseId} disabled={disabled}
        busy={attachments.busy} activity={attachments.change} onDirty={() => editor.formProps.onValuesChange?.({}, form.getFieldsValue())} />} positions={projectSending ? destinations.isFetching || destinations.error ? [] : destinations.data?.positions ?? [] : undefined}
        onPosition={adoptPosition} />}<FormSection title="现场照片依据"><Form.List name="photos">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`照片 ${item.name + 1}`}>{noteField([item.name], "原照片或影像凭据", disabled)}<Button disabled={disabled} onClick={() => remove(item.name)}>移除本项</Button></FormSection>)}<Button disabled={disabled || fields.length >= 30} onClick={() => add("")}>添加照片依据</Button></>}</Form.List></FormSection></>}
      {kind === "quality" && <><Alert type="info" title="检验草稿与判定分开" description="沿原实际保管位置、本次真实采样与MM18标准保存；正式登记后才核原隔离。项目来源可从本企业项目检验入口选择。" />
      <FormSection title="原货物与检验标准">{textField(["orderId"], "原运输订单", 36, disabled || !isNew)}{textField(["positionId"], "原节点实存位置", 36, disabled || !isNew)}{numericField(["expectedPositionRevision"], "当前货物位置版本", disabled)}{quantityField(["quantity"], "本次检验量", disabled)}
        <Form.Item name="mode" label="运输方式" rules={[{ required: true }]}><Select options={options(modeLabels)} disabled={disabled} /></Form.Item>
        <Form.Item name="standard" label="原货物检验标准版本" rules={[{ required: true }]}><QualityStandardSelect enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
        {dateField(["performedAt"], "实际检验时间", disabled)}{textField(["performedBy"], "实际检验人", 160, disabled)}{textField(["previousQualityId"], "原检验（复检时填写）", 36, disabled, false)}{textField(["sourceHoldId"], "原隔离来源（解除该隔离时填写）", 36, disabled, false)}
      </FormSection><ObservationFields disabled={disabled} /></>}
      {kind === "station" && <><FormSection title="场站经营档案">{textField(["title"], "经营场站名称", 160, disabled)}<Form.Item name="node" label="已发布公共节点版本" rules={[{ required: true }]}><ReferenceSelect kind="node" label="公共节点" disabled={disabled} /></Form.Item>
        {textField(["contact"], "业务联系人", 160, disabled)}{noteField(["operatingEvidence"], "经营与使用依据", disabled)}</FormSection><StationFields disabled={disabled} /></>}
      {kind === "stay" && <><FormSection title="到站与存储安排"><Form.Item name="stationId" label="本企业已启用场站" rules={[{ required: true }]}><HandoverChoice enterpriseId={enterpriseId} kind="station" state="active" disabled={disabled || !isNew} /></Form.Item>
        {station.data && !station.error && <p>场站节点 {station.data.node.id} · 版本 {station.data.node.version}</p>}
        <Form.Item name="expectedStationRevision" label="原场站依据版本" rules={[{ required: true }]}><SourceRevisionChoice currentRevision={!station.error ? station.data?.revision : undefined} disabled={disabled || station.isFetching} /></Form.Item>
        <Form.Item name="receivingMode" label="接收依据"><Select disabled={disabled || !isNew} options={[{ value: "project", label: "项目共同计划" }, { value: "legacy", label: "历史单合同委托" }]} /></Form.Item>
        {receivingMode === "project" ? <Form.Item name="projectReceiving" rules={[{ required: true, message: "请选择本方项目的原接收运单" }]}><ProjectReceivingChoice enterpriseId={enterpriseId} disabled={disabled}
          fixed={previous?.kind === "stay" && previous.value.projectTransfer ? { waybillId: previous.value.waybillId, receiverExecution: previous.value.projectTransfer.receiver } : undefined} /></Form.Item>
          : <>{textField(["waybillId"], "原入站运单", 36, disabled || !isNew)}{textField(["receiverCommissionId"], "本方下一段接受委托（整单自接可留空）", 36, disabled, false)}
            {textField(["sharedBoxId"], "同趟同箱多票的原箱档案编号（普通预留留空）", 36, disabled || !isNew, false)}
            <p>同一只箱分属多张已到达运单时，各票沿同一场站、货位、时间和整箱容量分别预留，实收时一并确认。</p></>}
        {dateField(["from"], "预留开始", disabled)}{dateField(["until"], "预计离库", disabled)}{textField(["locationCode"], "存储区域或货位", 160, disabled)}</FormSection><FormSection title="分维度预留"><CapacityFields name={["reservedCapacity"]} disabled={disabled} /></FormSection></>}
      {kind === "task" && <><FormSection title="存储与工序"><Form.Item name="stayId" label="存储预留" rules={[{ required: true }]}><HandoverChoice enterpriseId={enterpriseId} kind="stay" disabled={disabled || !isNew || !!source} onChange={() => form.setFieldsValue({ predecessorIds: [], outboundWaybillId: null, qualityId: null, lines: [] })} /></Form.Item>
        <Form.Item name="process" label="作业工序" rules={[{ required: true }]}><Select disabled={disabled} options={options(processes)} onChange={() => { form.setFieldValue("outboundWaybillId", null); form.setFieldValue("qualityId", null); }} /></Form.Item>
        <Form.Item name="unit" label="原货物单位" rules={[{ required: true }]}><Select disabled={disabled} options={cargoUnitOptions} /></Form.Item>
        {process === "load" && <Form.Item name="outboundWaybillId" label="本企业下一段已分派运单" rules={[{ required: true }]}>{stay.data?.projectTransfer
          ? <ProjectOutboundChoice enterpriseId={enterpriseId} stay={stay.data} disabled={disabled} /> : <WaybillRecordChoice enterpriseId={enterpriseId} kind="waybill" state="planned" disabled={disabled} />}</Form.Item>}
        {process === "rework" && <Form.Item name="qualityId" label="原未通过检验" rules={[{ required: true }]}><HandoverChoice enterpriseId={enterpriseId} kind="quality" state="recorded" orderId={stay.data?.orderId} disabled={disabled} /></Form.Item>}
        {dateField(["from"], "排程开始", disabled)}{dateField(["until"], "排程结束", disabled)}<Form.Item name="priority" label="优先级" rules={[{ required: true }]}><Select disabled={disabled} options={[1, 2, 3, 4, 5].map(value => ({ value, label: String(value) }))} /></Form.Item>
      </FormSection>{stay.data?.projectTransfer && !stay.error ? <ProjectTaskCargoFields key={`${stay.data.id}:${stay.data.revision}:${process}`} enterpriseId={enterpriseId} stay={stay.data} process={process} disabled={disabled || stay.isFetching}
        onPosition={adoptPosition} /> : <CargoFields disabled={disabled} />}<StaffingFields enterpriseId={enterpriseId} disabled={disabled} />
        <FormSection title="前序工序"><Form.List name="predecessorIds">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`前序 ${item.name + 1}`}>
          <Form.Item name={item.name} label="同一存储预留的作业" rules={[{ required: true }]}><HandoverChoice enterpriseId={enterpriseId} kind="task" stationId={stay.data?.stationId} orderId={stay.data?.orderId}
            predecessor={{ stayId, currentId: id }} disabled={disabled || stay.isFetching || Boolean(stay.error)} /></Form.Item>
          <Button disabled={disabled} onClick={() => remove(item.name)}>移除前序</Button></FormSection>)}<Button disabled={disabled || !stay.data || stay.isFetching || Boolean(stay.error) || fields.length >= 100} onClick={() => add(null)}>添加前序</Button></>}</Form.List></FormSection></>}
      <FormSection title="办理依据">{noteField(["evidence"], "真实依据与说明", disabled)}</FormSection>
      </QueryState>
    </CorePage></Form>;
}
