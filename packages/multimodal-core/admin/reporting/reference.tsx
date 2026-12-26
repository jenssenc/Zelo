/** 下钻重新检查原记录和文件范围，监管意见以追加方式记录，原企业金额不在此页面修改。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ReportReference, ReportSourceDetail, sameReportReference, SaveSupervisionNote } from "../../src/reporting/contracts";
import { ReportingReceiptSchema } from "../../src/reporting/receipts";
import { columnRole, RowAction, RowActions, shortAt, ShortCode, TabularText } from "../list-ui";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { destination, metricFacts, periodCategoryLabels, permit, reportPath, useMetricOrigin, useReportingNavigation, type ReportingAdminContext } from "./shared";
export function ReportingReferencePage({ context }: { context?: ReportingAdminContext }) {
  const { params } = useReportingNavigation(), { queryKey } = useCoreRequest();
  return <Reference key={JSON.stringify([queryKey, params])} context={context} />;
}
const fieldNames = new Map(Object.entries({
  state: "业务状态", internalNumber: "内部单号", acceptedAt: "接受时间", evidence: "业务依据", createdAt: "创建时间", updatedAt: "更新时间", confirmedAt: "确认时间", occurredAt: "发生时间",
  dueAt: "到期时间", direction: "方向", businessKind: "业务类型", businessId: "业务编号", number: "业务单号", amount: "金额",
  name: "名称", currency: "币种", net: "未税金额", tax: "税额", total: "合计", mode: "运输方式", projectId: "项目编号",
  orderId: "合同编号", waybillId: "运单编号", quantity: "数量", unit: "计量单位", title: "名称", revision: "修订版本",
  enterpriseId: "企业编号", customerId: "客户编号", counterpartyId: "往来主体", transactionMode: "交易模式"
}));
const values = new Map(Object.entries({ draft: "草稿", confirmed: "已确认", customer_confirmed: "客户已确认", closed: "已关闭", cancelled: "已取消", approved: "已通过",
  completed: "已完成", active: "已生效", pending: "待处理", accepted: "已接受", signed: "已签收", received: "已接收", in_transit: "运输中",
  delivered: "已交付", receivable: "应收", payable: "应付", road: "公路", rail: "铁路", air: "航空", water: "水运", transport: "运输", service: "独立服务" }));
const periodLabels = new Map(Object.entries(periodCategoryLabels));
function displayLabel(label: string, period: boolean) {
  if (!period) return fieldNames.get(label) ?? label;
  const separator = label.indexOf(" · ");
  const category = separator > 0 && periodLabels.get(label.slice(0, separator));
  return category ? category + label.slice(separator) : label;
}
function displayField(label: string, value: string | null, timeZone?: string) {
  if (value == null) return "待核实";
  if (label.endsWith("At") || label.endsWith("时间") || ["期间开始", "期间结束（不含）"].includes(label)) {
    if (!timeZone || !Number.isFinite(Date.parse(value))) return value;
    try { return new Date(value).toLocaleString("zh-CN", { timeZone, hourCycle: "h23" }) + " · " + timeZone; }
    catch { return value; }
  }
  return ["state", "状态", "direction", "mode", "businessKind"].includes(label) ? values.get(value) ?? value : value;
}
function Reference({ context }: { context?: ReportingAdminContext }) {
  const { params, navigate, can } = useReportingNavigation(), { enterpriseId, kind, recordId, version, caseId } = params, { request, queryKey } = useCoreRequest();
  type Values = { text: string; evidence: string; previousId?: string };
  const session = useCoreSession();
  const metric = useMetricOrigin();
  const missingMetric = Boolean(params.selectionId && !metric?.basis);
  const [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), lifetime = useRef(new AbortController());
  const [downloadError, setDownloadError] = useState<unknown>(), [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const reference = ReportReference.parse({ enterpriseId, kind, id: recordId, version });
  const query = useQuery({ queryKey: [...queryKey, "report-reference", reference, caseId], gcTime: 0, refetchOnMount: "always", queryFn: async ({ signal }) => {
    const detail = ReportSourceDetail.parse(await request(reportPath(enterpriseId, "reference"),
      { method: "post", data: { ...reference, caseId }, signal, retryAuthentication: false }));
    if (!session.isCurrent("multimodal") || detail.tenantId !== session.data?.tenantId || detail.enterpriseId !== enterpriseId
      || detail.supervision?.caseId !== caseId || !sameReportReference(detail.reference, reference))
      throw new Error("原业务明细与当前事项、范围或版本不一致");
    return detail;
  } });
  const unavailable = !query.isSuccess || !query.isFetchedAfterMount || query.fetchStatus !== "idle" || query.isPlaceholderData;
  const editor = useCoreForm({ form, permissions: permit("reporting:supervision-note"), disabled: !can("reporting:supervision-note") || unavailable || operation.busy || operation.unknown || Boolean(operation.receipt), onSave: async values => {
    const { operationId, ...body } = SaveSupervisionNote.parse({ ...values, reference, previousId: values.previousId || null, operationId: crypto.randomUUID() });
    const result = await operation.execute(reportPath(enterpriseId, "supervision-notes"), body, operationId);
    void query.refetch();
    return result;
  } });
  const reportId = metric?.selection.origin === "report" ? metric.selection.reportId : params.reportId;
  const originId = metric?.enterpriseId ?? params.reportEnterpriseId ?? enterpriseId;
  const back = caseId ? destination("reporting-governance", { enterpriseId, kind: "supervision-cases", recordId: caseId })
    : reportId ? destination("reporting-report", { enterpriseId: originId, recordId: reportId })
    : destination("reporting-workspace", { enterpriseId: originId });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: caseId ? "返回监管事项" : reportId ? "返回原报告" : "返回统计", slot: "navigation", to: back }];
  if (can("reporting:supervision-note") && !unavailable && !missingMetric && !operation.busy && !operation.unknown) actions.push({ id: "request", kind: "navigate",
    label: caseId ? "另发说明要求" : "要求企业说明", permissions: permit("reporting:supervision-note"), to: params.selectionId
      ? destination("reporting-metric-request", { enterpriseId, kind, recordId, version, selectionId: params.selectionId })
      : destination("reporting-supervision-source", { enterpriseId, kind, recordId, version }) });
  if (!operation.receipt && can("reporting:supervision-note")) actions.push({ id: "note", kind: "save", label: "追加监管意见", form, onSave: editor.submit,
    permissions: permit("reporting:supervision-note"), disabled: unavailable || operation.busy || operation.unknown || !operation.ready });
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原意见提交", intent: "review", execute: async () => {
    const result = await operation.reconcile(); editor.markClean(); void query.refetch(); return result;
  } });
  const value = unavailable ? undefined : query.data, receipt = operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined;
  const linkage = value?.supervision;
  const period = reference.kind === "period";
  const timeZone = period ? value?.fields.find(field => field.label === "业务时区")?.value ?? "UTC" : metric?.basis?.timeZone ?? context?.timeZone;
  if (receipt?.reporting.kind === "supervision_case") actions.push({ id: "case", kind: "navigate", label: "查看说明事项", to: destination("reporting-governance", { enterpriseId, kind: "supervision-cases", recordId: receipt.reporting.value.id }) });
  const locked = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(receipt);
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  if (status === 403 || status === 404) return <CorePage actions={actions.filter(action => action.id === "back" || action.id === "original")}>
    <Alert type="info" title={status === 403 ? "当前岗位未获准读取这份业务明细" : "原记录或该版本不可见"} />
  </CorePage>;
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="报表原组成记录" onBack={() => navigate(back.pageId, back.params)} header={<CorePage actions={actions}>{null}</CorePage>}>
      {receipt && <Alert type="success" title={receipt.reporting.kind === "supervision_note" ? "监管意见已登记" : "已核对原操作"} description={`原操作号 ${receipt.operationId}`} />}
      {operation.unknown && <Alert type="warning" title="监管意见提交结果待核对" description={`原操作号 ${operation.operationId}`} />}
      {Boolean(editor.error || operation.failure || downloadError) && <Alert type="error" title="当前操作未完成" description={enterpriseOperationFailure(editor.error || operation.failure || downloadError)} />}
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        {missingMetric && <Alert type="info" title="当前明细缺少原指标依据" description="如需签发，请返回统计，从可查的指标组成记录重新进入。" />}
        {linkage && <ListSection title="监管事项依据"><RecordFacts items={[
          { key: "case", label: "事项号", value: linkage.caseId },
          { key: "relation", label: "关联方式", value: linkage.relation === "original" ? "签发原件" : "企业答复中的更正引用" },
          ...(linkage.replyRevisions.length ? [{ key: "references", label: "引用该版本的答复", value: "事项第 " + linkage.replyRevisions.join("、") + " 版" }] : []),
          ...(linkage.relation === "original" && linkage.metric ? metricFacts(linkage.metric) : [])
        ]} /></ListSection>}
        {!linkage && metric?.basis && <ListSection title="原统计指标"><RecordFacts items={metricFacts(metric.basis)} /></ListSection>}
        <ListSection title="业务明细"><RecordFacts items={value.fields.map((field, index) => ({ key: String(index), label: displayLabel(field.label, period), value: displayField(field.label, field.value, timeZone) }))} /></ListSection>
        <ListSection title="相关业务附件"><Table rowKey="attachmentId" dataSource={value.attachments} pagination={false} columns={[
          { title: "原文件", dataIndex: "fileName", ...columnRole.primary(240) },
          { title: "操作", ...columnRole.actions(124), render: (_, file) => <RowActions><RowAction disabled={!context?.download || unavailable || busy} onClick={async () => {
            setBusy(true); setDownloadError(undefined);
            try { await context!.download!(file, { enterpriseId, signal: lifetime.current.signal }); }
            catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
            finally { if (!lifetime.current.signal.aborted) setBusy(false); }
          }}>读取获权原文件</RowAction></RowActions> }
        ]} /></ListSection>
        <ListSection title="监管意见及更正历史"><Table rowKey="id" dataSource={[...value.notes].reverse()} pagination={{ pageSize: 10 }} columns={[
          { title: "意见编号", dataIndex: "id", ...columnRole.code(144), render: value => <ShortCode value={value} /> },
          { title: "业务版本", key: "version", ...columnRole.compact(104), render: (_, note) => note.reference.version },
          { title: "意见", dataIndex: "text", ...columnRole.primary(220) },
          { title: "依据", dataIndex: "evidence", ...columnRole.text(180) },
          { title: "时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
          { title: "原更正引用", dataIndex: "previousId", ...columnRole.code(144), render: value => <ShortCode value={value} /> }
        ]} /></ListSection>
      </>}</QueryState>
      {can("reporting:supervision-note") && value && !receipt && <ListSection title="追加监管意见">
        {value.notes.length > 0 && <Form.Item name="previousId" label="更正原意见（选填）">
          <Select allowClear showSearch optionFilterProp="label" disabled={locked} placeholder="选择本业务需要更正的意见" options={[...value.notes].reverse().map(note => ({
            value: note.id, label: `${shortAt(note.createdAt)} · 版本 ${note.reference.version} · ${note.text.slice(0, 80)} · ${note.id.slice(0, 8)}`
          }))} />
        </Form.Item>}
        <Form.Item name="text" label="监管意见" rules={[{ required: true }, { max: 5000 }]}><Input.TextArea disabled={locked} /></Form.Item>
        <Form.Item name="evidence" label="核查依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} /></Form.Item>
      </ListSection>}
    </RecordDetailLayout>
  </Form>;
}
