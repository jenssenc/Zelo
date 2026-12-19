/** 本人原执行的列表、详情与控制；布局/表格/确认沿底座，控制未知只核原操作号，不重发业务。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { AutomationExecutionIdSchema } from "@rental-os/core-contracts/automation/http";
import { CorePage, UnsavedChangesGuard, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ConfirmAction, DataTableText, ListFilterBar, ListFilterItem, ListSection,
  QueryState, RecordDetailLayout, RecordDetailStack, RecordFacts, Select, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CrmIdSchema, CrmAutomationExecutionPageSchema, CrmAutomationExecutionQuerySchema,
  CrmAutomationExecutionSummarySchema, ControlCrmAutomationExecutionSchema, CrmAutomationExecutionReceiptSchema,
  CrmAutomationExecutionReceiptLookupSchema, type CrmAutomationExecutionSummary, type CrmAutomationExecutionCursor,
  type CrmAutomationExecutionReceipt } from "@rental-os/crm-core/contracts";

const permissions = [{ resource: "automation", action: "read" }, { resource: "customer", action: "read" }, { resource: "task", action: "read" }];
const states: Record<CrmAutomationExecutionSummary["state"], [string, string]> = {
  queued: ["待执行", "Queued"], waiting_approval: ["等待批准", "Awaiting approval"], running: ["执行中", "Running"],
  success: ["已确认成功", "Confirmed success"], failed: ["确定失败", "Confirmed failure"], denied: ["授权拒绝", "Denied"],
  retry_wait: ["等待重试", "Retry pending"], unknown: ["原结果待核对", "Unresolved result"], manual: ["等待人工", "Manual review"],
  cancelled: ["已取消", "Cancelled"], cancel_requested: ["已请求停止，待核原结果", "Stop requested; result unresolved"], skipped: ["已跳过", "Skipped"]
};
const reasons: Record<CrmAutomationExecutionSummary["reason"], [string, string]> = {
  scheduled: ["按原排期", "Original schedule"], event_received: ["已接原客户事件", "Original customer event received"],
  conditions_false: ["条件不满足", "Conditions not met"], sequence_gap: ["原事件顺序待核", "Event sequence unresolved"],
  late_event: ["事件已迟到", "Late event"], unsupported_version: ["当前版本不支持", "Unsupported version"],
  permission_revoked: ["当前权限已撤回", "Permission revoked"], core_unavailable: ["当前Core不可用", "Core unavailable"],
  approval_required: ["需要批准", "Approval required"], approval_changed: ["原批准已变化", "Approval changed"],
  preparation_changed: ["原准备依据已变化", "Preparation changed"], original_result_required: ["须核对原结果", "Original result required"],
  original_success: ["已核原成功结果", "Original success confirmed"], original_failure: ["已核原失败结果", "Original failure confirmed"],
  not_submitted: ["已核定未提交", "Confirmed not submitted"], retry_exhausted: ["原尝试上限已到", "Attempt limit reached"],
  cancelled_before_dispatch: ["派发前取消", "Cancelled before dispatch"], cancel_requested: ["停止请求已保留", "Stop request retained"],
  rule_disabled: ["原规则已停用", "Rule disabled"], overlap_skipped: ["重叠排期已跳过", "Overlap skipped"],
  capacity: ["原执行额度已到", "Capacity reached"], loop_limit: ["触发深度已到上限", "Trigger depth reached"],
  retention_expired: ["原保留期限已到", "Retention expired"], dependency_unavailable: ["原依赖不可用", "Dependency unavailable"]
};
type State = CrmAutomationExecutionSummary["state"] | "all";
type Reference = { operationId: string };
const reference = (value: unknown): Reference | null => {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("operationId" in value)) return null;
  const id = CrmIdSchema.safeParse(value.operationId); return id.success ? { operationId: id.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const rejected = (error: unknown) => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 409 && response.data?.code === "revision_conflict";
};

function ExecutionList() {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [draftState, setDraftState] = useState<State>("all"), [state, setState] = useState<State>("all");
  const [archived, setArchived] = useState(false), [draftArchived, setDraftArchived] = useState(false), [before, setBefore] = useState<CrmAutomationExecutionCursor>();
  const query = useQuery({ queryKey: [...queryKey, "automation-executions", state, archived, before], retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
      CrmAutomationExecutionPageSchema.parse(await request("/automation/executions/query", { method: "post", signal, retryAuthentication: false,
        data: CrmAutomationExecutionQuerySchema.parse({ state: state === "all" ? undefined : state, includeArchived: archived, before }) })) });
  const reload = async () => { const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM execution read failed"); return result.data; };
  const ready = query.isSuccess && !query.error && !query.isFetching;
  return <CorePage actions={[
    { id: "template", kind: "navigate", label: text("跟进模板", "Follow-up template"), to: { coreId: CRM_CORE_ID, pageId: "automation" } },
    { id: "reload", kind: "command", intent: "review", label: text("重新读取", "Reload"), disabled: query.isFetching, execute: reload }
  ]}>
    <ListFilterBar>
      <ListFilterItem label={text("执行状态", "Execution state")}><Select value={draftState} disabled={query.isFetching}
        options={[{ value: "all", label: text("全部", "All") }, ...Object.entries(states).map(([value, label]) => ({ value, label: text(...label) }))]}
        onChange={value => setDraftState(value as State)} /></ListFilterItem>
      <ListFilterItem label={text("客户范围", "Customer range")}><Select value={draftArchived ? "history" : "current"} disabled={query.isFetching}
        options={[{ value: "current", label: text("当前客户", "Current customers") }, { value: "history", label: text("包含归档", "Include archived") }]}
        onChange={value => setDraftArchived(value === "history")} /></ListFilterItem>
      <Button type="primary" disabled={query.isFetching} onClick={() => { setState(draftState); setArchived(draftArchived); setBefore(undefined); }}>{text("查询", "Apply")}</Button>
    </ListFilterBar>
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {ready && query.data && <>
        {query.data.worker !== "running" && <Alert type="info" title={text("自动执行尚未运行，排队或核对请求不代表已完成", "Automatic execution is not running; queued work and reconciliation requests remain pending")} />}
        <ListSection title={text("本人自动执行", "My automatic executions")}>
          <Table<CrmAutomationExecutionSummary> rowKey="id" dataSource={query.data.rows} pagination={false} columns={[
            { title: text("客户", "Customer"), render: (_, row) => <DataTableText primary={row.customerName} secondary={row.customerId} /> },
            { title: text("状态", "State"), render: (_, row) => <DataTableText primary={text(...states[row.state])} secondary={text(...reasons[row.reason])} /> },
            { title: text("规则版本", "Rule version"), dataIndex: "ruleVersion" },
            { title: text("已派发次数", "Dispatch count"), dataIndex: "attempt" },
            { title: text("创建时间", "Created at"), render: (_, row) => new Date(row.createdAt).toLocaleString(locale, { hour12: false }) },
            { title: text("操作", "Actions"), render: (_, row) => <Button disabled={!ready} onClick={() => host.navigate(resolveCorePageLocation(host.pages,
              { coreId: CRM_CORE_ID, pageId: "automation-execution", params: { executionId: row.id } }))}>{text("查看执行", "Open execution")}</Button> }
          ]} />
        </ListSection>
        {before && <Button disabled={!ready} onClick={() => setBefore(undefined)}>{text("最新记录", "Latest records")}</Button>}
        {query.data.next && <Button disabled={!ready} onClick={() => setBefore(query.data?.next ?? undefined)}>{text("更早记录", "Older records")}</Button>}
      </>}
    </QueryState>
  </CorePage>;
}

function ExecutionDetail({ id, tenantId, userId }: { id: string; tenantId: string; userId: string }) {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), client = useQueryClient(), { locale } = useLocale();
  const session = useAdminSession();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const journalKey = JSON.stringify(["core-operation", tenantId, userId, CRM_CORE_ID, "automation-execution", id]);
  const readJournal = () => readSettingsReference(storage(), journalKey, reference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), [denied, setDenied] = useState(false);
  const [confirmed, setConfirmed] = useState<CrmAutomationExecutionReceipt>(), active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [journalKey]);
  const enabled = !journal.pending && !journal.blocked && !denied && !confirmed;
  const query = useQuery({ queryKey: [...queryKey, "automation-execution", id], enabled, retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const row = CrmAutomationExecutionSummarySchema.parse(await request(`/automation/executions/${encodeURIComponent(id)}`, { signal, retryAuthentication: false }));
      if (row.id !== id) throw Error("CRM execution ID mismatch"); return row;
    } });
  const ready = enabled && query.isSuccess && !query.error && !query.isFetching;
  const control = session.user?.permissions?.includes("crm:automation:control") === true
    && host.canAccess(CRM_CORE_ID, [{ resource: "automation", action: "control" }]);
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error(text("当前浏览器不支持安全提交", "Safe submission is unavailable"));
    setBusy(true); setFailed(false);
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || !active.current) throw Error("CRM execution control unavailable"); return work();
    }); } catch (error) { if (active.current) setFailed(true); throw error; }
    finally { if (active.current) setBusy(false); }
  };
  const confirm = async (original: Reference, receipt: CrmAutomationExecutionReceipt) => {
    if (receipt.operationId !== original.operationId || receipt.executionId !== id) throw Error("CRM original control receipt mismatch");
    if (!active.current) return;
    clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); setConfirmed(receipt);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const dispatch = (action: "cancel" | "reconcile") => run(async () => {
    const old = readJournal();
    if (!ready || !query.data || old.pending || old.blocked || !active.current || session.user?.permissions?.includes("crm:automation:control") !== true
      || !host.canAccess(CRM_CORE_ID, [{ resource: "automation", action: "control" }]))
      throw Error("CRM execution needs current facts and original reconciliation");
    const command = ControlCrmAutomationExecutionSchema.parse({ operationId: crypto.randomUUID(), actionKey: query.data.actionKey });
    const original = { operationId: command.operationId }; retainSettingsReference(storage(), journalKey, original);
    const stored = readJournal(); setJournal(stored);
    if (stored.blocked || stored.pending?.operationId !== command.operationId) throw Error("CRM original control journal unavailable");
    let result: CrmAutomationExecutionReceipt;
    try { result = CrmAutomationExecutionReceiptSchema.parse(await request(`/automation/executions/${encodeURIComponent(id)}/${action}`, {
      method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      if (active.current && rejected(error)) { clearSettingsReference(storage(), journalKey, original); setJournal(readJournal());
        if ((error as { response?: { status?: number } })?.response?.status === 403) { setDenied(true); client.removeQueries({ queryKey }); } }
      throw error;
    }
    if (result.action !== (action === "cancel" ? "cancel-requested" : "reconcile-requested") || result.actionKey !== command.actionKey)
      throw Error("CRM control result differs from the original request");
    await confirm(original, result); return result;
  });
  const reconcileControl = () => run(async () => {
    const original = readJournal().pending; if (!original) throw Error("CRM original control reference missing");
    const result = CrmAutomationExecutionReceiptLookupSchema.parse(await request(`/automation/execution-operations/${encodeURIComponent(original.operationId)}`, { retryAuthentication: false }));
    if (result.status !== "recorded") throw Error(text("原控制结果仍待核对，请保留原编号", "Keep the original ID while the control result remains unresolved"));
    await confirm(original, result.receipt); return result.receipt;
  });
  const reload = async () => {
    const original = readJournal(); if (original.pending || original.blocked) throw Error("CRM original control operation unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM execution read failed");
    if (active.current) { setConfirmed(undefined); setFailed(false); } return result.data;
  };
  const terminal = query.data && ["success", "failed", "denied", "cancelled", "skipped"].includes(query.data.state);
  const canReconcile = query.data?.recovery === "read_original_result" && ["unknown", "manual", "cancel_requested"].includes(query.data.state);
  return <RecordDetailLayout title={text("自动化执行详情", "Automation execution details")}
    onBack={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: "automation-executions" }))}
    header={<></>}><CorePage actions={[
    { id: "back", kind: "navigate", slot: "navigation", label: text("执行记录", "Execution records"), to: { coreId: CRM_CORE_ID, pageId: "automation-executions" } },
    ...(ready && query.data ? [{ id: "tasks", kind: "navigate" as const, label: text("客户待办", "Customer tasks"),
      to: { coreId: CRM_CORE_ID, pageId: "customer-tasks", params: { customerId: query.data.customerId } }, disabled: busy }] : [])
  ]}>
    <UnsavedChangesGuard dirty={Boolean(journal.pending)} busy={busy} />
    {journal.blocked && <Alert type="error" title={text("原操作存储不可用，控制已暂停", "Original operation storage is unavailable")} />}
    {journal.pending && <Alert type="warning" title={text("原控制结果待核对", "Control result unresolved")} description={<>
      <p>{journal.pending.operationId}</p><ActionButton label={text("核对原控制操作", "Check original control operation")} disabled={busy} onAction={reconcileControl} />
    </>} />}
    {failed && <Alert type="error" title={text("控制尚未确认，请核对权限、状态或原结果", "Check access, state or the original result")} />}
    {denied && <Alert type="error" title={text("当前权限已变化，请重新进入获权入口", "Access changed; reopen an authorized entry")} />}
    {confirmed && <><Alert type="success" title={text("原控制操作已记录", "Original control operation recorded")}
      description={`${confirmed.operationId} · ${text(...states[confirmed.state])}`} />
      <ActionButton label={text("读取当前执行", "Read current execution")} disabled={busy} onAction={reload} /></>}
    {enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {ready && query.data && <>
        <RecordFacts items={[
          { key: "customer", label: text("当前客户", "Current customer"), value: query.data.customerName },
          { key: "state", label: text("原执行状态", "Execution state"), value: text(...states[query.data.state]) },
          { key: "reason", label: text("处理依据", "Reason"), value: text(...reasons[query.data.reason]) },
          { key: "rule", label: text("规则版本", "Rule version"), value: query.data.ruleVersion },
          { key: "attempt", label: text("原派发次数", "Original dispatch count"), value: `${query.data.attempt}/${query.data.maxAttempts}` },
          { key: "created", label: text("创建时间", "Created at"), value: new Date(query.data.createdAt).toLocaleString(locale, { hour12: false }) },
          { key: "id", label: text("原执行编号", "Original execution ID"), value: query.data.id },
          { key: "key", label: text("原动作编号", "Original action key"), value: query.data.actionKey }
        ]} />
        {query.data.recovery !== "none" && <Alert type="warning" title={text("未知结果只能核原动作；停止请求不证明动作已回滚", "Reconcile the original action only; a stop request does not prove rollback")} />}
        <RecordDetailStack>
          {control && <ConfirmAction tone="danger" label={text("请求停止", "Request stop")} disabled={!ready || busy || Boolean(terminal) || query.data.state === "cancel_requested"}
            prompt={text("停止这条原执行？已派发动作保留核对，不自动撤销已提交待办。", "Stop this execution? Keep dispatched results for reconciliation; committed tasks remain.")} onConfirm={() => dispatch("cancel")} />}
          {control && <ConfirmAction label={text("请求核对执行结果", "Request result reconciliation")} disabled={!ready || busy || !canReconcile}
            prompt={text("只核对原动作结果，不创建替代动作或重发？", "Reconcile the original result without creating or resending an action?")} onConfirm={() => dispatch("reconcile")} />}
          <ActionButton label={text("重新读取", "Reload")} disabled={busy} onAction={reload} />
        </RecordDetailStack>
      </>}
    </QueryState>}
  </CorePage></RecordDetailLayout>;
}
function CrmExecutionListPage() { const host = useCorePageHost(); return <ExecutionList key={host.lifetimeKey} />; }
function CrmExecutionDetailPage() {
  const host = useCorePageHost(), { tenant, user } = useAdminSession(), id = AutomationExecutionIdSchema.safeParse(host.params?.executionId);
  if (!id.success || !tenant?.tenantId || !user?.id) return <CorePage><Alert type="error" title="当前执行或身份不可用" /></CorePage>;
  return <ExecutionDetail key={JSON.stringify([host.lifetimeKey, id.data, tenant.tenantId, user.id])} id={id.data} tenantId={tenant.tenantId} userId={user.id} />;
}
export function crmAutomationExecutionPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "automation-executions", path: "/automation/executions", menu: { order: 71 },
    title: { default: "自动执行记录", translations: { "en-US": "Automatic execution records" } }, permissions, component: CrmExecutionListPage },
  { id: "automation-execution", path: "/automation/executions/:executionId", title: { default: "自动执行详情", translations: { "en-US": "Automatic execution" } },
    permissions, component: CrmExecutionDetailPage }];
}
