/** 线索建档、状态与公海贡献。未知结果先核原编号；成员/主关联变更后不释放旧详情。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CoreList, CorePage, UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { ActionButton, Alert, Button, ConfirmAction, DataTableStatus, DataTableText, Form, FormSection, Input, ListSection,
  QueryState, RecordDetailLayout, RecordFacts, SaveButton, Select, Table, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CrmIdSchema, AssignCrmLeadSchema, ClaimCrmLeadSchema, CreateCrmLeadSchema,
  CrmCustomerAccessCandidatesSchema, CrmLeadHistorySchema, CrmLeadOptionsSchema, CrmLeadPageSchema,
  CrmLeadPoolPageSchema, CrmLeadSchema, CrmLeadContactPointPageSchema, FollowCrmLeadSchema, InvalidateCrmLeadSchema, RestoreCrmLeadSchema,
  ReturnCrmLeadToPoolSchema, UpdateCrmLeadSchema, AppendCrmLeadCorrectionSchema, HandoffCrmLeadHistorySchema, ArchiveCrmLeadSchema, UnarchiveCrmLeadSchema, CRM_MAX_PENDING_LEAD_TASKS, CrmLeadTaskPageSchema, CrmLeadTaskDispositionPlanSchema,
  type CrmLead, type CrmLeadPoolEntry, type CrmLeadVersion, type CrmLeadTask, type CrmLeadTaskDisposition } from "@rental-os/crm-core/contracts";
import { taskTimeFromZone, taskWallTime } from "./task-schedule-time";
import { LeadOperationNotice, useLeadOperation } from "./lead-operation";
import { CrmExportPreparation, crmExportPermissions, useCrmExportAccess } from "./exports";
import type { z } from "zod";

const permissions = (...actions: string[]) => actions.map(action => ({ resource: "lead", action }));
const page = (pageId: string, leadId?: string) => ({ coreId: CRM_CORE_ID, pageId, ...(leadId ? { params: { leadId } } : {}) });
const states = { new: ["新建", "New"], following: ["跟进中", "Following"], invalid: ["无效", "Invalid"], converted: ["已转化", "Converted"] } as const;
const stateTones: Record<CrmLead["state"], DataTableStatusTone> = {
  new: "info",
  following: "warning",
  converted: "success",
  invalid: "neutral",
};
const actions = { created: ["建档", "Created"], updated: ["修改资料", "Updated"], following: ["开始跟进", "Following"],
  invalidated: ["标记无效", "Invalidated"], restored: ["恢复", "Restored"], assigned: ["分配", "Assigned"], returned: ["退回公海", "Returned"], claimed: ["领取", "Claimed"], converted: ["转化", "Converted"],
  "correction-noted": ["追加纠错说明", "Correction noted"], "history-handed-over": ["交接历史管理", "History management handed over"],
  archived: ["归档", "Archived"], unarchived: ["取消归档", "Restored from archive"] } as const;
type Options = z.infer<typeof CrmLeadOptionsSchema>;
const textFor = (locale: string) => (zh: string, en: string) => locale === "en-US" ? en : zh;
function useText() { const { locale } = useLocale(); return textFor(locale); }
function useNavigate() {
  const host = useCorePageHost(); return (pageId: string, leadId?: string) => {
    const target = host.pages.get(corePageKey(CRM_CORE_ID, pageId));
    if (!target || !host.canAccess(CRM_CORE_ID, target.definition.permissions)) throw Error("CRM lead page unavailable");
    host.navigate(resolveCorePageLocation(host.pages, page(pageId, leadId)));
  };
}
function useOptions() {
  const { request, queryKey } = useCoreRequest();
  return useQuery({ queryKey: [...queryKey, "lead-options"], retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmLeadOptionsSchema.parse(await request("/lead-options", { signal })) });
}
function scoped(Component: ComponentType) {
  return function ScopedLeadPage() { const host = useCorePageHost(), { tenant, user } = useAdminSession();
    if (!tenant?.tenantId || !user?.id) return <CorePage><Alert type="error" title="当前身份不可用" /></CorePage>;
    return <Component key={JSON.stringify([host.lifetimeKey, tenant.tenantId, user.id, host.params?.leadId])} />;
  };
}
function LeadList() {
  const { request, queryKey } = useCoreRequest(), text = useText(), navigate = useNavigate(), options = useOptions(), session = useAdminSession();
  const canExport = useCrmExportAccess(), [exporting, setExporting] = useState(false);
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(30), [search, setSearch] = useState("");
  const [state, setState] = useState<CrmLead["state"]>(), [sourceId, setSource] = useState<string>(), [scope, setScope] = useState<"own" | "tenant">("own");
  const [includeArchived, setIncludeArchived] = useState(false);
  const key = [...queryKey, "leads", scope, state, sourceId, search, offset, limit, includeArchived];
  const query = useQuery({ queryKey: key, retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    CrmLeadPageSchema.parse(await request("/leads/query", { method: "post", data: { scope, state, sourceId, search, offset, limit, ...(includeArchived ? { includeArchived: true } : {}) }, signal })) });
  return <CorePage summary={text("线索保留原始来源；资格确认后再转为客户。", "Leads retain their original source until qualification.")} actions={[
    { id: "create", kind: "navigate", label: text("新建线索", "Create lead"), emphasis: "primary", permissions: permissions("create"), to: page("lead-create") },
    { id: "pool", kind: "navigate", label: text("线索公海", "Lead pool"), permissions: permissions("pool-read"), to: page("lead-pool") },
    { id: "imports", kind: "navigate", label: text("导入批次", "Import batches"), permissions: [{ resource: "data", action: "import" }], to: page("imports") },
    ...(canExport ? [{ id: "export", kind: "open" as const, label: text("导出当前筛选", "Export applied filter"), permissions: crmExportPermissions,
      disabled: query.isFetching || Boolean(query.error), open: () => setExporting(true) }] : [])
  ]}>
    {exporting && canExport && query.data && !query.error && !query.isFetching && <CrmExportPreparation recordType="lead"
      filters={{ scope, state, sourceId, search: search.trim() || undefined, includeArchived }} close={() => setExporting(false)} />}
    <CoreList<CrmLead> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<>
        <Input allowClear value={search} maxLength={160} aria-label={text("搜索线索", "Search leads")} placeholder={text("称呼或企业名称", "Name or company")}
          onChange={event => { setSearch(event.target.value); setOffset(0); }} />
        <Select<CrmLead["state"]> allowClear value={state} placeholder={text("全部状态", "All states")} aria-label={text("线索状态", "Lead state")}
          options={(Object.keys(states) as CrmLead["state"][]).map(value => ({ value, label: text(states[value][0], states[value][1]) }))}
          onChange={value => { setState(value); setOffset(0); }} />
        <Select allowClear value={sourceId} options={options.data?.sources.map(row => ({ value: row.id, label: row.name })) ?? []}
          aria-label={text("线索来源", "Lead source")} placeholder={text("全部来源", "All sources")} onChange={value => { setSource(value); setOffset(0); }} />
        <Select<"current" | "history"> value={includeArchived ? "history" : "current"} aria-label={text("归档范围", "Archive scope")}
          options={[{ value: "current", label: text("未归档线索", "Active leads") }, { value: "history", label: text("包含归档线索", "Include archived leads") }]}
          onChange={value => { setIncludeArchived(value === "history"); setOffset(0); }} />
        {options.data?.readTenant && !options.error && <Select<"own" | "tenant"> value={scope} aria-label={text("读取范围", "Read scope")}
          options={[{ value: "own", label: text("本人负责或管理历史", "My leads and managed history") }, { value: "tenant", label: text("本租户获权线索", "Authorized tenant leads") }]}
          onChange={value => { setScope(value); setOffset(0); }} />}
      </>}
      columns={[
        { title: text("线索", "Lead"), render: (_, row) => <DataTableText primary={row.name} secondary={row.demand} /> },
        {
          title: text("状态", "State"),
          render: (_, row) => <DataTableText
            primary={<DataTableStatus variant="soft" tone={stateTones[row.state]}>{text(states[row.state][0], states[row.state][1])}</DataTableStatus>}
            secondary={row.archived ? text("已归档", "Archived") : undefined}
          />
        },
        { title: text("负责人", "Owner"), render: (_, row) => row.ownerId === session.user?.id ? text("本人", "Me") : row.ownerId ?? text("未分配", "Unassigned") },
        { title: text("下次联系", "Next contact"), render: (_, row) => row.nextContactAt && options.data ? taskWallTime(row.nextContactAt, options.data.timeZone).replace("T", " ") : text("未安排", "Not scheduled") },
        { title: text("操作", "Actions"), render: (_, row) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => navigate("lead-detail", row.id)}>{text("查看详情", "View")}</Button> }
      ]} />
  </CorePage>;
}
function LeadPool() {
  const { request, queryKey } = useCoreRequest(), text = useText(), navigate = useNavigate(), options = useOptions();
  const operation = useLeadOperation("claim"), [offset, setOffset] = useState(0), [limit, setLimit] = useState(30), [search, setSearch] = useState("");
  const [sourceId, setSource] = useState<string>();
  const key = [...queryKey, "lead-pool", sourceId, search, offset, limit];
  const query = useQuery({ queryKey: key, enabled: !operation.journal.pending && !operation.journal.blocked && !operation.confirmed && !operation.accessDenied,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
      CrmLeadPoolPageSchema.parse(await request("/leads/pool/query", { method: "post", data: { search, sourceId, offset, limit }, signal })) });
  return <CorePage summary={text("仅未分配、未归档的新建线索可领取。", "Only unassigned, active new leads can be claimed.")}
    actions={[{ id: "list", kind: "navigate", label: text("线索列表", "Leads"), to: page("leads") }]}>
    <UnsavedChangesGuard dirty={Boolean(operation.journal.pending)} busy={operation.busy} /><LeadOperationNotice operation={operation} />
    {operation.confirmed && <Button onClick={() => navigate("lead-detail", operation.confirmed!.leadId)}>{text("查看已领取线索", "View claimed lead")}</Button>}
    {!operation.journal.pending && !operation.journal.blocked && !operation.confirmed && !operation.accessDenied && <CoreList<CrmLeadPoolEntry> query={query} queryKey={key} rowKey="id"
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} controls={<>
        <Input value={search} maxLength={160} allowClear aria-label={text("搜索公海线索", "Search pool leads")} placeholder={text("称呼或企业名称", "Name or company")}
          onChange={event => { setSearch(event.target.value); setOffset(0); }} />
        <Select allowClear value={sourceId} options={options.data?.sources.map(row => ({ value: row.id, label: row.name })) ?? []}
          aria-label={text("来源", "Source")} placeholder={text("全部来源", "All sources")} onChange={value => { setSource(value); setOffset(0); }} />
      </>} columns={[
        { title: text("线索摘要", "Lead summary"), render: (_, row) => <DataTableText primary={row.name} secondary={row.summary} /> },
        { title: text("来源", "Source"), render: (_, row) => options.data?.sources.find(source => source.id === row.sourceId)?.name ?? row.sourceId },
        { title: text("操作", "Actions"), render: (_, row) => <ConfirmAction label={text("领取", "Claim")}
          prompt={text("领取并由你负责后续资格确认？", "Claim this lead and take responsibility for qualification?")}
          disabled={operation.locked || !options.data?.claim || Boolean(options.error)} onConfirm={() => operation.dispatch(`/leads/${encodeURIComponent(row.id)}/claim`, "claimed",
            operationId => ClaimCrmLeadSchema.parse({ operationId, expectedRevision: row.revision }), row.id)} /> }
      ]} />}
  </CorePage>;
}
type Fields = { name: string; kind: CrmLead["kind"]; sourceId: string; demand: string; nextContact: string };
function LeadEditor() {
  const host = useCorePageHost(), id = host.params?.leadId, create = !id, { user } = useAdminSession();
  const { request, queryKey } = useCoreRequest(), text = useText(), navigate = useNavigate(), options = useOptions();
  const operation = useLeadOperation(create ? "create" : "record", id), [form] = Form.useForm<Fields>(), hydrated = useRef<number | undefined>(undefined);
  const query = useQuery({ queryKey: [...queryKey, "lead", id], enabled: Boolean(id) && !operation.journal.pending && !operation.journal.blocked && !operation.confirmed,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const lead = CrmLeadSchema.parse(await request(`/leads/${encodeURIComponent(id!)}`, { signal })); if (lead.id !== id) throw Error("CRM lead mismatch"); return lead;
    } });
  const disabled = !host.canAccess(CRM_CORE_ID, permissions(create ? "create" : "update"))
    || operation.locked || !options.data || Boolean(options.error) || options.isFetching || !create
    && (!query.data || Boolean(query.error) || query.isFetching || query.data.archived || !["new", "following"].includes(query.data.state) || query.data.ownerId !== user?.id);
  const editor = useCoreForm({ form, disabled, permissions: permissions(create ? "create" : "update"), onSave: values => {
    if (disabled || !options.data) throw Error("CRM lead editor unavailable");
    const fields = { name: values.name, kind: values.kind, sourceId: values.sourceId, demand: values.demand,
      nextContactAt: values.nextContact ? taskTimeFromZone(values.nextContact, options.data.timeZone, query.data?.nextContactAt ?? undefined) : null };
    return operation.dispatch(create ? "/leads" : `/leads/${encodeURIComponent(id!)}/update`, create ? "created" : "updated", operationId =>
      create ? CreateCrmLeadSchema.parse({ ...fields, operationId }) : UpdateCrmLeadSchema.parse({ ...fields, operationId, expectedRevision: hydrated.current }));
  } });
  useEffect(() => {
    if (create || !query.data || query.error || query.isFetching || !options.data || options.error || editor.busy || editor.dirty || operation.journal.pending || hydrated.current === query.data.revision) return;
    form.setFieldsValue({ ...query.data, nextContact: query.data.nextContactAt ? taskWallTime(query.data.nextContactAt, options.data.timeZone) : "" });
    hydrated.current = query.data.revision; editor.markClean();
  }, [query.data, query.error, query.isFetching, options.data, options.error, editor.busy, editor.dirty, operation.journal.pending]);
  useEffect(() => { if (create && options.data && !options.error && !editor.dirty && !editor.busy && !form.getFieldValue("sourceId"))
    form.setFieldsValue({ sourceId: options.data.sources[0]?.id }); }, [options.data, options.error, create, editor.dirty, editor.busy]);
  const sources = options.data?.sources.map(row => ({ value: row.id, label: row.name })) ?? [];
  if (query.data && !sources.some(row => row.value === query.data!.sourceId)) sources.push({ value: query.data.sourceId, label: `${text("历史来源", "Historical source")} ${query.data.sourceId}` });
  return <Form form={form} layout="vertical" initialValues={{ kind: "unknown", nextContact: "" }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <CorePage actions={[{ id: "back", kind: "navigate", label: text("线索列表", "Leads"), to: page("leads") }]}>
      <LeadOperationNotice operation={operation} />
      {operation.confirmed && <Button onClick={() => navigate("lead-detail", operation.confirmed!.leadId)}>{text("查看线索", "View lead")}</Button>}
      {!operation.journal.pending && !operation.journal.blocked && !operation.confirmed && !operation.accessDenied && <QueryState loading={options.isPending || !create && query.isPending}
        error={options.error || query.error} onRetry={async () => { const result = await options.refetch(); if (result.error) throw result.error; if (!create) { const lead = await query.refetch(); if (lead.error) throw lead.error; } }}>
        {options.data && !options.error && (create || query.data && !query.error) && <FormSection title={text("线索资料", "Lead details")}
          description={text("先确认称呼、需求和来源；联系方式可以稍后核定。", "Confirm the name, demand and source before qualifying contact details.")}>
          <Form.Item name="name" label={text("称呼或企业名称", "Name or company")} rules={[{ required: true, whitespace: true, max: 160 }]}><Input maxLength={160} disabled={disabled || editor.busy} /></Form.Item>
          <Form.Item name="kind" label={text("待核定主体", "Prospective party type")} rules={[{ required: true }]}><Select disabled={disabled || editor.busy}
            options={[{ value: "unknown", label: text("待核定", "Unconfirmed") }, { value: "organization", label: text("企业", "Organization") }, { value: "person", label: text("个人", "Person") }]} /></Form.Item>
          <Form.Item name="sourceId" label={text("来源", "Source")} rules={[{ required: true }]}><Select options={sources} disabled={disabled || editor.busy} /></Form.Item>
          <Form.Item name="demand" label={text("需求摘要", "Demand summary")} rules={[{ required: true, whitespace: true, max: 1000 }]}><Input.TextArea maxLength={1000} disabled={disabled || editor.busy} /></Form.Item>
          <Form.Item name="nextContact" label={`${text("下次联系", "Next contact")} (${options.data.timeZone})`}><Input type="datetime-local" step="0.001" disabled={disabled || editor.busy} /></Form.Item>
          <SaveButton label={text("保存线索", "Save lead")} form={form} onSave={editor.submit} disabled={disabled || editor.busy} />
        </FormSection>}
      </QueryState>}
    </CorePage>
  </Form>;
}
type Mode = "follow" | "invalidate" | "assign" | "return-pool" | "restore";
type DecisionFields = { reason: string; ownerId: string; engagementKind: "phone" | "email" | "meeting" | "other"; occurredAt: string; summary: string;
  qualification: "engagement" | "contact"; pointId: string; channel: "email" | "call" | "sms";
  tasks?: Record<string, { action: CrmLeadTaskDisposition["action"]; reason: string }> };
function LeadDecision({ lead, options, mode, operation, onCancel }: { lead: CrmLead; options: Options; mode: Mode;
  operation: ReturnType<typeof useLeadOperation>; onCancel(): void }) {
  const host = useCorePageHost(), { user } = useAdminSession();
  const { request, queryKey } = useCoreRequest(), text = useText(), [form] = Form.useForm<DecisionFields>();
  const [search, setSearch] = useState(""), [after, setAfter] = useState<string>();
  const [pointOffset, setPointOffset] = useState(0), qualification = Form.useWatch("qualification", form);
  const ownerId = Form.useWatch("ownerId", form);
  const can = (action: string) => host.canAccess(CRM_CORE_ID, [{ resource: "task", action }]);
  const readTasks = mode !== "follow" && lead.ownerId === user?.id && Boolean(options.leadTasksAvailable) && can("read");
  const pendingTasks = useQuery({ queryKey: [...queryKey, "lead-decision-tasks", lead.id, lead.revision], enabled: readTasks && !operation.locked,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const rows: CrmLeadTask[] = [], seen = new Set<string>();
      let after: z.infer<typeof CrmLeadTaskPageSchema>["next"];
      do {
        const result = CrmLeadTaskPageSchema.parse(await request(`/leads/${encodeURIComponent(lead.id)}/tasks/query`,
          { method: "post", data: { state: "pending", after, limit: 50 }, signal }));
        for (const row of result.rows) {
          if (row.leadId !== lead.id || row.assigneeId !== user?.id || row.state !== "pending" || seen.has(row.id))
            throw Error("CRM lead task plan scope or cursor mismatch");
          seen.add(row.id); rows.push(row);
        }
        if (rows.length > CRM_MAX_PENDING_LEAD_TASKS || result.next && (!result.rows.length || rows.length >= CRM_MAX_PENDING_LEAD_TASKS))
          throw Error("CRM lead task plan is incomplete");
        after = result.next;
      } while (after);
      return rows;
    } });
  const tasks = readTasks && !pendingTasks.error ? pendingTasks.data : undefined;
  const nextOwner = mode === "assign" || mode === "restore" ? ownerId === "pool" ? null : ownerId
    : mode === "return-pool" ? null : lead.ownerId;
  const taskChoices = [
    ...(nextOwner && nextOwner === lead.ownerId ? [{ value: "retain", label: text("保留给当前负责人", "Keep with the current owner") }] : []),
    ...(nextOwner && nextOwner !== lead.ownerId ? [{ value: "transfer", label: text("转派给新负责人", "Reassign to the new owner") }] : []),
    { value: "complete", label: text("实际完成", "Completed") }, { value: "cancel", label: text("取消", "Cancel") }
  ];
  const taskReadBlocked = readTasks && (pendingTasks.isPending || pendingTasks.isFetching || Boolean(pendingTasks.error));
  const taskWriteBlocked = Boolean(tasks?.length) && (!options.leadTaskDispositionAvailable || !can("process"));
  const byContact = mode === "follow" && qualification === "contact";
  const selectedPointId = Form.useWatch("pointId", form);
  const points = useQuery({ queryKey: [...queryKey, "lead-follow-points", lead.id, pointOffset], enabled: byContact && Boolean(options.contactPointsAvailable),
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = CrmLeadContactPointPageSchema.parse(await request(`/leads/${encodeURIComponent(lead.id)}/contact-points/query`,
        { method: "post", data: { offset: pointOffset, limit: 100 }, signal }));
      if (result.rows.some(row => row.leadId !== lead.id)) throw Error("CRM lead contact path mismatch"); return result;
    } });
  const followPoints = points.data?.rows.filter(point => point.preferences.some(p => p.purpose === "sales_follow_up" && p.decision === "allowed")) ?? [];
  const chosenPoint = followPoints.find(point => point.id === selectedPointId);
  const channelChoices = chosenPoint?.preferences.filter(p => p.purpose === "sales_follow_up" && p.decision === "allowed")
    .map(p => ({ value: p.channel, label: text(p.channel === "email" ? "邮件" : p.channel === "call" ? "电话" : "短信", p.channel) })) ?? [];
  const members = useQuery({ queryKey: [...queryKey, "lead-members", lead.id, search, after], enabled: mode === "assign" || mode === "restore",
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmCustomerAccessCandidatesSchema.parse(
      await request(`/leads/${encodeURIComponent(lead.id)}/candidates`, { method: "post", data: { search, after, limit: 50 }, signal })) });
  const choices = !members.error ? members.data?.rows.map(row => ({ value: row.memberId, label: row.displayName })) ?? [] : [];
  if (mode === "restore" && options.returnPool) choices.unshift({ value: "pool", label: text("线索公海", "Lead pool") });
  const unavailable = operation.locked || taskReadBlocked || taskWriteBlocked
    || (mode === "assign" || mode === "restore") && (members.isPending || members.isFetching || Boolean(members.error))
    || byContact && (!options.contactPointsAvailable || points.isPending || points.isFetching || Boolean(points.error));
  const editor = useCoreForm({ form, permissions: [...permissions(mode), ...(byContact ? [{ resource: "lead-contact-point", action: "read" }] : []),
    ...(tasks?.length ? [{ resource: "task", action: "read" }, { resource: "task", action: "process" }] : [])], disabled: unavailable, onSave: values => {
    if (unavailable) throw Error("CRM lead decision unavailable");
    const taskPlan = CrmLeadTaskDispositionPlanSchema.parse((tasks ?? []).map(row => ({ taskId: row.id, expectedRevision: row.revision,
      action: values.tasks?.[row.id]?.action, reason: values.tasks?.[row.id]?.reason })));
    if (taskPlan.some(entry => !taskChoices.some(choice => choice.value === entry.action))) throw Error("CRM lead task destination changed");
    const resultAction = mode === "follow" ? "following" : mode === "invalidate" ? "invalidated" : mode === "assign" ? "assigned" : mode === "restore" ? "restored" : "returned";
    return operation.dispatch(`/leads/${encodeURIComponent(lead.id)}/${mode}`, resultAction, operationId => {
      const base = { operationId, expectedRevision: lead.revision };
      if (mode === "follow") return FollowCrmLeadSchema.parse({ ...base, ...(byContact ? { contactPath: { pointId: values.pointId, channel: values.channel } }
        : { engagement: { kind: values.engagementKind, occurredAt: taskTimeFromZone(values.occurredAt, options.timeZone), summary: values.summary } }) });
      if (mode === "invalidate") return InvalidateCrmLeadSchema.parse({ ...base, reason: values.reason, taskPlan });
      if (mode === "assign") return AssignCrmLeadSchema.parse({ ...base, reason: values.reason, ownerId: values.ownerId, taskPlan });
      if (mode === "restore") return RestoreCrmLeadSchema.parse({ ...base, reason: values.reason, ownerId: values.ownerId === "pool" ? null : values.ownerId, taskPlan });
      return ReturnCrmLeadToPoolSchema.parse({ ...base, reason: values.reason, taskPlan });
    });
  } });
  return <Form form={form} layout="vertical" initialValues={{ qualification: "engagement", engagementKind: "meeting", occurredAt: taskWallTime(new Date().toISOString(), options.timeZone) }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <FormSection title={text(mode === "follow" ? "核定依据并开始跟进" : mode === "invalidate" ? "标记无效" : mode === "assign" ? "分配线索" : mode === "restore" ? "恢复线索" : "退回公海", "Lead decision")}>
      {mode === "follow" ? <>
        <Form.Item name="qualification" label={text("跟进依据", "Follow-up qualification")} rules={[{ required: true }]}><Select disabled={editor.busy || operation.locked}
          options={[{ value: "engagement", label: text("已发生的接洽", "Actual engagement") }, ...(options.contactPointsAvailable ? [{ value: "contact", label: text("已确认的联系路径", "Verified contact path") }] : [])]} /></Form.Item>
        {byContact ? <>
          <Form.Item name="pointId" label={text("销售跟进联系方式", "Sales follow-up contact")} rules={[{ required: true }]}><Select disabled={unavailable || editor.busy}
            options={followPoints.map(point => ({ value: point.id, label: point.value }))} onChange={id => {
              const point = followPoints.find(row => row.id === id); form.setFieldsValue({ channel: point?.preferences.find(p => p.purpose === "sales_follow_up" && p.decision === "allowed")?.channel });
            }} /></Form.Item>
          <Form.Item name="channel" label={text("可用渠道", "Available channel")} rules={[{ required: true }]}><Select options={channelChoices} disabled={unavailable || editor.busy} /></Form.Item>
          {points.error && <Alert type="error" title={text("联系依据暂不可读，请重新查询。", "Contact basis is unavailable. Try again.")} />}
          {pointOffset > 0 && <Button disabled={editor.busy || unavailable} onClick={() => { setPointOffset(pointOffset - 100); form.setFieldsValue({ pointId: undefined, channel: undefined }); }}>{text("上一批联系方式", "Previous contacts")}</Button>}
          {points.data && pointOffset + 100 < points.data.total && <Button disabled={editor.busy || unavailable} onClick={() => { setPointOffset(pointOffset + 100); form.setFieldsValue({ pointId: undefined, channel: undefined }); }}>{text("下一批联系方式", "Next contacts")}</Button>}
        </> : <>
        <Form.Item name="engagementKind" label={text("已发生接洽类型", "Actual engagement type")} rules={[{ required: true }]}><Select disabled={editor.busy}
          options={[{ value: "meeting", label: text("会面", "Meeting") }, { value: "phone", label: text("电话", "Phone") }, { value: "email", label: text("邮件", "Email") }, { value: "other", label: text("其他", "Other") }]} /></Form.Item>
        <Form.Item name="occurredAt" label={`${text("实际发生时间", "Occurred at")} (${options.timeZone})`} rules={[{ required: true }]}><Input type="datetime-local" step="0.001" disabled={editor.busy} /></Form.Item>
        <Form.Item name="summary" label={text("实际接洽依据", "Actual engagement evidence")} rules={[{ required: true, whitespace: true, max: 1000 }]}><Input.TextArea maxLength={1000} disabled={editor.busy} /></Form.Item>
        </>}
      </> : <Form.Item name="reason" label={text("原因", "Reason")} rules={[{ required: true, whitespace: true, max: 240 }]}><Input.TextArea maxLength={240} disabled={editor.busy} /></Form.Item>}
      {(mode === "assign" || mode === "restore") && <>
        <Input value={search} maxLength={80} disabled={editor.busy} placeholder={text("查找接收人姓名", "Find recipient by name")} aria-label={text("接收人查询", "Recipient search")}
          onChange={event => { setSearch(event.target.value); setAfter(undefined); }} />
        <Form.Item name="ownerId" label={text("线索接收人", "Lead recipient")} rules={[{ required: true }]}><Select options={choices} disabled={editor.busy || Boolean(members.error)}
          onChange={() => form.setFieldValue("tasks", {})} /></Form.Item>
        {members.error && <Alert type="error" title={text("接收人暂不可读，请重新查询", "Recipient list is unavailable")} />}
        {members.data?.next && <Button disabled={editor.busy} onClick={() => setAfter(members.data?.next)}>{text("下一批", "Next members")}</Button>}
        {after && <Button disabled={editor.busy} onClick={() => setAfter(undefined)}>{text("首批成员", "First members")}</Button>}
      </>}
      {readTasks && <FormSection title={text("未完待办方案", "Pending task plan")}>
        <ActionButton label={text("重新读取待办", "Reload tasks")} disabled={editor.busy || operation.locked} onAction={async () => {
          const result = await pendingTasks.refetch(); if (result.error) throw result.error; form.setFieldValue("tasks", {});
        }} />
        {taskWriteBlocked && <Alert type="warning" title={text("当前不能提交待办方案，请先合法处置待办或核定处理权限。", "Resolve the tasks through an authorized action or confirm task processing access first.")} />}
        <QueryState loading={pendingTasks.isPending || pendingTasks.isFetching} error={pendingTasks.error}
          onRetry={async () => { const result = await pendingTasks.refetch(); if (result.error) throw result.error; form.setFieldValue("tasks", {}); }}>
          {tasks && !pendingTasks.isFetching && (tasks.length ? <>
            <Alert type="info" title={text("每项须明确去向和依据。转派接收人还须有待办读取与处理权限；截止和提醒时间保持原值。", "Choose a destination and evidence for every task. A recipient must have task read and processing access; deadlines and reminders are preserved.")} />
            <Table<CrmLeadTask> rowKey="id" pagination={false} dataSource={tasks} columns={[
              { title: text("原待办与时间", "Original task and schedule"), render: (_, row) => <DataTableText primary={row.title}
                secondary={`${text("截止", "Due")}: ${taskWallTime(row.dueAt, options.timeZone).replace("T", " ")}${row.remindAt ? ` · ${text("提醒", "Reminder")}: ${taskWallTime(row.remindAt, options.timeZone).replace("T", " ")}` : ""}`} /> },
              { title: text("明确去向", "Destination"), render: (_, row) => <Form.Item noStyle name={["tasks", row.id, "action"]} rules={[{ required: true }]}>
                <Select options={taskChoices} disabled={editor.busy || operation.locked || taskWriteBlocked} /></Form.Item> },
              { title: text("处置依据", "Evidence"), render: (_, row) => <Form.Item noStyle name={["tasks", row.id, "reason"]}
                rules={[{ required: true, whitespace: true, max: 240 }]}><Input maxLength={240} disabled={editor.busy || operation.locked || taskWriteBlocked} /></Form.Item> }
            ]} />
          </> : <Alert type="info" title={text("当前没有未完待办。提交时仍会核对最新集合。", "There are no pending tasks. The current set will be checked again on submission.")} />)}
        </QueryState>
      </FormSection>}
      <SaveButton label={text("确认操作", "Confirm decision")} form={form} onSave={editor.submit} disabled={unavailable || editor.busy} />
      <ConfirmAction label={text("取消填写", "Cancel editing")} prompt={text("放弃当前未保存的填写？", "Discard the unsaved decision?")} disabled={editor.busy || operation.busy}
        onConfirm={async () => onCancel()} />
    </FormSection>
  </Form>;
}
function LeadCorrection({ lead, operation, onCancel }: { lead: CrmLead; operation: ReturnType<typeof useLeadOperation>; onCancel(): void }) {
  const text = useText(), [form] = Form.useForm<{ note: string; reason: string }>();
  const editor = useCoreForm({ form, permissions: permissions("read", "correct"), disabled: operation.locked, onSave: values =>
    operation.dispatch(`/leads/${encodeURIComponent(lead.id)}/corrections`, "correction-noted", operationId =>
      AppendCrmLeadCorrectionSchema.parse({ ...values, operationId, expectedRevision: lead.revision })) });
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <FormSection title={text("追加纠错说明", "Add a correction note")}>
      <Alert type="info" title={text("说明将保存在原线索历史中，原转化映射继续保留。目标客户资料请从相应记录维护。", "The note is added to the lead history while the conversion mapping is preserved. Maintain customer details on the target record.")} />
      <Form.Item name="note" label={text("纠错说明", "Correction note")} rules={[{ required: true, whitespace: true, max: 1000 }]}>
        <Input.TextArea maxLength={1000} disabled={editor.busy || operation.locked} /></Form.Item>
      <Form.Item name="reason" label={text("核定依据", "Supporting evidence")} rules={[{ required: true, whitespace: true, max: 240 }]}>
        <Input.TextArea maxLength={240} disabled={editor.busy || operation.locked} /></Form.Item>
      <SaveButton form={form} label={text("保存说明", "Save note")} onSave={editor.submit} disabled={editor.busy || operation.locked} />
      <ConfirmAction label={text("取消填写", "Cancel editing")} prompt={text("放弃当前未保存的说明？", "Discard the unsaved note?")}
        disabled={editor.busy || operation.busy} onConfirm={async () => onCancel()} />
    </FormSection>
  </Form>;
}
function LeadHistoryHandoff({ lead, operation, onCancel }: { lead: CrmLead; operation: ReturnType<typeof useLeadOperation>; onCancel(): void }) {
  const text = useText(), { request, queryKey } = useCoreRequest(), [form] = Form.useForm<{ historyOwnerId: string; reason: string }>();
  const [search, setSearch] = useState(""), [after, setAfter] = useState<string>();
  const members = useQuery({ queryKey: [...queryKey, "lead-history-candidates", lead.id, lead.revision, search, after], enabled: !operation.locked,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmCustomerAccessCandidatesSchema.parse(
      await request(`/leads/${encodeURIComponent(lead.id)}/history/candidates`, { method: "post", data: { search, after, limit: 50 }, signal })) });
  const unavailable = !members.data || Boolean(members.error) || members.isFetching;
  const editor = useCoreForm({ form, permissions: permissions("read", "handoff-history"), disabled: operation.locked || unavailable,
    onSave: values => {
      if (unavailable || !members.data?.rows.some(row => row.memberId === values.historyOwnerId)) throw Error("CRM history recipient unavailable");
      return operation.dispatch(`/leads/${encodeURIComponent(lead.id)}/history/handoff`, "history-handed-over", operationId =>
        HandoffCrmLeadHistorySchema.parse({ ...values, operationId, expectedRevision: lead.revision }));
    } });
  const changePage = (next?: string) => { form.setFieldValue("historyOwnerId", undefined); setAfter(next); };
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <FormSection title={text("交接历史管理", "Hand over history management")}>
      <Alert type="info" title={text("接收人将管理线索历史与纠错说明。活动、附件、联系方式和待办继续按原权限访问。", "The recipient manages lead history and correction notes. Activities, files, contact details and tasks retain their existing access.")} />
      <Input value={search} maxLength={80} disabled={editor.busy || operation.locked} aria-label={text("查找历史接收人", "Find history recipient")}
        placeholder={text("查找接收人姓名", "Find recipient by name")} onChange={event => { setSearch(event.target.value); changePage(); }} />
      <QueryState loading={members.isPending || members.isFetching} error={members.error} onRetry={async () => {
        form.setFieldValue("historyOwnerId", undefined); const result = await members.refetch(); if (result.error) throw result.error;
      }}>
        {!unavailable && <Form.Item name="historyOwnerId" label={text("历史接收人", "History recipient")} rules={[{ required: true }]}>
          <Select disabled={editor.busy || operation.locked} options={members.data?.rows.map(row => ({ value: row.memberId, label: row.displayName })) ?? []} />
        </Form.Item>}
      </QueryState>
      {!unavailable && members.data?.next && <Button disabled={editor.busy || operation.locked} onClick={() => changePage(members.data?.next)}>{text("下一批", "Next members")}</Button>}
      {after && <Button disabled={editor.busy || operation.locked} onClick={() => changePage()}>{text("首批成员", "First members")}</Button>}
      <Form.Item name="reason" label={text("交接原因", "Handoff reason")} rules={[{ required: true, whitespace: true, max: 240 }]}>
        <Input.TextArea maxLength={240} disabled={editor.busy || operation.locked} /></Form.Item>
      <ConfirmAction label={text("确认交接", "Confirm handoff")} disabled={editor.busy || operation.locked || unavailable}
        prompt={text("确认将此线索的历史管理权交给所选成员？", "Hand over this lead's history management to the selected member?")}
        onConfirm={async () => editor.submit(await form.validateFields())} />
      <ConfirmAction label={text("取消填写", "Cancel editing")} prompt={text("放弃当前未保存的交接方案？", "Discard the unsaved handoff?")}
        disabled={editor.busy || operation.busy} onConfirm={async () => onCancel()} />
    </FormSection>
  </Form>;
}
function LeadArchiveDecision({ lead, options, operation, onCancel }: { lead: CrmLead; options: Options; operation: ReturnType<typeof useLeadOperation>; onCancel(): void }) {
  const text = useText(), host = useCorePageHost(), { request, queryKey } = useCoreRequest(), [form] = Form.useForm<{ reason: string; ownerId?: string }>();
  const action = lead.archived ? "unarchive" : "archive", canAssign = lead.archived && lead.state !== "converted" && options.assign
    && host.canAccess(CRM_CORE_ID, permissions("assign"));
  const [search, setSearch] = useState(""), [after, setAfter] = useState<string>();
  const members = useQuery({ queryKey: [...queryKey, "lead-archive-candidates", lead.id, lead.revision, search, after], enabled: canAssign && !operation.locked,
    retry: false, refetchOnWindowFocus: false, gcTime: 0, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmCustomerAccessCandidatesSchema.parse(
      await request(`/leads/${encodeURIComponent(lead.id)}/unarchive/candidates`, { method: "post", data: { search, after, limit: 50 }, signal, retryAuthentication: false })) });
  const unavailable = !options.leadArchivesAvailable || canAssign && (!members.data || Boolean(members.error) || members.isFetching);
  const editor = useCoreForm({ form, permissions: permissions("read", action), disabled: operation.locked || unavailable,
    onSave: values => operation.dispatch(`/leads/${encodeURIComponent(lead.id)}/${action}`, lead.archived ? "unarchived" : "archived", operationId =>
      (lead.archived ? UnarchiveCrmLeadSchema : ArchiveCrmLeadSchema).parse({ operationId, expectedRevision: lead.revision, reason: values.reason,
        ...(canAssign && values.ownerId && values.ownerId !== lead.ownerId ? { ownerId: values.ownerId } : {}) })) });
  return <Form form={form} layout="vertical" initialValues={{ ownerId: lead.ownerId ?? undefined }} {...editor.formProps} onFinish={() => undefined}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <FormSection title={lead.archived ? text("取消线索归档", "Restore lead from archive") : text("归档线索", "Archive lead")}>
      <Alert type="info" title={text("原状态和历史保留。须先处置未完待办并核定在途操作；恢复已转化线索不改原销售归属。", "Keep the original state and history. Resolve pending tasks and in-flight operations first; converted leads retain their original sales ownership.")} />
      {canAssign && <QueryState loading={members.isPending || members.isFetching} error={members.error} onRetry={async () => { const result = await members.refetch(); if (result.error) throw result.error; }}>
        <Input value={search} maxLength={80} aria-label={text("查询有效负责人", "Find an eligible owner")} placeholder={text("负责人姓名", "Owner name")}
          disabled={editor.busy || operation.locked} onChange={event => { setSearch(event.target.value); setAfter(undefined); }} />
        <Form.Item name="ownerId" label={text("恢复后的负责人", "Owner after restoration")} rules={[{ required: true }]}>
          <Select disabled={editor.busy || operation.locked || unavailable} options={[
            ...(lead.ownerId && !members.data?.rows.some(row => row.memberId === lead.ownerId) ? [{ value: lead.ownerId, label: text("原负责人（提交时核资格）", "Original owner (validated on submission)") }] : []),
            ...(members.data?.rows.map(row => ({ value: row.memberId, label: row.displayName })) ?? [])
          ]} />
        </Form.Item>
        {members.data?.next && <Button disabled={editor.busy || operation.locked} onClick={() => setAfter(members.data?.next)}>{text("更多负责人", "More owners")}</Button>}
      </QueryState>}
      {!canAssign && lead.archived && <RecordFacts items={[{ key: "owner", label: text("恢复时核定的原负责人", "Original owner to validate"),
        value: lead.state === "converted" ? lead.historyOwnerId ?? lead.ownerId : lead.ownerId ?? text("未分配，须由获权人员核定", "Unassigned; an authorized operator must select an owner") }]} />}
      <Form.Item name="reason" label={text("核定原因", "Reason")} rules={[{ required: true, whitespace: true, max: 240 }]}>
        <Input.TextArea maxLength={240} disabled={editor.busy || operation.locked} /></Form.Item>
      <ConfirmAction label={lead.archived ? text("取消归档", "Restore from archive") : text("归档线索", "Archive lead")}
        tone={lead.archived ? "neutral" : "danger"} prompt={text("核定当前依赖并提交？", "Confirm current dependencies and submit?")}
        disabled={editor.busy || operation.locked || unavailable} onConfirm={async () => editor.submit(await form.validateFields())} />
      <ConfirmAction label={text("取消填写", "Cancel editing")} prompt={text("放弃未保存的原因？", "Discard the unsaved reason?")}
        disabled={editor.busy || operation.busy} onConfirm={async () => onCancel()} />
    </FormSection>
  </Form>;
}
function LeadDetail() {
  const host = useCorePageHost(), { user } = useAdminSession(), text = useText(), navigate = useNavigate(), options = useOptions();
  const id = CrmIdSchema.parse(host.params?.leadId), operation = useLeadOperation("record", id), { request, queryKey } = useCoreRequest();
  const [mode, setMode] = useState<Mode>(), [historyEditor, setHistoryEditor] = useState<"correct" | "handoff">(), [before, setBefore] = useState<number>();
  const [archiveEditing, setArchiveEditing] = useState(false);
  const enabled = !operation.journal.pending && !operation.journal.blocked && !operation.confirmed && !operation.accessDenied;
  const query = useQuery({ queryKey: [...queryKey, "lead", id], enabled, retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => { const lead = CrmLeadSchema.parse(await request(`/leads/${encodeURIComponent(id)}`, { signal }));
      if (lead.id !== id) throw Error("CRM lead mismatch"); return lead; } });
  const history = useQuery({ queryKey: [...queryKey, "lead-history", id, before], enabled: enabled && query.isSuccess && !query.error && !query.isFetching,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmLeadHistorySchema.parse(
      await request(`/leads/${encodeURIComponent(id)}/history`, { method: "post", data: { before, limit: 30 }, signal })) });
  const own = query.data?.ownerId === user?.id, active = query.data && !query.data.archived && query.data.state !== "converted";
  const managesHistory = query.data && (query.data.historyOwnerId ?? query.data.ownerId) === user?.id;
  const manage = own || options.data?.assignTenant;
  const can = (action: string) => host.canAccess(CRM_CORE_ID, permissions(action));
  const lead = query.data;
  return <RecordDetailLayout title={enabled && lead && !query.error && !query.isFetching ? lead.name : text("线索详情", "Lead details")} onBack={() => navigate("leads")}
    header={<CorePage actions={[
      { id: "back", kind: "navigate", label: text("线索列表", "Leads"), to: page("leads") },
      { id: "contact-points", kind: "navigate", label: text("联系方式与偏好", "Contact details and preferences"), disabled: !enabled || !own || Boolean(query.error),
        permissions: [{ resource: "lead", action: "read" }, { resource: "lead-contact-point", action: "read" }], to: page("lead-contact-points", id) },
      ...(options.data?.leadOutreachAvailable && user?.permissions?.includes("crm:outreach:read") ? [{ id: "outreach", kind: "navigate" as const,
        label: text("线索触达", "Lead outreach"), disabled: !enabled || !own || Boolean(query.error) || query.isFetching,
        permissions: [{ resource: "lead", action: "read" }, { resource: "lead-contact-point", action: "read" }, { resource: "outreach", action: "read" }],
        to: { coreId: CRM_CORE_ID, pageId: "lead-outreach", params: { leadId: id } } }] : []),
      { id: "activities", kind: "navigate", label: text("活动记录", "Activities"), to: page("lead-activities", id), disabled: !enabled || !own || Boolean(query.error),
        permissions: [{ resource: "lead", action: "read" }, { resource: "activity", action: "read" }] },
      { id: "tasks", kind: "navigate", label: text("待办", "Tasks"), to: page("lead-tasks", id), disabled: !enabled || !own || Boolean(query.error),
        permissions: [{ resource: "lead", action: "read" }, { resource: "task", action: "read" }] },
      { id: "attachments", kind: "navigate", label: text("附件", "Attachments"), to: page("lead-attachments", id), disabled: !enabled || !own || Boolean(query.error),
        permissions: [{ resource: "lead", action: "read" }, { resource: "attachment", action: "read" }] }
    ]}>{null}</CorePage>}>
    <UnsavedChangesGuard dirty={Boolean(operation.journal.pending)} busy={operation.busy} /><LeadOperationNotice operation={operation} />
    {operation.confirmed && <ActionButton label={text("重新读取当前线索", "Read current lead")} onAction={async () => { setMode(undefined); setHistoryEditor(undefined); setArchiveEditing(false); operation.resetConfirmed(); const result = await query.refetch(); if (result.error) throw result.error; }} />}
    {enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={async () => { const result = await query.refetch(); if (result.error) throw result.error; }}>
      {lead && !query.error && !query.isFetching && <>
        <RecordFacts items={[
          { key: "name", label: text("线索", "Lead"), value: lead.name }, { key: "state", label: text("状态", "State"), value: text(states[lead.state][0], states[lead.state][1]) },
          { key: "owner", label: text("负责人", "Owner"), value: own ? text("本人", "Me") : lead.ownerId ?? text("未分配", "Unassigned") },
          { key: "source", label: text("来源", "Source"), value: options.data?.sources.find(source => source.id === lead.sourceId)?.name ?? lead.sourceId },
          { key: "demand", label: text("需求摘要", "Demand summary"), value: lead.demand, wide: true },
          { key: "next-contact", label: text("下次联系", "Next contact"), value: lead.nextContactAt && options.data ? `${taskWallTime(lead.nextContactAt, options.data.timeZone).replace("T", " ")} (${options.data.timeZone})` : text("未安排", "Not scheduled") }
        ]} />
        {lead.archived && <Alert type="info" title={text("线索已归档，原销售状态继续保留", "This lead is archived; its original sales state is preserved")} />}
        {lead.state === "converted" && <RecordFacts items={[{ key: "history-owner", label: text("历史管理人", "History manager"),
          value: managesHistory ? text("本人", "Me") : lead.historyOwnerId ?? lead.ownerId }]} />}
        {lead.invalidReason && <Alert type="info" title={text("无效原因", "Invalid reason")} description={lead.invalidReason} />}
        {lead.engagement && <RecordFacts items={[{ key: "engagement", label: text("已发生接洽依据", "Engagement evidence"), value: lead.engagement.summary, wide: true }]} />}
        {lead.contactPath && <RecordFacts items={[{ key: "contact-path", label: text("跟进资格", "Follow-up qualification"),
          value: `${text("销售联系路径已核定于", "Sales contact path verified at")} ${lead.contactPath.verifiedAt}` }]} />}
        {lead.state === "converted" && <Button onClick={() => navigate("lead-conversion", id)}>{text("查看转化映射", "View conversion mapping")}</Button>}
        {lead.state === "converted" && !lead.archived && managesHistory && !options.error && !operation.locked && !archiveEditing && <>
          {historyEditor === "correct" && can("correct") && options.data?.leadCorrectionsAvailable
            ? <LeadCorrection key={lead.revision} lead={lead} operation={operation} onCancel={() => setHistoryEditor(undefined)} />
            : !historyEditor && can("correct") && options.data?.leadCorrectionsAvailable
              && <Button onClick={() => setHistoryEditor("correct")}>{text("追加纠错说明", "Add a correction note")}</Button>}
          {historyEditor === "handoff" && options.data?.leadHistoryHandoffAvailable
            ? <LeadHistoryHandoff key={lead.revision} lead={lead} operation={operation} onCancel={() => setHistoryEditor(undefined)} />
            : !historyEditor && options.data?.leadHistoryHandoffAvailable
              && <Button onClick={() => setHistoryEditor("handoff")}>{text("交接历史管理", "Hand over history management")}</Button>}
        </>}
        {!mode && !historyEditor && !operation.locked && options.data?.leadArchivesAvailable && !options.error
          && ((lead.state === "converted" ? managesHistory : own) || options.data.archiveTenant)
          && can(lead.archived ? "unarchive" : "archive") && user?.permissions?.includes(`crm:lead:${lead.archived ? "unarchive" : "archive"}`) && <>
          {archiveEditing ? <LeadArchiveDecision key={`${lead.revision}:${lead.archived}`} lead={lead} options={options.data} operation={operation} onCancel={() => setArchiveEditing(false)} />
            : <Button onClick={() => setArchiveEditing(true)}>{lead.archived ? text("取消归档", "Restore from archive") : text("归档线索", "Archive lead")}</Button>}
        </>}
        {active && !mode && !operation.locked && !archiveEditing && <ListSection title={text("后续操作", "Next action")}>
          {own && ["new", "following"].includes(lead.state) && can("update") && <Button onClick={() => navigate("lead-edit", id)}>{text("修改资料", "Edit details")}</Button>}
          {own && ["new", "following"].includes(lead.state) && can("convert") && <Button onClick={() => navigate("lead-conversion", id)}>{text("转化线索", "Convert lead")}</Button>}
          {own && lead.state === "new" && can("follow") && <Button onClick={() => setMode("follow")}>{text("开始跟进", "Start following")}</Button>}
          {own && lead.state !== "invalid" && can("invalidate") && <Button onClick={() => setMode("invalidate")}>{text("标记无效", "Invalidate")}</Button>}
          {manage && options.data?.assign && lead.state !== "invalid" && <Button onClick={() => setMode("assign")}>{text("分配线索", "Assign")}</Button>}
          {manage && options.data?.assign && lead.state === "invalid" && can("restore") && <Button onClick={() => setMode("restore")}>{text("恢复线索", "Restore")}</Button>}
          {manage && lead.ownerId && lead.state !== "invalid" && options.data?.returnPool && <Button onClick={() => setMode("return-pool")}>{text("退回公海", "Return to pool")}</Button>}
        </ListSection>}
        {active && mode && options.data && !options.error && !operation.locked && !archiveEditing && <LeadDecision key={`${lead.revision}:${mode}`} lead={lead}
          options={options.data} mode={mode} operation={operation} onCancel={() => setMode(undefined)} />}
        <ListSection title={text("原版本与流转记录", "Version and assignment history")}>
          <QueryState loading={history.isPending} error={history.error} onRetry={async () => { const result = await history.refetch(); if (result.error) throw result.error; }}>
            {history.data && !history.error && <Table<CrmLeadVersion> rowKey={row => String(row.lead.revision)} pagination={false} dataSource={history.data.entries}
              columns={[
                { title: text("修订", "Revision"), render: (_, row) => row.lead.revision },
                { title: text("操作", "Action"), render: (_, row) => text(actions[row.action][0], actions[row.action][1]) },
                { title: text("记录时间", "Recorded at"), render: (_, row) => options.data ? taskWallTime(row.at, options.data.timeZone).replace("T", " ") : row.at },
                { title: text("当时归属", "Owner at that time"), render: (_, row) => row.lead.ownerId ?? text("未分配", "Unassigned") },
                { title: text("历史管理交接", "History handoff"), render: (_, row) => row.historyHandoff ? `${row.historyHandoff.fromId} → ${row.historyHandoff.toId}` : "—" },
                { title: text("纠错说明", "Correction note"), render: (_, row) => row.correction?.note ?? "—" },
                { title: text("原因", "Reason"), dataIndex: "reason" }
              ]} />}
          </QueryState>
          {history.data?.next && !history.error && <Button onClick={() => setBefore(history.data?.next)}>{text("更早记录", "Older records")}</Button>}
          {before && <Button onClick={() => setBefore(undefined)}>{text("最新记录", "Latest records")}</Button>}
        </ListSection>
      </>}
    </QueryState>}
  </RecordDetailLayout>;
}
export function crmLeadPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "leads", path: "/leads", title: { default: "线索", translations: { "en-US": "Leads" } }, menu: { order: 15 }, permissions: permissions("read"), component: scoped(LeadList) },
    { id: "lead-pool", path: "/leads/pool", title: { default: "线索公海", translations: { "en-US": "Lead pool" } }, permissions: permissions("read"), component: scoped(LeadPool) },
    { id: "lead-create", path: "/leads/new", title: { default: "新建线索", translations: { "en-US": "Create lead" } }, permissions: permissions("read"), component: scoped(LeadEditor) },
    { id: "lead-detail", path: "/leads/:leadId", title: { default: "线索详情", translations: { "en-US": "Lead details" } }, permissions: permissions("read"), component: scoped(LeadDetail) },
    { id: "lead-edit", path: "/leads/:leadId/edit", title: { default: "修改线索", translations: { "en-US": "Edit lead" } }, permissions: permissions("read"), component: scoped(LeadEditor) }
  ];
}
