/** 应急表单嵌入原异常页面；预案不代表执行，保全实际记录等待客户后补确认，未知结果沿原操作恢复。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { EMERGENCY_MEASURES, EMERGENCY_SCENARIOS, EmergencyPlanOptionsSchema, EmergencyPreparationSchema, RecordEmergency, SaveEmergencyPlan, type EmergencyPlan } from "../../src/exceptions/emergency-contracts";
import { dateField, destination, ExceptionsFeedback, noteField, options, permit, quantityField, textField, useExceptionOperation, useExceptionsNavigation } from "./shared";
type Values = Record<string, unknown>;
export function EmergencyEditor({ incidentId, plan, onBack }: { incidentId?: string; plan?: EmergencyPlan; onBack?: () => void }) {
  const { params, navigate } = useExceptionsNavigation(), { enterpriseId, side } = params, orderId = plan?.orderId ?? params.orderId,
    { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const query = useQuery({ queryKey: [...queryKey, "exception-emergency-editor", enterpriseId, incidentId ?? orderId, plan?.revision], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (incidentId) {
        const data = EmergencyPreparationSchema.parse(await request(`/enterprises/${enterpriseId}/transport-incidents/${incidentId}/emergency-preparation`, { signal }));
        if (data.incidentId !== incidentId) throw new Error("原异常范围已变化"); return { kind: "record" as const, data };
      }
      const data = EmergencyPlanOptionsSchema.parse(await request(`/enterprises/${enterpriseId}/transport-emergency-plan-options`, { signal, params: { orderId } }));
      if (data.orderId !== orderId) throw new Error("原合同预案范围不符"); return { kind: "plan" as const, data };
    } });
  const scopeOrderId = query.data?.data.orderId ?? orderId, operation = useExceptionOperation(plan?.id ?? scopeOrderId ?? incidentId!, enterpriseId, !plan),
    unavailable = !query.data || query.isFetching || Boolean(query.error) || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("exceptions:manage"), disabled: unavailable, onSave: async values => {
    if (unavailable || !query.data) throw new Error("请先读取原应急范围"); const base = { operationId: crypto.randomUUID(), evidence: values.evidence };
    if (query.data.kind === "record") {
      const { data } = query.data, amounts = values.amounts as Record<string, unknown> | undefined, source = data.plans.find(value => value.id === values.planId);
      return operation.execute(`/enterprises/${enterpriseId}/transport-emergencies`, RecordEmergency.parse({ ...base,
        incidentId, expectedIncidentRevision: data.incidentRevision, scenario: values.scenario, plan: source ? { id: source.id, revision: source.revision } : null,
        cargo: data.cargo.filter(line => amounts?.[line.lineId] !== undefined && amounts[line.lineId] !== "" && amounts[line.lineId] !== null)
          .map(line => ({ lineId: line.lineId, unit: line.unit, quantity: amounts![line.lineId] })),
        reason: values.reason, responsibleName: values.responsibleName, measures: values.measures, nextArrangement: values.nextArrangement,
        confirmationDueAt: values.confirmationDueAt, confirmationDeadlineEvidence: values.confirmationDeadlineEvidence }));
    }
    return operation.execute(`/enterprises/${enterpriseId}/transport-emergency-plans`, SaveEmergencyPlan.parse({ ...base, orderId: scopeOrderId,
      expectedOrderRevision: query.data.data.orderRevision, ...(plan ? { id: plan.id } : {}), expectedRevision: plan?.revision ?? 0,
      title: values.title, waybillId: plan?.waybillId ?? values.waybillId ?? null, lineIds: values.lineIds, scenarios: values.scenarios,
      validFrom: values.validFrom, validUntil: values.validUntil, responsibleName: values.responsibleName, triggers: values.triggers,
      measures: values.plannedMeasures, escalation: values.escalation, customerNotice: values.customerNotice }));
  } });
  const disabled = unavailable || editor.busy, actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "command", label: "返回原事项", slot: "navigation",
    disabled: operation.busy || operation.unknown || editor.busy, ...(editor.dirty ? { confirmation: "尚有未提交的应急内容，确认放弃本次填写并返回？" } : {}),
    execute: async () => { if (onBack) onBack(); else navigate("exceptions-order", { enterpriseId, orderId: scopeOrderId, side }); } }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看已存原记录", to: destination("exceptions-detail", {
    enterpriseId, recordId: operation.receipt.records[0].id, kind: operation.receipt.records[0].kind }) });
  else actions.push({ id: "save", kind: "command", label: incidentId ? "登记实际保全措施" : "保存预案草稿", emphasis: "primary", permissions: permit("exceptions:manage"), disabled,
    confirmation: incidentId ? "登记已经发生的保全措施并通知客户后补确认。涉及改约、数量、费用的办理仍沿各自原业务。" : "保存本企业应急预案草稿，启用须另行人工核定。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps} initialValues={plan ? { ...plan, plannedMeasures: plan.measures } : { measures: [{}] }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={incidentId ? "记录紧急保全" : "应急预案"} actions={actions}>
      <ExceptionsFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {query.data?.kind === "plan" && <ListSection title="预案范围与处置安排">
        {textField(["title"], "预案名称", 160, disabled)}
        <Form.Item name="waybillId" label="适用本方运输段（合同方可留空）" rules={[{ required: side === "supplier" }]}><Select disabled={disabled || Boolean(plan)} allowClear
          options={query.data.data.waybills.map(value => ({ value: value.id, label: value.number }))} /></Form.Item>
        <Form.Item name="lineIds" label="原合同货物行" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled}
          options={query.data.data.cargo.map(value => ({ value: value.lineId, label: `${value.title} · ${value.unit}` }))} /></Form.Item>
        <Form.Item name="scenarios" label="适用场景" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled} options={options(EMERGENCY_SCENARIOS)} /></Form.Item>
        {dateField(["validFrom"], "适用起点", disabled)}{dateField(["validUntil"], "适用截止", disabled)}
        {noteField(["triggers"], "触发依据与现场核实要求", disabled)}{noteField(["plannedMeasures"], "预定保全措施", disabled)}
        {noteField(["escalation"], "救援联络与上报安排", disabled)}{noteField(["customerNotice"], "客户告知与后补确认安排", disabled)}
      </ListSection>}
      {query.data?.kind === "record" && <>
        <ListSection title="原异常与实际保全范围"><Alert type="info" title="只登记实际发生的措施" description={`原异常发生于 ${query.data.data.occurredAt}。救援系统尚未连接，记录不表示指令已下发。`} />
          <Form.Item name="scenario" label="实际场景" rules={[{ required: true }]}><Select disabled={disabled} options={options(EMERGENCY_SCENARIOS)} /></Form.Item>
          <Form.Item name="planId" label="依据原预案（临场措施可留空并说明理由）"><Select disabled={disabled} allowClear
            options={query.data.data.plans.map(value => ({ value: value.id, label: `${value.title} · 修订 ${value.revision}` }))} /></Form.Item>
          {query.data.data.cargo.map(line => quantityField(["amounts", line.lineId], `${line.title}（${line.unit}，本范围最多 ${line.quantity}，无涉留空）`, disabled))}
          {noteField(["reason"], "紧急事由及无法事先确认的实际依据", disabled)}
        </ListSection>
        <ListSection title="逐项实际措施"><Form.List name="measures">{(fields, { add, remove }) => <>
          {fields.map((item, index) => <ListSection key={item.key} title={`措施 ${index + 1}`}>
            <Form.Item name={[item.name, "kind"]} label="措施类别" rules={[{ required: true }]}><Select disabled={disabled} options={options(EMERGENCY_MEASURES)} /></Form.Item>
            {noteField([item.name, "description"], "实际采取措施", disabled)}{textField([item.name, "performedBy"], "实际处置人", 160, disabled)}
            {dateField([item.name, "occurredAt"], "实际发生时间", disabled)}{noteField([item.name, "evidence"], "现场原件及来源", disabled)}
            <Button disabled={disabled || fields.length <= 1} onClick={() => remove(item.name)}>移除此项填写</Button>
          </ListSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({})}>添加实际措施</Button>
        </>}</Form.List></ListSection>
        <ListSection title="后补确认与下一安排">{noteField(["nextArrangement"], "后续安排与待办理事项", disabled)}
          {dateField(["confirmationDueAt"], "后补确认原期限", disabled)}{noteField(["confirmationDeadlineEvidence"], "期限原依据", disabled)}
        </ListSection>
      </>}
      <ListSection title="责任与来源">{textField(["responsibleName"], "本企业负责人员", 160, disabled)}{noteField(["evidence"], "本次来源与依据", disabled)}</ListSection>
    </CorePage>
  </Form>;
}
