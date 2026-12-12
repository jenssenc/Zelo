/** 监管说明和企业绩效集中办理，沿公共表单、文件、原操作恢复及未保存保护；页面不代替服务端岗位核权。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FileUpload, FormSection, RecordDetailLayout, RecordFacts, type FileUploadItem } from "@rental-os/platform-admin/ui";
import { ConfirmPerformanceReview, PerformancePolicySchema, PerformanceReviewSchema, ReplySupervisionCase, ReportAttachment, ReportReference, ReviewSupervisionCase,
  SavePerformancePolicy, SupervisionCaseDetail } from "../../src/reporting/contracts";
import { ReportingReceiptSchema } from "../../src/reporting/receipts";
import { columnRole, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../list-ui";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, destination, options, performanceWeightLabels, sourceNames, permit, reportPath, supervisionStateLabels, useReportingNavigation, type ReportingAdminContext } from "./shared";
type Values = Record<string, unknown>;
export function ReportingGovernancePage({ context }: { context?: ReportingAdminContext }) {
  const { params } = useReportingNavigation();
  return params.kind === "supervision-cases" ? <Supervision key={`${params.enterpriseId}:${params.recordId}`} context={context} />
    : <Performance key={`${params.enterpriseId}:${params.kind}:${params.recordId}`} />;
}
function Supervision({ context }: { context?: ReportingAdminContext }) {
  const { params, navigate, can } = useReportingNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), lifetime = useRef(new AbortController());
  const [files, setFiles] = useState<FileUploadItem[]>([]), [downloadError, setDownloadError] = useState<unknown>(), [downloading, setDownloading] = useState(false);
  const uploaded = useRef(new Map<File, z.infer<typeof ReportAttachment>>()); useEffect(() => () => lifetime.current.abort(), []);
  const query = useQuery({ queryKey: [...queryKey, "supervision-case", enterpriseId, recordId], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => SupervisionCaseDetail.parse(await request(reportPath(enterpriseId, `supervision-cases/${recordId}`), { signal })) });
  const value = query.error ? undefined : query.data, reply = value?.record.state === "awaiting_reply", permission = reply ? "reporting:supervision-reply" : "reporting:supervision-note";
  const disabled = !value || query.isFetching || value.record.state === "closed" || !can(permission) || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled, onSave: async fields => {
    const common = { operationId: crypto.randomUUID(), expectedRevision: value!.record.revision, text: fields.text, evidence: fields.evidence };
    if (reply) {
      if (files.length > 20 || files.length && !context?.upload) throw new Error("回复附件须通过原公共文件服务上传，最多20份");
      const attachments = [];
      for (const item of files) {
        let attachment = uploaded.current.get(item.file);
        if (!attachment) { attachment = ReportAttachment.parse(await context!.upload!(item.file, { enterpriseId, signal: lifetime.current.signal })); uploaded.current.set(item.file, attachment); }
        attachments.push(attachment);
      }
      lifetime.current.signal.throwIfAborted();
      const parsed = ReplySupervisionCase.parse({ ...common, attachments, corrections: fields.corrections ?? [] });
      const { operationId: _operationId, ...body } = parsed; return operation.execute(reportPath(enterpriseId, `supervision-cases/${recordId}/replies`), body);
    }
    const parsed = ReviewSupervisionCase.parse({ ...common, decision: fields.decision });
    const { operationId: _operationId, ...body } = parsed; return operation.execute(reportPath(enterpriseId, `supervision-cases/${recordId}/reviews`), body);
  } });
  const receipt = operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回说明事项", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind: "supervision-cases" }) }];
  if (!receipt && value && can(permission) && value.record.state !== "closed") actions.push({ id: "save", kind: "command", label: reply ? "提交企业说明" : "确认复核意见", intent: "review", execute: async () => editor.submit(await form.validateFields()),
    confirmation: reply ? "提交本次企业说明及原依据？提交后保留往返记录。" : "确认本次复核结果？将保留原意见并更新事项阶段。",
    permissions: permit(permission), disabled: disabled || !operation.ready });
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理结果", intent: "review", execute: () => operation.reconcile() });
  const locked = disabled || editor.busy;
  // 原结果可能先于详情刷新返回；旧修订不能挂载当前待办。
  const supplementCurrent = query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle"
    && value?.record.id === recordId && value.record.enterpriseId === enterpriseId
    && (!receipt || receipt.reporting.kind === "supervision_case" && receipt.reporting.value.id === recordId
      && value.record.revision >= receipt.reporting.value.revision);
  return <Form form={form} layout="vertical" initialValues={{ corrections: [] }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown || files.length > 0 && !receipt} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="监管说明事项" onBack={() => navigate("reporting-records", { enterpriseId, kind: "supervision-cases" })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {receipt && <Alert type="success" title="已保留本次办理结果" description={receipt.operationId} />}
      {Boolean(editor.error || operation.failure || downloadError) && <Alert type="error" title="当前操作未完成" description={enterpriseOperationFailure(editor.error || operation.failure || downloadError)} />}
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        <ListSection title="原要求及当前阶段"><RecordFacts items={[{ key: "state", label: "办理阶段", value: <StatusPill tone={value.record.state === "closed" ? "success" : "warning"}>{supervisionStateLabels[value.record.state]}</StatusPill> },
          { key: "question", label: "待说明事项", value: value.record.question, wide: true }, { key: "evidence", label: "原核查依据", value: value.record.evidence, wide: true },
          { key: "source", label: "原关联记录", value: <RowAction onClick={() => navigate("reporting-case-source", { enterpriseId, caseId: recordId, kind: value.record.reference.kind, recordId: value.record.reference.id, version: value.record.reference.version })}>查看原明细</RowAction> }
        ]} /></ListSection>
        {supplementCurrent && reply && can(permission) && context?.renderSupervisionSupplement?.({ enterpriseId: value.record.enterpriseId,
          caseId: value.record.id, revision: value.record.revision, disabled: locked || !operation.ready })}
        <ListSection title="双方往返依据"><Table rowKey="id" pagination={{ pageSize: 10 }} dataSource={value.events} columns={[
          { title: "次序", dataIndex: "caseRevision", ...columnRole.compact(72), render: value => <TabularText>{`#${value}`}</TabularText> },
          { title: "办理方", dataIndex: "actorKind", ...columnRole.status(100), render: actor => <StatusPill tone={actor === "government" ? "info" : "neutral"}>{actor === "government" ? "政府监管" : "责任企业"}</StatusPill> },
          { title: "说明与意见", dataIndex: "text", ...columnRole.primary(220) },
          { title: "依据", dataIndex: "evidence", ...columnRole.text(180) },
          { title: "办理时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
          { title: "业务更正引用", key: "corrections", ...columnRole.text(140), render: (_, event) => event.corrections.length ? <RowActions>{event.corrections.map(reference => <RowAction key={`${reference.kind}:${reference.id}:${reference.version}`} onClick={() => navigate("reporting-case-source", { enterpriseId, caseId: recordId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看更正</RowAction>)}</RowActions> : "—" },
          { title: "回复附件", key: "attachments", ...columnRole.text(160), render: (_, event) => <RowActions>{event.attachments.map(file => <RowAction key={file.attachmentId} disabled={!context?.download || downloading} onClick={async () => {
            setDownloading(true); setDownloadError(undefined);
            try { await context!.download!(file, { enterpriseId, signal: lifetime.current.signal }); }
            catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
            finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
          }}>{file.fileName}</RowAction>)}{event.withheldAttachments > 0 && `另有${event.withheldAttachments}份不可读`}</RowActions> }
        ]} /></ListSection>
        {value.record.state !== "closed" && can(permission) && <FormSection title={reply ? "企业说明及更正依据" : "监管复核"}>
          {!reply && <Form.Item name="decision" label="复核结果" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: "supplement", label: "要求补充说明" }, { value: "close", label: "登记办结" }]} /></Form.Item>}
          <Form.Item name="text" label={reply ? "企业说明" : "复核意见"} rules={[{ required: true }, { max: 5000 }]}><Input.TextArea disabled={locked} /></Form.Item>
          <Form.Item name="evidence" label="事实依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} /></Form.Item>
          {reply && <><FileUpload value={files} onChange={setFiles} disabled={locked || !context?.upload} multiple label="回复附件" description="原公共文件服务核对企业范围后提交。" />
            <Form.List name="corrections">{(fields, controls) => <FormSection title="沿原业务办理的更正结果（可选）">{fields.map(field => <FormSection key={field.key} title={`原结果${field.name + 1}`}>
              <Form.Item name={[field.name, "enterpriseId"]} initialValue={enterpriseId} hidden><Input /></Form.Item>
              <Form.Item name={[field.name, "kind"]} label="原记录类型" rules={[{ required: true }]}><Select disabled={locked} options={ReportReference.shape.kind.options.map(value => ({ value, label: sourceNames[value] }))} /></Form.Item>
              <Form.Item name={[field.name, "id"]} label="原记录编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
              <Form.Item name={[field.name, "version"]} label="原记录版本" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
              <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除引用</Button>
            </FormSection>)}<Button disabled={locked || fields.length >= 50} onClick={() => controls.add({ enterpriseId })}>关联更正结果</Button></FormSection>}</Form.List></>}
        </FormSection>}
      </>}</QueryState>
    </RecordDetailLayout>
  </Form>;
}
function Performance() {
  const { params, can } = useReportingNavigation(), { enterpriseId, kind, recordId } = params, { request, queryKey } = useCoreRequest();
  const policy = kind === "performance-policies", valid = policy || kind === "performance-reviews", permission = policy ? "reporting:performance-configure" : "reporting:performance-confirm";
  const [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), initialized = useRef(false);
  const query = useQuery({ queryKey: [...queryKey, "reporting-performance", enterpriseId, kind, recordId], enabled: valid && recordId !== "new", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = await request(reportPath(enterpriseId, `${kind}/${recordId}`), { signal }); return policy ? PerformancePolicySchema.parse(result) : PerformanceReviewSchema.parse(result);
  } });
  const unavailable = !valid || recordId !== "new" && (!query.data || query.isFetching || Boolean(query.error));
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: !can(permission) || unavailable || operation.busy || operation.unknown || Boolean(operation.receipt), onSave: async values => {
    const input = { ...values, operationId: crypto.randomUUID(), replacesId: values.replacesId || null };
    const parsed = policy ? SavePerformancePolicy.parse(input) : ConfirmPerformanceReview.parse(input), { operationId: _operationId, ...body } = parsed;
    return operation.execute(reportPath(enterpriseId, kind), body);
  } });
  useEffect(() => {
    if (initialized.current || unavailable) return;
    const value = query.data;
    form.setFieldsValue(value ? "weights" in value ? { weights: value.weights, effectiveAt: new Date().toISOString(), replacesId: value.id, evidence: "" }
      : { reportId: value.reportId, subjectId: value.subjectId, subjectKind: value.subjectKind, action: value.action, text: "", evidence: "", replacesId: value.id }
      : policy ? { effectiveAt: new Date().toISOString(), replacesId: null } : { replacesId: null });
    editor.markClean(); initialized.current = true;
  }, [query.data, unavailable]);
  const locked = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(permission);
  const receipt = operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined, value = query.error ? undefined : query.data;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回绩效记录", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind }) }];
  if (!receipt && can(permission)) actions.push({ id: "save", kind: "command", label: policy ? "确认新权重版本" : "确认奖励或改进记录", intent: "review", permissions: permit(permission),
    confirmation: policy ? "确认此企业绩效权重？原版本和历史报告继续保留。" : "确认本次奖励或改进记录？记录会保留引用的原绩效样本。", disabled: locked || !operation.ready, execute: async () => editor.submit(await form.validateFields()) });
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原确认结果", intent: "review", execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title={policy ? "企业绩效权重" : "企业绩效确认"} actions={actions}>
      {recordId !== "new" && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {!valid && <Alert type="error" title="绩效记录类型无效" />}
      {receipt && <Alert type="success" title="原版本及确认依据已保存" description={receipt.operationId} />}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="确认未完成" description={enterpriseOperationFailure(editor.error || operation.failure)} />}
      {value && <ListSection title={policy ? "原绩效权重" : "原确认记录"}><RecordFacts items={[{ key: "id", label: "原编号", value: value.id }, { key: "created", label: "原确认时间", value: at(value.createdAt) },
        { key: "evidence", label: "原依据", value: value.evidence, wide: true },
        ...("weights" in value ? [
          { key: "effective", label: "生效时间", value: at(value.effectiveAt) },
          ...Object.entries(performanceWeightLabels).map(([key, label]) => ({ key, label, value: value.weights[key as keyof typeof value.weights] }))
        ] : [{ key: "record", label: "确认内容", value: `${value.text}；样本${value.snapshot.sampleCount}，综合分${value.snapshot.weightedScore ?? "待核"}`, wide: true }])
      ]} /></ListSection>}
      {!can(permission) && recordId === "new" && <Alert type="info" title="请由所属物流企业的授权人员办理" />}
      {can(permission) && <><Alert type="info" title={policy ? "五项权重须合计为1，历史报告保留原权重" : "确认记录保留原报告样本，不自动发放资金或扣罚工资"} />
      <FormSection title={value ? "追加更正确认" : "企业确认内容"}>
        {policy ? <>{Object.entries(performanceWeightLabels).map(([name, label]) => <Form.Item key={name} name={["weights", name]} label={label} rules={[{ required: true }]}><Input disabled={locked} inputMode="decimal" /></Form.Item>)}
          <Form.Item name="effectiveAt" label="生效时间（含时区）" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item></>
          : <><Form.Item name="reportId" label="已保存周期报告" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
            <Form.Item name="subjectId" label="原考核对象编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
            <Form.Item name="subjectKind" label="考核对象" rules={[{ required: true }]}><Select disabled={locked} options={options({ driver: "司机", carrier: "承运商" })} /></Form.Item>
            <Form.Item name="action" label="确认类型" rules={[{ required: true }]}><Select disabled={locked} options={options({ reward: "奖励记录", improvement: "改进记录" })} /></Form.Item>
            <Form.Item name="text" label="确认内容" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea disabled={locked} /></Form.Item></>}
        <Form.Item name="replacesId" label="关联原版本（首次留空）"><Input disabled={locked} /></Form.Item>
        <Form.Item name="evidence" label="企业确认依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} /></Form.Item>
      </FormSection></>}
    </CorePage>
  </Form>;
}
