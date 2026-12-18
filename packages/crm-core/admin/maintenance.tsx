/** 客户维护只贡献获权业务页面；表单、列表、动作和布局均消费底座正式适配，不另建视觉或会话规范。 */
import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { isCoreVersionSupported, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, CoreList, UnsavedChangesGuard, useCoreForm, useCorePageHost, useLocale } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { ActionButton, Alert, Button, Checkbox, DataTableText, Form, FormSection, Input, QueryState, RecordDetailStack, RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CrmMaintenanceInputSchema, CreateCrmMaintenanceSchema, UpdateCrmMaintenanceSchema, PublishCrmMaintenanceSchema, DisableCrmMaintenanceSchema,
  CrmMaintenancePageSchema, CrmMaintenanceReadSchema, CrmMaintenancePreviewSchema, CrmMaintenanceTriggerPageSchema, CrmMaintenanceOptionsSchema,
  CrmMaintenanceReceiptSchema, CrmMaintenanceReceiptLookupSchema, CrmMaintenanceOutreachOptionsSchema, CRM_DATA_READABLE,
  PreviewCrmMaintenanceResumeSchema, ResumeCrmMaintenanceSchema, CrmMaintenanceResumePreviewSchema,
  type CrmMaintenanceRecipe, type CrmMaintenanceInput, type CrmMaintenanceBasis } from "@rental-os/crm-core/contracts";
import { useMaintenanceOperation, MaintenanceFeedback } from "./maintenance-operation";
import { MaintenanceTakeoverEditor, MaintenanceTakeoverHistory } from "./maintenance-takeover";
import type { z } from "zod";
const permissions = [{ resource: "maintenance", action: "read" }, { resource: "customer", action: "read" }];
const scenarios = { welcome: ["新客户欢迎", "New customer welcome"], "follow-up-due": ["待办到期跟进", "Due follow-up"],
  uncontacted: ["长时间未联系", "Uncontacted"], "opportunity-stalled": ["商机阶段停留", "Opportunity stage dwell"], "post-win": ["赢单后复访", "Post-win follow-up"],
  dormant: ["沉默客户唤醒", "Dormant customer"], renewal: ["有依据的续约提醒", "Sourced renewal reminder"] } as const;
const states = { draft: ["草稿", "Draft"], active: ["已发布", "Published"], paused: ["已停用", "Disabled"] } as const;
const workers = { running: ["正在运行", "Running"], stopped: ["已停止", "Stopped"], disabled: ["未选装", "Disabled"], unavailable: ["不可用", "Unavailable"] } as const;
function useOperation(id?: string) { return useMaintenanceOperation({ resource: "maintenance", scope: [id ?? "new"], result: CrmMaintenanceReceiptSchema,
  lookup: CrmMaintenanceReceiptLookupSchema, matches: value => !id || value.recipeId === id }); }
type Operation = ReturnType<typeof useOperation>;
type Values = { name: string; scenario: keyof typeof scenarios; days: string | number; advanceDays: string | number; stageId?: string;
  kind?: "person" | "organization"; lifecycle?: "prospect" | "customer" | "inactive"; sourceId?: string; tags: string;
  minimumAgeDays?: string | number; sinceContactDays?: string | number; maxCustomers: string | number; reason: string;
  action: "none" | "task" | "outreach"; taskTitle: string; delayHours: string | number; authorizations: string[]; occurrences: string | number; intervalHours: string | number };
