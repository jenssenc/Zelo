/** 监管说明和企业绩效集中办理，沿公共表单、文件、原操作恢复及未保存保护；页面不代替服务端岗位核权。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FileUpload, FormSection, Pagination, RecordDetailLayout, RecordFacts, type FileUploadItem } from "@rental-os/platform-admin/ui";
import { ConfirmPerformanceReview, PerformancePolicySchema, PerformanceReviewSchema, ReplySupervisionCase, ReportAttachment, ReportReference,
  ReportPage, ReportSnapshotSchema, SavePerformancePolicy, SupervisionCaseDetail, type ReportSnapshot } from "../../src/reporting/contracts";
import { ReportingReceiptSchema } from "../../src/reporting/receipts";
import { columnRole, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../list-ui";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, destination, options, performanceWeightLabels, sourceNames, permit, replyDeadline, reportPath, reportTime, supervisionStateLabels, useReportingNavigation, type ReportingAdminContext } from "./shared";
type Values = Record<string, unknown>;
export function ReportingGovernancePage({ context }: { context?: ReportingAdminContext }) {
  const { params, observer } = useReportingNavigation(), { queryKey } = useCoreRequest();
  if (observer && params.kind !== "supervision-cases") return <CorePage actions={[
    { id: "back", kind: "navigate", label: "返回统计", slot: "navigation", to: destination("reporting-workspace", { enterpriseId: params.enterpriseId }) }
  ]}><Alert type="info" title="绩效资料仅供所属企业内部查阅" /></CorePage>;
  return params.kind === "supervision-cases" ? <Supervision key={JSON.stringify([queryKey, params.enterpriseId, params.recordId])} context={context} />
    : <Performance key={JSON.stringify([queryKey, params.enterpriseId, params.kind, params.recordId])} />;
}
function Supervision({ context }: { context?: ReportingAdminContext }) {
  const { params, navigate, can } = useReportingNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), lifetime = useRef(new AbortController());
  const [files, setFiles] = useState<FileUploadItem[]>([]), [downloadError, setDownloadError] = useState<unknown>(), [downloading, setDownloading] = useState(false);
  const uploaded = useRef(new Map<File, z.infer<typeof ReportAttachment>>());
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const session = useCoreSession();
  const query = useQuery({ queryKey: [...queryKey, "supervision-case", enterpriseId, recordId], meta: { liveRefresh: false },
    gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: false, queryFn: async ({ signal }) => {
      const detail = SupervisionCaseDetail.parse(await request(reportPath(enterpriseId, `supervision-cases/${recordId}`), { signal, params: { include: "schedule" } }));
      if (!session.isCurrent("multimodal") || detail.record.tenantId !== session.data?.tenantId || detail.record.id !== recordId || detail.record.enterpriseId !== enterpriseId
        || detail.events.some(row => row.caseId !== recordId || row.enterpriseId !== enterpriseId || row.tenantId !== detail.record.tenantId))
        throw new Error("监管事项或办理记录与当前企业不一致");
      return detail;
    } });
  const receipt = operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined;
  const saved = receipt?.reporting.kind === "supervision_case" ? receipt.reporting.value : undefined;
  const latest = query.isSuccess && query.isFetchedAfterMount && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  const value = saved?.id === recordId && latest && latest.record.revision < saved.revision ? undefined : latest;
  const reply = value?.record.state === "awaiting_reply", permission = "reporting:supervision-reply";
  const disabled = !reply || !can(permission) || operation.busy || operation.unknown || Boolean(receipt);
  const lastReply = value?.events.filter(event => event.kind === "replied").at(-1);
  const lastReview = value?.events.filter(event => event.kind === "supplement_requested" || event.kind === "closed").at(-1);
  const round = value?.events.filter(event => event.kind === "requested" || event.kind === "supplement_requested").length;
  const editor = useCoreForm({ form, permissions: permit(permission), disabled, onSave: async fields => {
    if (!value || !reply) throw new Error("请重新核对说明要求");
    if (files.length > 20 || files.length && !context?.upload) throw new Error("回复附件须通过原公共文件服务上传，最多20份");
    const attachments = [];
    for (const item of files) {
      let attachment = uploaded.current.get(item.file);
      if (!attachment) { attachment = ReportAttachment.parse(await context!.upload!(item.file, { enterpriseId, signal: lifetime.current.signal })); uploaded.current.set(item.file, attachment); }
      attachments.push(attachment);
    }
    lifetime.current.signal.throwIfAborted();
    const { operationId, ...body } = ReplySupervisionCase.parse({ operationId: crypto.randomUUID(), expectedRevision: value.record.revision,
      text: fields.text, evidence: fields.evidence, attachments, corrections: fields.corrections ?? [] });
    const result = await operation.execute(reportPath(enterpriseId, `supervision-cases/${recordId}/replies`), body, operationId);
    void query.refetch();
    return result;
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回说明事项", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind: "supervision-cases" }) }];
  if (value?.record.state === "awaiting_review" && can("reporting:supervision-note") && !operation.unknown) actions.push({ id: "review", kind: "navigate", label: "复核企业说明",
    permissions: permit("reporting:supervision-note"), to: destination("reporting-supervision-submission", { enterpriseId, mode: "review", recordId }) });
  if (!receipt && reply && can(permission)) actions.push({ id: "save", kind: "command", label: "提交企业说明", intent: "review", execute: async () => editor.submit(await form.validateFields()),
    confirmation: "提交本次企业说明及原依据？提交后保留往返记录。",
    permissions: permit(permission), disabled: disabled || !operation.ready });
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理结果", intent: "review", execute: async () => {
    const result = await operation.reconcile(); editor.markClean(); void query.refetch(); return result;
  } });
  const locked = disabled || editor.busy;
  // 原结果可能先于详情刷新返回；旧修订不能挂载当前待办。
  const supplementCurrent = query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle"
    && value?.record.id === recordId && value.record.enterpriseId === enterpriseId
    && (!receipt || receipt.reporting.kind === "supervision_case" && receipt.reporting.value.id === recordId
      && value.record.revision >= receipt.reporting.value.revision);
  return <Form form={form} layout="vertical" initialValues={{ corrections: [] }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown || files.length > 0 && !receipt} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="监管说明事项" onBack={() => navigate("reporting-records", { enterpriseId, kind: "supervision-cases" })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {receipt && <Alert type="success" title={saved?.id === recordId ? "已保留本次办理结果" : "已核对上次操作"}
        description={saved ? `事项 ${saved.id} · 第 ${saved.revision} 版 · 原操作号 ${receipt.operationId}` : receipt.operationId} />}
      {operation.unknown && <Alert type="warning" title="办理结果待核对" description={`原操作号 ${operation.operationId}`} />}
      {Boolean(editor.error || operation.failure || downloadError) && <Alert type="error" title="当前操作未完成" description={enterpriseOperationFailure(editor.error || operation.failure || downloadError)} />}
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        <ListSection title="原要求及当前阶段"><RecordFacts items={[{ key: "state", label: "办理阶段", value: <StatusPill tone={value.record.state === "closed" ? "success" : "warning"}>{supervisionStateLabels[value.record.state]}</StatusPill> },
          { key: "party", label: "当前责任方", value: reply ? "责任企业" : value.record.state === "awaiting_review" ? "政府监管" : "已结案" },
          { key: "round", label: "说明轮次", value: "第 " + round + " 轮" }, { key: "revision", label: "办理版本", value: String(value.record.revision) },
          { key: "id", label: "事项号", value: recordId }, { key: "issuer", label: "签发人编号", value: value.record.createdBy },
          { key: "issued", label: "签发时间", value: at(value.record.createdAt) }, { key: "due", label: "原回复期限", value: replyDeadline(value.schedule) },
          { key: "basis", label: "原业务与版本", value: `${sourceNames[value.record.reference.kind]} · ${value.record.reference.id} · ${value.record.reference.version}` },
          { key: "question", label: "待说明事项", value: value.record.question, wide: true }, { key: "evidence", label: "原核查依据", value: value.record.evidence, wide: true },
          ...(lastReply ? [{ key: "last-reply", label: "最近企业说明", value: lastReply.text, wide: true },
            { key: "reply-time", label: "最近答复时间", value: at(lastReply.createdAt) }] : []),
          ...(lastReview ? [{ key: "last-review", label: lastReview.kind === "closed" ? "办结意见" : "最近退补要求", value: lastReview.text, wide: true },
            { key: "review-time", label: lastReview.kind === "closed" ? "办结时间" : "退补时间", value: at(lastReview.createdAt) }] : []),
          { key: "source", label: "原关联记录", value: <RowAction onClick={() => navigate("reporting-case-source", { enterpriseId, caseId: recordId, kind: value.record.reference.kind, recordId: value.record.reference.id, version: value.record.reference.version })}>查看原明细</RowAction> }
        ]} /></ListSection>
        {supplementCurrent && reply && can(permission) && context?.renderSupervisionSupplement?.({ enterpriseId: value.record.enterpriseId,
          caseId: value.record.id, revision: value.record.revision, disabled: locked || !operation.ready })}
        <ListSection title="双方往返依据"><Table rowKey="id" pagination={{ pageSize: 10 }} dataSource={value.events} columns={[
          { title: "次序", dataIndex: "caseRevision", ...columnRole.compact(72), render: value => <TabularText>{`#${value}`}</TabularText> },
          { title: "办理动作", key: "kind", ...columnRole.compact(112), render: (_, event) => ({ requested: "要求说明", replied: "企业答复", supplement_requested: "退回补充", closed: "复核办结" })[event.kind] },
          { title: "办理方", dataIndex: "actorKind", ...columnRole.status(100), render: actor => <StatusPill tone={actor === "government" ? "info" : "neutral"}>{actor === "government" ? "政府监管" : "责任企业"}</StatusPill> },
          { title: "说明与意见", dataIndex: "text", ...columnRole.primary(220) },
          { title: "依据", dataIndex: "evidence", ...columnRole.text(180) },
          { title: "办理时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
          { title: "业务更正引用", key: "corrections", ...columnRole.text(140), render: (_, event) => event.corrections.length ? <RowActions>{event.corrections.map(reference => <RowAction key={`${reference.kind}:${reference.id}:${reference.version}`} onClick={() => navigate("reporting-case-source", { enterpriseId, caseId: recordId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看更正</RowAction>)}</RowActions> : "—" },
          { title: "回复附件", key: "attachments", ...columnRole.text(160), render: (_, event) => event.attachments.length || event.withheldAttachments ? <RowActions>{event.attachments.map(file => <RowAction key={file.attachmentId} disabled={!context?.download || downloading} onClick={async () => {
            setDownloading(true); setDownloadError(undefined);
            try { await context!.download!(file, { enterpriseId, signal: lifetime.current.signal }); }
            catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
            finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
          }}>{file.fileName}</RowAction>)}{event.withheldAttachments > 0 && `另有${event.withheldAttachments}份不可读`}</RowActions> : "—" }
        ]} /></ListSection>
        {reply && can(permission) && !receipt && <FormSection title="企业说明及更正依据">
          <Form.Item name="text" label="企业说明" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea disabled={locked} /></Form.Item>
          <Form.Item name="evidence" label="事实依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} /></Form.Item>
          <FileUpload value={files} onChange={setFiles} disabled={locked || !context?.upload} multiple label="回复附件" description={context?.upload ? "原公共文件服务核对企业范围后提交。" : "当前宿主尚未接入回复附件上传。"} />
            <Form.List name="corrections">{(fields, controls) => <FormSection title="沿原业务办理的更正结果（可选）">{fields.map(field => <FormSection key={field.key} title={`原结果${field.name + 1}`}>
              <Form.Item name={[field.name, "enterpriseId"]} initialValue={enterpriseId} hidden><Input /></Form.Item>
              <Form.Item name={[field.name, "kind"]} label="原记录类型" rules={[{ required: true }]}><Select disabled={locked} options={ReportReference.shape.kind.options.map(value => ({ value, label: sourceNames[value] }))} /></Form.Item>
              <Form.Item name={[field.name, "id"]} label="原记录编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
              <Form.Item name={[field.name, "version"]} label="原记录版本" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
              <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除引用</Button>
            </FormSection>)}<Button disabled={locked || fields.length >= 50} onClick={() => controls.add({ enterpriseId })}>关联更正结果</Button></FormSection>}</Form.List>
        </FormSection>}
      </>}</QueryState>
    </RecordDetailLayout>
  </Form>;
}
type PerformanceSubject = Pick<ReportSnapshot["output"]["performance"][number], "subjectKind" | "subjectId">;
const subjectKey = (subject: PerformanceSubject) => JSON.stringify([subject.subjectKind, subject.subjectId]);
function reportOption(report: ReportSnapshot) {
  const { from, until, timeZone } = report.query;
  return { value: report.id, disabled: !report.output.performance.length,
    label: `${report.title} · ${reportTime(from, timeZone)} 至 ${reportTime(until, timeZone)} · ${report.output.performance.length} 个对象 · ${report.id.slice(0, 8)}` };
}

function Performance() {
  const { params, can } = useReportingNavigation(), { enterpriseId, kind, recordId } = params, { request, queryKey } = useCoreRequest();
  const policy = kind === "performance-policies", valid = policy || kind === "performance-reviews", permission = policy ? "reporting:performance-configure" : "reporting:performance-confirm";
  const [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), initialized = useRef(false);
  const query = useQuery({ queryKey: [...queryKey, "reporting-performance", enterpriseId, kind, recordId], enabled: valid && recordId !== "new", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = await request(reportPath(enterpriseId, `${kind}/${recordId}`), { signal }); return policy ? PerformancePolicySchema.parse(result) : PerformanceReviewSchema.parse(result);
  } });
  const unavailable = !valid || recordId !== "new" && (!query.data || query.isFetching || Boolean(query.error));
  const choosing = !policy && can(permission) && !unavailable && !operation.receipt;
  const [page, setPage] = useState({ offset: 0, limit: 20 });
  const reportId = Form.useWatch("reportId", form), subject = Form.useWatch("subject", form);
  const reports = useQuery({ queryKey: [...queryKey, "review-reports", enterpriseId, page], enabled: choosing, gcTime: 0,
    queryFn: async ({ signal }) => {
      const result = ReportPage.parse(await request(reportPath(enterpriseId, "reports"), { signal, params: page }));
      if (result.rows.some(row => row.enterpriseId !== enterpriseId || row.output.scope.supervision)) throw new Error("报告不属于当前企业");
      return result;
    } });
  const original = useQuery({ queryKey: [...queryKey, "review-source", enterpriseId, reportId], enabled: choosing && !!reportId, gcTime: 0,
    queryFn: async ({ signal }) => {
      const row = ReportSnapshotSchema.parse(await request(reportPath(enterpriseId, `reports/${reportId}`), { signal }));
      if (row.id !== reportId || row.enterpriseId !== enterpriseId || row.output.scope.supervision) throw new Error("请重新选择本企业的周期报告");
      return row;
    } });
  const current = original.isSuccess && !original.isPlaceholderData && original.fetchStatus === "idle" ? original.data : undefined;
  const subjects = current?.output.performance ?? [];
  const selected = subjects.find(row => subjectKey(row) === subject);
  const reportOptions = reports.isSuccess && !reports.isPlaceholderData ? reports.data.rows.map(reportOption) : [];
  if (current && !reportOptions.some(option => option.value === current.id)) reportOptions.push(reportOption(current));
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: !can(permission) || unavailable || operation.busy || operation.unknown || Boolean(operation.receipt), onSave: async values => {
    const { subject: choice, ...fields } = values;
    if (!policy && (!current || current.id !== values.reportId || !selected || subjectKey(selected) !== choice)) throw new Error("请从当前报告重新选择考核对象");
    const input = { ...fields, ...(selected && !policy ? { subjectKind: selected.subjectKind, subjectId: selected.subjectId } : {}),
      operationId: crypto.randomUUID(), replacesId: values.replacesId || null };
    const parsed = policy ? SavePerformancePolicy.parse(input) : ConfirmPerformanceReview.parse(input), { operationId: _operationId, ...body } = parsed;
    return operation.execute(reportPath(enterpriseId, kind), body);
  } });
  useEffect(() => {
    if (initialized.current || unavailable) return;
    const value = query.data;
    form.setFieldsValue(value ? "weights" in value ? { weights: value.weights, effectiveAt: new Date().toISOString(), replacesId: value.id, evidence: "" }
      : { reportId: value.reportId, subject: subjectKey(value), action: value.action, text: "", evidence: "", replacesId: value.id }
      : policy ? { effectiveAt: new Date().toISOString(), replacesId: null } : { replacesId: null });
    editor.markClean(); initialized.current = true;
  }, [query.data, unavailable]);
  const locked = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(permission);
  const receipt = operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined, value = query.error ? undefined : query.data;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回绩效记录", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind }) }];
  if (!receipt && can(permission)) actions.push({ id: "save", kind: "command", label: policy ? "确认新权重版本" : "确认奖励或改进记录", intent: "review", permissions: permit(permission),
    confirmation: policy ? "确认此企业绩效权重？原版本和历史报告继续保留。" : "确认本次奖励或改进记录？记录会保留引用的原绩效样本。", disabled: locked || !operation.ready || !policy && !selected, execute: async () => editor.submit(await form.validateFields()) });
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
          : <><Form.Item name="reportId" label="已保存周期报告" rules={[{ required: true }]}>
            <Select disabled={locked || reports.fetchStatus !== "idle" || !reports.isSuccess} options={reportOptions}
              onChange={() => form.setFieldValue("subject", undefined)} placeholder="选择含绩效样本的报告" />
          </Form.Item>
            {choosing && <QueryState loading={reports.isPending} error={reports.error} onRetry={() => reports.refetch({ throwOnError: true })}>
              {reports.data?.total === 0 && <Alert type="info" title="请先在企业经营统计中保存周期报告" />}
              {reports.data && reports.data.total > 20 && <Pagination current={1 + page.offset / page.limit} pageSize={page.limit} total={reports.data.total}
                disabled={locked || reports.isFetching} showSizeChanger onChange={(next, limit) => setPage({ offset: limit === page.limit ? (next - 1) * limit : 0, limit })} />}
            </QueryState>}
            {choosing && reportId && <QueryState loading={original.isFetching} error={original.error} onRetry={() => original.refetch({ throwOnError: true })}>
              {current && !subjects.length && <Alert type="info" title="该报告没有可供确认的绩效样本" />}
            </QueryState>}
            <Form.Item name="subject" label="考核对象" rules={[{ required: true }]}><Select disabled={locked || !subjects.length}
              options={subjects.map(row => ({ value: subjectKey(row), label: `${row.subjectKind === "driver" ? "司机" : "承运商"} · ${row.subjectId === enterpriseId ? "本企业自营" : row.subjectId} · ${row.sampleCount} 趟` }))} /></Form.Item>
            {selected && <RecordFacts items={[
              { key: "samples", label: "样本数", value: selected.sampleCount },
              { key: "onTime", label: "准时率", value: selected.onTimeRate === null ? "待核" : selected.onTimeRate + "%" },
              { key: "score", label: "综合分", value: selected.weightedScore ?? "待核" },
              { key: "missing", label: "缺项", value: selected.missing.join("；") || "无", wide: true }
            ]} />}
            <Form.Item name="action" label="确认类型" rules={[{ required: true }]}><Select disabled={locked} options={options({ reward: "奖励记录", improvement: "改进记录" })} /></Form.Item>
            <Form.Item name="text" label="确认内容" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea disabled={locked} /></Form.Item></>}
        <Form.Item name="replacesId" label="关联原版本（首次留空）"><Input disabled={locked} /></Form.Item>
        <Form.Item name="evidence" label="企业确认依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} /></Form.Item>
      </FormSection></>}
    </CorePage>
  </Form>;
}
