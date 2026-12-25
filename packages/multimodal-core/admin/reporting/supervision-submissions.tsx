/** 监管说明/复核集中预览页；原事项承担回复，原操作组件承担确认与失应答恢复。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import dayjs, { type Dayjs } from "dayjs";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ReportReference } from "../../src/reporting/contracts";
import { PreparedSupervisionSubmission, PrepareSupervisionSubmission, SupervisionSubmissionDetail } from "../../src/reporting/supervision-submissions/contracts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, destination, permit, reportPath, supervisionStateLabels, useReportingNavigation } from "./shared";
type Values = { reference: z.infer<typeof ReportReference>; question: string; dueAt: string; evidence: string; decision: "supplement" | "close"; text: string };
function Submission() {
  const { params, can, navigate } = useReportingNavigation(), { enterpriseId, recordId } = params, review = params.mode === "review", { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [prepared, setPrepared] = useState<z.infer<typeof PreparedSupervisionSubmission>>(), operation = useEnterpriseOperation(enterpriseId);
  const [previewed, setPreviewed] = useState(false);
  const query = useQuery({ queryKey: [...queryKey, "supervision-submission", enterpriseId, recordId], enabled: review, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = SupervisionSubmissionDetail.parse(await request(reportPath(enterpriseId, `supervision-submissions/${recordId}`), { signal }));
    if (value.record.enterpriseId !== enterpriseId || value.record.id !== recordId) throw new Error("监管事项与当前企业原记录不一致"); return value;
  } });
  const current = !query.error && !query.isFetching ? query.data : undefined;
  const blocked = !can("reporting:supervision-note") || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || review && (!current || current.record.state !== "awaiting_review");
  const editor = useCoreForm({ form, permissions: permit("reporting:supervision-note"), disabled: blocked || Boolean(prepared), onSave: async values => {
    const input = PrepareSupervisionSubmission.parse(review ? { kind: "review", enterpriseId, caseId: recordId, expectedRevision: current!.record.revision,
      operationId: crypto.randomUUID(), decision: values.decision, text: values.text, evidence: values.evidence } : {
      kind: "request", enterpriseId, operationId: crypto.randomUUID(), reference: { ...values.reference, enterpriseId }, question: values.question, dueAt: values.dueAt, evidence: values.evidence });
    const value = PreparedSupervisionSubmission.parse(await request(reportPath(enterpriseId, "supervision-submissions/preview"), { method: "post", data: input, retryAuthentication: false }));
    const selection = value.command.kind === "request" ? (({ sourceVersion: _version, sourceHash: _hash, ...rest }) => rest)(value.command)
      : (({ replyEventId: _reply, replyHash: _hash, ...rest }) => rest)(value.command);
    if (JSON.stringify(PrepareSupervisionSubmission.parse(selection)) !== JSON.stringify(input) || value.preview.enterpriseId !== enterpriseId
      || value.preview.caseId !== (review ? recordId : null)) throw new Error("监管预览与本次提交材料不一致");
    setPrepared(value); setPreviewed(true);
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回说明事项", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind: "supervision-cases" }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", execute: async () => { const receipt = await operation.reconcile(); editor.markClean(); return receipt; } });
  else if (!operation.receipt && prepared) {
    actions.push({ id: "submit", kind: "command", label: "确认提交", emphasis: "primary", permissions: permit("reporting:supervision-note"), disabled: blocked,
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
    <RecordDetailLayout title={review ? "复核企业说明" : "提交监管说明要求"} onBack={() => navigate("reporting-records", { enterpriseId, kind: "supervision-cases" })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {review && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {operation.receipt && <Alert type="success" title="监管事项已保存" description={`原操作号 ${operation.receipt.operationId}`} />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，只核对原提交。`} />}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="尚未确认办理成功" description={enterpriseOperationFailure(editor.error || operation.failure)} />}
      {current && <RecordFacts items={[{ key: "id", label: "原事项", value: current.record.id }, { key: "question", label: "说明要求", value: current.record.question },
        { key: "state", label: "状态", value: supervisionStateLabels[current.record.state] }, { key: "due", label: "原期限", value: current.terms ? at(current.terms.dueAt) : "原记录未提供" }]} />}
      <FormSection title="监管材料">
        {!review && <><Form.Item name={["reference", "kind"]} label="原对象类型" rules={[{ required: true }]}><Select disabled={locked} options={ReportReference.shape.kind.options.map(value => ({ value, label: value }))} /></Form.Item>
          <Form.Item name={["reference", "id"]} label="原对象编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item><Form.Item name={["reference", "version"]} label="原对象版本" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
          <Form.Item name="question" label="说明要求" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea maxLength={5000} disabled={locked} /></Form.Item>
          <Form.Item name="dueAt" label="回复期限" rules={[{ required: true }]} getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString()}><DatePicker showTime disabled={locked} /></Form.Item></>}
        {review && <><Form.Item name="decision" label="复核方式" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: "supplement", label: "要求补充说明" }, { value: "close", label: "登记办结意见" }]} /></Form.Item>
          <Form.Item name="text" label="复核意见" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea maxLength={5000} disabled={locked} /></Form.Item></>}
        <Form.Item name="evidence" label="依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea maxLength={2000} disabled={locked} /></Form.Item>
      </FormSection>
      {preview && <FormSection title="本次确认预览"><RecordFacts items={[{ key: "enterprise", label: "责任企业", value: preview.responsibleEnterprise }, { key: "source", label: "原依据版本", value: preview.sourceVersion },
        { key: "due", label: "期限", value: preview.dueAt ? at(preview.dueAt) : "原记录未提供" }, { key: "question", label: "原说明要求", value: preview.question },
        { key: "reply", label: "企业原回复", value: preview.replyText ?? "尚未回复", wide: true }, { key: "reply-evidence", label: "回复依据", value: preview.replyEvidence ?? "尚未回复" },
        { key: "links", label: "回复附件／更正引用", value: `${preview.replyAttachmentCount}／${preview.correctionCount}` }, { key: "text", label: "本次意见", value: preview.text, wide: true },
        { key: "execution", label: "办理范围", value: "只提交监管说明或复核；企业业务更正须另行核原结果", wide: true }]} /></FormSection>}
    </RecordDetailLayout></Form>;
}
export function SupervisionSubmissionPage() { const { params } = useReportingNavigation(), { queryKey } = useCoreRequest(); return <Submission key={JSON.stringify([queryKey, params])} />; }
export function supervisionSubmissionPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "reporting-supervision-submission", path: "/enterprises/:enterpriseId/reporting/supervision-submissions/:mode/:recordId", title: "监管说明与复核", parent: "reporting-workspace",
    permissions: permit("reporting:supervision-note"), component: SupervisionSubmissionPage }];
}
