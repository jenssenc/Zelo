/** 监管说明/复核集中预览页；原事项承担回复，原操作组件承担确认与失应答恢复。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import dayjs, { type Dayjs } from "dayjs";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ReportReference, type SupervisionIssuance } from "../../src/reporting/contracts";
import { PreparedSupervisionSubmission, PrepareSupervisionSubmission, SupervisionSubmissionDetail,
  supervisionSelectionFromCommand } from "../../src/reporting/supervision-submissions/contracts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, destination, issuanceFacts, metricFacts, permit, reportPath, sourceNames, supervisionStateLabels, useMetricOrigin, useReportingNavigation } from "./shared";
import { ReportingReceiptSchema } from "../../src/reporting/receipt-contracts";
type Values = { reference: z.infer<typeof ReportReference>; question: string; requirements: SupervisionIssuance["requirements"];
  dueAt: string; evidence: string; decision: "supplement" | "close"; text: string };
function Submission() {
  const { params, can, navigate } = useReportingNavigation(), { enterpriseId, recordId } = params, review = params.mode === "review", { request, queryKey } = useCoreRequest();
  const source = params.kind && params.version ? ReportReference.parse({ enterpriseId, kind: params.kind, id: recordId, version: params.version }) : undefined;
  const [form] = Form.useForm<Values>(), [prepared, setPrepared] = useState<z.infer<typeof PreparedSupervisionSubmission>>(), operation = useEnterpriseOperation(enterpriseId);
  const [previewed, setPreviewed] = useState(false);
  const metric = useMetricOrigin();
  const missingMetric = Boolean(params.selectionId && !metric?.basis);
  const query = useQuery({ queryKey: [...queryKey, "supervision-submission", enterpriseId, recordId], enabled: review, gcTime: 0, refetchOnMount: "always", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = SupervisionSubmissionDetail.parse(await request(reportPath(enterpriseId, `supervision-submissions/${recordId}`), { signal }));
    if (value.record.enterpriseId !== enterpriseId || value.record.id !== recordId) throw new Error("监管事项与当前企业原记录不一致"); return value;
  } });
  const current = query.isSuccess && query.isFetchedAfterMount && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  const reply = current?.events.find(row => row.kind === "replied" && row.caseRevision === current.record.revision);
  const stale = prepared?.command.kind === "review" && (prepared.command.expectedRevision !== current?.record.revision || prepared.command.replyEventId !== reply?.id);
  const blocked = missingMetric || !can("reporting:supervision-note") || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || review && (!current || current.record.state !== "awaiting_review");
  const editor = useCoreForm({ form, permissions: permit("reporting:supervision-note"), disabled: blocked || Boolean(prepared), onSave: async values => {
    const input = PrepareSupervisionSubmission.parse(review ? { kind: "review", enterpriseId, caseId: recordId, expectedRevision: current!.record.revision,
      operationId: crypto.randomUUID(), decision: values.decision, text: values.text, evidence: values.evidence } : {
      kind: "request", enterpriseId, operationId: crypto.randomUUID(), reference: source ?? { ...values.reference, enterpriseId },
      question: values.question, requirements: values.requirements, dueAt: values.dueAt, evidence: values.evidence,
      ...(metric && { metric: metric.selection }) });
    const value = PreparedSupervisionSubmission.parse(await request(reportPath(enterpriseId, "supervision-submissions/preview"), { method: "post", data: input, retryAuthentication: false }));
    const selection = supervisionSelectionFromCommand(value.command);
    if (JSON.stringify(PrepareSupervisionSubmission.parse(selection)) !== JSON.stringify(input) || value.preview.enterpriseId !== enterpriseId
      || value.preview.caseId !== (review ? recordId : null) || value.preview.evidence !== input.evidence
      || (input.kind === "request" ? value.preview.question !== input.question || value.preview.dueAt !== input.dueAt
        || value.command.kind !== "request" || !value.command.issuanceHash || !input.requirements
        || JSON.stringify(value.preview.issuance?.requirements) !== JSON.stringify(input.requirements)
        || JSON.stringify(value.preview.issuance?.metric) !== JSON.stringify(metric?.basis)
        || JSON.stringify(value.preview.reference) !== JSON.stringify(input.reference)
        : value.preview.replyEventId !== reply?.id || value.preview.caseRevision !== input.expectedRevision || value.preview.text !== input.text
          || JSON.stringify(value.preview.issuance) !== JSON.stringify(current?.terms?.issuance)
          || value.preview.decision !== input.decision || value.preview.replyText !== reply?.text || value.preview.replyEvidence !== reply?.evidence))
      throw new Error("监管预览与本次提交材料不一致");
    setPrepared(value); setPreviewed(true);
  } });
  const detail = (id: string) => destination("reporting-governance", { enterpriseId, kind: "supervision-cases", recordId: id });
  const back = review ? detail(recordId) : params.selectionId && source
    ? destination("reporting-metric-source", { enterpriseId, kind: source.kind, recordId, version: source.version, selectionId: params.selectionId })
    : source ? destination("reporting-reference", { enterpriseId, kind: source.kind, recordId, version: source.version })
    : destination("reporting-records", { enterpriseId, kind: "supervision-cases" });
  const result = operation.receipt && ReportingReceiptSchema.parse(operation.receipt).reporting;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: source ? "返回原明细" : "返回说明事项", slot: "navigation", to: back }];
  // 回查可能恢复同企业的上次操作。收据只展示原号的办理结果，最新阶段从该收据指向的事项重读。
  if (operation.receipt && result?.kind === "supervision_case") {
    const saved = result.value;
    const target = detail(saved.id);
    if (!review || saved.id !== recordId) actions.push({ id: "case", kind: "navigate", label: "查看已提交事项", to: target });
    return <RecordDetailLayout title="监管办理结果" onBack={() => navigate(back.pageId, back.params)} header={<CorePage actions={actions}>{null}</CorePage>}>
      <Alert type="success" title={supervisionStateLabels[saved.state]} description={`事项 ${saved.id} · 第 ${saved.revision} 版 · 原操作号 ${operation.receipt.operationId}`} />
      <RecordFacts items={[
        { key: "question", label: "说明要求", value: saved.question, wide: true },
        { key: "time", label: "本次办理时间", value: at(saved.updatedAt) },
        { key: "source", label: "原业务", value: sourceNames[saved.reference.kind] },
        { key: "source-id", label: "原业务编号", value: saved.reference.id },
        { key: "source-version", label: "原业务版本", value: saved.reference.version }
      ]} />
    </RecordDetailLayout>;
  }
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", execute: async () => { const receipt = await operation.reconcile(); editor.markClean(); return receipt; } });
  else if (!operation.receipt && prepared) {
    actions.push({ id: "submit", kind: "command", label: "确认提交", emphasis: "primary", permissions: permit("reporting:supervision-note"), disabled: blocked || stale,
      confirmation: review ? "确认按所示企业回复登记复核意见？企业运输、账务更正仍由原责任方另行办理。" : "确认向所示责任企业提交说明要求及期限？",
      execute: async () => {
        const { operationId, ...body } = prepared.command;
        const receipt = await operation.execute(reportPath(enterpriseId, "supervision-submissions"), body, operationId);
        editor.markClean(); return receipt;
      } });
    actions.push({ id: "edit", kind: "command", label: "返回修改", disabled: blocked, execute: async () => setPrepared(undefined) });
  } else if (!operation.receipt) actions.push({ id: "preview", kind: "save", label: "核对提交材料", form, onSave: editor.submit, permissions: permit("reporting:supervision-note"), disabled: blocked, emphasis: "primary" });
  const locked = blocked || Boolean(prepared) || editor.busy, preview = prepared?.preview;
  return <Form form={form} layout="vertical" initialValues={{ reference: { id: review ? undefined : recordId } }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || previewed && !operation.receipt || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={review ? "复核企业说明" : "提交监管说明要求"} onBack={() => navigate(back.pageId, back.params)} header={<CorePage actions={actions}>{null}</CorePage>}>
      {review && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {missingMetric && <Alert type="warning" title="原指标依据已失效，请返回统计重新选择" />}
      {metric?.basis && !preview && <RecordFacts items={metricFacts(metric.basis)} />}
      {stale && !operation.receipt && !query.isFetching && <Alert type="warning" title="原企业回复已变化，请返回事项重新核对" />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，只核对原提交。`} />}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="尚未确认办理成功" description={enterpriseOperationFailure(editor.error || operation.failure)} />}
      {current && <RecordFacts items={[{ key: "id", label: "原事项", value: current.record.id }, { key: "version", label: "办理版本", value: String(current.record.revision) }, { key: "question", label: "说明要求", value: current.record.question },
        ...issuanceFacts(current.terms?.issuance),
        { key: "state", label: "状态", value: supervisionStateLabels[current.record.state] }, { key: "due", label: "原期限", value: current.terms ? at(current.terms.dueAt) : "原记录未提供" },
        { key: "reply", label: "当前企业说明", value: reply?.text ?? "暂无待复核回复", wide: true },
        { key: "reply-time", label: "答复时间", value: reply ? at(reply.createdAt) : "—" },
        { key: "basis", label: "回复依据", value: reply?.evidence ?? "—", wide: true }]} />}
      {source && <RecordFacts items={[{ key: "kind", label: "原业务", value: sourceNames[source.kind] }, { key: "id", label: "原业务编号", value: source.id },
        { key: "version", label: "原版本", value: source.version }]} />}
      <FormSection title="监管材料">
        {!review && <>{!source && <><Form.Item name={["reference", "kind"]} label="原对象类型" rules={[{ required: true }]}><Select disabled={locked} options={ReportReference.shape.kind.options.map(value => ({ value, label: sourceNames[value] }))} /></Form.Item>
          <Form.Item name={["reference", "id"]} label="原对象编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item><Form.Item name={["reference", "version"]} label="原对象版本" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item></>}
          <Form.Item name={["requirements", "purpose"]} label="核查用途" rules={[{ required: true, whitespace: true }, { max: 500 }]}>
            <Input maxLength={500} disabled={locked} /></Form.Item>
          <Form.Item name="question" label="说明要求" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea maxLength={5000} disabled={locked} /></Form.Item>
          <Form.Item name={["requirements", "materials"]} label="所需最少材料" rules={[{ required: true, whitespace: true }, { max: 2000 }]}>
            <Input.TextArea maxLength={2000} disabled={locked} placeholder="列明需要的凭证、期间及可隐去的字段" /></Form.Item>
          <Form.Item name="dueAt" label="回复期限" rules={[{ required: true }]} getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString()}><DatePicker showTime disabled={locked} /></Form.Item></>}
        {review && <><Form.Item name="decision" label="复核方式" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: "supplement", label: "要求补充说明" }, { value: "close", label: "登记办结意见" }]} /></Form.Item>
          <Form.Item name="text" label="复核意见" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea maxLength={5000} disabled={locked} /></Form.Item></>}
        <Form.Item name="evidence" label="依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea maxLength={2000} disabled={locked} /></Form.Item>
      </FormSection>
      {preview && !stale && !result && <FormSection title="本次确认预览"><RecordFacts items={[{ key: "enterprise", label: "责任企业", value: preview.responsibleEnterprise }, { key: "source", label: "原依据版本", value: preview.sourceVersion },
        ...issuanceFacts(preview.issuance),
        { key: "evidence", label: "本次依据", value: preview.evidence, wide: true },
        { key: "due", label: "期限", value: preview.dueAt ? at(preview.dueAt) : "原记录未提供" }, { key: "question", label: "原说明要求", value: preview.question },
        ...(review ? [{ key: "reply", label: "企业原回复", value: preview.replyText, wide: true }, { key: "reply-evidence", label: "回复依据", value: preview.replyEvidence },
          { key: "links", label: "回复附件／更正引用", value: `${preview.replyAttachmentCount}／${preview.correctionCount}` },
          { key: "text", label: "本次意见", value: preview.text, wide: true }] : []),
        { key: "execution", label: "办理范围", value: "只提交监管说明或复核；企业业务更正须另行核原结果", wide: true }]} /></FormSection>}
    </RecordDetailLayout></Form>;
}
export function SupervisionSubmissionPage() { const { params } = useReportingNavigation(), { queryKey } = useCoreRequest(); return <Submission key={JSON.stringify([queryKey, params])} />; }
export function supervisionSubmissionPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "reporting-supervision-submission", path: "/enterprises/:enterpriseId/reporting/supervision-submissions/:mode/:recordId", title: "监管说明与复核", parent: "reporting-workspace",
    permissions: permit("reporting:supervision-note"), component: SupervisionSubmissionPage },
    { id: "reporting-metric-request", path: "/enterprises/:enterpriseId/reporting/metric-requests/:selectionId/:kind/:recordId/:version", title: "按指标要求企业说明", parent: "reporting-workspace",
      permissions: [...permit("reporting:supervision-note"), ...permit("supervision:read"), ...permit("reporting:read")], component: SupervisionSubmissionPage },
    { id: "reporting-supervision-source", path: "/enterprises/:enterpriseId/reporting/supervision-requests/:kind/:recordId/:version", title: "要求企业说明", parent: "reporting-workspace",
      permissions: permit("reporting:supervision-note"), component: SupervisionSubmissionPage }];
}