type OutreachOption = z.infer<typeof CrmMaintenanceOutreachOptionsSchema>["rows"][number];
function definitionFrom(values: Values, available: OutreachOption[] = []) {
  const scenario = values.scenario === "uncontacted" || values.scenario === "dormant" || values.scenario === "post-win" ? { kind: values.scenario, days: Number(values.days) }
    : values.scenario === "opportunity-stalled" ? { kind: values.scenario, stageId: values.stageId, days: Number(values.days) }
    : values.scenario === "renewal" ? { kind: values.scenario, advanceDays: Number(values.advanceDays) } : { kind: values.scenario };
  return CrmMaintenanceInputSchema.parse({ name: values.name, scenario, criteria: { ...(values.kind ? { kind: values.kind } : {}),
    ...(values.lifecycle ? { lifecycle: values.lifecycle } : {}), ...(values.sourceId ? { sourceId: values.sourceId } : {}),
    ...(values.scenario !== "welcome" && values.minimumAgeDays ? { minimumAgeDays: Number(values.minimumAgeDays) } : {}),
    ...(values.scenario !== "welcome" && values.sinceContactDays ? { sinceContactDays: Number(values.sinceContactDays) } : {}), tagsAll: values.tags.split(/\r?\n/).map(t => t.trim()).filter(Boolean) },
    maxCustomers: Number(values.maxCustomers), reentry: "once_per_basis", ...(values.action === "task" ? { action: { kind: "task", title: values.taskTitle, delayHours: Number(values.delayHours) } }
      : values.action === "outreach" ? { action: { kind: "outreach", occurrences: Number(values.occurrences), intervalHours: Number(values.intervalHours),
        targets: (values.authorizations ?? []).map(id => { const selected = available.find(value => value.authorizationId === id);
          if (!selected) throw Error("选定触达模板已不可用，请重新选择 / Selected authorization unavailable");
          const { customerId, contactId, authorizationId, expectedAuthorizationRevision, definitionHash } = selected;
          return { customerId, ...(contactId ? { contactId } : {}), authorizationId, expectedAuthorizationRevision, definitionHash }; }) } } : {}) });
}
function initial(definition?: CrmMaintenanceInput): Values { return { name: definition?.name ?? "", scenario: definition?.scenario.kind ?? "uncontacted",
  days: definition?.scenario && "days" in definition.scenario ? definition.scenario.days : 30, advanceDays: definition?.scenario.kind === "renewal" ? definition.scenario.advanceDays : 14,
  stageId: definition?.scenario.kind === "opportunity-stalled" ? definition.scenario.stageId : undefined,
  kind: definition?.criteria.kind, lifecycle: definition?.criteria.lifecycle, sourceId: definition?.criteria.sourceId,
  tags: definition?.criteria.tagsAll.join("\n") ?? "", minimumAgeDays: definition?.criteria.minimumAgeDays, sinceContactDays: definition?.criteria.sinceContactDays,
  maxCustomers: definition?.maxCustomers ?? 100, reason: "", action: definition ? definition.action?.kind ?? "none" : "task",
  taskTitle: definition?.action?.kind === "task" ? definition.action.title : "客户维护跟进", delayHours: definition?.action?.kind === "task" ? definition.action.delayHours : 24,
  authorizations: definition?.action?.kind === "outreach" ? definition.action.targets.map(value => value.authorizationId) : [],
  occurrences: definition?.action?.kind === "outreach" ? definition.action.occurrences : 1, intervalHours: definition?.action?.kind === "outreach" ? definition.action.intervalHours : 24 }; }
