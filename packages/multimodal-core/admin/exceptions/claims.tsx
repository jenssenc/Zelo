/** 索赔申请表绑定原异常准备结果；金额为原材料登记，客户确认及费用处理分别办理。 */
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ClaimFinanceStatusSchema, ClaimPreparationSchema, SubmitSupplierRecovery, SubmitTransportClaim } from "../../src/exceptions/claim-contracts";
import { Alert } from "@rental-os/platform-admin/core";
import { dateField, ExceptionsFeedback, noteField, permit, quantityField, useExceptionOperation, useExceptionsNavigation } from "./shared";
type Values = Record<string, unknown>;
export function ClaimEditor({ incidentId, recovery, onBack }: { incidentId: string; recovery: boolean; onBack: () => void }) {
  const { params, navigate } = useExceptionsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const query = useQuery({ queryKey: [...queryKey, "exception-claim-preparation", enterpriseId, incidentId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const data = ClaimPreparationSchema.parse(await request(`/enterprises/${enterpriseId}/transport-incidents/${incidentId}/claim-preparation`, { signal }));
    if (data.incidentId !== incidentId) throw new Error("原异常索赔范围不符"); return data;
  } });
  const operation = useExceptionOperation(query.data?.orderId ?? incidentId, enterpriseId, true),
    unavailable = !query.data || Boolean(query.error) || query.isFetching || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("exceptions:manage"), disabled: unavailable, onSave: async values => {
    if (!query.data || unavailable) throw new Error("请先读取原异常资料");
    const amounts = values.amounts as Record<string, unknown> | undefined, policy = query.data.policies.find(value => value.id === values.policyId),
      source = query.data.confirmedClaims.find(value => value.id === values.relatedClaimId), commission = query.data.commissions.find(value => value.id === values.commissionId),
      fields = { operationId: crypto.randomUUID(), incidentId, expectedIncidentRevision: query.data.incidentRevision,
        requestedAmount: values.requestedAmount, currency: "CNY", reason: values.reason, evidence: values.evidence, originEvidence: values.originEvidence,
        deadlineAt: values.deadlineAt ?? null, deadlineEvidence: values.deadlineEvidence, policy: policy ? { id: policy.id, revision: policy.revision } : null,
        cargo: query.data.cargo.filter(line => amounts?.[line.lineId] !== undefined && amounts[line.lineId] !== null && amounts[line.lineId] !== "")
          .map(line => ({ lineId: line.lineId, unit: line.unit, quantity: amounts![line.lineId] })) };
    return operation.execute(`/enterprises/${enterpriseId}/${recovery ? "transport-recoveries" : "transport-claims"}`,
      recovery ? SubmitSupplierRecovery.parse({ ...fields, relatedClaimId: source?.id, expectedRelatedClaimRevision: source?.revision,
        commissionId: commission?.id, expectedCommissionRevision: commission?.revision }) : SubmitTransportClaim.parse(fields));
  } });
  const disabled = unavailable || editor.busy, actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "command", label: "返回原异常", slot: "navigation", disabled: operation.unknown || operation.busy || editor.busy,
    ...(editor.dirty ? { confirmation: "尚有未提交的索赔内容，确认放弃本次填写并返回？" } : {}), execute: async () => { onBack(); } }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看申请", execute: async () => {
    const record = operation.receipt!.records[0]; navigate("exceptions-detail", { enterpriseId, kind: record.kind, recordId: record.id });
  } });
  else actions.push({ id: "submit", kind: "command", label: recovery ? "登记供应商追偿申请" : "登记客户赔付申请", emphasis: "primary", permissions: permit("exceptions:manage"), disabled,
    confirmation: "申请仅登记实际材料，责任及精确金额仍须双方确认，后续费用沿原财务办理。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={recovery ? "供应商追偿申请" : "客户赔付申请"} actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      <ListSection title="原异常与实际依据">
        {query.data?.cargo.map(line => quantityField(["amounts", line.lineId], `${line.title}（${line.unit}，本合同 ${line.quantity}，无涉留空）`, disabled))}
        {quantityField(["requestedAmount"], "申请金额（CNY，两位小数）", disabled)}{noteField(["reason"], "申请理由", disabled)}
        {noteField(["originEvidence"], "原申请及申请人身份依据", disabled)}{noteField(["evidence"], "货损、交接及责任调查材料", disabled)}
        {dateField(["deadlineAt"], "原约定时限（未知留空）", disabled, false)}{noteField(["deadlineEvidence"], "期限原依据（未知明确说明）", disabled)}
        <Form.Item name="policyId" label="关联准确已核保单（可选）"><Select allowClear disabled={disabled}
          options={query.data?.policies.map(value => ({ value: value.id, label: `${value.policyNumber} · 修订 ${value.revision}` }))} /></Form.Item>
        {recovery && <><Form.Item name="relatedClaimId" label="本异常客户已确认赔付" rules={[{ required: true }]}><Select disabled={disabled}
          options={query.data?.confirmedClaims.map(value => ({ value: value.id, label: `${value.amount} CNY · 修订 ${value.revision}` }))} /></Form.Item>
          <Form.Item name="commissionId" label="真实已接受采购委托" rules={[{ required: true }]}><Select disabled={disabled}
            options={query.data?.commissions.map(value => ({ value: value.id, label: `${value.title} · ${value.supplier}` }))} /></Form.Item></>}
      </ListSection>
    </CorePage></Form>;
}
export function ClaimFinancePanel({ enterpriseId, claimId, revision }: { enterpriseId: string; claimId: string; revision: number }) {
  const { request, queryKey } = useCoreRequest(), query = useQuery({ queryKey: [...queryKey, "exception-claim-finance", enterpriseId, claimId, revision], queryFn: async ({ signal }) => {
    const data = ClaimFinanceStatusSchema.parse(await request(`/enterprises/${enterpriseId}/transport-claims/${claimId}/finance`, { signal }));
    if (data.claimId !== claimId || data.claimRevision !== revision) throw new Error("索赔版本已变化，请重读原详情"); return data;
  } });
  return <ListSection title="原费用状态"><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <><Alert type="info" title={query.data.status === "available" ? "原费用观察已取得" : query.data.status === "not_ready" ? "金额尚未双方确认" : "原赔付/追偿费用尚未接通"} description={query.data.evidence} />
      {query.data.charges.map(value => <Alert key={value.id} type="info" title={`${value.amount} ${value.currency}`} description={`${value.state} · 原费用 ${value.id} · 修订 ${value.revision}`} />)}</>}
  </QueryState></ListSection>;
}
