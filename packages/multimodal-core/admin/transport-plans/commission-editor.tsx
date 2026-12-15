/** 委托准备共用原企业合同、合作方和采购规则；保存草稿不向对方发出或替对方接受。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { PricingRulePage } from "../../src/billing/contracts";
import { OrderDocumentSchema } from "../../src/orders/contracts";
import { PlanRecordSchema, SaveCommission } from "../../src/transport-plans/contracts";
import { ProjectPlansOverview } from "../../src/transport-plans/project-contracts";
import { InlineControls, RepeaterAddButton, RepeaterFooter, RepeaterRemoveButton } from "../list-ui";
import { DirectorySelect } from "../transport-resources/fields";
import { CargoLinesEditor, dateField, destination, noteField, options, permit, PlanRecordChoice, PlansFeedback, quantityField, usePlanOperation, usePlansNavigation } from "./shared";

type Values = Record<string, unknown>;
function PurchaseRuleChoice({ enterpriseId, disabled, value, onChange }: { enterpriseId: string; disabled: boolean; value?: string; onChange?: (value: string) => void }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), { can } = usePlansNavigation();
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "commission-rules", enterpriseId, offset], enabled: can("billing:read"), queryFn: async ({ signal }) => PricingRulePage.parse(await request(`/enterprises/${enterpriseId}/billing/rules`, { signal, params: { state: "published", direction: "purchase", offset, limit: 20 } })) });
  const choices = query.data?.rows.map(value => ({ value: value.id, label: `${value.name} · 版本 ${value.version}` })) ?? [];
  if (value && !choices.some(option => option.value === value)) choices.push({ value, label: "原采购规则" });
  return <><InlineControls><Select value={value} onChange={onChange} disabled={disabled || !can("billing:read") || Boolean(query.error)} options={choices} />
    <Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页规则</Button><Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页规则</Button></InlineControls>
    {can("billing:read") ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState> : <Alert type="info" title="缺少原采购规则读取权限" />}</>;
}
const measurements = () => ({ quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null, distanceKm: null, storageStart: null, storageEnd: null, evidence: "" });
export function CommissionEditorPage() { const { params } = usePlansNavigation(); return <CommissionEditor key={`${params.enterpriseId}:${params.orderId}:${params.recordId}:${params.mode}`} />; }
function CommissionEditor() {
  const { params, can } = usePlansNavigation(), { enterpriseId, orderId, recordId, mode } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), initialized = useRef(false);
  const editing = mode === "edit", operation = usePlanOperation(editing ? recordId : undefined, enterpriseId);
  const orderQuery = useQuery({ queryKey: [...queryKey, "plans-order", enterpriseId, orderId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/order/${orderId}`, { signal }));
    if (record.kind !== "order" || record.value.id !== orderId || record.value.enterpriseId !== enterpriseId || record.value.payload.kind !== "transport") throw new Error("原运输合同不符"); return record.value;
  } });
  const projectId = orderQuery.data?.projectScope?.projectId;
  const projectPlans = useQuery({ queryKey: [...queryKey, "project-commission-plans", enterpriseId, projectId], enabled: Boolean(projectId), meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    ProjectPlansOverview.parse(await request(`/enterprises/${enterpriseId}/transport-projects/${projectId}/plans`, { signal })) });
  const original = useQuery({ queryKey: [...queryKey, "commission-edit", enterpriseId, recordId], enabled: recordId !== "new", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/commission/${recordId}`, { signal }));
    if (record.kind !== "commission" || record.value.enterpriseId !== enterpriseId || record.value.orderId !== orderId) throw new Error("原委托范围不符"); return record.value;
  } });
  const planId = Form.useWatch("planId", form) as string | undefined, arrangement = Form.useWatch("arrangement", form) as string | undefined;
  const legacyPlan = useQuery({ queryKey: [...queryKey, "plans-selected", enterpriseId, planId], enabled: Boolean(planId && orderQuery.data && !projectId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/plan/${planId}`, { signal }));
    if (record.kind !== "plan" || record.value.orderId !== orderId || record.value.state !== "confirmed") throw new Error("原确认计划不符"); return record.value;
  } });
  const selectedProjectPlan = projectPlans.data?.plans.find(value => value.id === planId && value.state === "confirmed" && value.bindings.some(binding => binding.orderId === orderId)),
    projectScope = orderQuery.data?.projectScope?.service,
    plan = projectId ? { ...projectPlans, data: selectedProjectPlan ? { ...selectedProjectPlan,
      segments: selectedProjectPlan.segments.filter(segment => projectScope?.category === "full_transport" || segment.id === projectScope?.segmentId) } : undefined } : legacyPlan;
  const previous = original.data, unavailable = !orderQuery.data || Boolean(orderQuery.error) || orderQuery.isFetching || recordId !== "new" && (!previous || Boolean(original.error) || original.isFetching);
  const editor = useCoreForm({ form, permissions: permit("plans:manage"), disabled: unavailable || operation.unknown || operation.busy || !operation.ready || Boolean(operation.receipt), onSave: async () => {
    if (unavailable || !plan.data || plan.isFetching || plan.error || editing && previous?.state !== "draft") throw new Error("原委托或当前计划不可办理");
    const values = form.getFieldsValue(true);
    return operation.execute(`/enterprises/${enterpriseId}/commissions`, SaveCommission.parse({ ...values, operationId: crypto.randomUUID(), orderId,
      expectedRevision: editing ? previous!.revision : 0, ...(editing ? { id: previous!.id } : {}), baseCommissionId: editing ? previous!.baseCommissionId : previous?.id ?? null,
      supplierPartyId: values.arrangement === "self" ? null : values.supplierPartyId, pricingLines: values.arrangement === "self" ? [] : values.pricingLines }));
  } });
  useEffect(() => {
    if (initialized.current || unavailable) return;
    form.setFieldsValue(previous ? { planId: previous.planId, segmentId: previous.segmentId, arrangement: previous.arrangement, supplierPartyId: previous.supplier?.id ?? null,
      cargo: previous.cargo, pricingLines: previous.pricingLines, evidenceRequirements: previous.evidenceRequirements, responsibility: previous.responsibility, evidence: previous.evidence }
      : { planId: undefined, segmentId: undefined, arrangement: "self", supplierPartyId: null, cargo: [], pricingLines: [], evidenceRequirements: "", responsibility: "", evidence: "" });
    initialized.current = true; editor.markClean();
  }, [unavailable, previous]);
  const disabled = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || !can("plans:manage");
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: projectId ? "返回项目计划" : "返回合同运输", slot: "navigation", to: projectId
    ? destination("transport-project-plans", { enterpriseId, projectId }) : destination("transport-plans-order", { enterpriseId, orderId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看委托并确认发出", to: destination("transport-plans-detail", { enterpriseId, kind: "commission", recordId: operation.receipt.records[0].id }) });
  else actions.push({ id: "save", kind: "save", label: "保存委托草稿", intent: "save", form, onSave: editor.submit, disabled, permissions: permit("plans:manage"), emphasis: "primary" });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="准备分段委托" actions={actions}>
      <QueryState loading={orderQuery.isPending || recordId !== "new" && original.isPending} error={orderQuery.error || original.error} onRetry={async () => { await orderQuery.refetch({ throwOnError: true }); if (recordId !== "new") await original.refetch({ throwOnError: true }); }}>{null}</QueryState>
      <PlansFeedback operation={operation} error={editor.error} />
      <FormSection title="承运范围" description="自营不产生采购应付。外委需由承运方接受。"><Form.Item name="planId" label="已确认计划" rules={[{ required: true }]}>{projectId
        ? <Select disabled={disabled || projectPlans.isFetching || Boolean(projectPlans.error)} options={projectPlans.data?.plans.filter(value => value.state === "confirmed" && value.bindings.some(binding => binding.orderId === orderId)).map(value => ({ value: value.id, label: `项目共同计划 ${value.version}` }))} />
        : <PlanRecordChoice enterpriseId={enterpriseId} orderId={orderId} kind="plan" state="confirmed" disabled={disabled} />}</Form.Item>
        {projectId && <QueryState loading={projectPlans.isPending} error={projectPlans.error} onRetry={() => projectPlans.refetch({ throwOnError: true })}>{null}</QueryState>}
        {planId && <QueryState loading={plan.isPending} error={plan.error} onRetry={() => plan.refetch({ throwOnError: true })}>{null}</QueryState>}
        <Form.Item name="segmentId" label="原运输段" rules={[{ required: true }]}><Select disabled={disabled || !plan.data} options={plan.data?.segments.map(value => ({ value: value.id, label: value.title }))} /></Form.Item>
        <Form.Item name="cargo" label="本次委托数量" data-wide="" rules={[{ required: true }]}><CargoLinesEditor order={orderQuery.data} disabled={disabled} /></Form.Item>
        <Form.Item name="arrangement" label="执行安排" rules={[{ required: true }]}><Select disabled={disabled} options={options({ self: "本企业自营", delegated: "委托合作承运方" })} /></Form.Item>
        {arrangement === "delegated" && <Form.Item name="supplierPartyId" label="本企业原合作承运方" rules={[{ required: true }]}><DirectorySelect enterpriseId={enterpriseId} kind="carrier" disabled={disabled} /></Form.Item>}
      </FormSection>
      {arrangement === "delegated" && <FormSection title="原采购价与计量"><Form.List name="pricingLines">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`采购费用 ${field.name + 1}`}>
        <Form.Item hidden name={[field.name, "lineId"]}><Input /></Form.Item>
        <Form.Item name={[field.name, "ruleId"]} label="原已发布采购规则" rules={[{ required: true }]}><PurchaseRuleChoice enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
        {[["quantity", "计费数量"], ["weightTonnes", "计费重量（吨）"], ["actualWeightKg", "实际重量（千克）"], ["volumeCubicMetres", "体积（立方米）"], ["distanceKm", "距离（千米）"]].map(([key, label]) => quantityField([field.name, "measurements", key], label, disabled))}
        {dateField([field.name, "measurements", "storageStart"], "仓储起算", disabled, false)}{dateField([field.name, "measurements", "storageEnd"], "仓储截止", disabled, false)}{noteField([field.name, "measurements", "evidence"], "计量依据", disabled)}
        <RepeaterFooter><RepeaterRemoveButton disabled={disabled} onClick={() => remove(field.name)}>移除此费用</RepeaterRemoveButton></RepeaterFooter>
      </FormSection>)}<RepeaterAddButton disabled={disabled || fields.length >= 100} onClick={() => add({ lineId: crypto.randomUUID(), ruleId: undefined, measurements: measurements() })}>添加采购费用</RepeaterAddButton></>}</Form.List></FormSection>}
      <FormSection title="责任与依据">{noteField(["responsibility"], "双方责任与约定", disabled)}{noteField(["evidenceRequirements"], "接收及交接证据要求", disabled)}{noteField(["evidence"], "委托准备依据", disabled)}</FormSection>
    </CorePage>
  </Form>;
}
