/** 普通核验先读取当前证据摘要，再用原确认动作保存；历史回读不可用于重新启用旧身份。 */
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ActionButton, RecordDetailLayout, RecordDetailStack } from "@rental-os/platform-admin/ui";
import { DisableMerchantVerification, Id, MerchantVerificationDetail, MerchantVerificationPreview, MerchantVerificationRecord, VerifyMerchantIdentity } from "../../../src/integrations/merchant-verification/contracts";
import { useAdminAttachmentBrowser, useOriginalAttachmentConnection } from "../../attachments";
import { at, destination, evidencePurposes, noteField, permit, useMerchantVerificationNavigation, useMerchantVerificationOperation, VerificationFeedback,
  verificationPath, verificationProviders, verificationStates } from "./shared";
type Values = { evidence?: string };
export function MerchantVerificationDetailPage() {
  const { params } = useMerchantVerificationNavigation(), { queryKey } = useCoreRequest();
  return <Detail key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={Id.parse(params.recordId)} />;
}
function Detail({ enterpriseId, id }: { enterpriseId: string; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useMerchantVerificationNavigation(), [form] = Form.useForm<Values>();
  const [basis, setBasis] = useState<number>(), [preview, setPreview] = useState<MerchantVerificationPreview>(), operation = useMerchantVerificationOperation(enterpriseId, id);
  const [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState<unknown>(), previewFlight = useRef(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const connection = useOriginalAttachmentConnection({ scene: "merchant", id: enterpriseId });
  const files = useAdminAttachmentBrowser({ target: { scene: "merchant", id: enterpriseId }, selection: { merchantRecordId: id } }, connection);
  const query = useQuery({ queryKey: [...queryKey, "merchant-verification-detail", enterpriseId, id], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const detail = MerchantVerificationDetail.parse(await request(verificationPath(enterpriseId, id), { signal }));
    if (detail.value.enterpriseId !== enterpriseId || detail.value.id !== id) throw new Error("原核验资料不匹配"); return detail;
  } });
  const detail = query.error || query.isFetching ? undefined : query.data, value = detail?.value, changed = Boolean(value && basis !== undefined && basis !== value.revision);
  const disabled = !value || changed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || previewBusy || downloadBusy;
  const editor = useCoreForm({ form, permissions: permit("payment-integrations:verify"), disabled: disabled || !can("payment-integrations:verify"), onSave: async (values: Values) => {
    if (!value || !detail || disabled) throw new Error("当前资料不可办理");
    if (value.state === "draft") {
      if (!detail.canVerify || !preview || preview.revision !== value.revision) throw new Error("请先读取当前核验材料");
      return operation.execute(`${verificationPath(enterpriseId, id)}/verify`, VerifyMerchantIdentity.parse({ operationId: crypto.randomUUID(), expectedRevision: value.revision, materialHash: preview.materialHash, evidence: values.evidence }));
    }
    if (!detail.canDisable) throw new Error("当前资料不可停用");
    return operation.execute(`${verificationPath(enterpriseId, id)}/disable`, DisableMerchantVerification.parse({ operationId: crypto.randomUUID(), expectedRevision: value.revision, evidence: values.evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "核验资料", to: destination("merchant-verifications", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理", disabled: operation.busy, execute: () => operation.reconcile() });
  else {
    actions.push({ id: "refresh", kind: "command", label: "读取当前资料", disabled: editor.busy || operation.busy || previewBusy || !operation.ready,
      confirmation: editor.dirty ? "清除未提交输入并读取当前资料？" : undefined, execute: async () => {
        await query.refetch({ throwOnError: true }); form.resetFields(); setBasis(undefined); setPreview(undefined); setPreviewError(undefined); editor.markClean(); operation.prepareNext();
      } });
    if (!operation.receipt && value && detail) {
      if (detail.canEdit) actions.push({ id: "edit", kind: "navigate", label: "修订草稿", disabled, permissions: permit("payment-integrations:manage"), to: destination("merchant-verification-edit", { enterpriseId, recordId: id }) });
      if (detail.canVerify) actions.push({ id: "preview", kind: "command", label: "读取核验材料", disabled: disabled || editor.busy, permissions: permit("payment-integrations:verify"), execute: async () => {
        if (previewFlight.current) throw new Error("正在核对材料"); previewFlight.current = true; setPreviewBusy(true); setPreviewError(undefined); setPreview(undefined);
        try {
          const result = MerchantVerificationPreview.parse(await request(`${verificationPath(enterpriseId, id)}/preview`, { method: "post", data: { expectedRevision: value.revision } }));
          if (result.id !== id || result.enterpriseId !== enterpriseId || result.revision !== value.revision) throw new Error("核验材料与当前版本不符");
          setPreview(result); setBasis(value.revision); return result;
        } catch (error) { setPreviewError(error); throw error; } finally { previewFlight.current = false; setPreviewBusy(false); }
      } });
      if (detail.canVerify || detail.canDisable) actions.push({ id: "decide", kind: "command", label: value.state === "draft" ? "确认人工核验" : "停用核验资格",
        permissions: permit("payment-integrations:verify"), emphasis: "primary", disabled: disabled || value.state === "draft" && (!preview || preview.revision !== value.revision), pending: editor.busy,
        confirmation: value.state === "draft" ? "已逐项核对原文件、法律主体、收款账户、商户及限额，确认记录本次人工核验？" : "确认停用新增收款核验资格？历史支付与原证据仍保留。",
        execute: async () => editor.submit(await form.validateFields()) });
      if (value.state === "disabled") actions.push({ id: "replace", kind: "navigate", label: "登记核验新版", disabled, permissions: permit("payment-integrations:manage"), to: destination("merchant-verification-replace", { enterpriseId, sourceId: id }) });
      if (value.verification) actions.push({ id: "history", kind: "navigate", label: "原核验版本", disabled: operation.busy || editor.busy,
        to: destination("merchant-verification-history", { enterpriseId, recordId: id, revision: String(value.verification.verifiedRevision) }) });
    }
  }
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={(...args) => { setBasis(current => current ?? value?.revision); editor.formProps.onValuesChange?.(...args); }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy || previewBusy || downloadBusy} />
    <RecordDetailLayout title={value?.name ?? "商户人工核验"} status={value ? verificationStates[value.state] : undefined} onBack={() => navigate("merchant-verifications", { enterpriseId })}
      header={<CorePage<Values> title={value?.name ?? "商户人工核验"} actions={actions}>{null}</CorePage>}>
      <VerificationFeedback operation={operation} error={editor.error || previewError} />{changed && <Alert type="warning" title="原资料已变化" description="请重新读取材料后办理。" />}
      <QueryState loading={query.isPending || query.isFetching || previewBusy} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && detail && <RecordDetailStack>
        {detail.filesStatus === "not_connected" && <Alert type="warning" title="原文件证据能力尚未接入" description="保存草稿后可继续准备，不能认定人工核验通过。" />}
        {!operation.receipt && !operation.unknown && (detail.canVerify || detail.canDisable) && <ListSection title="本次人工办理">{noteField(["evidence"], value.state === "draft" ? "人工核对结论及依据" : "停用原因", disabled || editor.busy)}</ListSection>}
        <VerificationFacts value={value} />
        <ListSection title="查阅原文件">{detail.downloadsStatus === "not_connected" ? <p>原文件受保护下载尚未接入，不能通过私有地址替代。</p> : value.files.map(file => <p key={file.fileId}>
          {file.purposes.map(purpose => evidencePurposes[purpose]).join("、")} · {file.fileId} <ActionButton label="查阅证据" intent="download" disabled={disabled || editor.busy}
            onAction={async () => { setDownloadBusy(true); try { await files.download(file.fileId); } finally { setDownloadBusy(false); } }} />
        </p>)}</ListSection>
        {preview && value.state === "draft" && <ListSection title="本次待确认的原材料"><IdentityFacts value={preview.identity} /><EvidenceFacts files={preview.files} /><p>材料摘要 {preview.materialHash}</p></ListSection>}
      </RecordDetailStack>}</QueryState>
    </RecordDetailLayout>
  </Form>;
}
function IdentityFacts({ value }: { value: MerchantVerificationPreview["identity"] }) {
  return <><p>{value.legalName} · {value.creditCode}</p><p>{value.accountName} · {value.bankName} · 尾号 {value.accountLastFour} · 账户版本 {value.accountRevision}</p>
    <p>账户核验人 {value.accountVerifiedBy} · {at(value.accountVerifiedAt)}</p><p>单次收款上限 {value.maximumAmount} CNY</p></>;
}
function EvidenceFacts({ files }: { files: MerchantVerificationPreview["files"] }) {
  return <>{files.map(file => <p key={file.fileId}>{file.fileName} · {file.purposes.map(purpose => evidencePurposes[purpose]).join("、")} · 文件 {file.fileId}<br />版本 {at(file.version)} · 内容摘要 {file.contentHash}</p>)}</>;
}
function VerificationFacts({ value }: { value: MerchantVerificationRecord }) {
  return <><ListSection title="商户与来源"><p>{verificationProviders[value.provider]} · 商户 {value.merchantId} · 应用 {value.appId}</p><p>本企业账户引用 {value.accountId}</p>
    <p>原配置 {value.configurationId} · {value.configurationVersion}</p><p>登记依据：{value.evidence}</p>{value.supersedes && <p>前版 {value.supersedes.id} · 版本 {value.supersedes.revision}</p>}</ListSection>
    <ListSection title="人工核验结论">{value.verification ? <><IdentityFacts value={value.verification.identity} /><p>核验人 {value.verification.verifiedBy} · {at(value.verification.verifiedAt)}</p>
      <p>{value.verification.reviewEvidence}</p><p>供商户绑定使用的核验引用：{value.verification.reference}</p><p>原来源版本 {value.verification.sourceVersion}</p><EvidenceFacts files={value.verification.files} />
    </> : <p>尚未完成原证据人工核验。</p>}{value.disabledReason && <p>停用原因：{value.disabledReason}</p>}</ListSection></>;
}
export function MerchantVerificationHistoryPage() { const { params } = useMerchantVerificationNavigation(), { queryKey } = useCoreRequest();
  return <History key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={Id.parse(params.recordId)} revision={MerchantVerificationRecord.shape.revision.parse(Number(params.revision))} />; }
function History({ enterpriseId, id, revision }: { enterpriseId: string; id: string; revision: number }) {
  const { request, queryKey } = useCoreRequest(), { navigate } = useMerchantVerificationNavigation();
  const query = useQuery({ queryKey: [...queryKey, "merchant-verification-history", enterpriseId, id, revision], queryFn: async ({ signal }) => {
    const value = MerchantVerificationRecord.parse(await request(`${verificationPath(enterpriseId, id)}/versions/${revision}`, { signal }));
    if (value.enterpriseId !== enterpriseId || value.id !== id || value.revision !== revision) throw new Error("核验历史版本不符"); return value;
  } });
  const value = query.error || query.isFetching ? undefined : query.data;
  return <RecordDetailLayout title={`商户核验原版本 ${revision}`} status="历史证据" onBack={() => navigate("merchant-verification-detail", { enterpriseId, recordId: id })}>
    <Alert type="info" title="原核验历史" description="历史记录用于追溯，当前是否可新增收款须读取现行核验及支付渠道。" />
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack><VerificationFacts value={value} /></RecordDetailStack>}</QueryState>
  </RecordDetailLayout>;
}
