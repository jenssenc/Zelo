/** 详情沿当前企业回读，每次命令携原版本；未知只核原号，不按超时重做。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordDetailStack } from "@rental-os/platform-admin/ui";
import { HandoverRecordKind, HandoverRecordSchema } from "../../src/handovers/contracts";
import { Id } from "../../src/enterprise-contracts";
import { availableCommands, commandPayload, CommandFields } from "./actions";
import { blankMeasurement } from "./fields";
import { HandoverFacts } from "./facts";
import { destination, HandoverFeedback, permit, recordPath, recordTitle, useHandoverNavigation, useHandoverOperation } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
type Values = Record<string, unknown>;
export function HandoverDetailPage() {
  const { params } = useHandoverNavigation(), { queryKey } = useCoreRequest();
  return <Detail key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={Id.parse(params.recordId)} kind={HandoverRecordKind.parse(params.kind)} />;
}
function Detail({ enterpriseId, id, kind }: { enterpriseId: string; id: string; kind: HandoverRecordKind }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useHandoverNavigation(), session = useCoreSession(), [form] = Form.useForm<Values>(), [action, setAction] = useState<string>(), [actionRevision, setActionRevision] = useState<number>();
  const operation = useHandoverOperation(enterpriseId, kind, id), query = useQuery({ queryKey: [...queryKey, "handover-detail", enterpriseId, kind, id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, kind, id), { signal })); if (value.kind !== kind || value.value.id !== id) throw new Error("当前资料与原页面不符"); return value;
  } });
  const { allowed, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const record = query.error || query.isPlaceholderData ? undefined : query.data;
  const commands = allowed && record ? availableCommands(record, enterpriseId, session.data?.subjectId, can) : [], command = commands.find(value => value.id === action);
  const changedRevision = Boolean(action && record && actionRevision !== record.value.revision);
  const disabled = !record || query.isFetching || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || changedRevision;
  const editor = useCoreForm({ form, permissions: permit(command?.route.permission ?? "handovers:read"), disabled: disabled || !command, onSave: async (values: Values) => {
    if (!record || !command || disabled) throw new Error("当前原状态不可办理");
    return operation.execute(`/${command.route.path.replace(":enterpriseId", enterpriseId).replace(":id", id)}`, commandPayload(command, record, values));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回交接与场站列表", slot: "navigation", to: destination("handovers-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const receipt = await operation.reconcile(); editor.markClean(); return receipt; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); editor.markClean(); } });
  else {
    actions.push({ id: "refresh", kind: "command", label: "刷新当前资料", disabled: editor.dirty || editor.busy || operation.busy, execute: async () => { await query.refetch({ throwOnError: true }); form.resetFields(); setAction(undefined); editor.markClean(); } });
    if (allowed && record && (active || (kind !== "station" && kind !== "stay")) && record.value.operatorEnterpriseId === enterpriseId && (record.value.state === "draft" || record.kind === "station" && record.value.state === "suspended")) actions.push({ id: "edit", kind: "navigate", label: "修改草稿", permissions: permit(kind === "quality" ? "handovers:inspect" : "handovers:manage"), to: destination("handovers-edit", { enterpriseId, kind, recordId: id }), disabled });
    if (command) actions.push({ id: "apply", kind: "command", label: command.label, emphasis: "primary", permissions: permit(command.route.permission), disabled, pending: editor.busy,
      confirmation: `确认${command.label}？请核对实际数量、时间、原版本和凭证。`, confirmTone: command.dangerous ? "danger" : undefined,
      execute: async () => editor.submit(await form.validateFields()) });
    if (action) actions.push({ id: "clear-command", kind: "command", label: "清除本次输入", disabled: !record || operation.busy || editor.busy || !operation.ready,
      confirmation: editor.dirty ? "清除尚未提交的本次办理输入？已记录的原业务不受影响。" : undefined,
      execute: async () => { form.resetFields(); setAction(undefined); editor.markClean(); } });
  }
  if (allowed && active && !disabled && record?.kind === "station" && record.value.state === "active" && record.value.operatorEnterpriseId === enterpriseId) actions.push({ id: "stay", kind: "navigate", label: "预留库位", permissions: permit("handovers:manage"), to: destination("handovers-prepare", { enterpriseId, kind: "stay", sourceId: id }) });
  if (allowed && !disabled && record?.kind === "stay" && ["reserved", "received"].includes(record.value.state) && record.value.operatorEnterpriseId === enterpriseId) actions.push({ id: "task", kind: "navigate", label: "安排作业", permissions: permit("handovers:manage"), to: destination("handovers-prepare", { enterpriseId, kind: "task", sourceId: id }) });
  if (allowed && !disabled && record?.kind === "quality" && record.value.state === "recorded" && record.value.evaluation?.outcome !== "passed" && record.value.holdId && record.value.operatorEnterpriseId === enterpriseId) actions.push({ id: "recheck", kind: "navigate", label: "安排复检", permissions: permit("handovers:inspect"), to: destination("handovers-prepare", { enterpriseId, kind: "quality", sourceId: id }) });
  // 写命令只经页头公共确认执行；表单回车不旁路确认直接写入。
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={editor.formProps.onValuesChange}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={record ? recordTitle(record) : "交接与场站资料"} onBack={() => navigate("handovers-enterprise", { enterpriseId })}
      header={<CorePage<Values> title={record ? recordTitle(record) : "交接与场站资料"} actions={actions}>{null}</CorePage>}>
      <HandoverFeedback operation={operation} error={editor.error} />
      {changedRevision && <Alert type="warning" title="原办理版本已变化" description="本次输入未提交。请清除本次输入并核对当前资料后重新选择动作。" />}
      <QueryState loading={query.isPending || query.isPlaceholderData} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{record && <RecordDetailStack>
        {!operation.receipt && !operation.unknown && commands.length > 0 && <ListSection title="本次办理"><Select aria-label="选择办理动作" value={action} disabled={disabled || editor.dirty || editor.busy} options={commands.map(value => ({ value: value.id, label: value.label }))} onChange={next => {
          setAction(next); setActionRevision(record.value.revision); form.resetFields(); if (next === "confirm" && record.kind === "handover") form.setFieldsValue({ lines: record.value.lines.map(line => ({ positionId: line.positionId, measurement: blankMeasurement() })) }); editor.markClean();
        }} /><CommandFields command={command} record={record} disabled={disabled || editor.busy} /></ListSection>}
        <HandoverFacts record={record} enterpriseId={enterpriseId} />
      </RecordDetailStack>}</QueryState>
    </RecordDetailLayout></Form>;
}
