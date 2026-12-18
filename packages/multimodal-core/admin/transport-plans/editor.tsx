/** 计划编辑器表达运输段与拆合来源；表单保存只产生草稿，提交前仍由原服务核合同和数量网络。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { OrderDocumentSchema } from "../../src/orders/contracts";
import { PlanRecordSchema, SaveTransportPlan, type PlanFlow, type PlanSegment } from "../../src/transport-plans/contracts";
import { destination, noteField, permit, PlansFeedback, usePlanOperation, usePlansNavigation } from "./shared";
import { PlanStructureFields } from "./structure-fields";

type Values = Record<string, unknown>;
export function TransportPlanEditorPage() {
  const { params } = usePlansNavigation(); return <PlanEditor key={`${params.enterpriseId}:${params.orderId}:${params.recordId}:${params.mode}`} />;
}
function PlanEditor() {
  const { params, can } = usePlansNavigation(), { enterpriseId, orderId, recordId, mode } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), initialized = useRef(false), editing = mode === "edit", operation = usePlanOperation(editing ? recordId : undefined, enterpriseId);
  const orderQuery = useQuery({ queryKey: [...queryKey, "plans-order", enterpriseId, orderId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/order/${orderId}`, { signal }));
    if (record.kind !== "order" || record.value.id !== orderId || record.value.enterpriseId !== enterpriseId || record.value.payload.kind !== "transport") throw new Error("原运输合同不符"); return record.value;
  } });
  const original = useQuery({ queryKey: [...queryKey, "plans-original", enterpriseId, recordId], enabled: recordId !== "new", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/plan/${recordId}`, { signal }));
    if (record.kind !== "plan" || record.value.orderId !== orderId || record.value.enterpriseId !== enterpriseId) throw new Error("原计划不符"); return record.value;
  } });
  const previous = original.data, unavailable = !orderQuery.data || Boolean(orderQuery.error) || orderQuery.isFetching || recordId !== "new" && (!previous || Boolean(original.error) || original.isFetching);
  const editor = useCoreForm({ form, permissions: permit("plans:manage"), disabled: unavailable || operation.unknown || operation.busy || !operation.ready || Boolean(operation.receipt), onSave: async () => {
    if (unavailable || editing && previous?.state !== "draft") throw new Error("当前原计划不可编辑");
    return operation.execute(`/enterprises/${enterpriseId}/transport-plans`, SaveTransportPlan.parse({ ...form.getFieldsValue(true), operationId: crypto.randomUUID(),
      orderId, expectedRevision: editing ? previous!.revision : 0, ...(editing ? { id: previous!.id } : {}), basePlanId: editing ? previous!.basePlanId : previous?.id ?? null }));
  } });
  const disabled = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || !can("plans:manage");
  useEffect(() => {
    if (initialized.current || unavailable) return;
    form.setFieldsValue(previous ? { segments: previous.segments, flows: previous.flows, evidence: previous.evidence } : { segments: [], flows: [], evidence: "" }); initialized.current = true; editor.markClean();
  }, [unavailable, previous]);
  const segments = (Form.useWatch("segments", form) ?? []) as PlanSegment[], flows = (Form.useWatch("flows", form) ?? []) as PlanFlow[];
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "运输工作台", slot: "navigation", to: destination("transport-plans-order", { enterpriseId, orderId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看计划并确认", to: destination("transport-plans-detail", { enterpriseId, kind: "plan", recordId: operation.receipt.records[0].id }) });
  else actions.push({ id: "save", kind: "save", label: "保存计划草稿", intent: "save", form, onSave: editor.submit, disabled, permissions: permit("plans:manage"), emphasis: "primary" });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={editing ? "编辑计划草稿" : "准备运输计划"} actions={actions}>
      <QueryState loading={orderQuery.isPending || recordId !== "new" && original.isPending} error={orderQuery.error || original.error} onRetry={async () => { await orderQuery.refetch({ throwOnError: true }); if (recordId !== "new") await original.refetch({ throwOnError: true }); }}>{null}</QueryState>
      <PlansFeedback operation={operation} error={editor.error} />
      <PlanStructureFields segments={segments} flows={flows} order={orderQuery.data} disabled={disabled} />
      <FormSection title="准备依据" description="各段拆分与合并前后的总量应一致。">{noteField(["evidence"], "原合同和运输组织依据", disabled)}</FormSection>
    </CorePage>
  </Form>;
}
