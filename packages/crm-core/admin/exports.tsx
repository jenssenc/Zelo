/** 导出页面只消费底座页面、表单与文件下载适配。原请求号持久化，CSV正文和获权查询不存浏览器账。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreRequest, useLocale, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { ActionButton, Alert, Button, ConfirmAction, DataTableText, Form, FormSection, Input, ListSection, QueryState,
  RecordDetailLayout, RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { CancelCrmExportSchema, CRM_CORE_ID, CRM_EXPORT_FIELDS, CRM_EXPORT_MAX_BYTES, CrmExportContentSchema, CrmExportJobSchema,
  CrmExportOptionsSchema, CrmExportPageSchema, CrmExportReceiptLookupSchema, CrmExportReceiptSchema, CrmExportRecordTypeSchema,
  CrmIdSchema, GenerateCrmExportSchema, PrepareCrmExportSchema, type CrmExportJob, type CrmExportReceipt, type CrmExportSelection } from "@rental-os/crm-core/contracts";
import type { z } from "zod";

export const crmExportPermissions = [{ resource: "data", action: "export" }];
type RecordType = CrmExportSelection["recordType"];
type Options = z.infer<typeof CrmExportOptionsSchema>;
type Reference = { operationId: string };
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const reference = (input: unknown): Reference | null => {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("operationId" in input)) return null;
  const parsed = CrmIdSchema.safeParse(input.operationId); return parsed.success ? { operationId: parsed.data } : null;
};
const types: Record<RecordType, [string, string]> = { customer: ["客户", "Customers"], lead: ["线索", "Leads"], contact: ["企业联系人关系", "Company contact relationships"], opportunity: ["商机", "Opportunities"] };
const states: Record<CrmExportJob["state"], [string, string]> = { prepared: ["已准备", "Prepared"], generating: ["生成中", "Generating"],
  unknown: ["原文件待核对", "Original file needs reconciliation"], ready: ["文件已生成", "File ready"], cancelled: ["已停止", "Cancelled"] };
const fields: Record<string, [string, string]> = { id: ["记录 ID", "Record ID"], customerId: ["客户 ID", "Customer ID"], name: ["名称", "Name"], kind: ["类型", "Kind"],
  state: ["状态", "State"], status: ["状态", "Status"], sourceId: ["来源 ID", "Source ID"], demand: ["需求", "Demand"], nextContactAt: ["下次联系时间", "Next contact time"],
  ownerId: ["负责人 ID", "Owner ID"], archived: ["归档", "Archived"], includeArchived: ["包含归档记录", "Include archived records"], revision: ["修订", "Revision"],
  createdAt: ["创建时间", "Created at"], updatedAt: ["更新时间", "Updated at"], lifecycle: ["经营阶段", "Lifecycle"], region: ["地区", "Region"], industry: ["行业", "Industry"],
  tags: ["标签", "Tags"], displayName: ["联系人称呼", "Contact name"], title: ["标题/职务", "Title"], role: ["关系角色", "Relationship role"], endedAt: ["关系结束时间", "Relationship ended at"],
  email: ["允许读取的邮箱", "Authorized email values"], phone: ["允许读取的电话", "Authorized phone values"], pipelineVersion: ["销售流程版本", "Pipeline version"],
  stageId: ["销售阶段 ID", "Stage ID"], expectedCloseDate: ["预计成交日期", "Expected close date"], expectedAmount: ["预计金额", "Expected amount"], expectedCurrency: ["预计金额币种", "Expected currency"],
  probability: ["预计概率", "Probability"], scope: ["线索读取范围", "Lead read scope"], search: ["搜索词", "Search"], ids: ["明确选择对象", "Explicit selection"] };
function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
export function useCrmExportAccess() { const session = useAdminSession(), host = useCorePageHost();
  return Boolean(session.user?.permissions?.includes("crm:data:export") && host.canAccess(CRM_CORE_ID, crmExportPermissions)); }
function useOptions() { const { request, queryKey } = useCoreRequest();
  return useQuery({ queryKey: [...queryKey, "export-options"], retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmExportOptionsSchema.parse(await request("/export-options", { signal, retryAuthentication: false })) }); }
function useOpenJob() { const host = useCorePageHost(); return (id: string) => {
  const page = host.pages.get(corePageKey(CRM_CORE_ID, "export-detail"));
  if (!page || !host.canAccess(CRM_CORE_ID, page.definition.permissions)) throw Error("CRM export page unavailable");
  host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: "export-detail", params: { jobId: id } }));
}; }
function useExportOperation(scope: "prepare" | "generate" | "cancel", jobId?: string) {
  const session = useAdminSession(), host = useCorePageHost(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const key = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "export", scope, jobId]);
  const read = () => readSettingsReference(storage(), key, reference), [journal, setJournal] = useState(read);
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState(false), [denied, setDenied] = useState(false);
  const active = useRef(false), running = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; running.current?.abort(); }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === null || event.key === key) setJournal(read()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [key]);
  const finish = async (original: Reference, value: unknown, action?: CrmExportReceipt["action"]) => {
    const receipt = CrmExportReceiptSchema.parse(value);
    if (receipt.operationId !== original.operationId || jobId && receipt.jobId !== jobId || action && receipt.action !== action) throw Error("CRM export receipt mismatch");
    if (active.current) { clearSettingsReference(storage(), key, original); setJournal(read()); await client.invalidateQueries({ queryKey, refetchType: "none" }); }
    return receipt;
  };
  const run = async <T,>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    if (!active.current || running.current || denied || !session.user?.permissions?.includes("crm:data:export") || !host.canAccess(CRM_CORE_ID, crmExportPermissions)) throw Error("CRM export operation unavailable");
    const controller = new AbortController(); running.current = controller; setBusy(true); setFailure(false);
    try {
      if (!navigator.locks) throw Error("CRM export operation lock unavailable");
      return await navigator.locks.request(key, { ifAvailable: true }, async lock => { if (!lock || controller.signal.aborted) throw Error("CRM export operation busy"); return work(controller.signal); });
    } catch (error) {
      if (active.current) { setFailure(true); const status = (error as { response?: { status?: number } })?.response?.status;
        if (status === 403 || status === 404) { setDenied(true); client.removeQueries({ queryKey }); } }
      throw error;
    } finally { running.current = undefined; if (active.current) setBusy(false); }
  };
  return { journal, busy, failure, denied, isActive: () => active.current,
    locked: busy || denied || journal.blocked || Boolean(journal.pending),
    dispatch: (path: string, action: CrmExportReceipt["action"], build: (id: string) => unknown) => run(async signal => {
      const loaded = read(); if (loaded.pending || loaded.blocked) throw Error("CRM original export operation unresolved");
      const original = { operationId: crypto.randomUUID() }, command = build(original.operationId); retainSettingsReference(storage(), key, original);
      const saved = read(); setJournal(saved); if (saved.blocked || saved.pending?.operationId !== original.operationId) throw Error("CRM export journal unavailable");
      let value: unknown;
      try { value = await request(path, { method: "post", data: command, signal, timeout: 90_000, retryAuthentication: false }); }
      catch (error) {
        const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
        // 生成可能已保存请求后才失权或断线；任何生成错误都保留原号。准备/取消的明确领域拒绝发生在同一事务回滚内。
        if (scope !== "generate" && active.current && (response?.status === 400 && response.data?.code === "input_invalid"
          || response?.status === 403 && response.data?.code === "denied" || response?.status === 404 && response.data?.code === "not_found"
          || response?.status === 409 && ["state_conflict", "revision_conflict"].includes(response.data?.code ?? ""))) {
          clearSettingsReference(storage(), key, original); setJournal(read());
        }
        throw error;
      }
      return finish(original, value, action);
    }),
    reconcile: () => run(async signal => {
      const original = read().pending; if (!original) throw Error("CRM original export request missing");
      const result = CrmExportReceiptLookupSchema.parse(await request(`/export-operations/${encodeURIComponent(original.operationId)}`, { signal, retryAuthentication: false }));
      if (result.status !== "recorded") throw Error("CRM original export request remains unknown"); return finish(original, result.receipt);
    }),
    resumePreparedGeneration: (job: CrmExportJob) => run(async signal => {
      const original = read().pending; if (scope !== "generate" || !original || job.id !== jobId || job.state !== "prepared" || job.revision !== 1 || !job.canGenerate)
        throw Error("CRM original export generation cannot resume");
      // prepared只能是原修订1；复用原请求号及原命令。已提交的并发原请求只回收据，绝不第二次PUT。
      const value = await request(`/export-jobs/${encodeURIComponent(job.id)}/generate`, { method: "post", signal, retryAuthentication: false, timeout: 90_000,
        data: GenerateCrmExportSchema.parse({ operationId: original.operationId, expectedRevision: 1 }) });
      return finish(original, value, "generation_requested");
    }),
    read: <T,>(work: (signal: AbortSignal) => Promise<T>) => run(async signal => { const original = read();
      if (original.pending || original.blocked) throw Error("CRM export original request unresolved"); return work(signal); }) };
}
function OperationNotice({ operation, onReceipt }: { operation: ReturnType<typeof useExportOperation>; onReceipt?(receipt: CrmExportReceipt): Promise<void> | void }) {
  const text = useText(); return <>
    {operation.journal.blocked && <Alert type="error" title={text("原请求存储不可用，提交已暂停", "Original request storage unavailable")} />}
    {operation.journal.pending && <Alert type="warning" title={text("先核对原导出请求", "Reconcile the original export request first")} description={<>
      <p>{operation.journal.pending.operationId}</p><ActionButton label={text("核对原请求", "Reconcile original request")} disabled={operation.busy || operation.denied}
        onAction={async () => { const receipt = await operation.reconcile(); if (operation.isActive()) await onReceipt?.(receipt); }} />
    </>} />}
    {operation.failure && <Alert type="error" title={text("操作未确认，请核对当前权限、修订和原请求", "Check access, revision and the original request")}
      description={text("生成请求收据不代表文件已生成；结果未知只核原文件。", "A saved generation request is not a ready file. Reconcile the original file for an unknown result.")} />}
    {operation.denied && <Alert type="error" title={text("权限或归属已变化，请重新进入获权入口", "Access or ownership changed; reopen an authorized entry")} />}
  </>;
}
function fieldOptions(type: RecordType, options: Options) {
  return CRM_EXPORT_FIELDS[type].filter(field => !(type === "contact" && (field === "email" || field === "phone") && !options.contactValuesAvailable)
    && !(type === "opportunity" && (field === "expectedAmount" || field === "expectedCurrency") && !options.amountAvailable)
    && !(type === "opportunity" && field === "probability" && !options.probabilityAvailable));
}
type PrepareValues = { fields: string[]; search?: string; sourceId?: string; ownerId?: string; kind?: string; lifecycle?: string; state?: string;
  status?: string; customerId?: string; pipelineVersion?: string; stageId?: string; idsText?: string; archived?: "exclude" | "include" };
function selectionFilters(type: RecordType, value: PrepareValues) {
  const common = { includeArchived: value.archived === "include", ids: value.idsText?.trim() ? value.idsText.trim().split(/[\s,，]+/u) : undefined, search: value.search?.trim() || undefined };
  if (type === "lead") return { ...common, scope: "own", state: value.state, sourceId: value.sourceId?.trim() || undefined, ownerId: value.ownerId?.trim() || undefined };
  if (type === "customer") return { ...common, kind: value.kind, lifecycle: value.lifecycle };
  if (type === "contact") return { ...common, customerId: value.customerId?.trim() || undefined, status: value.status ?? "active" };
  return { ...common, customerId: value.customerId?.trim() || undefined, status: value.status,
    pipelineVersion: value.pipelineVersion?.trim() ? Number(value.pipelineVersion) : undefined, stageId: value.stageId?.trim() || undefined };
}
export function CrmExportPreparation({ recordType, filters: applied, disabled = false, close }: {
  recordType: RecordType; filters?: CrmExportSelection["filters"]; disabled?: boolean; close?(): void;
}) {
  const host = useCorePageHost(), session = useAdminSession(); return <ExportPreparation
    key={JSON.stringify([host.lifetimeKey, session.tenant?.tenantId, session.user?.id, recordType, applied])} recordType={recordType} applied={applied} disabled={disabled} close={close} />;
}
function ExportPreparation({ recordType, applied, disabled, close }: { recordType: RecordType; applied?: CrmExportSelection["filters"]; disabled: boolean; close?(): void }) {
  const options = useOptions(), operation = useExportOperation("prepare"), text = useText(), open = useOpenJob(), [form] = Form.useForm<PrepareValues>();
  const available = options.data && !options.error && !options.isFetching && !operation.denied && options.data.recordTypes.includes(recordType), allowed = available ? fieldOptions(recordType, options.data!) : [];
  const editor = useCoreForm({ form, permissions: crmExportPermissions, disabled: disabled || operation.locked || !available || !options.data?.fileAvailable,
    onSave: async values => {
      if (values.fields.some(field => !new Set<string>(allowed).has(field))) throw Error("CRM export field access changed");
      const receipt = await operation.dispatch("/export-jobs", "prepared", operationId => PrepareCrmExportSchema.parse({ operationId,
        selection: { recordType, fields: values.fields, filters: applied ?? selectionFilters(recordType, values) } }));
      if (operation.isActive()) open(receipt.jobId);
    } });
  const locked = disabled || operation.locked || editor.busy || !available || !options.data?.fileAvailable;
  return <Form component={applied ? false : "form"} form={form} layout="vertical" initialValues={{ archived: "exclude", fields: CRM_EXPORT_FIELDS[recordType].filter(field => !["email", "phone", "expectedAmount", "expectedCurrency", "probability"].includes(field)) }} {...editor.formProps} clearOnDestroy>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
    <OperationNotice operation={operation} onReceipt={receipt => open(receipt.jobId)} />
    <QueryState loading={options.isPending || options.isFetching} error={options.error} onRetry={() => options.refetch({ throwOnError: true })}>
      {available && <FormSection title={text("准备 CSV 导出", "Prepare CSV export")} description={text("最多500行，有效期1小时；先保存完整查询，再明确生成文件。", "Up to 500 rows, valid for one hour. Save the complete query before explicitly generating the file.")}>
        {!options.data?.fileAvailable && <Alert type="warning" title={text("真实文件能力不可用，无法准备或生成新文件", "Live file capability unavailable for new exports")} />}
        {applied ? <RecordFacts items={Object.entries(applied).filter(([, value]) => value !== undefined && value !== "" && value !== false).map(([key, value]) => ({
          key, label: text(...(fields[key] ?? [key, key])), value: key === "ids" && Array.isArray(value) ? text(`已选 ${value.length} 个对象`, `${value.length} selected records`) : String(value)
        }))} /> : <>
          <Form.Item name="search" label={text("搜索名称或标题", "Search name or title")}><Input maxLength={160} disabled={locked} /></Form.Item>
          {recordType === "customer" && <><Form.Item name="kind" label={text("客户类型", "Customer kind")}><Select allowClear disabled={locked} options={[
            { value: "organization", label: text("企业", "Organization") }, { value: "person", label: text("个人", "Person") }]} /></Form.Item>
            <Form.Item name="lifecycle" label={text("经营阶段", "Lifecycle")}><Select allowClear disabled={locked} options={[
              { value: "prospect", label: text("潜在客户", "Prospect") }, { value: "customer", label: text("客户", "Customer") }, { value: "inactive", label: text("不活跃", "Inactive") }]} /></Form.Item></>}
          {recordType === "lead" && <><Form.Item name="state" label={text("线索状态", "Lead state")}><Select allowClear disabled={locked} options={[
            { value: "new", label: text("新建", "New") }, { value: "following", label: text("跟进中", "Following") }, { value: "invalid", label: text("无效", "Invalid") }, { value: "converted", label: text("已转化", "Converted") }]} /></Form.Item>
            <Form.Item name="sourceId" label={text("来源 ID（可选）", "Source ID (optional)")}><Input maxLength={36} disabled={locked} /></Form.Item>
            <Form.Item name="ownerId" label={text("负责人 ID（可选）", "Owner ID (optional)")}><Input maxLength={191} disabled={locked} /></Form.Item></>}
          {(recordType === "contact" || recordType === "opportunity") && <Form.Item name="customerId" label={text("客户 ID（可选）", "Customer ID (optional)")}><Input maxLength={36} disabled={locked} /></Form.Item>}
          {recordType === "contact" && <Form.Item name="status" label={text("关系状态", "Relationship state")}><Select allowClear disabled={locked} options={[
            { value: "active", label: text("有效", "Active") }, { value: "ended", label: text("已结束", "Ended") }, { value: "all", label: text("全部获权关系", "All authorized relationships") }]} /></Form.Item>}
          {recordType === "opportunity" && <><Form.Item name="status" label={text("商机状态", "Opportunity status")}><Select allowClear disabled={locked} options={[
            { value: "open", label: text("开放", "Open") }, { value: "won", label: text("成交", "Won") }, { value: "lost", label: text("失单", "Lost") }]} /></Form.Item>
            <Form.Item name="pipelineVersion" label={text("销售流程版本（可选）", "Pipeline version (optional)")}><Input inputMode="numeric" maxLength={16} disabled={locked} /></Form.Item>
            <Form.Item name="stageId" label={text("销售阶段 ID（可选）", "Stage ID (optional)")}><Input maxLength={36} disabled={locked} /></Form.Item></>}
          <Form.Item name="archived" label={text("归档范围", "Archive scope")}><Select disabled={locked} options={[
            { value: "exclude", label: text("不含归档记录", "Exclude archived records") }, { value: "include", label: text("包含获权归档记录", "Include authorized archived records") }]} /></Form.Item>
          <Form.Item name="idsText" label={text("明确对象 ID（可选，逗号或换行分隔）", "Explicit record IDs (optional, separated by commas or newlines)")}><Input.TextArea maxLength={19000} disabled={locked} /></Form.Item>
        </>}
        {applied && <Alert type="info" title={text("导出当前筛选的完整获权结果，不只当前页", "Export the complete authorized applied filter, not the current page")} />}
        <Form.Item name="fields" label={text("导出字段", "Export fields")} rules={[{ required: true }]}><Select mode="multiple" disabled={locked}
          options={allowed.map(value => ({ value, label: text(...fields[value]) }))} /></Form.Item>
        {recordType === "opportunity" && <Alert type="info" title={text("预计金额与币种分别列出；空值表示未知，不汇总或换汇", "Amounts and currencies remain separate; blank means unknown, without aggregation or conversion")} />}
        <SaveButton form={form} onSave={editor.submit} disabled={locked} label={text("保存导出准备", "Save export preparation")} />
        {close && <Button disabled={operation.busy || editor.busy} onClick={close}>{text("关闭", "Close")}</Button>}
      </FormSection>}
      {options.data && !available && !options.error && !options.isFetching && <Alert type="error" title={text("该类对象当前不可导出", "This record type is not currently authorized for export")} />}
    </QueryState>
  </Form>;
}
function ExportList() {
  const { request, queryKey } = useCoreRequest(), text = useText(), open = useOpenJob(), options = useOptions(), [after, setAfter] = useState<string>();
  const query = useQuery({ queryKey: [...queryKey, "export-jobs", after], retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmExportPageSchema.parse(await request("/export-jobs/query", { method: "post", data: { after }, signal, retryAuthentication: false })) });
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "refresh", kind: "command", label: text("重新读取", "Refresh"), execute: async () => {
    await Promise.all([query.refetch({ throwOnError: true }), options.refetch({ throwOnError: true })]); }, disabled: query.isFetching || options.isFetching }];
  if (options.data && !options.error && !options.isFetching) for (const recordType of options.data.recordTypes) actions.push({ id: `prepare-${recordType}`, kind: "navigate",
    label: text(`导出${types[recordType][0]}`, `Export ${types[recordType][1]}`), permissions: crmExportPermissions,
    to: { coreId: CRM_CORE_ID, pageId: "export-prepare", params: { recordType } }, disabled: !options.data.fileAvailable });
  return <CorePage summary={text("本人导出任务；生成与下载均重核对象和字段权限", "Own export jobs; generation and download recheck record and field access")} actions={actions}>
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {query.data && !query.error && !query.isFetching && <ListSection title={text("导出任务", "Export jobs")}><Table<CrmExportJob> rowKey="id" dataSource={query.data.rows} pagination={false} columns={[
        { key: "job", title: text("任务", "Job"), render: (_, row) => <DataTableText primary={text(...types[row.recordType])} secondary={row.id} /> },
        { key: "state", title: text("状态", "State"), render: (_, row) => text(...states[row.state]) },
        { key: "rows", title: text("记录数", "Rows"), render: (_, row) => row.accessible ? row.rowCount : text("无权读取", "Restricted") },
        { key: "expiry", title: text("有效期", "Expires"), render: (_, row) => row.expired ? text("已过期", "Expired") : new Date(row.expiresAt).toLocaleString() },
        { key: "actions", title: text("操作", "Actions"), render: (_, row) => <Button onClick={() => open(row.id)}>{text("查看", "View")}</Button> }
      ]} /><ActionButton label={text("返回首批", "First page")} disabled={!after} onAction={async () => setAfter(undefined)} />
        <ActionButton label={text("下一批", "Next page")} disabled={!query.data.next} onAction={async () => setAfter(query.data!.next)} />
      </ListSection>}
    </QueryState>
  </CorePage>;
}
function ExportCreate() { const host = useCorePageHost(), type = CrmExportRecordTypeSchema.safeParse(host.params?.recordType), text = useText();
  return <CorePage>{type.success ? <CrmExportPreparation recordType={type.data} /> : <Alert type="error" title={text("导出对象类型不可用", "Export record type unavailable")} />}</CorePage>; }
function ExportDetail() {
  const host = useCorePageHost(), text = useText(), { request, queryKey } = useCoreRequest(), parsed = CrmIdSchema.safeParse(host.params?.jobId), id = parsed.success ? parsed.data : "";
  const generate = useExportOperation("generate", id), cancel = useExportOperation("cancel", id), [form] = Form.useForm<{ reason: string }>();
  const query = useQuery({ queryKey: [...queryKey, "export-job", id], enabled: Boolean(id), retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmExportJobSchema.parse(await request(`/export-jobs/${encodeURIComponent(id)}`, { signal, retryAuthentication: false })) });
  const ready = !query.error && !query.isPending && !query.isFetching && Boolean(query.data) && !generate.denied && !cancel.denied, job = ready ? query.data : undefined;
  const refresh = async () => { await query.refetch({ throwOnError: true }); };
  useEffect(() => { form.resetFields(); }, [id, query.data?.revision, form]);
  const editor = useCoreForm({ form, permissions: crmExportPermissions, disabled: !job?.canCancel || generate.locked || cancel.locked, onSave: async values => {
    if (!job) throw Error("CRM export job unavailable");
    await cancel.dispatch(`/export-jobs/${encodeURIComponent(id)}/cancel`, "cancelled", operationId => CancelCrmExportSchema.parse({ operationId, expectedRevision: job.revision, reason: values.reason }));
    if (cancel.isActive()) await refresh();
  } });
  const locked = generate.locked || cancel.locked || editor.busy || !ready;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "refresh", kind: "command", label: text("重新读取", "Refresh"), execute: refresh,
    disabled: query.isFetching || generate.busy || cancel.busy }, { id: "back", kind: "navigate", label: text("导出任务", "Export jobs"), to: { coreId: CRM_CORE_ID, pageId: "exports" } }];
  const download = () => generate.read(async signal => {
    if (!job?.file || !job.accessible || job.expired || job.state !== "ready" || cancel.locked) throw Error("CRM export file unavailable");
    const file = CrmExportContentSchema.parse(await request(`/export-jobs/${encodeURIComponent(id)}/content`, { method: "post", signal, timeout: 90_000, retryAuthentication: false }));
    const content = Uint8Array.from(atob(file.base64), char => char.charCodeAt(0));
    if (file.fileAssetId !== job.file.fileAssetId || file.sessionId !== job.file.sessionId || file.fileName !== job.file.fileName || file.contentHash !== job.file.contentHash
      || file.sizeBytes !== job.file.sizeBytes || content.byteLength !== file.sizeBytes || content.byteLength > CRM_EXPORT_MAX_BYTES) throw Error("CRM export file evidence mismatch");
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", content)), byte => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== file.contentHash || signal.aborted || !generate.isActive()) throw Error("CRM export download interrupted");
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" })), link = document.createElement("a");
    try { link.href = url; link.download = file.fileName; document.body.append(link); link.click(); } finally { link.remove(); URL.revokeObjectURL(url); }
  });
  return <CorePage actions={actions}>
    <OperationNotice operation={generate} onReceipt={refresh} /><OperationNotice operation={cancel} onReceipt={refresh} />
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(generate.journal.pending) || Boolean(cancel.journal.pending)} busy={generate.busy || cancel.busy || editor.busy} />
    {!parsed.success && <Alert type="error" title={text("导出任务 ID 不可用", "Invalid export job ID")} />}
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={refresh}>
      {job && <RecordDetailLayout title={text(...types[job.recordType])} header={<></>}
        onBack={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: "exports" }))}>
        <RecordFacts items={[{ key: "id", label: text("任务 ID", "Job ID"), value: job.id }, { key: "state", label: text("文件状态", "File state"), value: text(...states[job.state]) },
          { key: "revision", label: text("修订", "Revision"), value: job.revision }, { key: "expiry", label: text("有效期至", "Valid until"), value: new Date(job.expiresAt).toLocaleString() }]} />
        {!job.accessible && <Alert type="warning" title={text("原文件覆盖对象或字段当前不可读，已隐藏查询和文件", "Covered records or fields are restricted; query and file details are hidden")} />}
        {job.expired && <Alert type="warning" title={text("文件已过期，需要重新准备导出", "Export expired; prepare a new export")} />}
        {job.accessible && <FormSection title={text("冻结的导出范围", "Frozen export scope")}>
          <RecordFacts items={[{ key: "rows", label: text("记录数", "Rows"), value: job.rowCount }, { key: "bytes", label: text("文件字节数", "File size in bytes"), value: job.sizeBytes },
            { key: "observed", label: text("观察时间", "Observed at"), value: job.observedAt && new Date(job.observedAt).toLocaleString() },
            { key: "fields", label: text("字段", "Fields"), value: job.selection?.fields.map(field => text(...fields[field])).join("、") }]} />
          {job.selection && <RecordFacts items={Object.entries(job.selection.filters).filter(([, value]) => value !== undefined && value !== "" && value !== false).map(([key, value]) => ({ key,
            label: text(...(fields[key] ?? [key, key])), value: key === "ids" && Array.isArray(value) ? text(`已选 ${value.length} 个对象`, `${value.length} selected records`) : String(value) }))} />}
        </FormSection>}
        {job.canGenerate && <ConfirmAction tone="neutral" label={text(job.state === "prepared" ? "生成原文件" : "继续原未派发生成", job.state === "prepared" ? "Generate original file" : "Continue undispatched generation")}
          disabled={locked} prompt={text("确认按冻结的完整查询及所选字段生成文件？来源变化将要求重新准备。", "Generate the frozen complete query and fields? Changed sources require a new preparation.")}
          onConfirm={async () => { await generate.dispatch(`/export-jobs/${encodeURIComponent(id)}/generate`, "generation_requested", operationId => GenerateCrmExportSchema.parse({ operationId, expectedRevision: job.revision })); if (generate.isActive()) await refresh(); }} />}
        {generate.journal.pending && job.state === "prepared" && job.revision === 1 && job.canGenerate && <ConfirmAction tone="neutral" disabled={generate.busy || generate.denied || cancel.locked}
          label={text("继续原准备请求", "Continue original prepared request")} prompt={text("仍使用原请求号及原修订，不创建第二个文件。", "Keep the original request ID and revision without creating another file.")}
          onConfirm={async () => { await generate.resumePreparedGeneration(job); if (generate.isActive()) await refresh(); }} />}
        {job.canReconcile && <ActionButton label={text("核对原文件", "Reconcile original file")} disabled={locked} onAction={() => generate.read(async signal => {
          const result = CrmExportJobSchema.parse(await request(`/export-jobs/${encodeURIComponent(id)}/reconcile`, { method: "post", signal, timeout: 90_000, retryAuthentication: false }));
          if (result.id !== id || signal.aborted) throw Error("CRM original export result mismatch"); if (generate.isActive()) await refresh(); })} />}
        {job.canCancel && <Form form={form} layout="vertical" {...editor.formProps} clearOnDestroy><Form.Item name="reason" label={text("停止原因", "Reason for cancellation")} rules={[{ required: true }]}><Input.TextArea maxLength={240} disabled={locked} /></Form.Item>
          <ConfirmAction tone="danger" disabled={locked} label={text("停止未派发导出", "Cancel undispatched export")} prompt={text("只停止未派发任务；不能把停止当作未上传证据。", "Cancel only an undispatched job; cancellation is not evidence that no upload occurred.")}
            onConfirm={async () => editor.submit(await form.validateFields())} /></Form>}
        {job.state === "ready" && job.file && job.accessible && !job.expired && <FormSection title={text("原导出文件", "Original export file")}>
          <p>{job.file.fileName}</p><ActionButton label={text("下载 CSV", "Download CSV")} disabled={locked} onAction={download} />
        </FormSection>}
      </RecordDetailLayout>}
    </QueryState>
  </CorePage>;
}
function scoped(Component: ComponentType) { return function ExportPage() { const host = useCorePageHost(), session = useAdminSession();
  if (!session.tenant?.tenantId || !session.user?.id) return <CorePage><Alert type="error" title="当前身份不可用" /></CorePage>;
  return <Component key={JSON.stringify([host.lifetimeKey, session.tenant.tenantId, session.user.id, host.params])} />;
}; }
export function crmExportPages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "exports", path: "/exports", title: { default: "数据导出", translations: { "en-US": "Data exports" } }, menu: { order: 55 }, permissions: crmExportPermissions, component: scoped(ExportList) },
  { id: "export-prepare", path: "/exports/prepare/:recordType", parent: "exports", title: { default: "准备导出", translations: { "en-US": "Prepare export" } }, permissions: crmExportPermissions, component: scoped(ExportCreate) },
  { id: "export-detail", path: "/exports/:jobId", parent: "exports", title: { default: "导出详情", translations: { "en-US": "Export details" } }, permissions: crmExportPermissions, component: scoped(ExportDetail) }
]; }
