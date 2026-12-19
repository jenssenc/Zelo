import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordDetailStack } from "@rental-os/platform-admin/ui";
import { DecideMerchantBinding, Id, MerchantBindingDetail } from "../../../src/integrations/payments/contracts";
import { at, bindingStates, destination, merchantPath, noteField, PaymentFeedback, permit, providerLabels, textField, usePaymentNavigation, usePaymentOperation } from "./shared";
type Values = { evidence?: string; itemId?: string };
export function PaymentMerchantDetailPage() { const { params } = usePaymentNavigation(), { queryKey } = useCoreRequest(); return <Detail key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={Id.parse(params.bindingId)} />; }
function Detail({ enterpriseId, id }: { enterpriseId: string; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = usePaymentNavigation(), [form] = Form.useForm<Values>(), [basis, setBasis] = useState<number>(), operation = usePaymentOperation(enterpriseId, id);
  const query = useQuery({ queryKey: [...queryKey, "payment-merchant-detail", enterpriseId, id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = MerchantBindingDetail.parse(await request(merchantPath(enterpriseId, id), { signal })); if (value.binding.enterpriseId !== enterpriseId || value.binding.id !== id) throw new Error("原商户绑定不符"); return value;
  } });
  const detail = query.error || query.isFetching ? undefined : query.data, binding = detail?.binding, active = binding?.state === "active", changed = Boolean(binding && basis !== undefined && basis !== binding.revision);
  const disabled = !binding || changed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("payment-integrations:verify"), disabled: disabled || !can("payment-integrations:verify"), onSave: async (values: Values) => {
    if (!binding || disabled) throw new Error("当前商户不可办理");
    return operation.execute(`${merchantPath(enterpriseId, id)}/${active ? "disable" : "activate"}`, DecideMerchantBinding.parse({ operationId: crypto.randomUUID(), expectedRevision: binding.revision, evidence: values.evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业商户", slot: "navigation", to: destination("payment-merchants", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理", disabled: operation.busy, execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else {
    actions.push({ id: "refresh", kind: "command", label: "读取当前资料", disabled: operation.busy || editor.busy || !operation.ready,
      confirmation: editor.dirty ? "清除未提交输入，并读取当前商户？" : undefined, execute: async () => { await query.refetch({ throwOnError: true }); if (operation.receipt) operation.prepareNext(); form.resetFields(); setBasis(undefined); editor.markClean(); } });
    if (!operation.receipt) {
      if (!active) actions.push({ id: "edit", kind: "navigate", label: "修订草稿", disabled, permissions: permit("payment-integrations:manage"), to: destination("payment-merchant-edit", { enterpriseId, bindingId: id }) });
      actions.push({ id: "decide", kind: "command", label: active ? "停用新增收款" : "核验并启用商户", disabled, pending: editor.busy, permissions: permit("payment-integrations:verify"), emphasis: active ? undefined : "primary",
        confirmation: active ? "确认停止此绑定的新增收款？已发出的收款仍保留原号与占额。" : "确认按当前真实签约、企业账户和底座配置核验启用？", confirmTone: active ? "danger" : undefined,
        execute: async () => editor.submit(await form.validateFields()) });
      actions.push({ id: "lookup", kind: "command", label: "查看原子单", disabled: !binding || operation.busy || editor.busy,
        execute: async () => { const value = await form.validateFields(["itemId"]); navigate("payment-original", { enterpriseId, bindingId: id, itemId: Id.parse(value.itemId) }); } });
    }
  }
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={(...values) => { setBasis(value => value ?? binding?.revision); editor.formProps.onValuesChange?.(...values); }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={binding?.name ?? "企业商户"} status={binding ? bindingStates[binding.state] : undefined} onBack={() => navigate("payment-merchants", { enterpriseId })}
      header={<CorePage<Values> title={binding?.name ?? "企业商户"} actions={actions}>{null}</CorePage>}>
      <PaymentFeedback operation={operation} error={editor.error} />{changed && <Alert type="warning" title="原版本已变化" description="请重新读取后办理。" />}
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{binding && detail && <RecordDetailStack>
        {detail.readiness.state === "not_connected" && <Alert type="warning" title="新增渠道收款尚未就绪" description={`${detail.readiness.reasons.join("；")}。可继续原财务人工收款办理。`} />}
        {!operation.receipt && !operation.unknown && can("payment-integrations:verify") && <ListSection title="本次办理">{noteField(["evidence"], "核验或停用依据", disabled || editor.busy)}</ListSection>}
        <ListSection title="商户身份"><p>{providerLabels[binding.provider]} · 商户 {binding.merchantId} · 应用 {binding.appId}</p><p>账户引用 {binding.accountId}</p>
          <p>原配置 {binding.configurationId} · 版本 {binding.configurationVersion}</p><p>本企业渠道引用 multimodal-payment:{binding.id}</p><p>登记依据：{binding.evidence}</p>
        </ListSection>
        <ListSection title="原核验依据">{binding.verification ? <><p>{binding.verification.legalName} · {binding.verification.creditCode}</p><p>账户名称 {binding.verification.accountName} · 账户版本 {binding.verification.accountRevision}</p>
          <p>核验引用 {binding.verification.reference} · 来源版本 {binding.verification.sourceVersion}</p><p>核验人 {binding.verification.verifiedBy} · {at(binding.verification.verifiedAt)}</p><p>签约单次收款上限 {binding.verification.maximumAmount} CNY</p></> : <p>尚未取得真实商户核验。</p>}</ListSection>
        {!operation.receipt && !operation.unknown && <ListSection title="原号恢复">{textField(["itemId"], "原付款子单ID", 36, disabled, false)}<p>读取原子单后可申请原号查单。结果未知仍保留原操作与占额。</p></ListSection>}
      </RecordDetailStack>}</QueryState>
    </RecordDetailLayout>
  </Form>;
}
