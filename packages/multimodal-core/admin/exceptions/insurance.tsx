/** 保单登记和原覆盖摘要复用公共表单/详情；不把草稿、核验或外部连接混为承保结果。 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { InsuranceCoverageSchema, InsuranceOptionsSchema, SaveInsurancePolicy, type InsurancePolicy } from "../../src/exceptions/insurance-contracts";
import { dateField, destination, ExceptionsFeedback, noteField, permit, quantityField, textField, useExceptionOperation, useExceptionsNavigation } from "./shared";
type Values = Record<string, unknown>;
export function InsuranceEditor({ policy, onBack }: { policy?: InsurancePolicy; onBack?: () => void }) {
  const { params, navigate } = useExceptionsNavigation(), { enterpriseId } = params, orderId = policy?.orderId ?? params.orderId,
    { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useExceptionOperation(policy?.id ?? orderId, enterpriseId, !policy);
  const query = useQuery({ queryKey: [...queryKey, "exception-policy-options", enterpriseId, orderId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = InsuranceOptionsSchema.parse(await request(`/enterprises/${enterpriseId}/transport-insurance/options`, { signal, params: { orderId, scope: "contract" } }));
    if (result.orderId !== orderId) throw new Error("原合同保险范围不符"); return result;
  } });
  useEffect(() => { if (policy) form.setFieldsValue({ ...policy, planId: policy.plan.id, segmentIds: policy.plan.segments.map(value => value.id),
    amounts: Object.fromEntries(policy.cargo.map(value => [value.lineId, value.quantity])) }); }, [form, policy]);
  const planId = Form.useWatch("planId", form) as string | undefined, plan = query.data?.plans.find(value => value.id === planId),
    unavailable = !query.data || Boolean(query.error) || query.isFetching || operation.unknown || !operation.ready || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("exceptions:manage"), disabled: unavailable, onSave: async values => {
    if (!query.data || !plan || unavailable) throw new Error("请重新取得本合同当前已确认计划");
    const amounts = values.amounts as Record<string, unknown> | undefined;
    return operation.execute(`/enterprises/${enterpriseId}/transport-insurance`, SaveInsurancePolicy.parse({ operationId: crypto.randomUUID(),
      ...(policy ? { id: policy.id } : {}), expectedRevision: policy?.revision ?? 0, orderId, expectedOrderRevision: query.data.orderRevision,
      scope: "contract", shareCoverageWithProject: false, planId: plan.id, expectedPlanRevision: plan.revision, segmentIds: values.segmentIds,
      cargo: query.data.cargo.filter(line => amounts?.[line.lineId] !== undefined && amounts[line.lineId] !== "" && amounts[line.lineId] !== null)
        .map(line => ({ lineId: line.lineId, unit: line.unit, quantity: amounts![line.lineId] })),
      policyNumber: values.policyNumber, insurer: values.insurer, policyholder: values.policyholder, insured: values.insured, currency: "CNY", insuredValue: values.insuredValue,
      validFrom: values.validFrom, validUntil: values.validUntil, issuedAt: values.issuedAt, insuranceType: values.insuranceType,
      deductible: values.deductible, exclusions: values.exclusions, claimInstructions: values.claimInstructions, policyEvidence: values.policyEvidence }));
  } });
  const disabled = unavailable || editor.busy, actions: CoreAdminPageAction<Values>[] = [onBack
    ? { id: "back", kind: "command", label: "返回原件详情", slot: "navigation", disabled: operation.unknown || operation.busy || editor.busy,
      ...(editor.dirty ? { confirmation: "尚有未保存的保单内容，确认放弃本次编辑并返回？" } : {}), execute: async () => { onBack(); } }
    : { id: "back", kind: "navigate", label: "签收与异常", slot: "navigation", to: destination("exceptions-order", { enterpriseId, orderId, side: "owner" }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看原登记结果", execute: async () => {
    const record = operation.receipt!.records[0]; navigate("exceptions-detail", { enterpriseId, kind: record.kind, recordId: record.id });
  } });
  else actions.push({ id: "save", kind: "command", label: "保存保单草稿", permissions: permit("exceptions:manage"), disabled, pending: editor.busy, emphasis: "primary",
    confirmation: "按原件登记本合同覆盖范围，保存后仍须核验保险人凭据。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="登记原保单" actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      <ListSection title="保单原件">
        {textField(["policyNumber"], "保单号", 160, disabled)}{textField(["insuranceType"], "险种", 160, disabled)}
        {(["insurer", "policyholder", "insured"] as const).map((key, index) => <ListSection key={key} title={["保险人", "投保人", "被保险人"][index]}>
          {textField([key, "legalName"], "名称", 160, disabled)}{noteField([key, "identityEvidence"], "主体身份依据", disabled)}</ListSection>)}
        {quantityField(["insuredValue"], "保险价值（CNY，最多两位小数）", disabled)}
        {dateField(["issuedAt"], "原件签发时间", disabled)}{dateField(["validFrom"], "保险开始", disabled)}{dateField(["validUntil"], "保险截止", disabled)}
        {noteField(["deductible"], "免赔条款（无免赔也须按原件明确填写）", disabled)}{noteField(["exclusions"], "除外条款", disabled)}
        {noteField(["claimInstructions"], "理赔所需资料与时效依据", disabled)}{noteField(["policyEvidence"], "保单原件依据", disabled)}
      </ListSection>
      <ListSection title="实际覆盖范围"><Form.Item name="planId" label="原已确认计划" rules={[{ required: true }]}><Select disabled={disabled}
        options={query.data?.plans.map(value => ({ value: value.id, label: `计划版本 ${value.version} · 修订 ${value.revision}` }))} onChange={() => form.setFieldValue("segmentIds", [])} /></Form.Item>
        <Form.Item name="segmentIds" label="原件覆盖段" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled || !plan}
          options={plan?.segments.map(value => ({ value: value.id, label: value.title }))} /></Form.Item>
        {query.data?.cargo.map(line => quantityField(["amounts", line.lineId], `${line.title}（${line.unit}，原约定 ${line.quantity}，未覆盖留空）`, disabled))}
      </ListSection>
    </CorePage></Form>;
}
export function InsuranceCoveragePanel({ enterpriseId, orderId }: { enterpriseId: string; orderId: string }) {
  const { request, queryKey } = useCoreRequest(), query = useQuery({ queryKey: [...queryKey, "exception-insurance-coverage", enterpriseId, orderId], queryFn: async ({ signal }) =>
    InsuranceCoverageSchema.parse(await request(`/enterprises/${enterpriseId}/transport-insurance/coverage`, { signal, params: { orderId } })) });
  const labels = { documented_scope: "原件已核覆盖范围", pending_verification: "待核验原件", uncovered: "未覆盖" };
  return <ListSection title="逐段保险覆盖"><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data?.segments.map(segment => <ListSection key={segment.segmentId} title={segment.title}><Table rowKey="lineId" pagination={false} dataSource={segment.cargo} columns={[
      { title: "货物", dataIndex: "title" }, { title: "数量", dataIndex: "quantity" }, { title: "单位", dataIndex: "unit" }, { title: "覆盖", key: "status", render: (_, line) => labels[line.status] },
      { title: "保单", key: "policy", render: (_, line) => line.policies.map(value => `${value.insurer} · ${value.policyNumber}；免赔：${value.deductible}；除外：${value.exclusions}`).join("；") || "尚无相符保单" }
    ]} /></ListSection>)}{query.data?.warnings.map((title, index) => <Alert key={index} type="info" title={title} />)}
  </QueryState></ListSection>;
}
