/** 草稿不启用渠道；字段选择来自当前原配置/账户，提交仍由服务逐项复权。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, Select } from "@rental-os/platform-admin/ui";
import { Id, MerchantBindingDetail, MerchantBindingFields, PaymentIntegrationCatalog, SaveMerchantBinding } from "../../../src/integrations/payments/contracts";
import { destination, merchantPath, noteField, PaymentFeedback, permit, providerLabels, textField, usePaymentNavigation, usePaymentOperation } from "./shared";
type Values = Record<string, unknown>;
export function PaymentMerchantEditorPage() { const { params } = usePaymentNavigation(), { queryKey } = useCoreRequest(); return <Editor key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={params.bindingId === "new" ? "new" : Id.parse(params.bindingId)} />; }
function Editor({ enterpriseId, id }: { enterpriseId: string; id: string }) {
  const isNew = id === "new", { request, queryKey } = useCoreRequest(), { can, navigate } = usePaymentNavigation(), [form] = Form.useForm<Values>(), initialized = useRef(false), [basis, setBasis] = useState<number>();
  const operation = usePaymentOperation(enterpriseId, isNew ? undefined : id), query = useQuery({ queryKey: [...queryKey, "payment-merchant-edit", enterpriseId, id], enabled: !isNew, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => { const value = MerchantBindingDetail.parse(await request(merchantPath(enterpriseId, id), { signal })); if (value.binding.enterpriseId !== enterpriseId || value.binding.id !== id) throw new Error("原商户绑定不符"); return value; } });
  const catalog = useQuery({ queryKey: [...queryKey, "payment-merchant-catalog", enterpriseId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => PaymentIntegrationCatalog.parse(await request(`/enterprises/${enterpriseId}/payment-merchant-catalog`, { signal })) });
  const previous = query.error ? undefined : query.data, changed = Boolean(previous && initialized.current && previous.binding.revision !== basis);
  const disabled = !can("payment-integrations:manage") || !isNew && (!previous || query.isFetching || previous.binding.state === "active") || !catalog.data || catalog.isFetching || Boolean(catalog.error)
    || changed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("payment-integrations:manage"), disabled, onSave: async (values: Values) => {
    if (disabled) throw new Error("当前商户不可保存"); const all = { ...form.getFieldsValue(true), ...values }, fields = Object.fromEntries(Object.keys(MerchantBindingFields.shape).map(key => [key, all[key]]));
    return operation.execute(merchantPath(enterpriseId), SaveMerchantBinding.parse({ ...fields, operationId: crypto.randomUUID(), ...(isNew ? {} : { id }), expectedRevision: previous?.binding.revision ?? 0 }));
  } });
  const populate = (value?: MerchantBindingDetail) => { form.resetFields(); if (value) form.setFieldsValue(MerchantBindingFields.parse(Object.fromEntries(Object.keys(MerchantBindingFields.shape).map(key => [key, value.binding[key as keyof typeof value.binding]])))); setBasis(value?.binding.revision); initialized.current = true; editor.markClean(); };
  useEffect(() => { if (!initialized.current && (isNew || previous) && !operation.unknown) populate(previous); }, [isNew, previous, operation.unknown]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业商户", slot: "navigation", to: destination("payment-merchants", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理", disabled: operation.busy, execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (operation.receipt) actions.push({ id: "detail", kind: "command", label: "读取已保存商户", execute: async () => navigate("payment-merchant-detail", { enterpriseId, bindingId: operation.receipt!.bindingId }) });
  else actions.push({ id: "save", kind: "command", label: "保存商户草稿", permissions: permit("payment-integrations:manage"), emphasis: "primary", disabled, pending: editor.busy,
    confirmation: "确认保存商户草稿？保存后须另行核验启用。", execute: async () => editor.submit(await form.validateFields()) });
  if (!isNew && !operation.unknown && !operation.receipt) actions.push({ id: "reload", kind: "command", label: "重新读取", disabled: operation.busy || editor.busy, confirmation: editor.dirty ? "清除未保存输入并读取当前版本？" : undefined,
    execute: async () => { const result = await query.refetch({ throwOnError: true }); await catalog.refetch({ throwOnError: true }); populate(result.data); } });
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={isNew ? "登记企业商户" : "修订商户草稿"} actions={actions} summary="商户与本企业法律主体、自有账户逐项核定。历史绑定身份保留，变更须登记新的绑定。">
      <PaymentFeedback operation={operation} error={editor.error} />{changed && <Alert type="warning" title="原版本已变化" description="请重新读取后办理。" />}
      <QueryState loading={!isNew && (query.isPending || query.isFetching) || catalog.isPending || catalog.isFetching} error={query.error || catalog.error} onRetry={async () => { if (!isNew) await query.refetch({ throwOnError: true }); await catalog.refetch({ throwOnError: true }); }}>
        {catalog.data && !catalog.error && !catalog.isFetching && (isNew || previous) && <>
          <FormSection title="绑定的企业商户">{textField(["name"], "商户用途名称", 120, disabled)}
            <Form.Item name="accountId" label="本企业已核账户" rules={[{ required: true }]}><Select disabled={disabled || !isNew} options={catalog.data.accounts.map(item => ({ value: item.id, label: `${item.accountName} · ${item.bankName} · 尾号${item.lastFour}` }))} /></Form.Item>
            <Form.Item name="configurationId" label="底座原支付配置" rules={[{ required: true }]}><Select disabled={disabled || !isNew} options={catalog.data.configurations.map(item => ({ value: item.id, label: `${providerLabels[item.provider]} · ${item.enabled && item.liveTested ? "已启用并通过真实测试" : "待配置核验"}`, disabled: !item.supportedCurrency }))}
              onChange={id => { const selected = catalog.data?.configurations.find(item => item.id === id); if (selected) form.setFieldsValue({ provider: selected.provider, configurationVersion: selected.version, appId: selected.appId ?? undefined, merchantId: selected.merchantId ?? undefined }); }} /></Form.Item>
            {textField(["configurationVersion"], "原配置版本", 191, true)}{textField(["appId"], "应用ID", 191, true)}{textField(["merchantId"], "真实商户号", 191, disabled || !isNew)}
          </FormSection>
          <FormSection title="核验来源">{textField(["verificationReference"], "原商户签约核验引用", 191, disabled)}{noteField(["evidence"], "登记依据", disabled)}</FormSection>
        </>}
      </QueryState>
    </CorePage>
  </Form>;
}
