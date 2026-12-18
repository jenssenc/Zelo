/** 目标与研究计划只贡献业务正文；表单、列表、记录布局与真实动作复用底座正式适配。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, UnsavedChangesGuard, useCoreForm, useCorePageHost } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { ActionButton, Alert, Button, ConfirmAction, DataTableText, Form, FormSection, Input, ListFilterBar, ListFilterItem,
  ListSection, QueryState, RecordDetailLayout, RecordDetailStack, RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { CrmAgentGoalReadSchema, CrmAgentGoalPageSchema, CrmAgentGoalHistorySchema, CrmCustomerPageSchema, CrmLeadPageSchema,
  CrmAgentGoalDefinitionSchema, CreateCrmAgentGoalSchema, SaveCrmAgentGoalSchema, SaveCrmAgentPlanSchema, ArchiveCrmAgentGoalSchema,
  AnswerCrmAgentGoalSchema, CrmAgentGoalOptionsSchema, CrmAgentGoalLocatorSchema, CrmAgentGoalLocatorPageSchema, CrmSegmentPageSchema, CrmSegmentReadSchema,
  type CrmAgentGoal, type CrmAgentGoalDefinition, type CrmAgentSubject } from "@rental-os/crm-core/contracts";
import { AgentGoalFeedback, useAgentGoalOperation, type AgentGoalOperation } from "./agent-goal-operation";
import { AgentGoalBoundaryFields, goalBoundaryValues, goalBoundaryFromValues, type AgentGoalBoundaryValues } from "./agent-goal-boundary";
const permissions = [{ resource: "agent", action: "read" }];
const sourceKey = (value: CrmAgentSubject) => value.objectType + ":" + value.id;
const tools = { "crm.customer.context.read": ["客户资料研究", "Customer research"], "crm.lead.context.read": ["线索资料研究", "Lead research"] } as const;
const missingLabels = { subjects: ["研究对象", "Research subjects"], deadline: ["有效截止时间", "Future deadline"], success: ["成功口径", "Success measure"],
  limits: ["完整限额", "Resource limits"], allowed_tools: ["允许工具", "Allowed tools"], stop_conditions: ["停止条件", "Stop conditions"], plan_steps: ["计划步骤", "Plan steps"],
  scope: ["目标范围", "Goal scope"], target_profile: ["有界客群画像", "Bounded audience profile"], sources: ["登记来源与查询上限", "Registered sources and query limit"],
  review_cycle: ["有效复核周期", "Current review cycle"], contact_boundary: ["联系与审核边界", "Contact and approval boundary"], human_handling: ["人工处理点与时限", "Human handling and response limit"] } as const;
const limitFields = { steps: ["步骤上限", "Step limit", 1, 32], modelCalls: ["模型调用上限", "Model call limit", 1, 100],
  modelTokens: ["模型 tokens 上限", "Model token limit", 1, 1000000], replans: ["重规划上限", "Replan limit", 0, 10],
  sourceQueries: ["来源查询上限", "Source query limit", 0, 1000], outboundMessages: ["外发消息上限", "Outbound message limit", 0, 1000] } as const;
type Values = { name: string; mode: CrmAgentGoalDefinition["mode"]; objective: string; subjects: string[]; deadline: string;
  successKind?: NonNullable<CrmAgentGoalDefinition["success"]>["kind"]; successTarget?: number | string;
  limits: Record<keyof CrmAgentGoalDefinition["limits"], number | string | null>; allowedTools: CrmAgentGoalDefinition["allowedTools"];
  exclusions: string; stopConditions: string; reason: string; boundary: AgentGoalBoundaryValues; answer: string };
const lines = (value: string | undefined) => (value ?? "").split(/\r?\n/).map(item => item.trim()).filter(Boolean);
const local = (value: string | null) => { if (!value) return ""; const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 23); };
function Editor({ operation: o, goal, target = goal, inputRequest, close }: { operation: AgentGoalOperation; goal?: CrmAgentGoal;
  target?: { id: string; revision: number }; inputRequest?: { key: string; question: string }; close: () => void }) {
  const [form] = Form.useForm<Values>(), [search, setSearch] = useState(""), [appliedSearch, setAppliedSearch] = useState("");
  const customersAllowed = o.host.canAccess("crm", [{ resource: "customer", action: "read" }]), leadsAllowed = o.host.canAccess("crm", [{ resource: "lead", action: "read" }]);
  const options = useQuery({ queryKey: [...o.queryKey, "agent-goal-options"], enabled: o.can("manage"), retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async () => CrmAgentGoalOptionsSchema.parse(await o.request("/agent/goal-options")) });
  const segmentsAllowed = o.host.canAccess("crm", [{ resource: "segment", action: "read" }]) && o.session.user?.permissions?.includes("crm:segment:read") === true;
  const segments = useQuery({ queryKey: [...o.queryKey, "agent-goal-segments", goal?.definition.boundary?.scope], enabled: o.can("manage") && segmentsAllowed,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async () => {
      const page = CrmSegmentPageSchema.parse(await o.request("/segments/query", { method: "post", data: { limit: 30 } })), rows = page.rows.filter(row => row.state === "active");
      const selected = goal?.definition.boundary?.scope;
      if (selected?.kind === "segment" && !rows.some(row => row.id === selected.segmentId)) {
        const current = CrmSegmentReadSchema.parse(await o.request(`/segments/${encodeURIComponent(selected.segmentId)}/read`, { method: "post", data: {} }));
        if (current.segment.state === "active") rows.push(current.segment);
      }
      return rows;
    } });
  const candidates = useQuery({ queryKey: [...o.queryKey, "agent-goal-subjects", appliedSearch], enabled: o.can("manage"), retry: false,
    gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async () => {
      const rows: Array<{ subject: CrmAgentSubject; label: string }> = [];
      if (customersAllowed) { const page = CrmCustomerPageSchema.parse(await o.request("/customers/query", { method: "post", data: { search: appliedSearch, limit: 30 } }));
        for (const row of page.rows) if (!row.archived && row.ownerId === o.session.user?.id) rows.push({ subject: { objectType: "customer", id: row.id, expectedRevision: row.revision }, label: o.text("客户：", "Customer: ") + row.name }); }
      if (leadsAllowed) { const page = CrmLeadPageSchema.parse(await o.request("/leads/query", { method: "post", data: { scope: "own", search: appliedSearch, limit: 30 } }));
        for (const row of page.rows) if (!row.archived && row.ownerId === o.session.user?.id) rows.push({ subject: { objectType: "lead", id: row.id, expectedRevision: row.revision }, label: o.text("线索：", "Lead: ") + row.name }); }
      return rows;
    } });
  const available = new Map((candidates.error ? [] : candidates.data ?? []).map(item => [sourceKey(item.subject), item]));
  for (const subject of goal?.definition.subjects ?? []) {
    const found = available.get(sourceKey(subject));
    if (!found || found.subject.expectedRevision === subject.expectedRevision) available.set(sourceKey(subject), { subject,
      label: found?.label ?? o.text("原选定", "Selected ") + (subject.objectType === "customer" ? o.text("客户", "customer") : o.text("线索", "lead")) });
  }
  const definition = (values: Values) => CrmAgentGoalDefinitionSchema.parse({ name: values.name, mode: values.mode, objective: values.objective,
    subjects: (values.subjects ?? []).map(key => { const item = available.get(key); if (!item) throw Error(o.text("研究对象已变化，请重新选择", "Reselect the current research subjects")); return item.subject; }),
    deadline: values.deadline ? new Date(values.deadline).toISOString() : null,
    success: values.successKind && values.successTarget !== undefined && values.successTarget !== "" ? { kind: values.successKind, target: Number(values.successTarget) } : null,
    limits: Object.fromEntries(Object.keys(limitFields).map(key => { const value = values.limits?.[key as keyof Values["limits"]]; return [key, value === undefined || value === null || value === "" ? null : Number(value)]; })),
    allowedTools: values.allowedTools ?? [], exclusions: lines(values.exclusions), stopConditions: lines(values.stopConditions),
    boundary: goalBoundaryFromValues(values.boundary, options.error ? undefined : options.data, segments.error ? [] : segments.data ?? []) });
  const unavailable = Boolean(candidates.error || options.error || segments.error) || options.data?.boundaryEditing !== "ready"
    || candidates.isFetching || options.isFetching || segments.isFetching;
  const editor = useCoreForm({ form, permissions: [...permissions, { resource: "agent", action: "manage" }], disabled: o.locked || !o.can("manage") || unavailable,
    onSave: values => o.dispatch(target ? `/agent/goals/${encodeURIComponent(target.id)}${inputRequest ? "/input" : "/update"}` : "/agent/goals", () => {
      const value = { operationId: crypto.randomUUID(), definition: definition(values) };
      return target ? inputRequest ? AnswerCrmAgentGoalSchema.parse({ ...value, expectedRevision: target.revision, reason: values.reason, questionKey: inputRequest.key, answer: values.answer })
        : SaveCrmAgentGoalSchema.parse({ ...value, expectedRevision: target.revision, reason: values.reason }) : CreateCrmAgentGoalSchema.parse(value);
    }, target ? "updated" : "created") });
  const disabled = editor.busy || o.locked || !o.can("manage") || unavailable, current = goal?.definition;
  const initial: Values = { name: current?.name ?? "", mode: current?.mode ?? "maintenance", objective: current?.objective ?? "", subjects: current?.subjects.map(sourceKey) ?? [],
    deadline: local(current?.deadline ?? null), successKind: current?.success?.kind, successTarget: current?.success?.target,
    limits: current?.limits ?? { steps: null, modelCalls: null, modelTokens: null, replans: null, sourceQueries: null, outboundMessages: null },
    allowedTools: current?.allowedTools ?? [], exclusions: current?.exclusions.join("\n") ?? "", stopConditions: current?.stopConditions.join("\n") ?? "", reason: "",
    boundary: goalBoundaryValues(current?.boundary), answer: "" };
  return <Form form={form} layout="vertical" initialValues={initial} {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || Boolean(o.journal.pending)} busy={editor.busy || o.busy} />
    <RecordDetailStack>{inputRequest && <Alert type="info" title={o.text("本次需要补充的问题", "Current clarification")} description={inputRequest.question} />}
    {options.data?.boundaryEditing === "unavailable" && <Alert type="warning" title={o.text("当前安装尚未提供目标边界编辑", "Goal boundary editing is unavailable in this installation")}
      description={o.text("请先沿原部署流程准备兼容数据和范围观察；这里不能通过保存草稿修复安装。", "Prepare compatible data and scope observation through the original deployment flow. Saving a draft cannot repair the installation.")} />}
    <QueryState loading={options.isFetching || segments.isFetching} error={options.error || segments.error} onRetry={async () => {
      const result = await options.refetch(); if (result.error) throw result.error; if (segmentsAllowed) { const next = await segments.refetch(); if (next.error) throw next.error; }
    }}>{null}</QueryState><FormSection title={o.text("业务目标", "Business goal")}>
      <Form.Item name="name" label={o.text("名称", "Name")} rules={[{ required: true }, { max: 100 }]}><Input disabled={disabled} maxLength={100} /></Form.Item>
      <Form.Item name="mode" label={o.text("模式", "Mode")} rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: "acquisition", label: o.text("自动获客", "Acquisition") }, { value: "maintenance", label: o.text("客户维护", "Maintenance") }]} /></Form.Item>
      <Form.Item name="objective" label={o.text("你希望达成什么", "What do you want to achieve?")} rules={[{ required: true }, { max: 4000 }]}><Input.TextArea rows={4} disabled={disabled} maxLength={4000} /></Form.Item>
    </FormSection><FormSection title={o.text("研究范围", "Research scope")}>
      <ListFilterBar><ListFilterItem width="search"><Input value={search} maxLength={160} disabled={o.busy} onChange={event => setSearch(event.target.value)} placeholder={o.text("搜索本人客户或线索", "Search your customers or leads")} /></ListFilterItem>
        <ActionButton label={o.text("查找", "Search")} disabled={o.busy} onAction={async () => { setAppliedSearch(search.trim()); }} /></ListFilterBar>
      <QueryState loading={candidates.isFetching} error={candidates.error} onRetry={() => candidates.refetch()}>{null}</QueryState>
      <Form.Item name="subjects" label={o.text("选定对象", "Selected subjects")} rules={[{ type: "array", max: 20 }]} help={o.text("每类显示最多30个当前获权候选，可搜索。最多选择20个对象。", "Search current authorized candidates; up to 30 per type and 20 selections.")}>
        <Select mode="multiple" disabled={disabled || candidates.isFetching} options={[...available].map(([value, item]) => ({ value, label: item.label }))} />
      </Form.Item><Form.Item name="allowedTools" label={o.text("允许的研究工具", "Allowed research tools")}><Select mode="multiple" disabled={disabled} options={Object.entries(tools).map(([value, label]) => ({ value, label: o.text(label[0], label[1]) }))} /></Form.Item>
      <Form.Item name="exclusions" label={o.text("排除条件（每行一条）", "Exclusions, one per line")}><Input.TextArea rows={2} disabled={disabled} maxLength={1700} /></Form.Item>
    </FormSection><FormSection title={o.text("成功口径与停止边界", "Success and stop conditions")}>
      <Form.Item name="deadline" label={o.text("截止时间（本机时区）", "Deadline in local time")}><Input type="datetime-local" disabled={disabled} /></Form.Item>
      <Form.Item name="successKind" label={o.text("成功口径", "Success measure")}><Select allowClear disabled={disabled} options={[{ value: "leads_admitted", label: o.text("接纳线索", "Leads admitted") },
        { value: "customer_followups", label: o.text("客户跟进", "Customer follow-ups") }, { value: "manual_review", label: o.text("人工复核", "Manual reviews") }]} /></Form.Item>
      <Form.Item name="successTarget" label={o.text("目标数量", "Target count")} dependencies={["successKind"]} rules={[{ validator: (_rule, value: unknown) =>
        form.getFieldValue("successKind") && (value === undefined || value === null || value === "") ? Promise.reject(new Error(o.text("已选择成功口径，请填写目标数量", "Enter a target count for the selected measure"))) : Promise.resolve() }]}>
        <Input type="number" min={1} max={1000} disabled={disabled} /></Form.Item>
      {Object.entries(limitFields).map(([key, label]) => <Form.Item key={key} name={["limits", key]} label={o.text(label[0], label[1])}><Input type="number" min={label[2]} max={label[3]} disabled={disabled} /></Form.Item>)}
      <Form.Item name="stopConditions" label={o.text("停止条件（每行一条）", "Stop conditions, one per line")}><Input.TextArea rows={3} disabled={disabled} maxLength={2500} /></Form.Item>
      {target && <Form.Item name="reason" label={o.text("修改原因", "Reason for change")} rules={[{ required: true }, { max: 240 }]}><Input disabled={disabled} maxLength={240} /></Form.Item>}
      {inputRequest && <Form.Item name="answer" label={o.text("补充说明，并核定对应字段", "Answer and confirm the corresponding fields")} rules={[{ required: true }, { max: 1000 }]}><Input.TextArea disabled={disabled} rows={2} maxLength={1000} /></Form.Item>}
    </FormSection><AgentGoalBoundaryFields disabled={disabled} options={options.error ? undefined : options.data} segments={segments.error ? [] : segments.data ?? []} text={o.text} />
    <Alert type="info" title={o.text("保存目标和计划草稿", "Save goal and plan drafts")} description={o.text("缺项可以稍后补充。当前模型规划、批准和执行尚未接通，保存不会获客或发送消息。", "You can fill missing details later. Model planning, approval and execution are unavailable; saving does not discover prospects or send messages.")} />
    <SaveButton form={form} label={o.text("保存目标草稿", "Save goal draft")} disabled={disabled} onSave={editor.submit} />
    <ConfirmAction label={o.text("取消填写", "Cancel editing")} prompt={o.text("放弃尚未保存的修改？", "Discard unsaved changes?")} disabled={editor.busy || o.busy} onConfirm={async () => { form.resetFields(); editor.markClean(); close(); }} />
    </RecordDetailStack></Form>;
}
function Goals() {
  const o = useAgentGoalOperation(), [archived, setArchived] = useState(false), [before, setBefore] = useState<{ id: string; createdAt: string }>();
  const query = useQuery({ queryKey: [...o.queryKey, "agent-goals", archived, before], enabled: o.can("read"), retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async () => CrmAgentGoalPageSchema.parse(await o.request("/agent/goals/query", { method: "post", data: { includeArchived: archived, before } })) });
  const rows = query.error || !o.can("read") ? [] : query.data?.rows ?? [];
  return <CorePage actions={[...(o.can("manage") ? [{ id: "new-agent-goal", label: o.text("新建目标", "New goal"), kind: "open" as const, emphasis: "primary" as const, open: () => o.open("agent-goal-create") }] : []),
    { id: "locate-agent-goals", label: o.text("定位与修复范围", "Locate and repair scope"), kind: "navigate", to: { coreId: "crm", pageId: "agent-goal-repairs" } }]}>
    <AgentGoalFeedback operation={o} /><ListSection title={o.text("本人 Agent 目标", "My Agent goals")}><ListFilterBar><ListFilterItem><Select value={archived ? "all" : "draft"}
      options={[{ value: "draft", label: o.text("草稿", "Drafts") }, { value: "all", label: o.text("含归档", "Include archived") }]} onChange={value => { setArchived(value === "all"); setBefore(undefined); }} /></ListFilterItem>
      <ActionButton label={o.text("重新读取", "Reload")} onAction={async () => { const result = await query.refetch(); if (result.error) throw result.error; }} /></ListFilterBar>
      <QueryState loading={query.isFetching} error={query.error} onRetry={() => query.refetch()}>
        <Table rowKey={row => row.goal.id} pagination={false} dataSource={rows} columns={[{ title: o.text("目标", "Goal"), render: (_value, row) => <DataTableText primary={row.goal.definition.name} secondary={row.goal.definition.mode === "acquisition" ? o.text("获客", "Acquisition") : o.text("维护", "Maintenance")} /> },
          { title: o.text("状态", "State"), render: (_value, row) => row.goal.state === "archived" ? o.text("已归档", "Archived") : row.missing.length ? o.text("待补充", "Needs details") : o.text("草稿，执行未接通", "Draft; execution unavailable") },
          { title: o.text("修订", "Revision"), render: (_value, row) => row.goal.revision }, { title: o.text("操作", "Actions"), render: (_value, row) => <Button onClick={() => o.open("agent-goal-detail", { goalId: row.goal.id })}>{o.text("查看", "View")}</Button> }]} />
      </QueryState><RecordDetailStack><Button disabled={!before} onClick={() => setBefore(undefined)}>{o.text("回到首批", "First page")}</Button>
        <Button disabled={Boolean(query.error) || !query.data?.next} onClick={() => setBefore(query.data!.next!)}>{o.text("下一批", "Next page")}</Button></RecordDetailStack>
    </ListSection></CorePage>;
}
function GoalHistory({ operation: o, id, revision }: { operation: AgentGoalOperation; id: string; revision: number }) {
  const [before, setBefore] = useState<number>();
  const history = useQuery({ queryKey: [...o.queryKey, "agent-goal-history", id, revision, before], enabled: o.can("read"), retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async () => CrmAgentGoalHistorySchema.parse(await o.request(`/agent/goals/${encodeURIComponent(id)}/history`, { method: "post", data: { before } })) });
  return <ListSection title={o.text("版本历史", "Version history")}><QueryState loading={history.isFetching} error={history.error} onRetry={() => history.refetch()}>
    <Table rowKey="revision" pagination={false} dataSource={history.error || !o.can("read") ? [] : history.data?.rows ?? []} columns={[{ title: o.text("修订", "Revision"), dataIndex: "revision" },
      { title: o.text("动作", "Action"), render: (_value, row) => ({ created: o.text("新建目标", "Created"), updated: o.text("修改或补充目标", "Updated or clarified"), plan_saved: o.text("保存计划草稿", "Plan draft saved"), archived: o.text("归档草稿", "Archived") })[row.action] },
      { title: o.text("计划版本", "Plan version"), dataIndex: "planVersion" }, { title: o.text("记录时间", "Recorded at"), render: (_value, row) => new Date(row.at).toLocaleString(o.locale) }]} />
  </QueryState><RecordDetailStack><Button disabled={!before || history.isFetching} onClick={() => setBefore(undefined)}>{o.text("最新版本", "Latest versions")}</Button>
    <Button disabled={Boolean(history.error) || history.isFetching || !history.data?.next} onClick={() => setBefore(history.data!.next!)}>{o.text("更早版本", "Earlier versions")}</Button></RecordDetailStack></ListSection>;
}
function Repairs() {
  const o = useAgentGoalOperation(), [before, setBefore] = useState<{ id: string; createdAt: string }>();
  const query = useQuery({ queryKey: [...o.queryKey, "agent-goal-locators", before], enabled: o.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false,
    meta: { liveRefresh: false }, queryFn: async () => CrmAgentGoalLocatorPageSchema.parse(await o.request("/agent/goals/locators/query", { method: "post", data: { before, includeArchived: true } })) });
  return <CorePage actions={[{ id: "back-to-goals", label: o.text("返回目标", "Back to goals"), kind: "navigate", to: { coreId: "crm", pageId: "agent-goals" } }]}><AgentGoalFeedback operation={o} />
    <Alert type="info" title={o.text("本人目标的最小定位", "Minimal locations for your goals")}
      description={o.text("范围失效的目标仅显示编号和修订。修复时重新填写当前获权范围，不回读旧目标或客户正文。", "Goals with invalid sources expose only IDs and revisions. Repair by entering a current authorized scope; old goal and customer text is not returned.")} />
    <QueryState loading={query.isFetching} error={query.error} onRetry={() => query.refetch()}><Table rowKey="id" pagination={false}
      dataSource={query.error || !o.can("read") ? [] : query.data?.rows ?? []} columns={[{ title: o.text("目标编号", "Goal ID"), dataIndex: "id" }, { title: o.text("修订", "Revision"), dataIndex: "revision" },
        { title: o.text("范围", "Scope"), render: (_value, row) => row.scopeStatus === "current" ? o.text("当前可读", "Current") : o.text("须重新选择", "Reselection required") },
        { title: o.text("状态", "State"), render: (_value, row) => row.state === "draft" ? o.text("草稿", "Draft") : o.text("已归档", "Archived") },
        { title: o.text("修改时间", "Updated"), render: (_value, row) => new Date(row.updatedAt).toLocaleString(o.locale) },
        { title: o.text("操作", "Actions"), render: (_value, row) => <Button onClick={() => o.open("agent-goal-repair", { goalId: row.id })}>{o.text("定位详情", "Location details")}</Button> }]} /></QueryState>
    <RecordDetailStack><Button disabled={!before} onClick={() => setBefore(undefined)}>{o.text("回到首批", "First page")}</Button>
      <Button disabled={Boolean(query.error) || !query.data?.next} onClick={() => setBefore(query.data!.next!)}>{o.text("下一批", "Next page")}</Button></RecordDetailStack>
  </CorePage>;
}
function Repair({ id }: { id: string }) {
  const o = useAgentGoalOperation(id), [editing, setEditing] = useState(false);
  const query = useQuery({ queryKey: [...o.queryKey, "agent-goal-locator", id], enabled: o.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false,
    meta: { liveRefresh: false }, queryFn: async () => CrmAgentGoalLocatorSchema.parse(await o.request(`/agent/goals/${encodeURIComponent(id)}/locator`)) });
  const current = query.error || !o.can("read") || o.confirmed ? undefined : query.data;
  const reload = async () => { const result = await query.refetch(); if (result.error) throw result.error; o.reset(); setEditing(false); };
  return <CorePage><AgentGoalFeedback operation={o} />{o.confirmed && <ActionButton label={o.text("读取最新定位", "Read current location")} disabled={o.busy} onAction={reload} />}
    <QueryState loading={query.isFetching} error={query.error} onRetry={reload}>{current && <RecordDetailLayout title={o.text("目标范围定位", "Goal scope location")} onBack={() => o.open("agent-goal-repairs")}><RecordDetailStack>
      <RecordFacts items={[{ key: "id", label: o.text("目标编号", "Goal ID"), value: current.id }, { key: "revision", label: o.text("修订", "Revision"), value: current.revision },
        { key: "scope", label: o.text("当前范围", "Current scope"), value: current.scopeStatus === "current" ? o.text("可按原入口读取", "Readable at the original entry") : o.text("必须重新选择", "Reselection required") }]} />
      {current.scopeStatus === "current" && <Button onClick={() => o.open("agent-goal-detail", { goalId: id })}>{o.text("读取当前目标", "Read current goal")}</Button>}
      {current.state === "draft" && o.can("manage") && (editing ? <Editor key={current.revision} operation={o} target={current} close={() => setEditing(false)} /> : <RecordDetailStack>
        <Button disabled={o.locked} onClick={() => setEditing(true)}>{o.text("重新填写目标与获权范围", "Re-enter goal and authorized scope")}</Button>
        <ConfirmAction label={o.text("归档未执行草稿", "Archive unexecuted draft")} tone="danger" disabled={o.locked}
          prompt={o.text("仅归档这个本人未执行目标，保留原版本和收据？", "Archive this unexecuted goal and preserve its versions and receipts?")}
          onConfirm={() => o.dispatch(`/agent/goals/${encodeURIComponent(id)}/archive`, () => ArchiveCrmAgentGoalSchema.parse({ operationId: crypto.randomUUID(), expectedRevision: current.revision, reason: "本人明确归档原范围未执行目标" }), "archived")} />
      </RecordDetailStack>)}<GoalHistory key={current.revision} operation={o} id={id} revision={current.revision} />
    </RecordDetailStack></RecordDetailLayout>}</QueryState></CorePage>;
}
function Detail({ id }: { id: string }) {
  const o = useAgentGoalOperation(id), [editing, setEditing] = useState(false), [answering, setAnswering] = useState(false);
  const query = useQuery({ queryKey: [...o.queryKey, "agent-goal", id], enabled: o.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false,
    meta: { liveRefresh: false }, queryFn: async () => CrmAgentGoalReadSchema.parse(await o.request(`/agent/goals/${encodeURIComponent(id)}`)) });
  const current = query.error || !o.can("read") || o.confirmed ? undefined : query.data;
  const reload = async () => { const result = await query.refetch(); if (result.error) throw result.error; o.reset(); setEditing(false); setAnswering(false); };
  return <CorePage actions={[{ id: "repair-goal-scope", label: o.text("定位与修复范围", "Locate and repair scope"), kind: "navigate", to: { coreId: "crm", pageId: "agent-goal-repair", params: { goalId: id } } }]}>
    <AgentGoalFeedback operation={o} />{o.confirmed && <ActionButton label={o.text("读取最新目标", "Read current goal")} disabled={o.busy} onAction={reload} />}
    <QueryState loading={query.isFetching} error={query.error} onRetry={reload}>{current && <RecordDetailLayout title={current.goal.definition.name} onBack={() => o.open("agent-goals")}><RecordDetailStack>
      <RecordFacts items={[{ key: "name", label: o.text("名称", "Name"), value: current.goal.definition.name }, { key: "mode", label: o.text("模式", "Mode"), value: current.goal.definition.mode === "acquisition" ? o.text("获客", "Acquisition") : o.text("维护", "Maintenance") },
        { key: "state", label: o.text("状态", "State"), value: current.goal.state === "archived" ? o.text("已归档", "Archived") : o.text("草稿", "Draft") }, { key: "revision", label: o.text("修订", "Revision"), value: current.goal.revision },
        { key: "objective", label: o.text("目标", "Objective"), value: current.goal.definition.objective }, { key: "deadline", label: o.text("截止时间", "Deadline"), value: current.goal.definition.deadline ? new Date(current.goal.definition.deadline).toLocaleString(o.locale) : o.text("待补充", "Missing") }]} />
      <Alert type="info" title={o.text("模型规划与执行尚未接通", "Model planning and execution are unavailable")} description={current.missing.length ? o.text("仍需补充：", "Missing: ") + current.missing.map(key => o.text(missingLabels[key][0], missingLabels[key][1])).join("、") : o.text("目标边界已填写，仍须后续接通模型、批准及真实执行。", "Goal details are filled; model, approval and execution still need integration.")} />
      {current.goal.definition.boundary && <RecordFacts items={[{ key: "scope", label: o.text("范围类型", "Scope type"), value: ({ selected: o.text("明确选定对象", "Selected records"), discovery: o.text("受控发现画像", "Discovery profile"), segment: o.text("本人维护分群", "My maintenance segment") })[current.goal.definition.boundary.scope.kind] },
        { key: "review", label: o.text("下次复核", "Next review"), value: current.goal.definition.boundary.review ? new Date(current.goal.definition.boundary.review.nextAt).toLocaleString(o.locale) : o.text("待补充", "Missing") },
        { key: "outreach", label: o.text("联系边界", "Contact boundary"), value: current.goal.definition.boundary.outreach ? o.text("已填写，仍须原批准和执行资格", "Specified; original approval and execution authority still required") : o.text("暂不开放外发", "No outbound channel") },
        { key: "human", label: o.text("人工处理", "Human handling"), value: current.goal.definition.boundary.human ? o.text("由当前本人处理", "Handled by the current owner") : o.text("待补充", "Missing") }]} />}
      {current.inputRequest && !editing && <Alert type="info" title={o.text("先补充这一项", "Clarify this item first")} description={<RecordDetailStack><span>{current.inputRequest.question}</span>
        {o.can("manage") && <Button disabled={o.locked} onClick={() => { setAnswering(true); setEditing(true); }}>{o.text("回答并核定目标字段", "Answer and confirm goal fields")}</Button>}</RecordDetailStack>} />}
      {current.goal.inputAnswer && <Alert type="info" title={o.text("本次受权修订的补充说明", "Clarification for the current authorized revision")} description={current.goal.inputAnswer.note} />}
      {editing ? <Editor key={current.goal.revision} operation={o} goal={current.goal} inputRequest={answering ? current.inputRequest ?? undefined : undefined}
        close={() => { setEditing(false); setAnswering(false); }} /> : current.goal.state === "draft" && o.can("manage") && <Button disabled={o.locked} onClick={() => { setAnswering(false); setEditing(true); }}>{o.text("编辑目标", "Edit goal")}</Button>}
      {!editing && current.goal.state === "draft" && o.can("manage") && <RecordDetailStack><ConfirmAction label={o.text("保存研究计划草稿", "Save research plan draft")} disabled={o.locked || !current.goal.definition.subjects.length
        || current.goal.definition.subjects.length > (current.goal.definition.limits.steps ?? 0) || current.goal.definition.subjects.some(subject => !current.goal.definition.allowedTools.includes(subject.objectType === "customer" ? "crm.customer.context.read" : "crm.lead.context.read"))}
        prompt={o.text("为选定对象保存资料研究步骤？仅保存候选，不调用工具或模型。", "Save research steps for selected subjects? This stores a draft without invoking tools or models.")}
        onConfirm={() => o.dispatch(`/agent/goals/${encodeURIComponent(id)}/plan`, () => SaveCrmAgentPlanSchema.parse({ operationId: crypto.randomUUID(), expectedRevision: current.goal.revision, reason: "本人确认的研究计划草稿",
          steps: current.goal.definition.subjects.map((subject, index) => ({ id: `research_${index + 1}`, subject, toolCode: subject.objectType === "customer" ? "crm.customer.context.read" : "crm.lead.context.read", dependsOn: [], reason: "读取目标明确选择的当前资料" })) }), "plan_saved")} />
        <ConfirmAction label={o.text("归档草稿", "Archive draft")} tone="danger" disabled={o.locked} prompt={o.text("归档这个未执行目标，并保留原版本和收据？", "Archive this unexecuted goal and retain its versions and receipts?")}
          onConfirm={() => o.dispatch(`/agent/goals/${encodeURIComponent(id)}/archive`, () => ArchiveCrmAgentGoalSchema.parse({ operationId: crypto.randomUUID(), expectedRevision: current.goal.revision, reason: "本人明确归档未执行目标" }), "archived")} />
      </RecordDetailStack>}
      {current.goal.plan && <ListSection title={o.text("候选研究计划", "Draft research plan")}><Table rowKey="id" pagination={false} dataSource={current.goal.plan.steps} columns={[{ title: o.text("步骤", "Step"), dataIndex: "id" },
        { title: o.text("工具", "Tool"), render: (_value, row) => o.text(tools[row.toolCode][0], tools[row.toolCode][1]) }, { title: o.text("依据", "Reason"), dataIndex: "reason" }]} /></ListSection>}
      <GoalHistory key={current.goal.revision} operation={o} id={id} revision={current.goal.revision} />
    </RecordDetailStack></RecordDetailLayout>}</QueryState></CorePage>;
}
function Create() { const o = useAgentGoalOperation(); return <CorePage><AgentGoalFeedback operation={o} />{o.can("manage") && !o.confirmed && <Editor operation={o} close={() => o.open("agent-goals")} />}</CorePage>; }
function GoalPage() {
  const host = useCorePageHost(), session = useAdminSession(), id = host.params?.goalId;
  const key = JSON.stringify([host.lifetimeKey, session.tenant?.tenantId, session.user?.id, host.page.definition.id, id]);
  return host.page.definition.id === "agent-goal-create" ? <Create key={key} /> : host.page.definition.id === "agent-goal-repairs" ? <Repairs key={key} />
    : id && host.page.definition.id === "agent-goal-repair" ? <Repair key={key} id={id} /> : id ? <Detail key={key} id={id} /> : <Goals key={key} />;
}
export function crmAgentGoalPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "agent-goals", path: "/agent/goals", title: { default: "CRM Agent目标", translations: { "en-US": "CRM Agent goals" } }, menu: { order: 90 }, permissions, component: GoalPage },
    { id: "agent-goal-create", path: "/agent/goals/new", parent: "agent-goals", title: { default: "新建目标", translations: { "en-US": "New goal" } }, permissions: [...permissions, { resource: "agent", action: "manage" }], component: GoalPage },
    { id: "agent-goal-repairs", path: "/agent/goals/repair", parent: "agent-goals", title: { default: "目标定位与范围修复", translations: { "en-US": "Goal locations and scope repair" } }, permissions, component: GoalPage },
    { id: "agent-goal-repair", path: "/agent/goals/:goalId/repair", parent: "agent-goal-repairs", title: { default: "目标范围定位", translations: { "en-US": "Goal scope location" } }, permissions, component: GoalPage },
    { id: "agent-goal-detail", path: "/agent/goals/:goalId", parent: "agent-goals", title: { default: "Agent目标", translations: { "en-US": "Agent goal" } }, permissions, component: GoalPage }];
}
