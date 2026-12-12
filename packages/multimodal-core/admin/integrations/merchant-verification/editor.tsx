/** 草稿不产生核验结论；真实配置/账户与公共文件引用交服务校验，所有写入沿原操作寿命。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, Select } from "@rental-os/platform-admin/ui";
import { Id, MerchantVerificationCatalog, MerchantVerificationDetail, MerchantVerificationFields, SaveMerchantVerification } from "../../../src/integrations/merchant-verification/contracts";
import type { z } from "zod";
import { MerchantEvidenceAttachments, merchantEvidenceSelection, useOriginalAttachmentConnection, type AttachmentActivity, type MerchantEvidencePurpose } from "../../attachments";
import { destination, evidencePurposes, noteField, permit, textField, useMerchantVerificationNavigation, useMerchantVerificationOperation,
  VerificationFeedback, verificationPath, verificationProviders } from "./shared";
type Values = Record<string, unknown>;
export function MerchantVerificationEditorPage() {
  const { params } = useMerchantVerificationNavigation(), { queryKey } = useCoreRequest();
  return <Editor key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={params.sourceId || params.recordId === "new" ? "new" : Id.parse(params.recordId)} sourceId={params.sourceId ? Id.parse(params.sourceId) : undefined} />;
}
function Editor({ enterpriseId, id, sourceId }: { enterpriseId: string; id: string; sourceId?: string }) {
  const isNew = id === "new", readId = sourceId ?? (!isNew ? id : undefined), { request, queryKey } = useCoreRequest(), { can, navigate } = useMerchantVerificationNavigation();
  const [form] = Form.useForm<Values>(), initialized = useRef(false), [basis, setBasis] = useState<number>();
  const [attachmentActivity, setAttachmentActivity] = useState<AttachmentActivity>({ dirty: false, busy: false });
  const [purposes, setPurposes] = useState<MerchantEvidencePurpose[]>([]);
  const files = useOriginalAttachmentConnection({ scene: "merchant", id: enterpriseId });
  const operation = useMerchantVerificationOperation(enterpriseId, isNew ? undefined : id);
  const query = useQuery({ queryKey: [...queryKey, "merchant-verification-edit", enterpriseId, readId], enabled: Boolean(readId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => { const value = MerchantVerificationDetail.parse(await request(verificationPath(enterpriseId, readId), { signal }));
      if (value.value.enterpriseId !== enterpriseId || value.value.id !== readId) throw new Error("原核验资料不匹配"); return value; } });
  const catalog = useQuery({ queryKey: [...queryKey, "merchant-verification-catalog", enterpriseId], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => MerchantVerificationCatalog.parse(await request(`/enterprises/${enterpriseId}/merchant-verification-catalog`, { signal })) });
  const previous = query.error ? undefined : query.data, changed = Boolean(previous && initialized.current && previous.value.revision !== basis);
  const disabled = !can("payment-integrations:manage") || !catalog.data || catalog.isFetching || Boolean(catalog.error)
    || Boolean(readId && (!previous || query.isFetching || (sourceId ? previous.value.state !== "disabled" : !previous.canEdit)))
    || changed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("payment-integrations:manage"), disabled: disabled || attachmentActivity.busy, onSave: async (values: Values) => {
    if (disabled || attachmentActivity.busy) throw new Error("当前核验草稿不可保存");
    const all = { ...form.getFieldsValue(true), ...values }, fields = Object.fromEntries(Object.keys(MerchantVerificationFields.shape).map(key => [key, all[key]]));
    return operation.execute(verificationPath(enterpriseId), SaveMerchantVerification.parse({ ...fields, files: fields.files ?? [],
      supersedes: sourceId && previous ? { id: sourceId, revision: previous.value.revision } : previous?.value.supersedes ?? null,
      operationId: crypto.randomUUID(), ...(isNew ? {} : { id }), expectedRevision: isNew ? 0 : previous?.value.revision }));
  } });
  const populate = (value?: z.infer<typeof MerchantVerificationDetail>) => {
    form.resetFields(); if (value) form.setFieldsValue(Object.fromEntries(Object.keys(MerchantVerificationFields.shape).map(key => [key, value.value[key as keyof typeof value.value]])));
    else form.setFieldsValue({ files: [], supersedes: null });
    setBasis(value?.value.revision); initialized.current = true; editor.markClean();
  };
  useEffect(() => { if (!initialized.current && (!readId || previous) && !operation.unknown) populate(previous); }, [readId, previous, operation.unknown]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "核验资料", slot: "navigation", to: destination("merchant-verifications", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理", disabled: operation.busy, execute: () => operation.reconcile() });
  else if (operation.receipt) actions.push({ id: "saved", kind: "command", label: "读取已保存资料", execute: async () => navigate("merchant-verification-detail", { enterpriseId, recordId: operation.receipt!.recordId }) });
  else actions.push({ id: "save", kind: "command", label: "保存核验草稿", emphasis: "primary", permissions: permit("payment-integrations:manage"), disabled: disabled || attachmentActivity.busy, pending: editor.busy,
    confirmation: "确认保存核验草稿？人工确认核验另行办理。", execute: async () => editor.submit(await form.validateFields()) });
  if (!operation.unknown && !operation.receipt) actions.push({ id: "reload", kind: "command", label: "重新读取", disabled: operation.busy || editor.busy || attachmentActivity.busy,
    confirmation: editor.dirty || attachmentActivity.dirty ? "清除未保存表单输入并读取当前资料？原上传仍保留待核。" : undefined, execute: async () => { const data = readId ? (await query.refetch({ throwOnError: true })).data : undefined; await catalog.refetch({ throwOnError: true }); populate(data); } });
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy || attachmentActivity.busy} onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown || attachmentActivity.dirty} busy={operation.busy || editor.busy || attachmentActivity.busy} />
    <CorePage<Values> title={sourceId ? "登记商户核验新版" : isNew ? "登记商户核验草稿" : "修订核验草稿"} actions={actions} summary="文件须为本企业已归档原证据，覆盖法律主体、商户签约、账户及限额。已核资料保留历史，换版须重新人工确认。">
      <VerificationFeedback operation={operation} error={editor.error} />{changed && <Alert type="warning" title="原资料版本已变化" description="请重新读取。" />}
      <QueryState loading={Boolean(readId && (query.isPending || query.isFetching)) || catalog.isPending || catalog.isFetching} error={query.error || catalog.error} onRetry={async () => { if (readId) await query.refetch({ throwOnError: true }); await catalog.refetch({ throwOnError: true }); }}>
        {catalog.data && !catalog.error && !catalog.isFetching && (!readId || previous) && <>
          {catalog.data.filesStatus === "not_connected" && <Alert type="warning" title="商户证据文件能力尚未接入" description="可保存资料草稿，人工核验暂不可用。" />}
          <FormSection title="企业商户与账户">{textField(["name"], "核验资料名称", 120, disabled)}
            <Form.Item name="accountId" label="本企业已核 CNY 收款账户" rules={[{ required: true }]}><Select disabled={disabled} options={catalog.data.accounts.map(value => ({ value: value.id, label: `${value.accountName} · ${value.bankName} · 尾号 ${value.lastFour}` }))} /></Form.Item>
            <Form.Item name="configurationId" label="原支付配置" rules={[{ required: true }]}><Select disabled={disabled} options={catalog.data.configurations.map(value => ({ value: value.id, label: `${verificationProviders[value.provider]} · ${value.enabled ? "已启用" : "已停用"}`, disabled: !value.supportedCurrency }))}
              onChange={id => { const selected = catalog.data?.configurations.find(value => value.id === id); if (selected) form.setFieldsValue({ provider: selected.provider, configurationVersion: selected.version, appId: selected.appId ?? undefined, merchantId: selected.merchantId ?? undefined }); }} /></Form.Item>
            {textField(["configurationVersion"], "配置版本", 191, true)}{textField(["appId"], "应用 ID", 191, true)}{textField(["merchantId"], "真实商户号", 191, disabled)}
            {textField(["maximumAmount"], "原签约单次收款上限（CNY，两位小数）", 27, disabled)}{noteField(["evidence"], "资料登记依据", disabled)}
          </FormSection>
          <FormSection title="原文件证据" description="上传或核对文件后选入表单，并为各项材料选择核验用途。">
            <Select mode="multiple" aria-label="新选材料的核验用途" value={purposes} disabled={disabled || editor.busy || attachmentActivity.busy}
              options={Object.entries(evidencePurposes).map(([value, label]) => ({ value, label }))} onChange={setPurposes} />
            <MerchantEvidenceAttachments enterpriseId={enterpriseId} merchantRecordId={isNew ? undefined : id} connection={files}
              disabled={disabled || editor.busy} onActivityChange={setAttachmentActivity} onSelect={async (proof, life) => {
                life.assertCurrent(); if (disabled || editor.busy) throw new Error("当前草稿不可编辑");
                const { reference } = merchantEvidenceSelection(proof, purposes);
                const current = MerchantVerificationFields.shape.files.parse(form.getFieldValue("files") ?? []);
                const next = MerchantVerificationFields.shape.files.parse([...current.filter(file => file.fileId !== reference.fileId), reference]);
                life.assertCurrent(); form.setFieldValue("files", next); editor.formProps.onValuesChange?.({ files: next }, form.getFieldsValue(true));
              }} />
            <Form.List name="files">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`证据 ${field.name + 1}`}>
              {textField([field.name, "fileId"], "原文件 ID", 191, disabled)}
              <Form.Item name={[field.name, "purposes"]} label="核验用途" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled} options={Object.entries(evidencePurposes).map(([value, label]) => ({ value, label }))} /></Form.Item>
              <Button disabled={disabled || editor.busy} onClick={() => remove(field.name)}>移除此项引用</Button>
            </FormSection>)}<Button disabled={disabled || editor.busy || fields.length >= 10} onClick={() => add({ purposes: [] })}>添加原文件引用</Button></>}</Form.List>
          </FormSection>
        </>}
      </QueryState>
    </CorePage>
  </Form>;
}
