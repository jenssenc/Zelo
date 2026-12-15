/** 装箱从当前受权合同/委托和节点位置选择；全量位置及真实净重体积由原接口复核，不产生第二份库存。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { PackContainer, PackingOptions } from "../../../src/handovers/containers/contracts";
import { WaybillTaskSchema, WaybillTasksPage } from "../../../src/waybills/contracts";
import { PlanOrderChoice } from "../../transport-plans/shared";
import { useEnterpriseWorkAccess } from "../../directory-shared";
import { ContainerChoice, ContainerFeedback, dateField, destination, noteField, options, permit, quantityField, ReferenceSelect, textField, useContainerNavigation, useContainerOperation } from "./shared";
type Values = Record<string, unknown>;
function TaskChoice({ enterpriseId, value, onChange, disabled }: { enterpriseId: string; value?: string; onChange?: (value: string) => void; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), query = useQuery({ queryKey: [...queryKey, "container-task-options", enterpriseId, offset], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => WaybillTasksPage.parse(await request(`/enterprises/${enterpriseId}/transport-tasks`, { signal, params: { side: "supplier", offset, limit: 20 } })) });
  return <><Select value={value} onChange={onChange} disabled={disabled || query.isFetching || query.isPlaceholderData || Boolean(query.error)} options={(query.error ? [] : query.data?.rows ?? []).map(row => ({ value: row.commissionId, label: `${row.orderNumber} · ${row.segment.title}` }))} />
    {(offset > 0 || (query.data?.total ?? 0) > 20) && <><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页任务</Button><Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页任务</Button></>}
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
export function PackingPage() { const { params } = useContainerNavigation(); return <Packing key={params.enterpriseId} />; }
function Packing() {
  const { params, can } = useContainerNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useContainerOperation(undefined, enterpriseId),
    side = Form.useWatch("side", form) ?? "owner", taskId = Form.useWatch("taskId", form) as string | undefined, selectedOrder = Form.useWatch("orderId", form) as string | undefined,
    selectedNode = Form.useWatch("node", form) as { id: string; version: number } | undefined;
  const task = useQuery({ queryKey: [...queryKey, "container-pack-task", enterpriseId, taskId], enabled: side === "supplier" && Boolean(taskId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => WaybillTaskSchema.parse(await request(`/enterprises/${enterpriseId}/transport-tasks/${taskId}`, { signal })) });
  const orderId = side === "owner" ? selectedOrder : task.data?.orderId, node = side === "owner" ? selectedNode : task.data?.segment.from;
  const cargo = useQuery({ queryKey: [...queryKey, "container-pack-cargo", enterpriseId, orderId, node?.id, node?.version, side, taskId], enabled: Boolean(orderId && node) && (side === "owner" || Boolean(task.data && !task.error && !task.isFetching)), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => PackingOptions.parse(await request(`/enterprises/${enterpriseId}/container-cargo-options`, { signal, params: { orderId, nodeId: node!.id, nodeVersion: node!.version, ...(side === "supplier" ? { commissionId: taskId } : {}) } })) });
  const { allowed, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const writable = allowed && active && can("handovers:manage");
  const unavailable = !writable || !cargo.data || Boolean(cargo.error) || cargo.isFetching || cargo.isPlaceholderData || side === "supplier" && (!task.data || Boolean(task.error) || task.isFetching || task.isPlaceholderData), blocked = unavailable || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: blocked, onSave: async () => {
    if (blocked || !node || !orderId || cargo.data?.orderId !== orderId) throw new Error("请重新核对办理岗位与货物位置");
    const values = form.getFieldsValue(true), selected = values.container as { id: string; revision: number }, lines = values.cargo as Array<{ positionId: string; measurement: Record<string, unknown> }>;
    return operation.execute(`/enterprises/${enterpriseId}/container-bindings`, PackContainer.parse({ operationId: crypto.randomUUID(), containerId: selected.id, expectedContainerRevision: selected.revision,
      orderId, commissionId: side === "supplier" ? taskId : null, node, packedAt: values.packedAt, seal: values.seal || null, evidence: values.evidence,
      cargo: lines.map(line => { const source = cargo.data!.rows.find(value => value.positionId === line.positionId); if (!source) throw new Error("原选货位置已不可用");
        return { positionId: source.positionId, expectedPositionRevision: source.revision, batchId: source.batchId, lineId: source.lineId, unit: source.unit, quantity: source.quantity,
          weightTonnes: line.measurement.net, volumeM3: line.measurement.volumeM3, measurement: { ...line.measurement, weightUnit: "tonne", gross: line.measurement.gross || null, tare: line.measurement.tare || null } };
      }) }));
  } });
  const disabled = editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || !writable, actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "箱货工作台", slot: "navigation", to: destination("containers-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原装箱", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看装箱结果", to: destination("containers-detail", { enterpriseId, kind: "binding", recordId: operation.receipt.records[0].id }) });
  else if (writable) actions.push({ id: "pack", kind: "command", label: "登记实际装箱", disabled: blocked || disabled, pending: editor.busy, permissions: permit("handovers:manage"), emphasis: "primary", confirmation: "确认按原整份货物位置、实际计量和装箱时间登记？部分装箱须先办理原货物拆分。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  const clearCargo = () => form.setFieldValue("cargo", []);
  return <Form form={form} layout="vertical" initialValues={{ side: "owner", cargo: [] }} {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="办理装箱" actions={actions}><ContainerFeedback operation={operation} error={editor.error} />
      <FormSection title="原办理范围" description="装箱只登记箱货关系，不改变库存位置或发运状态。"><Form.Item name="side" label="办理来源"><Select disabled={disabled} options={options({ owner: "本方整单", supplier: "原已接受委托" })} onChange={clearCargo} /></Form.Item>
        {side === "owner" ? <><Form.Item name="orderId" label="原运输合同" rules={[{ required: true }]}><PlanOrderChoice enterpriseId={enterpriseId} disabled={disabled} onChange={clearCargo} /></Form.Item>
          <Form.Item name="node" label="实际装箱节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="装箱节点" disabled={disabled} onChange={clearCargo} /></Form.Item></>
          : <Form.Item name="taskId" label="本企业已接受任务" rules={[{ required: true }]}><TaskChoice enterpriseId={enterpriseId} disabled={disabled} onChange={clearCargo} /></Form.Item>}
        {side === "supplier" && <QueryState loading={task.isPending} error={task.error} onRetry={() => task.refetch({ throwOnError: true })}>{task.data && <p>{task.data.orderNumber} · {task.data.segment.title}</p>}</QueryState>}
        <Form.Item name="container" label="原可用箱版本" rules={[{ required: true }]}><ContainerChoice enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
        {dateField(["packedAt"], "实际装箱时间", disabled)}{textField(["seal"], "装箱所见封志（无则留空）", 160, disabled, false)}
      </FormSection><FormSection title="原位置与实际计量" description="选择完整可用位置；同一份位置不能重复装箱。净重按吨填写，体积按立方米填写。">
        <QueryState loading={Boolean(orderId && node) && cargo.isPending} error={cargo.error} onRetry={() => cargo.refetch({ throwOnError: true })}>{null}</QueryState>
        <Form.List name="cargo" rules={[{ validator: async (_, value) => { if (!Array.isArray(value) || !value.length) throw new Error("至少选择一份原货物位置"); } }]}>{(fields, { add, remove }, meta) => <>
          {fields.map(field => <FormSection key={field.key} title={`在箱货物 ${field.name + 1}`}>
            <Form.Item name={[field.name, "positionId"]} label="原节点位置" rules={[{ required: true }]}><Select disabled={disabled || unavailable} options={(cargo.error ? [] : cargo.data?.rows ?? []).map(value => ({ value: value.positionId, label: `${value.title} · ${value.batchTitle} · ${value.quantity} ${value.unit}` }))} /></Form.Item>
            {quantityField([field.name, "measurement", "net"], "实际净重（吨）", disabled)}{quantityField([field.name, "measurement", "gross"], "实际毛重（吨，可选）", disabled)}{quantityField([field.name, "measurement", "tare"], "实际皮重（吨，可选）", disabled)}
            {quantityField([field.name, "measurement", "volumeM3"], "实际体积（立方米）", disabled)}{dateField([field.name, "measurement", "measuredAt"], "实际计量时间", disabled)}
            {textField([field.name, "measurement", "source"], "计量来源", 160, disabled)}{textField([field.name, "measurement", "externalReference"], "计量凭证编号", 160, disabled)}{noteField([field.name, "measurement", "evidence"], "计量凭据", disabled)}
            <Button disabled={disabled} onClick={() => remove(field.name)}>移除此货物</Button>
          </FormSection>)}<Form.ErrorList errors={meta.errors} /><Button disabled={disabled || unavailable || fields.length >= 100} onClick={() => add({ measurement: { gross: null, tare: null } })}>添加原货物位置</Button>
        </>}</Form.List>
      </FormSection>{noteField(["evidence"], "装箱依据", disabled)}
    </CorePage></Form>;
}