function basisText(basis: CrmMaintenanceBasis) {
  return basis.kind === "contact" ? basis.baselineAt : basis.at;
}
function Editor({ recipe, operation, close }: { recipe?: CrmMaintenanceRecipe; operation: Operation; close(): void }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh, [form] = Form.useForm<Values>();
  const kind = Form.useWatch("scenario", form) ?? recipe?.definition.scenario.kind ?? "uncontacted", [preview, setPreview] = useState<z.infer<typeof CrmMaintenancePreviewSchema>>();
  const actionKind = Form.useWatch("action", form) ?? initial(recipe?.definition).action, session = useAdminSession();
  const actionAvailable = Boolean(operation.host.binding && isCoreVersionSupported(operation.host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.9.0" }));
  const canOutreach = ["crm:outreach-template:read", "crm:outreach:read", "crm:outreach-run:read"].every(code => session.user?.permissions?.includes(code))
    && operation.host.canAccess(CRM_CORE_ID, [{ resource: "outreach-template", action: "read" }, { resource: "outreach", action: "read" }, { resource: "outreach-run", action: "read" }]);
  const outreachOptions = useQuery({ queryKey: [...operation.queryKey, "maintenance-outreach-options"], enabled: actionAvailable && canOutreach && actionKind === "outreach", retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmMaintenanceOutreachOptionsSchema.parse(await operation.request("/maintenance/outreach-options", { method: "post", data: {}, signal })) });
  const available = outreachOptions.error || outreachOptions.isFetching ? [] : outreachOptions.data?.rows ?? [];
  const options = useQuery({ queryKey: [...operation.queryKey, "maintenance-options"], enabled: operation.can("manage"), retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmMaintenanceOptionsSchema.parse(await operation.request("/maintenance/options", { method: "post", data: {}, signal })) });
  const editor = useCoreForm({ form, permissions: [...permissions, { resource: "maintenance", action: "manage" }], disabled: operation.blocked || !operation.can("manage"),
    onSave: values => operation.dispatch("manage", recipe ? `/maintenance/${encodeURIComponent(recipe.id)}/update` : "/maintenance", () => recipe
      ? UpdateCrmMaintenanceSchema.parse({ ...definitionFrom(values, available), operationId: crypto.randomUUID(), expectedRevision: recipe.revision, reason: values.reason })
      : CreateCrmMaintenanceSchema.parse({ ...definitionFrom(values, available), operationId: crypto.randomUUID(), reason: values.reason })) });
  const disabled = editor.busy || operation.blocked || !operation.can("manage");
  const readPreview = async () => {
    const values = await form.validateFields(), definition = definitionFrom(values, available); if (disabled) throw Error("CRM maintenance preview unavailable");
    const value = CrmMaintenancePreviewSchema.parse(await operation.request("/maintenance/preview", { method: "post", data: definition }));
    if (operation.isActive() && operation.can("manage") && JSON.stringify(definitionFrom(form.getFieldsValue(true), available)) === JSON.stringify(definition)) setPreview(value);
  };
  return <Form form={form} layout="vertical" initialValues={{ ...initial(recipe?.definition), ...(!actionAvailable && !recipe ? { action: "none" } : {}) }} {...editor.formProps}
    onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setPreview(undefined); }}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <RecordDetailStack><FormSection title={text("维护条件", "Maintenance criteria")}>
      <Form.Item name="name" label={text("名称", "Name")} rules={[{ required: true }]}><Input maxLength={100} disabled={disabled} /></Form.Item>
      <Form.Item name="scenario" label={text("维护场景", "Scenario")} rules={[{ required: true }]}><Select disabled={disabled}
        options={Object.entries(scenarios).map(([value, labels]) => ({ value, label: text(labels[0], labels[1]) }))} /></Form.Item>
      {["uncontacted", "dormant", "post-win", "opportunity-stalled"].includes(kind) && <Form.Item name="days" label={text("达到天数", "Elapsed days")} rules={[{ required: true }]}
        help={kind === "post-win" ? text("从原赢单记录时间计算。", "Measured from the original win record.") : undefined}><Input type="number" min={1} max={3650} disabled={disabled} /></Form.Item>}
      {kind === "renewal" && <Form.Item name="advanceDays" label={text("到期前多少天", "Days before expiry")} rules={[{ required: true }]}><Input type="number" min={1} max={365} disabled={disabled} /></Form.Item>}
      {kind === "opportunity-stalled" && <Form.Item name="stageId" label={text("指定销售阶段", "Sales stage")} rules={[{ required: true }]}><Select disabled={disabled || options.isFetching || Boolean(options.error)}
        options={options.error ? [] : (options.data?.stages ?? []).map(stage => ({ value: stage.id, label: stage.name }))} /></Form.Item>}
      <Form.Item name="kind" label={text("客户类型", "Customer type")}><Select allowClear disabled={disabled} options={[{ value: "organization", label: text("企业", "Organization") }, { value: "person", label: text("个人", "Person") }]} /></Form.Item>
      <Form.Item name="lifecycle" label={text("生命周期", "Lifecycle")}><Select allowClear disabled={disabled} options={[{ value: "prospect", label: text("潜在客户", "Prospect") },
        { value: "customer", label: text("客户", "Customer") }, { value: "inactive", label: text("不活跃", "Inactive") }]} /></Form.Item>
      <Form.Item name="sourceId" label={text("来源", "Source")}><Select allowClear disabled={disabled || options.isFetching || Boolean(options.error)}
        options={options.error ? [] : (options.data?.sources ?? []).map(source => ({ value: source.id, label: source.name }))} /></Form.Item>
      <Form.Item name="tags" label={text("须同时具有的人工标签", "Required manual tags")} help={text("每行一个，与现有标签精确匹配。", "One per line, matched against existing tags.")}><Input.TextArea rows={3} disabled={disabled} /></Form.Item>
      {kind !== "welcome" && <><Form.Item name="minimumAgeDays" label={text("建档至少多少天（可选）", "Minimum customer age (optional)")}><Input type="number" min={1} max={3650} disabled={disabled} /></Form.Item>
        <Form.Item name="sinceContactDays" label={text("未联系至少多少天（可选）", "Minimum days since contact (optional)")}><Input type="number" min={1} max={3650} disabled={disabled} /></Form.Item></>}
      <Form.Item name="maxCustomers" label={text("单次候选人数上限", "Candidate limit")} rules={[{ required: true }]}><Input type="number" min={1} max={100} disabled={disabled} /></Form.Item>
      <Form.Item name="action" label={text("触发后的动作", "Action after triggering")} rules={[{ required: true }]}><Select disabled={disabled} options={[
        { value: "none", label: text("仅记录触发", "Record trigger only") }, { value: "task", label: text("创建负责人待办", "Create owner task"), disabled: !actionAvailable },
        { value: "outreach", label: text("使用已发布触达授权", "Use published outreach authorization"), disabled: !actionAvailable || !canOutreach || kind === "welcome" }]} /></Form.Item>
      {actionKind === "task" && <><Form.Item name="taskTitle" label={text("待办标题", "Task title")} rules={[{ required: true }]}><Input maxLength={160} disabled={disabled} /></Form.Item>
        <Form.Item name="delayHours" label={text("触发后多少小时到期", "Hours from trigger to due time")} rules={[{ required: true }]}><Input type="number" min={0} max={720} disabled={disabled} /></Form.Item></>}
      {actionKind === "outreach" && <><QueryState loading={outreachOptions.isPending || outreachOptions.isFetching} error={outreachOptions.error} onRetry={() => outreachOptions.refetch()}>
        <Form.Item name="authorizations" label={text("逐个客户的已发布模板", "Published authorization per customer")} rules={[{ required: true }]}
          help={text("每位客户选择一个模板；未选定授权的客户只记录抑制原因。", "Choose one authorization per customer. Customers without one are suppressed.")}>
          <Select mode="multiple" disabled={disabled || outreachOptions.isFetching || Boolean(outreachOptions.error)} options={available.map(value => ({ value: value.authorizationId,
            label: `${value.customerName}${value.contactName ? ` · ${value.contactName}` : ""} · ${value.name} · ${value.mode === "bounded_automatic" ? text("有界自动", "Bounded automatic") : text("逐次审核", "Per-message review")}` }))} />
        </Form.Item></QueryState>
        <Form.Item name="occurrences" label={text("每个原触发的联系次数上限", "Contact limit per trigger")} rules={[{ required: true }]}><Input type="number" min={1} max={20} disabled={disabled} /></Form.Item>
        <Form.Item name="intervalHours" label={text("两次联系间隔小时数", "Hours between contacts")} rules={[{ required: true }]}><Input type="number" min={24} max={720} disabled={disabled} /></Form.Item></>}
      <Form.Item name="reason" label={text("保存原因", "Reason")} rules={[{ required: true }]}><Input maxLength={240} disabled={disabled} /></Form.Item>
    </FormSection>
    <Alert type="info" title={text("触发依据与联系批准分开", "Trigger evidence and contact approval are separate")}
      description={text("每条依据在同一版本只处理一次。已有待办不重复创建；外发沿逐关系的原授权、审核及共享频控，排期不代表已发送。欢迎不补历史客户，续约须有来源。", "Each basis is handled once per version. Existing tasks suppress duplicates. Outreach retains per-relationship authorization, review and shared frequency limits; scheduling is not sending. Welcome does not backfill, and renewal needs evidence.")} />
    <ActionButton onAction={readPreview} disabled={disabled} label={text("预览当前触发", "Preview current triggers")} />
    {preview?.futureEventsOnly && <Alert type="info" title={text("欢迎委托不会补发历史客户", "Welcome does not backfill existing customers")} />}
    {preview && !preview.futureEventsOnly && <Table rowKey={row => `${row.customerId}:${row.basisHash}`} pagination={false} dataSource={preview.rows} columns={[
      { title: text("客户", "Customer"), dataIndex: "name" }, { title: text("依据时间", "Basis time"), render: (_, row: z.infer<typeof CrmMaintenancePreviewSchema>["rows"][number]) => basisText(row.basis) }]} />}
    <SaveButton form={form} onSave={editor.submit} disabled={disabled} label={text("保存草稿", "Save draft")} /><Button disabled={editor.busy || operation.busy} onClick={close}>{text("返回", "Back")}</Button>
    </RecordDetailStack>
  </Form>;
}
function Publish({ recipe, operation, worker, outreachWorker }: { recipe: CrmMaintenanceRecipe; operation: Operation; worker: keyof typeof workers; outreachWorker: keyof typeof workers }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh, [form] = Form.useForm<{ localTime: string; startsAt: string; endsAt: string; reason: string }>();
  const resuming = recipe.takeover?.state === "held", action = resuming ? "resume" : "publish";
  const [preview, setPreview] = useState<z.infer<typeof CrmMaintenanceResumePreviewSchema>>(), [previewBusy, setPreviewBusy] = useState(false);
  const session = useAdminSession(), actionAllowed = !recipe.definition.action || session.user?.permissions?.includes("crm:maintenance:act") === true
    && operation.host.canAccess(CRM_CORE_ID, [{ resource: "maintenance", action: "act" }]);
  const actionReady = actionAllowed && (recipe.definition.action?.kind !== "outreach" || outreachWorker === "running");
  const editor = useCoreForm({ form, permissions: [...permissions, { resource: "maintenance", action: "publish" }, ...(resuming ? [{ resource: "automation", action: "takeover" }] : [])],
    disabled: operation.blocked || previewBusy || !operation.can(action) || worker !== "running" || !actionReady,
    onSave: values => operation.dispatch(action, `/maintenance/${encodeURIComponent(recipe.id)}/${action}`, () => {
      const command = { operationId: crypto.randomUUID(), expectedRevision: recipe.revision, draftHash: recipe.definitionHash, localTime: values.localTime || "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6],
        startsAt: new Date(values.startsAt).toISOString(), endsAt: new Date(values.endsAt).toISOString(), reason: values.reason };
      if (!resuming) return PublishCrmMaintenanceSchema.parse(command);
      if (!preview || Date.parse(preview.expiresAt) <= Date.now()) throw Error(text("请重新预览当前恢复候选", "Preview the current resumption candidates again"));
      return ResumeCrmMaintenanceSchema.parse({ ...command, takeoverId: recipe.takeover!.id, expectedTakeoverRevision: recipe.takeover!.revision, previewId: preview.previewId });
    }) });
  const disabled = operation.blocked || editor.busy || previewBusy || !operation.can(action) || worker !== "running" || !actionReady;
  const readResumePreview = async () => {
    if (disabled || !resuming) throw Error("CRM maintenance resume preview unavailable"); setPreviewBusy(true); setPreview(undefined);
    try {
      const value = CrmMaintenanceResumePreviewSchema.parse(await operation.request(`/maintenance/${encodeURIComponent(recipe.id)}/resume-preview`, { method: "post",
        data: PreviewCrmMaintenanceResumeSchema.parse({ expectedRevision: recipe.revision, takeoverId: recipe.takeover!.id, expectedTakeoverRevision: recipe.takeover!.revision }) }));
      if (operation.isActive() && operation.can("resume") && value.recipeRevision === recipe.revision && value.takeoverId === recipe.takeover!.id
        && value.takeoverRevision === recipe.takeover!.revision && value.definitionHash === recipe.definitionHash) setPreview(value);
    } finally { setPreviewBusy(false); }
  };
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <FormSection title={resuming ? text("重新预览并恢复维护", "Preview and resume maintenance") : text("发布维护触发委托", "Publish maintenance trigger delegation")}>
      {resuming && <Alert type="info" title={text("恢复建立新的未来委托", "Resumption creates a new future delegation")}
        description={text("原触发、消息及待核结果继续保留原记录；恢复不会重新派发旧步骤或补发全部过期消息。", "Original triggers, messages and unresolved results retain their records. Resumption does not redispatch old steps or backfill expired messages.")} />}
      {!actionReady && <Alert type="warning" title={text("当前维护动作尚不能发布", "Maintenance action cannot be published")}
        description={text("须具有维护动作委托权；对外联系还须原触达Worker就绪及逐客户有效授权。", "Action delegation permission is required. Outreach additionally needs the original worker and valid authorization for each customer.")} />}
      {recipe.definition.scenario.kind !== "welcome" && <Form.Item name="localTime" label={text("每日时间（CRM业务时区）", "Daily time in CRM time zone")} rules={[{ required: true }]}><Input type="time" disabled={disabled} /></Form.Item>}
      <Form.Item name="startsAt" label={text("生效时间（本机时区）", "Starts at in device time zone")} rules={[{ required: true }]}><Input type="datetime-local" disabled={disabled} /></Form.Item>
      <Form.Item name="endsAt" label={text("结束时间（本机时区）", "Ends at in device time zone")} rules={[{ required: true }]}><Input type="datetime-local" disabled={disabled} /></Form.Item>
      <Form.Item name="reason" label={text("发布原因", "Reason for publishing")} rules={[{ required: true }]}><Input maxLength={240} disabled={disabled} /></Form.Item>
      {resuming && <ActionButton onAction={readResumePreview} disabled={disabled} label={text("预览当前恢复候选", "Preview resumption candidates")} />}
      {preview && <><RecordFacts items={[{ key: "observed", label: text("候选观察时间", "Candidates observed at"), value: preview.observedAt },
        { key: "expires", label: text("预览有效至", "Preview valid until"), value: preview.expiresAt }]} />
        {preview.futureEventsOnly ? <Alert type="info" title={text("欢迎只处理恢复后的新客户事件", "Welcome only handles new customer events after resumption")} />
          : <Table rowKey={row => `${row.customerId}:${row.basisHash}`} pagination={false} dataSource={preview.rows} columns={[
            { title: text("客户", "Customer"), dataIndex: "name" }, { title: text("依据时间", "Basis time"), render: (_, row: z.infer<typeof CrmMaintenanceResumePreviewSchema>["rows"][number]) => basisText(row.basis) }
          ]} />}</>}
      <SaveButton form={form} onSave={editor.submit} disabled={disabled || resuming && !preview} label={resuming ? text("恢复并发布新委托", "Resume with a new delegation") : text("发布维护委托", "Publish maintenance delegation")} />
    </FormSection>
  </Form>;
}
function List() {
  const operation = useOperation(), { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), queryKey = [...operation.queryKey, "maintenance", offset, limit];
  const query = useQuery({ queryKey, enabled: operation.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmMaintenancePageSchema.parse(await operation.request("/maintenance/query", { method: "post", data: { offset, limit }, signal })) });
  return <CorePage actions={operation.can("manage") ? [{ id: "new-maintenance", kind: "navigate", emphasis: "primary", label: text("新建维护配方", "New recipe"),
    permissions: [{ resource: "maintenance", action: "manage" }], to: { coreId: CRM_CORE_ID, pageId: "maintenance-create" } }] : []}>
    <MaintenanceFeedback operation={operation} />{operation.can("read") && <CoreList query={query} queryKey={queryKey} rowKey="id"
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
        { title: text("配方", "Recipe"), render: (_, row: CrmMaintenanceRecipe) => <DataTableText primary={row.definition.name} secondary={text(scenarios[row.definition.scenario.kind][0], scenarios[row.definition.scenario.kind][1])} /> },
        { title: text("状态", "State"), render: (_, row: CrmMaintenanceRecipe) => row.takeover?.state === "held" ? text("人工接管中", "Human takeover") : text(states[row.state][0], states[row.state][1]) },
        { title: text("发布版本", "Published version"), render: (_, row: CrmMaintenanceRecipe) => row.publication?.version ?? "—" },
        { title: text("操作", "Actions"), render: (_, row: CrmMaintenanceRecipe) => <Button disabled={query.isFetching || Boolean(query.error)} onClick={() => operation.host.navigate(resolveCorePageLocation(operation.host.pages,
          { coreId: CRM_CORE_ID, pageId: "maintenance-detail", params: { recipeId: row.id } }))}>{text("查看", "View")}</Button> }
      ]} />}</CorePage>;
}
function Detail({ id }: { id: string }) {
  const operation = useOperation(id), { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [editing, setEditing] = useState(false), [takingOver, setTakingOver] = useState(false), [includeExited, setIncludeExited] = useState(false), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const query = useQuery({ queryKey: [...operation.queryKey, "maintenance", id], enabled: operation.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmMaintenanceReadSchema.parse(await operation.request(`/maintenance/${encodeURIComponent(id)}/read`, { method: "post", data: {}, signal })) });
  const current = !query.error && !query.isFetching ? query.data?.recipe : undefined, triggerKey = [...operation.queryKey, "maintenance-triggers", id, current?.publication?.version, offset, limit, includeExited];
  const triggers = useQuery({ queryKey: triggerKey, enabled: Boolean(current?.publication) && operation.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmMaintenanceTriggerPageSchema.parse(await operation.request(`/maintenance/${encodeURIComponent(id)}/triggers/query`, { method: "post", data: { offset, limit, includeExited }, signal })) });
  useEffect(() => { if (!operation.confirmed) return; setEditing(false); setTakingOver(false); setOffset(0); operation.reset(); void query.refetch(); }, [operation.confirmed?.operationId]);
  return <CorePage actions={[{ id: "back", kind: "navigate", label: text("返回维护配方", "Back to maintenance"), to: { coreId: CRM_CORE_ID, pageId: "maintenance" } },
    ...(current && !editing && !takingOver && current.state !== "active" && operation.can("manage") ? [{ id: "edit", kind: "open" as const, label: text("编辑条件", "Edit criteria"), open: () => setEditing(true) }] : []),
    ...(current?.publication && !editing && !takingOver && current.takeover?.state !== "held" && operation.can("takeover") && query.data?.takeoverAvailable
      ? [{ id: "takeover", kind: "open" as const, label: text("人工接管", "Human takeover"), open: () => setTakingOver(true) }] : []),
    ...(current?.state === "active" && !takingOver && operation.can("publish") ? [{ id: "disable", kind: "command" as const, label: text("停用配方", "Disable recipe"), disabled: operation.blocked,
      confirmation: text("停止新的维护触发，保留原执行和依据。", "Stop new triggers while retaining original execution and evidence."),
      execute: () => operation.dispatch("publish", `/maintenance/${encodeURIComponent(id)}/disable`, () => DisableCrmMaintenanceSchema.parse({ operationId: crypto.randomUUID(), expectedRevision: current.revision,
        reason: text("本人明确停用维护配方", "Owner explicitly disabled maintenance recipe") })) }] : [])]}>
    <MaintenanceFeedback operation={operation} />{operation.can("read") && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch()}>
      {current && <RecordDetailStack><RecordFacts items={[{ key: "name", label: text("名称", "Name"), value: current.definition.name },
        { key: "scenario", label: text("场景", "Scenario"), value: text(scenarios[current.definition.scenario.kind][0], scenarios[current.definition.scenario.kind][1]) }, { key: "state", label: text("状态", "State"), value: current.takeover?.state === "held" ? text("人工接管中", "Human takeover") : text(states[current.state][0], states[current.state][1]) },
        { key: "version", label: text("发布版本", "Published version"), value: current.publication?.version ?? "—" }, { key: "worker", label: text("执行者", "Worker"), value: text(workers[query.data!.worker][0], workers[query.data!.worker][1]) },
        { key: "time-zone", label: text("业务时区", "Business time zone"), value: current.publication?.schedule?.timeZone ?? "—" },
        { key: "action", label: text("触发后动作", "Action after triggering"), value: current.definition.action?.kind === "task" ? text("负责人待办", "Owner task")
          : current.definition.action?.kind === "outreach" ? text("逐客户有限触达", "Finite outreach per customer") : text("仅记录触发", "Trigger only") },
        { key: "days", label: text("天数", "Days"), value: "days" in current.definition.scenario ? current.definition.scenario.days : current.definition.scenario.kind === "renewal" ? current.definition.scenario.advanceDays : "—" }]} />
        <Alert type="info" title={text("动作结果沿原业务记录", "Actions retain original business records")}
          description={text("待办完成不等于客户已联系，触达排期不等于已发送。抑制和未知结果保留原键，不自动重做。", "Task completion does not prove contact and scheduling does not prove sending. Suppressed and unknown results keep their original keys.")} />
        {current.takeover?.state === "held" && <Alert type="warning" title={text("本配方的后续维护由本人接管", "Owner has taken over subsequent maintenance from this recipe")}
          description={text("计划期限到达后仍保持暂停；恢复前重新预览当前候选。", "The recipe remains paused after the planned end. Preview the current candidates before resuming.")} />}
        {query.data?.takeover && <RecordFacts items={[{ key: "handler", label: text("接管人", "Handler"), value: text("原维护负责人本人", "Original maintenance owner") },
          { key: "scope", label: text("接管范围", "Takeover scope"), value: text(`本配方原第${query.data.takeover.scope.version}版及其触达后继`, `Original version ${query.data.takeover.scope.version} and its subsequent outreach`) },
          { key: "taken-at", label: text("接管时间", "Taken over at"), value: query.data.takeover.takenAt },
          { key: "until", label: text("计划接管至", "Planned takeover end"), value: query.data.takeover.until },
          { key: "reason", label: text("接管原因", "Takeover reason"), value: query.data.takeover.reason }]} />}
        {takingOver && <MaintenanceTakeoverEditor key={current.revision} recipe={current} operation={operation} close={() => setTakingOver(false)} />}
        {editing && <Editor key={current.revision} recipe={current} operation={operation} close={() => setEditing(false)} />}
        {!editing && <RecordFacts items={[{ key: "kind", label: text("客户类型", "Customer type"), value: current.definition.criteria.kind === "person" ? text("个人", "Person") : current.definition.criteria.kind === "organization" ? text("企业", "Organization") : text("所有类型", "All types") },
          { key: "lifecycle", label: text("生命周期", "Lifecycle"), value: current.definition.criteria.lifecycle ?? "—" },
          { key: "source", label: text("来源编号", "Source ID"), value: current.definition.criteria.sourceId ?? "—" },
          { key: "stage", label: text("指定阶段编号", "Stage ID"), value: current.definition.scenario.kind === "opportunity-stalled" ? current.definition.scenario.stageId : "—" },
          { key: "tags", label: text("人工标签", "Manual tags"), value: current.definition.criteria.tagsAll.join("、") || "—" },
          { key: "minimum-age", label: text("最少建档天数", "Minimum age"), value: current.definition.criteria.minimumAgeDays ?? "—" },
          { key: "since-contact", label: text("最少未联系天数", "Minimum days since contact"), value: current.definition.criteria.sinceContactDays ?? "—" },
          { key: "limit", label: text("单次候选人数", "Candidate limit"), value: current.definition.maxCustomers },
          { key: "ends", label: text("原委托结束时间", "Original delegation end"), value: current.publication?.endsAt ?? "—" }]} />}
        {current.publication && current.publication.definitionHash !== current.definitionHash && <Alert type="info" title={text("下方触发仍属于原发布版本", "Triggers below retain their original publication")} />}
        {!editing && !takingOver && current.state !== "active" && (current.takeover?.state === "held" ? operation.can("resume") : operation.can("publish"))
          && <Publish key={current.revision} recipe={current} operation={operation} worker={query.data!.worker} outreachWorker={query.data!.outreachWorker ?? "unavailable"} />}
        <MaintenanceTakeoverHistory key={current.revision} id={id} revision={current.revision} operation={operation} />
        {current.publication && <><Checkbox checked={includeExited} onChange={event => { setIncludeExited(event.target.checked); setOffset(0); }}>{text("包含历史退出依据", "Include exited evidence")}</Checkbox>
          <CoreList query={triggers} queryKey={triggerKey} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
            { title: text("客户", "Customer"), dataIndex: "name" }, { title: text("当前条件", "Current criteria"), render: (_, row: z.infer<typeof CrmMaintenanceTriggerPageSchema>["rows"][number]) => row.currentlyMatches ? text("符合", "Matches") : text("不符合", "Does not match") },
            { title: text("触发时间", "Triggered at"), dataIndex: "enteredAt" }, { title: text("退出时间", "Exited at"), dataIndex: "exitedAt" },
            { title: text("依据时间", "Basis time"), render: (_, row: z.infer<typeof CrmMaintenanceTriggerPageSchema>["rows"][number]) => basisText(row.basis) },
            { title: text("动作结果", "Action result"), render: (_, row: z.infer<typeof CrmMaintenanceTriggerPageSchema>["rows"][number]) => row.effect
              ? row.effect.state === "task_created" ? text("已建立待办", "Task created") : row.effect.state === "outreach_scheduled" ? text("已登记有限触达", "Finite outreach scheduled")
              : row.effect.notice === "existing_task" ? text("已有待办", "Existing task") : row.effect.notice === "existing_outreach" ? text("已有触达运行", "Existing outreach")
              : row.effect.notice === "authorization_required" ? text("未选择客户授权", "No customer authorization") : text("原授权或资格已变化", "Authorization or eligibility changed") : text("仅记录触发", "Trigger only") },
            { title: text("原业务记录", "Original business record"), render: (_, row: z.infer<typeof CrmMaintenanceTriggerPageSchema>["rows"][number]) => {
              const action = current.publication?.definition.action, target = action?.kind === "outreach" ? action.targets.find(value => value.authorizationId === row.effect?.authorizationId) : undefined;
              const pageId = row.effect?.taskId ? "customer-tasks" : row.effect?.runId ? target?.contactId ? "contact-outreach-run-detail" : "customer-outreach-run-detail" : undefined;
              const allowed = row.effect?.taskId ? operation.host.canAccess(CRM_CORE_ID, [{ resource: "task", action: "read" }])
                : operation.host.canAccess(CRM_CORE_ID, [{ resource: "outreach-run", action: "read" }, { resource: "outreach", action: "read" }]);
              return pageId && allowed ? <Button disabled={triggers.isFetching || Boolean(triggers.error)} onClick={() => operation.host.navigate(resolveCorePageLocation(operation.host.pages,
                { coreId: CRM_CORE_ID, pageId, params: { customerId: row.customerId, ...(target?.contactId ? { contactId: target.contactId } : {}), ...(row.effect?.runId ? { runId: row.effect.runId } : {}) } }))}>{text("查看", "View")}</Button> : "—";
            } }
          ]} /></>}
      </RecordDetailStack>}
    </QueryState>}</CorePage>;
}
function Create() {
  const operation = useOperation(); useEffect(() => { const result = operation.confirmed;
    if (result) operation.host.navigate(resolveCorePageLocation(operation.host.pages, { coreId: CRM_CORE_ID, pageId: "maintenance-detail", params: { recipeId: result.recipeId } })); }, [operation.confirmed?.operationId]);
  return <CorePage><MaintenanceFeedback operation={operation} />{operation.can("manage") && <Editor operation={operation} close={() => operation.host.navigate(resolveCorePageLocation(operation.host.pages,
    { coreId: CRM_CORE_ID, pageId: "maintenance" }))} />}</CorePage>;
}
function MaintenancePage() {
  const host = useCorePageHost(), session = useAdminSession(), id = host.params?.recipeId;
  const key = JSON.stringify([host.lifetimeKey, session.tenant?.tenantId, session.user?.id, host.page.definition.id, id]);
  return host.page.definition.id === "maintenance-create" ? <Create key={key} /> : id ? <Detail key={key} id={id} /> : <List key={key} />;
}
export function crmMaintenancePages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "maintenance", path: "/maintenance", title: { default: "客户维护配方", translations: { "en-US": "Customer maintenance recipes" } }, menu: { order: 86 }, permissions, component: MaintenancePage },
  { id: "maintenance-create", path: "/maintenance/new", parent: "maintenance", title: { default: "新建维护配方", translations: { "en-US": "New maintenance recipe" } }, permissions: [...permissions, { resource: "maintenance", action: "manage" }], component: MaintenancePage },
  { id: "maintenance-detail", path: "/maintenance/:recipeId", parent: "maintenance", title: { default: "维护配方详情", translations: { "en-US": "Maintenance recipe" } }, permissions, component: MaintenancePage }
]; }
