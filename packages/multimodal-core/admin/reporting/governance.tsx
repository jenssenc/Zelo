/** 监管说明和企业绩效集中办理，沿公共表单、文件、原操作恢复及未保存保护；页面不代替服务端岗位核权。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useReplyEditor } from "./reply-work";
import { Alert, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, Pagination, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ConfirmPerformanceReview, PerformancePolicySchema, PerformanceReviewSchema, SupervisionReplyDesk,
  ReportPage, ReportSnapshotSchema, SavePerformancePolicy, SupervisionCaseDetail, type ReportReference, type ReportSnapshot } from "../../src/reporting/contracts";
import { ReportingReceiptSchema, type ReportingReceipt } from "../../src/reporting/receipt-contracts";
import { columnRole, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../list-ui";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, destination, issuanceFacts, options, performanceWeightLabels, sourceNames, permit, replyDeadline, reportPath, reportTime, supervisionStateLabels, useReportingNavigation, type ReportingAdminContext } from "./shared";
type Values = Record<string, unknown>;
export function ReportingGovernancePage({ context }: { context?: ReportingAdminContext }) {
  const { params, observer } = useReportingNavigation(), { queryKey } = useCoreRequest();
  if (observer && params.kind !== "supervision-cases") return <CorePage actions={[
    { id: "back", kind: "navigate", label: "返回统计", slot: "navigation", to: destination("reporting-workspace", { enterpriseId: params.enterpriseId }) }
  ]}><Alert type="info" title="绩效资料仅供所属企业内部查阅" /></CorePage>;
  return params.kind === "supervision-cases" ? <Supervision key={JSON.stringify([queryKey, params.enterpriseId, params.recordId])} context={context} />
    : <Performance key={JSON.stringify([queryKey, params.enterpriseId, params.kind, params.recordId])} />;
}
const replyPermission = "reporting:supervision-reply";
const replyResults = { claim: "已认领本轮说明", save: "已保存企业草稿", transfer: "已转办本轮说明" };
function describeReceipt(receipt: ReportingReceipt, recordId: string) {
  const { operationId, reporting } = receipt;
  if (reporting.kind === "supervision_reminder" && reporting.value.caseId === recordId) {
    const { caseRevision, revision } = reporting.value;
    return { operationId, title: "本轮第 " + revision + " 次催办已写入企业站内收件箱", caseRevision };
  }
  if (reporting.kind === "supervision_reply_work" && reporting.value.caseId === recordId) {
    const { action, revision, caseRevision } = reporting.value;
    return { operationId, title: replyResults[action], caseRevision, workRevision: revision };
  }
  if (reporting.kind === "supervision_case" && reporting.value.id === recordId)
    return { operationId, title: "已保留本次办理结果", caseRevision: reporting.value.revision };
  return { operationId, title: "已核对上次操作" };
}

function useSupervision() {
  const { params, navigate, can } = useReportingNavigation(), { enterpriseId, recordId } = params;
  const operation = useEnterpriseOperation(enterpriseId), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const [last, setLast] = useState<ReturnType<typeof describeReceipt>>();
  // 只在原操作已有收据后进入下一步。转办后重新取当前归属，不沿用收据里的内部材料。
  useEffect(() => {
    if (!operation.receipt || operation.busy || !operation.ready) return;
    setLast(describeReceipt(ReportingReceiptSchema.parse(operation.receipt), recordId));
    operation.prepareNext();
  }, [operation.receipt, operation.busy, operation.ready, recordId]);
  const scope = [...queryKey, "supervision-case", enterpriseId, recordId, last?.operationId];
  const policy = { gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: false, refetchOnReconnect: false,
    meta: { liveRefresh: false } } as const;
  const query = useQuery({ ...policy, queryKey: scope, queryFn: async ({ signal }) => {
      const detail = SupervisionCaseDetail.parse(await request(reportPath(enterpriseId, `supervision-cases/${recordId}`), { signal, params: { include: "timeline" } }));
      if (!session.isCurrent("multimodal") || detail.record.tenantId !== session.data?.tenantId || detail.record.id !== recordId || detail.record.enterpriseId !== enterpriseId
        || detail.events.some(row => row.caseId !== recordId || row.enterpriseId !== enterpriseId || row.tenantId !== detail.record.tenantId))
        throw new Error("监管事项或办理记录与当前企业不一致");
      if (last?.caseRevision && detail.record.revision < last.caseRevision) throw new Error("监管事项尚未更新至办理版本");
      return detail;
    } });
  const value = query.isSuccess && query.isFetchedAfterMount && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  const reply = value?.record.state === "awaiting_reply", editable = reply && can(replyPermission);
  const workQuery = useQuery({ ...policy, enabled: editable, queryKey: [...scope, "reply-work", value?.record.revision],
    queryFn: async ({ signal }) => {
      const result = SupervisionReplyDesk.parse(await request(reportPath(enterpriseId, `supervision-cases/${recordId}/reply-work`), { signal }));
      if (!session.isCurrent("multimodal") || result.tenantId !== session.data?.tenantId || result.caseId !== recordId
        || result.enterpriseId !== enterpriseId || result.caseRevision !== value?.record.revision
        || (last?.caseRevision === result.caseRevision && (last.workRevision ?? 0) > (result.assignment?.revision ?? 0))
        || (!result.assignment?.mine && (result.draft || result.candidates.length))
        || result.draft?.corrections.some(ref => ref.enterpriseId !== enterpriseId)) throw new Error("请重新核对本轮经办和材料范围");
      return result;
    } });
  const desk = editable && workQuery.isSuccess && workQuery.isFetchedAfterMount && workQuery.fetchStatus === "idle"
    && !workQuery.isPlaceholderData ? workQuery.data : undefined;
  return { enterpriseId, recordId, navigate, can, operation, last, query, value, reply, editable, workQuery, desk };
}

function Supervision({ context }: { context?: ReportingAdminContext }) {
  const page = useSupervision();
  const version = [page.last?.operationId, page.value?.record.revision, page.desk?.assignment?.revision];
  return <SupervisionDetail key={JSON.stringify(version)} page={page} context={context} />;
}

function SupervisionDetail({ page, context }: { page: ReturnType<typeof useSupervision>; context?: ReportingAdminContext }) {
  const { enterpriseId, recordId, navigate, can, operation, last, query, value, reply, editable, workQuery, desk } = page;
  const lifetime = useRef(new AbortController());
  const [downloadError, setDownloadError] = useState<unknown>(), [downloading, setDownloading] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const lastReply = value?.events.filter(event => event.kind === "replied").at(-1);
  const lastReview = value?.events.filter(event => event.kind === "supplement_requested" || event.kind === "closed").at(-1);
  const round = value?.events.filter(event => event.kind === "requested" || event.kind === "supplement_requested").length;
  const reminders = value?.reminders ?? [];
  const previousReminders = reminders.filter(entry => entry.caseRevision === value?.record.revision).length;
  const work = useReplyEditor(desk, value, operation, context);
  function openReference(reference: ReportReference, label: string) {
    // 获准核对期间身份的监管岗仍可能没有财务明细权。
    if (reference.kind === "period" && !can("settlements:read") && !can("reporting:period")) return "未获期间明细权限";
    return <RowAction onClick={() => navigate("reporting-case-source", { enterpriseId, caseId: recordId,
      kind: reference.kind, recordId: reference.id, version: reference.version })}>{label}</RowAction>;
  }
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回说明事项", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind: "supervision-cases" }) }];
  if (value?.record.state === "awaiting_review" && can("reporting:supervision-note") && !operation.unknown) actions.push({ id: "review", kind: "navigate", label: "复核企业说明",
    permissions: permit("reporting:supervision-note"), to: destination("reporting-supervision-submission", { enterpriseId, mode: "review", recordId }) });
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理结果", intent: "review", execute: operation.reconcile });
  else actions.push(...work.actions);
  if (value?.schedule?.overdue && reply && value.reminders && can("reporting:supervision-note") && !operation.unknown) {
    actions.push({ id: "remind", kind: "command", label: "站内催办", permissions: permit("reporting:supervision-note"),
      disabled: operation.busy || !operation.ready || !!operation.receipt,
      confirmation: "确认向责任企业发出本轮第 " + (previousReminders + 1) + " 次站内催办？",
      execute: () => operation.execute(reportPath(enterpriseId, "supervision-cases/" + recordId + "/reminders"),
        { expectedRevision: value.record.revision, previousReminders }) });
  }
  return <>
    <UnsavedChangesGuard dirty={operation.unknown || work.dirty && !operation.receipt} busy={work.editor.busy || operation.busy} />
    <RecordDetailLayout title="监管说明事项" onBack={() => navigate("reporting-records", { enterpriseId, kind: "supervision-cases" })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {last && <Alert type="success" title={last.title} description={[
        last.caseRevision && "事项第 " + last.caseRevision + " 版", last.workRevision && "经办第 " + last.workRevision + " 版",
        "原操作号 " + last.operationId].filter(Boolean).join(" · ")} />}
      {operation.unknown && <Alert type="warning" title="办理结果待核对" description={`原操作号 ${operation.operationId}`} />}
      {Boolean(work.editor.error || operation.failure || downloadError) && <Alert type="error" title="当前操作未完成" description={enterpriseOperationFailure(work.editor.error || operation.failure || downloadError)} />}
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        <ListSection title="原要求及当前阶段"><RecordFacts items={[{ key: "state", label: "办理阶段", value: <StatusPill tone={value.record.state === "closed" ? "success" : "warning"}>{supervisionStateLabels[value.record.state]}</StatusPill> },
          { key: "question", label: "待说明事项", value: value.record.question, wide: true },
          ...issuanceFacts(value.issuance),
          { key: "evidence", label: "原核查依据", value: value.record.evidence, wide: true },
          { key: "party", label: "当前责任方", value: reply ? "责任企业" : value.record.state === "awaiting_review" ? "政府监管" : "已结案" },
          { key: "round", label: "说明轮次", value: "第 " + round + " 轮" }, { key: "revision", label: "办理版本", value: String(value.record.revision) },
          { key: "id", label: "事项号", value: recordId },
          ...(!value.issuance ? [{ key: "issuer", label: "签发人编号", value: value.record.createdBy }] : []),
          { key: "issued", label: "签发时间", value: at(value.record.createdAt) }, { key: "due", label: "原回复期限", value: replyDeadline(value.schedule) },
          { key: "basis", label: "原业务与版本", value: `${sourceNames[value.record.reference.kind]} · ${value.record.reference.id} · ${value.record.reference.version}` },
          ...(desk ? [{ key: "assignee", label: "本轮经办", value: desk.assignment
            ? (desk.assignment.mine ? "我" : desk.assignment.name ?? "本企业经办人") + " · 经办第 " + desk.assignment.revision + " 版" : "待认领" }] : []),
          ...(lastReply ? [{ key: "last-reply", label: "最近企业说明", value: lastReply.text, wide: true },
            { key: "reply-time", label: "最近答复时间", value: at(lastReply.createdAt) }] : []),
          ...(lastReview ? [{ key: "last-review", label: lastReview.kind === "closed" ? "办结意见" : "最近退补要求", value: lastReview.text, wide: true },
            { key: "review-time", label: lastReview.kind === "closed" ? "办结时间" : "退补时间", value: at(lastReview.createdAt) }] : []),
          { key: "source", label: "原关联记录", value: openReference(value.record.reference, "查看原明细") }
        ]} /></ListSection>
        {desk && (!desk.assignment || desk.assignment.mine) && context?.renderSupervisionSupplement?.({ enterpriseId, caseId: recordId,
          revision: value.record.revision, responsibility: desk.assignment ? "mine" : "unclaimed", disabled: work.locked })}
        {editable && <QueryState loading={workQuery.isPending || workQuery.isFetching} error={workQuery.error}
          onRetry={() => workQuery.refetch({ throwOnError: true })}>{work.panel}</QueryState>}
        {reminders.length > 0 && <ListSection title="站内催办记录"><Table rowKey={entry => entry.caseRevision + ":" + entry.revision}
          pagination={{ pageSize: 5 }} dataSource={reminders} columns={[
            { title: "原要求版本", dataIndex: "caseRevision", ...columnRole.compact(110), render: revision => "第 " + revision + " 版" },
            { title: "本轮催办", dataIndex: "revision", ...columnRole.primary(120), render: revision => "第 " + revision + " 次" },
            { title: "催办时间", dataIndex: "updatedAt", ...columnRole.dateTime(160), render: time => <TabularText>{at(time)}</TabularText> }
          ]} /></ListSection>}
        <ListSection title="双方往返依据"><Table rowKey="id" pagination={{ pageSize: 10 }} dataSource={value.events} columns={[
          { title: "次序", dataIndex: "caseRevision", ...columnRole.compact(72), render: value => <TabularText>{`#${value}`}</TabularText> },
          { title: "办理动作", key: "kind", ...columnRole.compact(112), render: (_, event) => ({ requested: "要求说明", replied: "企业答复", supplement_requested: "退回补充", closed: "复核办结" })[event.kind] },
          { title: "办理方", dataIndex: "actorKind", ...columnRole.status(100), render: actor => <StatusPill tone={actor === "government" ? "info" : "neutral"}>{actor === "government" ? "政府监管" : "责任企业"}</StatusPill> },
          { title: "说明与意见", dataIndex: "text", ...columnRole.primary(220) },
          { title: "依据", dataIndex: "evidence", ...columnRole.text(180) },
          { title: "办理时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
          { title: "首次站内收件", dataIndex: "inboxAt", ...columnRole.dateTime(160), render: time => time
            ? <TabularText>{shortAt(time)}</TabularText> : time === null ? "未查到收件记录" : "—" },
          { title: "业务更正引用", key: "corrections", ...columnRole.text(192), render: (_, event) => event.corrections.length ? <RowActions>
            {event.corrections.map((reference, index) => <span key={index}>
              {openReference(reference, "查看更正 · " + sourceNames[reference.kind] + " " + reference.id.slice(0, 8) + " · " + reference.version)}
            </span>)}
          </RowActions> : "—" },
          { title: "回复附件", key: "attachments", ...columnRole.text(160), render: (_, event) => event.attachments.length || event.withheldAttachments ? <RowActions>{event.attachments.map(file => <RowAction key={file.attachmentId} disabled={!context?.download || downloading} onClick={async () => {
            setDownloading(true); setDownloadError(undefined);
            try { await context!.download!(file, { enterpriseId, signal: lifetime.current.signal }); }
            catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
            finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
          }}>{file.fileName}</RowAction>)}{event.withheldAttachments > 0 && `另有${event.withheldAttachments}份不可读`}</RowActions> : "—" }
        ]} /></ListSection>
      </>}</QueryState>
    </RecordDetailLayout>
  </>;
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
