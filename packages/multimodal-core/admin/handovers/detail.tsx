/** 详情沿当前企业回读，每次命令携原版本；未知只核原号，不按超时重做。 */
import { receivingWaybillAction } from "../waybills/receiving-source";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordDetailStack } from "@rental-os/platform-admin/ui";
import { HandoverRecordKind, HandoverRecordSchema, HandoversPage } from "../../src/handovers/contracts";
import { MULTIMODAL_HANDOVERS_HTTP } from "../../src/handovers/http";
import { sameSharedBoxArrival } from "../../src/handovers/whole-box-contracts";
import { Id } from "../../src/enterprise-contracts";
import { availableCommands, commandPayload, CommandFields } from "./actions";
import { blankMeasurement } from "./fields";
import { HandoverFacts } from "./facts";
import { destination, HandoverFeedback, permit, recordPath, recordTitle, useHandoverNavigation, useHandoverOperation } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { projectQualityAction } from "./project-quality";
import { useWeighingAttachmentActivity } from "./weighing/fields";
type Values = Record<string, unknown>;
export function HandoverDetailPage() {
  const { params } = useHandoverNavigation(), { queryKey } = useCoreRequest();
  return <Detail key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={Id.parse(params.recordId)} kind={HandoverRecordKind.parse(params.kind)} />;
}
function Detail({ enterpriseId, id, kind }: { enterpriseId: string; id: string; kind: HandoverRecordKind }) {
  const attachments = useWeighingAttachmentActivity();
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useHandoverNavigation(), session = useCoreSession(), [form] = Form.useForm<Values>(), [action, setAction] = useState<string>(), [actionRevision, setActionRevision] = useState<number>();
  const operation = useHandoverOperation(enterpriseId, kind, id), query = useQuery({ queryKey: [...queryKey, "handover-detail", enterpriseId, kind, id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, kind, id), { signal })); if (value.kind !== kind || value.value.id !== id) throw new Error("当前资料与原页面不符"); return value;
  } });
  const { allowed, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const record = query.error || query.isPlaceholderData ? undefined : query.data;
  const commands = allowed && record ? availableCommands(record, enterpriseId, session.data?.subjectId, can) : [], command = commands.find(value => value.id === action);
  const shared = command?.id === "confirm" && record?.kind === "handover" ? record.value.wholeBoxTransfer?.sharedArrival : undefined;
  const boxQuery = useQuery({ queryKey: [...queryKey, "handover-shared-box", enterpriseId, id, record?.value.revision], enabled: Boolean(shared) && !operation.receipt && !operation.unknown,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const page = HandoversPage.parse(await request(`/${MULTIMODAL_HANDOVERS_HTTP.handoversPage.path.replace(":enterpriseId", enterpriseId)}`, {
        signal, params: { kind: "handover", sharedBoxAnchorId: id, offset: 0, limit: 50 } }));
      const rows = page.rows.flatMap(row => row.kind === "handover" && row.value.receiverEnterpriseId === enterpriseId && row.value.state === "submitted"
        && sameSharedBoxArrival(row.value.wholeBoxTransfer?.sharedArrival, shared) ? [row.value] : []);
      if (rows.length < 2 || rows.length !== page.total || !rows.some(row => row.id === id && row.revision === record?.value.revision)) throw new Error("同箱待收交出已变化，请重新读取");
      return rows;
    } });
  const boxMembers = shared && !boxQuery.isFetching && !boxQuery.error ? boxQuery.data : undefined, awaitingBox = Boolean(shared && !boxMembers);
  const changedRevision = Boolean(action && record && actionRevision !== record.value.revision);
  const disabled = !record || query.isFetching || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || changedRevision;
  const editor = useCoreForm({ form, permissions: permit(command?.route.permission ?? "handovers:read"), disabled: disabled || awaitingBox || attachments.busy || !command, onSave: async (values: Values) => {
    if (!record || !command || disabled || awaitingBox || attachments.busy) throw new Error("当前原状态不可办理");
    return operation.execute(`/${command.route.path.replace(":enterpriseId", enterpriseId).replace(":id", id)}`, commandPayload(command, record, values, boxMembers));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回交接与场站列表", slot: "navigation", to: destination("handovers-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const receipt = await operation.reconcile(); editor.markClean(); return receipt; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); editor.markClean(); } });
  else {
    actions.push({ id: "refresh", kind: "command", label: "刷新当前资料", disabled: editor.dirty || attachments.dirty || attachments.busy || editor.busy || operation.busy, execute: async () => { await query.refetch({ throwOnError: true }); form.resetFields(); setAction(undefined); editor.markClean(); } });
    if (allowed && record && (active || (kind !== "station" && kind !== "stay")) && !(record.kind === "handover" && record.value.directTarget) && record.value.operatorEnterpriseId === enterpriseId
      && (record.value.state === "draft" || record.kind === "station" && record.value.state === "suspended")) actions.push({ id: "edit", kind: "navigate", label: "修改草稿", permissions: permit(kind === "quality" ? "handovers:inspect" : "handovers:manage"), to: destination("handovers-edit", { enterpriseId, kind, recordId: id }), disabled });
    if (command) actions.push({ id: "apply", kind: "command", label: command.label, emphasis: "primary", permissions: permit(command.route.permission), disabled: disabled || awaitingBox || attachments.busy, pending: editor.busy,
      confirmation: `确认${command.label}？请核对实际数量、时间、原版本和凭证。`, confirmTone: command.dangerous ? "danger" : undefined,
      execute: async () => editor.submit(await form.validateFields()) });
    if (action) actions.push({ id: "clear-command", kind: "command", label: "清除本次输入", disabled: !record || operation.busy || attachments.busy || editor.busy || !operation.ready,
      confirmation: editor.dirty || attachments.dirty ? "清除尚未提交的本次办理输入？已记录的原业务不受影响。" : undefined,
      execute: async () => { form.resetFields(); setAction(undefined); editor.markClean(); } });
  }
  if (allowed && active && !disabled && record?.kind === "station" && record.value.state === "active" && record.value.operatorEnterpriseId === enterpriseId) actions.push({ id: "stay", kind: "navigate", label: "新增存储预留", permissions: permit("handovers:manage"), to: destination("handovers-prepare", { enterpriseId, kind: "stay", sourceId: id }) });
  if (allowed && !disabled && record?.kind === "stay" && ["reserved", "received"].includes(record.value.state) && record.value.operatorEnterpriseId === enterpriseId) actions.push({ id: "task", kind: "navigate", label: "安排场站作业", permissions: permit("handovers:manage"), to: destination("handovers-prepare", { enterpriseId, kind: "task", sourceId: id }) });
  if (record?.kind === "handover" && record.value.stationStayId && record.value.receiverEnterpriseId === enterpriseId) actions.push({ id: "receiving-stay", kind: "navigate", label: "原接收存储", disabled: editor.busy || operation.busy,
    to: destination("handovers-detail", { enterpriseId, kind: "stay", recordId: record.value.stationStayId }) });
  if (record?.kind === "handover" && record.value.directTarget) {
    const value = record.value, directTarget = record.value.directTarget, navigationDisabled = disabled || editor.dirty || attachments.dirty || attachments.busy;
    if (allowed && value.state === "draft" && value.operatorEnterpriseId === enterpriseId) actions.push({ id: "direct-source-edit", kind: "navigate", label: "修改过驳交出",
      permissions: permit("handovers:manage"), disabled: navigationDisabled,
      to: destination("direct-transfer-source-edit", { enterpriseId, recordId: value.waybillId, handoverId: value.id }) });
    if (allowed && value.receiverEnterpriseId === enterpriseId && value.state === "submitted" && value.submittedBy !== session.data?.subjectId)
      actions.push({ id: "direct-load", kind: "navigate", label: "核对过驳并实装", disabled: navigationDisabled,
        permissions: [...permit("handovers:confirm"), ...permit("waybills:read"), ...permit("waybills:manage"), ...permit("waybills:execute")],
        to: destination("direct-transfer-load", { enterpriseId, recordId: directTarget.waybillId }) });
    if (value.receiverEnterpriseId === enterpriseId && value.state === "confirmed" && value.directResult)
      actions.push({ id: "direct-loaded", kind: "navigate", label: "查看已实装下段运单", disabled: editor.dirty || editor.busy || operation.busy,
        permissions: permit("waybills:read"), to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: directTarget.waybillId }) });
  }
  if (record?.kind === "stay" && record.value.handoverId) actions.push({ id: "received-handover", kind: "navigate", label: "原实收与差异", disabled: editor.busy || operation.busy,
    to: destination("handovers-detail", { enterpriseId, kind: "handover", recordId: record.value.handoverId }) });
  if (record?.kind === "task") actions.push({ id: "task-stay", kind: "navigate", label: "原存储关系", disabled: editor.busy || operation.busy,
    to: destination("handovers-detail", { enterpriseId, kind: "stay", recordId: record.value.stayId }) });
  if (allowed && active && record && session.data?.tenantId && session.isCurrent("multimodal") && can("handovers:read") && can("waybills:read") && can("waybills:manage")
    && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle") {
    const next = receivingWaybillAction(record, { tenantId: session.data.tenantId, enterpriseId });
    if (next) actions.push({ ...next, disabled: disabled || editor.busy || editor.dirty || attachments.busy || attachments.dirty });
  }
  const receiving = record?.kind === "handover" && record.value.state === "confirmed" && record.value.receiverEnterpriseId === enterpriseId ? record.value
    : record?.kind === "stay" && record.value.state === "received" && record.value.operatorEnterpriseId === enterpriseId ? record.value : undefined;
  if (receiving?.receiverCommissionId && !receiving.reverseTransfer && can("plans:read")) actions.push({
    id: "receiving-commission", kind: "navigate", label: "接收段委托", permissions: permit("plans:read"), disabled: disabled || editor.busy || editor.dirty || attachments.busy || attachments.dirty,
    to: destination(receiving.enterpriseId === enterpriseId ? "transport-plans-detail" : "transport-plans-received", { enterpriseId, kind: "commission", recordId: receiving.receiverCommissionId }) });
  if (record?.kind === "task" && record.value.process === "load" && record.value.state === "completed" && record.value.outboundWaybillId
    && !record.value.reverseTransfer && record.value.operatorEnterpriseId === enterpriseId && can("waybills:read")) actions.push({
      id: "loaded-waybill", kind: "navigate", label: "本次装载运单", permissions: permit("waybills:read"), disabled: disabled || editor.busy || editor.dirty || attachments.busy || attachments.dirty,
      to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: record.value.outboundWaybillId }) });
  const transfer = record && "projectTransfer" in record.value ? record.value.projectTransfer : undefined;
  if (transfer && (record!.value.enterpriseId === enterpriseId || transfer.receiverEnterpriseId === enterpriseId && transfer.receiver.basis.kind === "direct_contract"))
    actions.push({ id: "project", kind: "navigate", label: "本方项目计划", permissions: permit("plans:read"), disabled: editor.busy || operation.busy,
      to: destination("transport-project-plans", { enterpriseId, projectId: transfer.receiver.projectId }) });
  if (record?.kind === "handover" && record.value.state === "confirmed" && record.value.receiverEnterpriseId === enterpriseId && record.value.destinationPositionIds.length) {
    const orderId = record.value.projectTransfer?.receiver.orderId ?? (record.value.reverseTransfer?.source.projectId ? record.value.reverseTransfer.receiver.orderId : undefined);
    if (allowed && orderId) actions.push({ ...projectQualityAction(enterpriseId, orderId), disabled: disabled || editor.busy });
  }
  if (allowed && !disabled && record?.kind === "quality" && record.value.state === "recorded" && record.value.evaluation?.outcome !== "passed" && record.value.holdId && record.value.operatorEnterpriseId === enterpriseId) actions.push({ id: "recheck", kind: "navigate", label: "安排复检", permissions: permit("handovers:inspect"), to: destination("handovers-prepare", { enterpriseId, kind: "quality", sourceId: id }) });
  // 写命令只经页头公共确认执行；表单回车不旁路确认直接写入。
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={editor.formProps.onValuesChange}><UnsavedChangesGuard dirty={editor.dirty || attachments.dirty || operation.unknown} busy={editor.busy || attachments.busy || operation.busy} />
    <RecordDetailLayout title={record ? recordTitle(record) : "交接与场站资料"} onBack={() => navigate("handovers-enterprise", { enterpriseId })}
      header={<CorePage<Values> title={record ? recordTitle(record) : "交接与场站资料"} actions={actions}>{null}</CorePage>}>
      <HandoverFeedback operation={operation} error={editor.error} />
      {changedRevision && <Alert type="warning" title="原办理版本已变化" description="本次输入未提交。请清除本次输入并核对当前资料后重新选择动作。" />}
      <QueryState loading={query.isPending || query.isPlaceholderData} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{record && <RecordDetailStack>
        {!operation.receipt && !operation.unknown && commands.length > 0 && <ListSection title="本次办理"><Select aria-label="选择办理动作" value={action} disabled={disabled || editor.dirty || attachments.dirty || attachments.busy || editor.busy} options={commands.map(value => ({ value: value.id, label: value.label }))} onChange={next => {
          setAction(next); setActionRevision(record.value.revision); form.resetFields();
          if (next === "confirm" && (record.kind === "handover" || record.kind === "pickup_handover")) {
            const sealed = record.kind === "handover" ? record.value.wholeBoxTransfer : undefined;
            form.setFieldsValue({ lines: record.value.lines.map(line => ({ positionId: line.positionId,
              ...(sealed ? { acceptedQuantity: line.quantity } : { measurement: blankMeasurement() }) })),
              ...(sealed && { sealedBoxes: sealed.boxes.map(box => ({ registry: box.sent.registry, identifier: box.sent.identifier, measurementChoice: "none" })) }) });
          }
          editor.markClean();
        }} />{shared && <QueryState loading={boxQuery.isPending || boxQuery.isFetching} error={boxQuery.error} onRetry={() => boxQuery.refetch({ throwOnError: true })}>
          {boxMembers && <><Alert type="info" title={`同一实体箱共 ${boxMembers.length} 张待收运单`} description="核对每票原交出记录及本箱封志、外观和整箱计量后一次确认。全部清单量随原箱接收；任一方报告外观差异，整箱货物均待核隔离。" />
            <ul>{boxMembers.map(value => <li key={value.id}>原运单 {value.waybillId} · 交出版本 {value.revision} · {value.lines.length} 条原清单 · {value.evidence}</li>)}</ul></>}
        </QueryState>}<CommandFields command={command} record={record} enterpriseId={enterpriseId} disabled={disabled || awaitingBox || editor.busy} attachmentBusy={attachments.busy} activity={attachments.change}
          onDirty={() => editor.formProps.onValuesChange?.({}, form.getFieldsValue())} /></ListSection>}
        <HandoverFacts record={record} enterpriseId={enterpriseId} />
        {"projectTransfer" in record.value && record.value.projectTransfer && <Alert type="info" title="项目实收与检验分开办理" description="项目检验沿本合同实际保管位置、准确入站历史和原检验标准；检验、实收确认与赔偿责任分别办理。返工处置须沿原来源核定。" />}
      </RecordDetailStack>}</QueryState>
    </RecordDetailLayout></Form>;
}
