/** 客户和线索待办共用交互生命周期，各自消费原主关联合同和领域命令，不相互授予访问权。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard,
  useAgentPreparationReturn, useOriginalTaskRoute, useOriginalTaskReadLifetime, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS,
  useCoreForm, useCorePageHost, useCoreRequest, useCoreSession, useLocale, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableStatus, DataTableText, FormSection, ListFilterBar, ListSection, Table } from "@rental-os/platform-admin/ui";
import { useAdminRuntime, useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CRM_RENEWAL_PRESET, CrmIdSchema, CrmCustomerSchema, CreateCrmCustomerTaskSchema, ChangeCrmCustomerTaskSchema,
  CrmRenewalBasisSchema, CrmRenewalTaskRecordSchema, CrmRenewalManualSchema, canPrepareCrmRenewalTakeover,
  CreateCrmManualCustomerTaskSchema, CrmRenewalReferenceSchema, type CrmRenewalCheck,
  CrmCustomerTaskPageSchema, CrmCustomerTaskHistorySchema, CrmCustomerTaskReceiptSchema, CrmCustomerTaskReceiptLookupSchema, CrmCustomerTaskCurrentSchema,
  CrmLeadSchema, CrmLeadTaskPageSchema, CrmLeadTaskHistorySchema, CrmLeadTaskReceiptSchema, CrmLeadTaskReceiptLookupSchema,
  type CrmCustomerTask, type CrmCustomerTaskVersion, type CrmCustomerTaskReceipt,
  type CrmLeadTask, type CrmLeadTaskVersion, type CrmLeadTaskReceipt } from "@rental-os/crm-core/contracts";
import { taskTimeFromZone, taskWallTime, useCrmTaskSchedule } from "./task-schedule-time";
import { RenewalReview } from "./renewal-review";
import "./crm-admin.css";

type Reference = { operationId: string };
type Values = { title: string; dueAt: string; remindAt: string; reason: string };
type Task = CrmCustomerTask | CrmLeadTask;
type Version = CrmCustomerTaskVersion | CrmLeadTaskVersion;
type Receipt = CrmCustomerTaskReceipt | CrmLeadTaskReceipt;
type Takeover = { taskId: string; operationId: string; reviewedHash: string; expectedRevision: number; expectedControlRevision: number };
type Draft = { action: "create"; renewal?: CrmRenewalCheck; takeover?: Takeover } | { action: "reschedule" | "complete" | "cancel"; task: Task };
type State = "all" | Task["state"];
const permissions = [{ resource: "customer", action: "read" }, { resource: "task", action: "read" }];
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
function parseReference(value: unknown): Reference | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("operationId" in value)) return null;
  const result = CrmIdSchema.safeParse(value.operationId);
  return result.success ? { operationId: result.data } : null;
}
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function CrmCustomerTasksPage() {
  const host = useCorePageHost(), session = useAdminSession(), customer = CrmIdSchema.safeParse(host.params?.customerId);
  if (!customer.success || !session.user?.id || !session.tenant?.tenantId) return <CorePage><p>客户待办入口不可用。</p></CorePage>;
  return <DirectTasks key={JSON.stringify([host.lifetimeKey, session.tenant.tenantId, session.user.id, customer.data])}
    objectType="customer" parentId={customer.data} tenantId={session.tenant.tenantId} userId={session.user.id} />;
}
export function CrmLeadTasksPage() {
  const host = useCorePageHost(), session = useAdminSession(), lead = CrmIdSchema.safeParse(host.params?.leadId);
  if (!lead.success || !session.user?.id || !session.tenant?.tenantId) return <CorePage><p>线索待办入口不可用。</p></CorePage>;
  return <DirectTasks key={JSON.stringify([host.lifetimeKey, session.tenant.tenantId, session.user.id, "lead", lead.data])}
    objectType="lead" parentId={lead.data} tenantId={session.tenant.tenantId} userId={session.user.id} />;
}
function DirectTasks({ objectType, parentId, tenantId, userId }: { objectType: "customer" | "lead"; parentId: string; tenantId: string; userId: string }) {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), client = useQueryClient(), { locale } = useLocale();
  const schedule = useCrmTaskSchedule(), [draftZone, setDraftZone] = useState<string>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const at = (value: string) => new Date(value).toLocaleString(locale, { timeZone: schedule.data?.timeZone });
  const isLead = objectType === "lead";
  const cores = useCoreSession();
  const origin = useAgentPreparationReturn();
  const taskRoute = useOriginalTaskRoute("renewals");
  const lifetime = useOriginalTaskReadLifetime(useAdminRuntime());
  const takeoverTaskId = !isLead ? CrmIdSchema.safeParse(taskRoute.takeoverTaskId).data : undefined;
  const handoff = !isLead && origin?.presetId === CRM_RENEWAL_PRESET.presetId ? origin : undefined;
  const original = CrmRenewalReferenceSchema.safeParse(handoff?.reference).data;
  const renewalOperation = useRef<{ operationId: string; check: CrmRenewalCheck } | undefined>(undefined);
  const actionName = (action: Version["action"]) => action === "created" ? text("建立", "Created")
    : action === "rescheduled" ? text("改期", "Rescheduled") : action === "transferred" ? text("交接", "Transferred")
    : action === "reassigned" ? text("转派", "Reassigned") : action === "retained" ? text("保留", "Retained")
    : action === "merged" ? text("客户合并", "Customer merge") : action === "completed" ? text("完成", "Completed") : text("取消", "Cancelled");
  const inScope = (row: Task | Receipt) => isLead ? "leadId" in row && row.leadId === parentId : "customerId" in row && row.customerId === parentId;
  const receiptSchema = isLead ? CrmLeadTaskReceiptSchema : CrmCustomerTaskReceiptSchema;
  const base = `/${isLead ? "leads" : "customers"}/${encodeURIComponent(parentId)}/tasks`, pageKey = [...queryKey, `${objectType}-tasks`, parentId];
  const journalKey = JSON.stringify(["core-operation", tenantId, userId, CRM_CORE_ID, `${objectType}-task`, parentId]);
  const readJournal = () => readSettingsReference(storage(), journalKey, parseReference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failure, setFailure] = useState(false);
  const [draft, setDraft] = useState<Draft>(), [confirmed, setConfirmed] = useState<Receipt>();
  const [state, setState] = useState<State>("all"), [after, setAfter] = useState<{ dueAt: string; id: string }>();
  const [includeArchived, setIncludeArchived] = useState(false), [selected, setSelected] = useState<string>(), [historyBefore, setHistoryBefore] = useState<number>();
  const [form] = Form.useForm<Values>(), active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", sync); return () => window.removeEventListener("storage", sync);
  }, [journalKey]);
  const can = (action: string) => host.canAccess(CRM_CORE_ID, [{ resource: "task", action }]);
  const parent = useQuery({ queryKey: [...pageKey, "parent"], retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = await request(`/${isLead ? "leads" : "customers"}/${encodeURIComponent(parentId)}`, { signal });
      const parent = isLead ? CrmLeadSchema.parse(value) : CrmCustomerSchema.parse(value);
      if (parent.id !== parentId || parent.tenantId !== tenantId || parent.ownerId !== userId) throw Error("CRM task parent unavailable");
      return { name: parent.name, archived: parent.archived, revision: parent.revision,
        active: !parent.archived && (!isLead || "state" in parent && ["new", "following"].includes(parent.state)),
        converted: "state" in parent && parent.state === "converted", conversionId: "conversionId" in parent ? parent.conversionId : null };
    } });
  const query = useQuery({ queryKey: [...pageKey, "list", state, after, includeArchived], enabled: parent.isSuccess,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = await request(`${base}/query`, { method: "post", data: { state, after, includeArchived }, signal });
      const result = isLead ? CrmLeadTaskPageSchema.parse(value) : CrmCustomerTaskPageSchema.parse(value);
      if (result.rows.some(row => !inScope(row) || row.state === "pending" && row.assigneeId !== userId)) throw Error("CRM task scope mismatch");
      return result;
    } });
  const history = useQuery({ queryKey: [...pageKey, "history", selected, historyBefore], enabled: Boolean(selected) && parent.isSuccess,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = await request(`${base}/records/${encodeURIComponent(selected!)}/history`, { method: "post", data: { before: historyBefore }, signal });
      const result = isLead ? CrmLeadTaskHistorySchema.parse(value) : CrmCustomerTaskHistorySchema.parse(value);
      if (result.entries.some(row => (isLead ? !inScope(row.task) : !("customerId" in row.task)) || row.task.id !== selected)) throw Error("CRM task history mismatch");
      return result;
    } });
  const clear = (reference: Reference) => { clearSettingsReference(storage(), journalKey, reference); if (active.current) setJournal(readJournal()); };
  const withLock = async <T,>(work: () => Promise<T>) => {
    setBusy(true); setFailure(false);
    try {
      if (!navigator.locks) throw Error("CRM operation lock unavailable");
      return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
        if (!lock || !active.current) throw Error("CRM task operation busy");
        return work();
      });
    } catch (error) { if (active.current) setFailure(true); throw error; }
    finally { if (active.current) setBusy(false); }
  };
  const confirm = async (receipt: Receipt, reference: Reference) => {
    if (receipt.operationId !== reference.operationId || !inScope(receipt)) throw Error("CRM task receipt mismatch");
    if (!active.current) return receipt;
    clear(reference); setConfirmed(receipt); setDraft(undefined); setAfter(undefined); setSelected(receipt.taskId); setHistoryBefore(undefined);
    await client.invalidateQueries({ queryKey: pageKey });
    return receipt;
  };
  const save = (values: Values) => withLock(async () => {
    const original = readJournal();
    if (original.blocked || original.pending || !draft || !parent.isSuccess || parent.data.archived) throw Error("CRM task cannot be dispatched");
    const takeover = draft.action === "create" ? draft.takeover : undefined;
    if (takeover && (takeover.taskId !== takeoverTaskId || document.hidden)) throw Error("CRM task scope changed");
    const reference = { operationId: takeover?.operationId ?? crypto.randomUUID() };
    const scheduling = draft.action === "create" || draft.action === "reschedule";
    if (scheduling && !parent.data.active) throw Error("CRM parent does not accept new follow-up");
    if (scheduling && !draftZone) throw Error("CRM task schedule is unavailable");
    const scheduleTime = (value: string, prior?: string) => taskTimeFromZone(value, draftZone!, prior);
    const previous = draft.action === "reschedule" ? draft.task : undefined;
    const dueAt = scheduling ? scheduleTime(values.dueAt, previous?.dueAt) : undefined;
    const remindAt = scheduling && values.remindAt ? scheduleTime(values.remindAt, previous?.remindAt) : undefined;
    if (remindAt && dueAt && remindAt > dueAt) throw Error("CRM task reminder is after deadline");
    const reminder = remindAt === undefined ? {} : { remindAt };
    if (draft.action === "create" && draft.renewal?.configuration && !handoff) throw Error("Renewal skill changed");
    const createSchema = isLead ? CreateCrmCustomerTaskSchema : CreateCrmManualCustomerTaskSchema;
    const command = draft.action === "create" ? createSchema.parse({ operationId: reference.operationId, title: values.title, dueAt, ...reminder,
      ...(draft.renewal && !takeover ? { renewal: draft.renewal } : {}) })
      : ChangeCrmCustomerTaskSchema.parse({ operationId: reference.operationId, expectedRevision: draft.task.revision,
        action: draft.action, reason: values.reason, ...(scheduling ? { title: values.title, dueAt, ...reminder } : {}) });
    const path = takeover ? "/agent/renewals/" + encodeURIComponent(takeover.taskId) + "/manual"
      : draft.action === "create" ? base : `${base}/records/${encodeURIComponent(draft.task.id)}/${draft.action === "reschedule" ? "change" : "resolve"}`;
    const data = takeover ? CrmRenewalManualSchema.parse({ command, customerId: parentId, reviewedHash: takeover.reviewedHash,
      expectedRevision: takeover.expectedRevision, expectedControlRevision: takeover.expectedControlRevision }) : command;
    const expectedAction = draft.action === "create" ? "created" : draft.action === "reschedule" ? "rescheduled" : draft.action === "complete" ? "completed" : "cancelled";
    retainSettingsReference(storage(), journalKey, reference);
    const saved = readJournal(); setJournal(saved); setConfirmed(undefined);
    if (saved.blocked || saved.pending?.operationId !== reference.operationId) throw Error("CRM task journal unavailable");
    renewalOperation.current = draft.action === "create" && draft.renewal?.configuration
      ? { operationId: reference.operationId, check: draft.renewal } : undefined;
    let result: Receipt;
    try {
      result = receiptSchema.parse(await request(path, { method: "post", data, retryAuthentication: false }));
      if (result.action !== expectedAction || draft.action !== "create" && result.taskId !== draft.task.id) throw Error("CRM task result mismatch");
    } catch (error) { if (rejected(error) && active.current) clear(reference); throw error; }
    return confirm(result, reference);
  });
  const disabled = busy || journal.blocked || Boolean(journal.pending) || !parent.data || parent.isError || parent.isFetching || query.isError || parent.data.archived;
  const renewal = draft?.action === "create" && draft.renewal;
  const renewalChanged = Boolean(renewal && (parent.data?.revision !== renewal.expectedRevision || !cores.canAccess("rental", [])
    || draft?.action === "create" && draft.takeover && draft.takeover.taskId !== takeoverTaskId
    || !host.canAccess(CRM_CORE_ID, [{ resource: "customer-field-name", action: "read" }]) || renewal.configuration && !handoff));
  const draftPermission = draft?.action === "create" ? "create" : draft?.action === "reschedule" ? "update" : "process";
  const editor = useCoreForm({ form, onSave: save, permissions: [{ resource: "task", action: draftPermission }], disabled: disabled || renewalChanged });
  useEffect(() => { if (confirmed && !draft && !editor.busy) { form.resetFields(); editor.markClean(); } }, [confirmed, draft, editor.busy, form]);
  const begin = (value: Draft, title = "") => {
    const zone = schedule.data?.timeZone;
    if ((value.action === "create" || value.action === "reschedule") && (!zone || schedule.isError)) return;
    setDraftZone(zone);
    setConfirmed(undefined); setFailure(false); form.resetFields(); setDraft(value);
    form.setFieldsValue(value.action === "create" ? { title, dueAt: "", remindAt: "", reason: "" }
      : { title: value.task.title, dueAt: zone ? taskWallTime(value.task.dueAt, zone) : "",
        remindAt: zone && value.task.remindAt ? taskWallTime(value.task.remindAt, zone) : "", reason: "" });
    editor.markClean();
  };
  // 导航只给出原任务号。先从服务端核对当前接管修订和获权订单，保存时再在同一事务核验。
  const startTakeover = () => withLock(async () => {
    if (!takeoverTaskId || disabled || !lifetime.current() || !active.current) throw Error("CRM task unavailable");
    const started = performance.now();
    const path = "/agent/renewals/" + encodeURIComponent(takeoverTaskId);
    const task = CrmRenewalTaskRecordSchema.parse(await request(path));
    const until = started + Math.min(ORIGINAL_TASK_DETAIL_READ_WINDOW_MS,
      Math.min(Date.parse(task.visibleUntil), Date.parse(task.expiresAt)) - Date.parse(task.checkedAt));
    if (task.taskId !== takeoverTaskId || !canPrepareCrmRenewalTakeover(task) || !lifetime.current()
      || !active.current || performance.now() >= until) throw Error("CRM takeover unavailable");
    const basis = CrmRenewalBasisSchema.parse(await request(path + "/basis"));
    if (basis.taskId !== task.taskId || basis.orders.customerId !== parentId || basis.orders.revision !== parent.data?.revision
      || !active.current || !lifetime.current() || performance.now() >= until
      || performance.now() - started >= Date.parse(basis.visibleUntil) - Date.parse(basis.limits.checkedAt)) throw Error("CRM task sources changed");
    begin({ action: "create", renewal: { expectedRevision: basis.orders.revision, selection: basis.selection },
      takeover: { taskId: task.taskId, operationId: basis.operationId, reviewedHash: basis.limits.reviewedHash,
        expectedRevision: task.collaborationRevision, expectedControlRevision: task.control.revision } }, text("续租回访", "Renewal follow-up"));
  });
  const reload = async () => { setJournal(readJournal()); await schedule.refetch(); await parent.refetch(); await query.refetch(); if (selected) await history.refetch(); };
  const readReceipt = async (reference: Reference, signal?: AbortSignal, fromAssistant = false) => {
    const value = await request(`${base}/operations/${encodeURIComponent(reference.operationId)}`, { signal, retryAuthentication: false });
    const result = isLead ? CrmLeadTaskReceiptLookupSchema.parse(value) : CrmCustomerTaskReceiptLookupSchema.parse(value);
    if (result.status !== "recorded" || result.receipt.operationId !== reference.operationId)
      throw Error("CRM original task result unavailable");
    if (!inScope(result.receipt)) {
      // 合并后的主档保留创建时的客户编号。只在 CRM 同时核实归属和原键时打开新主档中的待办。
      if (!fromAssistant || isLead || !("customerId" in result.receipt) || result.receipt.action !== "created")
        throw Error("CRM original task scope changed");
      const path = base + "/operations/" + encodeURIComponent(reference.operationId) + "/current";
      const { receipt, current } = CrmCustomerTaskCurrentSchema.parse(await request(path, { signal }));
      if (receipt.operationId !== reference.operationId || receipt.customerId !== result.receipt.customerId
        || receipt.taskId !== result.receipt.taskId || receipt.revision !== result.receipt.revision
        || current.id !== receipt.taskId || current.customerId !== parentId) throw Error("CRM current task unavailable");
    }
    return result.receipt;
  };
  const reconcile = () => withLock(async () => {
    const reference = readJournal().pending;
    if (!reference) throw Error("CRM original task reference unavailable");
    return confirm(await readReceipt(reference), reference);
  });
  // 从助手回看已确认的办理，只定位原历史，不清除本页可能另有的待核操作。
  const originalOperation = original?.customerId === parentId ? original.operationId
    : !isLead ? CrmIdSchema.safeParse(taskRoute.operationId).data : undefined;
  const originalReceipt = useQuery({ queryKey: [...pageKey, "renewal-receipt", originalOperation],
    enabled: !!originalOperation && parent.isSuccess, retry: false, gcTime: 0, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const receipt = await readReceipt({ operationId: CrmIdSchema.parse(originalOperation) }, signal, taskRoute.operationId === originalOperation);
      if (receipt.action !== "created") throw Error("CRM task creation unavailable");
      return receipt;
    } });
  useEffect(() => {
    if (originalOperation && originalReceipt.isSuccess && originalReceipt.data.operationId === originalOperation) {
      setSelected(originalReceipt.data.taskId); setHistoryBefore(undefined);
    }
  }, [originalOperation, originalReceipt.isSuccess, originalReceipt.data]);
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: isLead ? text("线索资料", "Lead") : text("客户资料", "Customer"),
      to: { coreId: CRM_CORE_ID, pageId: isLead ? "lead-detail" : "customer-detail", params: isLead ? { leadId: parentId } : { customerId: parentId } } },
    { id: "reminders", kind: "navigate", label: text("待办提醒", "Reminders"),
      to: { coreId: CRM_CORE_ID, pageId: isLead ? "lead-task-reminders" : "task-reminders" } },
    { id: "reload", kind: "command", intent: "review", label: text("重新读取", "Reload"), disabled: busy || editor.busy || Boolean(draft), execute: reload }
  ];
  if (journal.pending) actions.push({ id: "reconcile", kind: "command", intent: "review", emphasis: "primary", label: text("核对原操作", "Read original operation"), disabled: busy, execute: reconcile });
  else if (draft) {
    actions.push({ id: "save", kind: "save", emphasis: "primary", label: draft.action === "create" ? text("保存待办", "Save task")
      : draft.action === "reschedule" ? text("保存改期", "Save changes") : draft.action === "complete" ? text("记录已完成", "Record completion") : text("确认取消", "Confirm cancellation"),
      form, onSave: editor.submit, disabled: disabled || renewalChanged || editor.busy });
    actions.push({ id: "cancel", kind: "command", intent: "review", label: text("取消编辑", "Cancel editing"), disabled: busy || editor.busy,
      confirmation: editor.dirty ? text("放弃未保存的修改？", "Discard unsaved changes?") : undefined,
      execute: async () => { setDraft(undefined); form.resetFields(); editor.markClean(); } });
  } else if (takeoverTaskId) {
    if (!confirmed && can("create") && can("process")) actions.push({ id: "takeover", kind: "command", intent: "review", emphasis: "primary",
      label: text("填写接管待办", "Prepare follow-up"), disabled: disabled || !schedule.isSuccess || !parent.data?.active,
      execute: startTakeover });
  } else if (can("create") && can("process")) actions.push({ id: "create", kind: "command", intent: "review", emphasis: "primary", label: text("新建待办", "New task"),
    disabled: disabled || !schedule.isSuccess || !parent.data?.active,
    execute: async () => begin({ action: "create" }) });
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(journal.pending)} busy={busy || editor.busy} />
    <CorePage<Values> summary={!parent.error && !parent.isFetching ? parent.data?.name : undefined} actions={actions}>
      {takeoverTaskId && !confirmed && <Alert type="info" title={text("已从销售助手进入人工办理", "Manual follow-up from the sales assistant")}
        description={text("本人保存后，返回原任务核对同一份 CRM 收据。", "After saving, return to the original task to check the CRM receipt.")} />}
      {handoff && original?.customerId === parentId && !draft && <ListFilterBar>
        <Button disabled={busy || Boolean(journal.pending)} onClick={() => {
          const submitted = renewalOperation.current;
          if (submitted && confirmed?.action === "created" && confirmed.operationId === submitted.operationId) {
            const { expectedRevision, selection } = submitted.check;
            handoff.back(confirmed.operationId, { customerId: parentId, expectedRevision, selection });
          } else handoff.back();
        }}>{text("返回销售助手", "Return to sales assistant")}</Button>
        {parent.isSuccess && parent.data.revision !== original.expectedRevision && <span role="status">
          {text("客户版本已变化，请重新选择订单。", "The customer changed. Select orders again.")}</span>}
      </ListFilterBar>}
      {originalOperation && parent.isSuccess && <QueryState loading={originalReceipt.isPending} error={originalReceipt.error} onRetry={() => originalReceipt.refetch()}>
        {originalReceipt.isSuccess && <span>{text("销售助手关联的原待办", "Original follow-up")} · {originalReceipt.data.taskId}</span>}
      </QueryState>}
      {renewal && <Alert type={renewalChanged ? "warning" : "info"} title={renewalChanged
        ? text("续租依据已变化，请取消编辑并重新核对。", "Renewal access changed. Cancel editing and check the records again.")
        : text("本人手动创建待办，保存时将复核所选订单。", "You are creating a manual task. Orders will be verified on save.")}
        description={text("客户版本", "Customer revision") + " " + renewal.expectedRevision + " · " + text("所选订单", "Selected orders") + " " + renewal.selection.orders.length} />}
      {renewal && draftZone && !renewalChanged && !disabled && !editor.busy &&
        <RenewalReview customerId={parentId} revision={renewal.expectedRevision} timeZone={draftZone} fixedSelection={renewal.selection}
          read={(data, signal) => request(`/customers/${encodeURIComponent(parentId)}/renewal-review`, {
            method: "post", data: { ...data, configuration: renewal.configuration }, signal })} />}
      {schedule.isError && <Alert type="warning" title={text("排期时区暂不可用", "Scheduling time zone is unavailable")} />}
      {journal.blocked && <Alert type="error" title={text("无法保存原操作编号，已暂停提交", "Operation reference storage is unavailable; submission is paused")} />}
      {journal.pending && <Alert type="warning" title={text("待办结果待核对", "Task result needs confirmation")} description={journal.pending.operationId} />}
      {(failure || Boolean(editor.error)) && <Alert type="warning" title={text("操作未确认，请检查输入、权限或核对原操作", "Check input, access or the original operation")} />}
      {confirmed && <Alert type="success" title={`${actionName(confirmed.action)}${text("已确认", " confirmed")}`}
        description={text("待办编号", "Task") + " · " + confirmed.taskId + " · " + text("原操作", "Operation") + " · " + confirmed.operationId} />}
      <QueryState loading={parent.isPending} error={parent.error} onRetry={reload}>
        {parent.data?.archived && <Alert type="info" title={text("对象已归档，待办只读", "Archived record tasks are read-only")} />}
        {isLead && parent.data?.converted && <Alert type="info" title={text("线索已转化，仅可处置明确保留的原待办；新的跟进在目标对象安排", "The lead is converted. Resolve retained tasks here and plan new follow-up on the target.")} />}
        {parent.data?.archived && <Button disabled={busy || Boolean(draft) || includeArchived} onClick={() => { setIncludeArchived(true); setAfter(undefined); }}>
          {text("读取归档待办", "Read archived tasks")}</Button>}
        <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch()}>
          {!isLead && !takeoverTaskId && !draft && !disabled && parent.data?.active && schedule.isSuccess && !schedule.isFetching
            && cores.canAccess("rental", []) && host.canAccess(CRM_CORE_ID, [{ resource: "customer-field-name", action: "read" }]) &&
            <RenewalReview key={JSON.stringify([parent.data.revision, schedule.data.timeZone, cores.data?.cores.find(item => item.core.id === "rental")])}
              customerId={parentId} revision={parent.data.revision} timeZone={schedule.data.timeZone}
              resume={original?.customerId === parentId && original.expectedRevision === parent.data.revision ? original.selection : undefined}
              read={(data, signal) => request(`/customers/${encodeURIComponent(parentId)}/renewal-review`, {
                method: "post", data: { ...data, configuration: handoff?.configuration }, signal })}
              onManualFollowup={can("create") && can("process") ? selection => begin({ action: "create", renewal: {
                expectedRevision: parent.data.revision, selection, configuration: handoff?.configuration,
              } }, text("续租回访", "Renewal follow-up")) : undefined} />}
          <ListSection title={isLead ? text("线索待办", "Lead tasks") : text("客户待办", "Customer tasks")}>
            <ListFilterBar><Select<State> aria-label={text("待办状态", "Task status")} value={state} disabled={busy || Boolean(draft)}
              options={[{ value: "all", label: text("全部待办", "All tasks") }, { value: "pending", label: text("待处理", "Pending") },
                { value: "completed", label: text("已完成", "Completed") }, { value: "cancelled", label: text("已取消", "Cancelled") },
                ...(isLead ? [{ value: "transferred" as const, label: text("已转交目标", "Transferred to target") }] : [])]}
              onChange={value => { setState(value); setAfter(undefined); }} /></ListFilterBar>
            <Table<Task> rowKey="id" size="small" scroll={{ x: "max-content" }} dataSource={query.data?.rows ?? []} pagination={false}
            columns={[
              { title: text("下一步行动", "Next action"), render: (_, row) => <DataTableText primary={row.title} secondary={row.resolution?.note} /> },
              { title: text("截止时间", "Due"), render: (_, row) => at(row.dueAt) },
              { title: text("状态", "Status"), render: (_, row) => {
                const overdue = row.state === "pending" && Boolean(query.data?.asOf && row.dueAt < query.data.asOf);
                return <DataTableStatus variant="soft" tone={row.state === "completed" ? "success" : overdue ? "warning" : row.state === "pending" ? "info" : "neutral"}>
                  {row.state === "completed" ? text("已完成", "Completed") : row.state === "cancelled" ? text("已取消", "Cancelled")
                    : row.state === "transferred" ? text("已转交目标", "Transferred") : overdue ? text("已逾期", "Overdue") : text("待处理", "Pending")}
                </DataTableStatus>;
              } },
              { title: text("操作", "Actions"), render: (_, row) => <span className="crm-uxd-row-actions">
                <Button type="link" size="small" style={{ paddingInline: 0 }} disabled={busy || Boolean(draft)} onClick={() => { setSelected(row.id); setHistoryBefore(undefined); }}>{text("历史", "History")}</Button>
                {row.state === "pending" && !parent.data?.archived && (!parent.data?.converted || "conversion" in row
                  && row.conversion?.action === "retained" && row.conversion.id === parent.data.conversionId) && <>
                  {can("update") && parent.data?.active && <Button type="link" size="small" style={{ paddingInline: 0 }} disabled={disabled || !schedule.isSuccess || Boolean(draft) || query.isFetching} onClick={() => begin({ action: "reschedule", task: row })}>{text("修改与改期", "Edit")}</Button>}
                  {can("process") && <>
                    <Button type="link" size="small" style={{ paddingInline: 0 }} disabled={disabled || Boolean(draft) || query.isFetching} onClick={() => begin({ action: "complete", task: row })}>{text("记录完成", "Complete")}</Button>
                    <Button type="link" danger size="small" style={{ paddingInline: 0 }} disabled={disabled || Boolean(draft) || query.isFetching} onClick={() => begin({ action: "cancel", task: row })}>{text("取消待办", "Cancel task")}</Button>
                  </>}
                </>}
              </span> }
            ]} /></ListSection>
          {(after || query.data?.next) && <div className="crm-uxd-pager">
            {after && <Button disabled={busy || Boolean(draft)} onClick={() => setAfter(undefined)}>{text("第一页", "First page")}</Button>}
            {query.data?.next && <Button disabled={busy || Boolean(draft)} onClick={() => setAfter(query.data?.next)}>{text("下一页", "Next page")}</Button>}
          </div>}
        </QueryState>
      </QueryState>
      {draft && <div className="crm-uxd-card" style={{ marginTop: 16 }}><FormSection title={draft.action === "create" ? text("安排下一步行动", "Plan the next action")
        : draft.action === "reschedule" ? text("修改待办", "Edit task") : draft.action === "complete" ? text("记录实际完成", "Record completion") : text("取消待办", "Cancel task")}>
        {(draft.action === "create" || draft.action === "reschedule") && <>
          <Form.Item name="title" label={text("下一步行动", "Next action")} rules={[{ required: true, whitespace: true, max: 160 }]}>
            <Input maxLength={160} disabled={disabled || editor.busy} /></Form.Item>
          <Form.Item name="dueAt" label={`${text("截止时间", "Due at")} (${draftZone})`} rules={[{ required: true },
            { validator: async (_, value: string) => { try { taskTimeFromZone(value, draftZone!); }
              catch { throw Error(text("请输入有效截止时间", "Enter a valid deadline")); } } }]}>
            <Input type="datetime-local" step="0.001" disabled={disabled || editor.busy} /></Form.Item>
          <Form.Item name="remindAt" label={text("提醒时间（选填，默认在截止时提醒）", "Remind at (optional, defaults to the deadline)")}
            dependencies={["dueAt"]} rules={[{ validator: async (_, value: string | undefined) => {
              if (!value) return;
              const previous = draft.action === "reschedule" ? draft.task : undefined;
              try { if (taskTimeFromZone(value, draftZone!, previous?.remindAt) >
                taskTimeFromZone(form.getFieldValue("dueAt"), draftZone!, previous?.dueAt)) throw Error(); }
              catch { throw Error(text("提醒时间须有效且不晚于截止时间", "Enter a valid time at or before the deadline")); }
            } }]}>
            <Input type="datetime-local" step="0.001" disabled={disabled || editor.busy} /></Form.Item>
        </>}
        {draft.action !== "create" && <Form.Item name="reason" label={draft.action === "complete" ? text("实际完成情况", "Completion note")
          : draft.action === "cancel" ? text("取消原因", "Cancellation reason") : text("修改原因", "Change reason")} rules={[{ required: true, whitespace: true, max: 240 }]}>
          <Input maxLength={240} disabled={disabled || editor.busy} /></Form.Item>}
      </FormSection></div>}
      {selected && <QueryState loading={history.isPending} error={history.error} onRetry={() => history.refetch()}>
        <ListSection title={text("待办历史", "Task history")}><Table<Version> rowKey={row => String(row.task.revision)} dataSource={history.data?.entries ?? []} pagination={false}
          columns={[
            { title: text("修订", "Revision"), render: (_, row) => row.task.revision },
            { title: text("变动", "Change"), render: (_, row) => actionName(row.action) },
            { title: text("行动", "Action"), render: (_, row) => row.task.title },
            { title: text("当时截止时间", "Deadline"), render: (_, row) => at(row.task.dueAt) },
            { title: text("原因", "Reason"), dataIndex: "reason" },
            { title: text("登记时间", "Recorded"), render: (_, row) => at(row.at) },
            { title: text("记录人", "Recorded by"), dataIndex: "actorId" }
          ]} /></ListSection>
        {historyBefore && <Button disabled={busy || Boolean(draft)} onClick={() => setHistoryBefore(undefined)}>{text("最新版本", "Latest versions")}</Button>}
        {history.data?.next && <Button disabled={busy || Boolean(draft)} onClick={() => setHistoryBefore(history.data?.next)}>{text("更早版本", "Earlier versions")}</Button>}
      </QueryState>}
    </CorePage>
  </Form>;
}
export function crmCustomerTaskPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "customer-tasks", path: "/customers/:customerId/tasks", title: { default: "客户待办", translations: { "en-US": "Customer tasks" } },
    permissions, component: CrmCustomerTasksPage }];
}
export function crmLeadTaskPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "lead-tasks", path: "/leads/:leadId/tasks", title: { default: "线索待办", translations: { "en-US": "Lead tasks" } },
    permissions: [{ resource: "lead", action: "read" }, { resource: "task", action: "read" }], component: CrmLeadTasksPage }];
}
