/** 分群只贡献业务正文与真实命令；复用底座表单、列表、动作及会话，浏览器仅保存原操作编号。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isCoreVersionSupported, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, CoreList, UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { readSettingsReference, retainSettingsReference, clearSettingsReference } from "@rental-os/platform-admin/forms";
import { ActionButton, Alert, Button, Checkbox, DataTableText, Form, FormSection, Input, QueryState,
  RecordDetailStack, RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmIdSchema, CrmCustomerOptionsSchema, CrmSegmentInputSchema, CreateCrmSegmentSchema, UpdateCrmSegmentSchema,
  PublishCrmSegmentSchema, DisableCrmSegmentSchema, CrmSegmentPageSchema, CrmSegmentReadSchema, CrmSegmentPreviewSchema,
  CrmSegmentMemberPageSchema, CrmSegmentReceiptSchema, CrmSegmentReceiptLookupSchema, type CrmSegment, type CrmSegmentInput,
  type CrmSegmentReceipt } from "@rental-os/crm-core/contracts";
import type { z } from "zod";
type Reference = { operationId: string };
const parseReference = (input: unknown): Reference | null => {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("operationId" in input)) return null;
  const value = CrmIdSchema.safeParse(input.operationId); return value.success ? { operationId: value.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const permissions = [{ resource: "segment", action: "read" }, { resource: "customer", action: "read" }];
function useSegmentOperation(id?: string) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const available = Boolean(host.binding && isCoreVersionSupported(host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.7.0" }));
  const key = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "segment", id ?? "new"]);
  const read = () => readSettingsReference(storage(), key, parseReference);
  const [journal, setJournal] = useState(read), [busy, setBusy] = useState(false), [confirmed, setConfirmed] = useState<CrmSegmentReceipt>(), alive = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === null || event.key === key) setJournal(read()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [key]);
  const can = (action: "read" | "manage" | "publish") => available && session.user?.permissions?.includes(`crm:segment:${action}`) === true
    && (action !== "publish" || ["crm:segment:run", "crm:automation:read", "crm:automation:publish", "crm:automation:run"]
      .every(code => session.user?.permissions?.includes(code)))
    && host.canAccess(CRM_CORE_ID, [...permissions, { resource: "segment", action }]);
  const accept = async (reference: Reference, result: CrmSegmentReceipt) => {
    if (result.operationId !== reference.operationId || id && result.segmentId !== id) throw Error("CRM original segment receipt mismatch");
    if (!alive.current) return; clearSettingsReference(storage(), key, reference); setJournal(read()); setConfirmed(result);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error("CRM safe segment submission unavailable"); setBusy(true);
    try { return await navigator.locks.request(key, { ifAvailable: true }, async lock => { if (!lock || !alive.current) throw Error("CRM original segment operation unavailable"); return work(); }); }
    finally { if (alive.current) setBusy(false); }
  };
  const dispatch = (action: "manage" | "publish", path: string, make: () => { operationId: string }) => run(async () => {
    const current = read(); if (current.pending || current.blocked || !can(action)) throw Error("CRM segment requires current access and original reconciliation");
    const command = make(), reference = { operationId: command.operationId }; retainSettingsReference(storage(), key, reference); const saved = read(); setJournal(saved);
    if (saved.blocked || saved.pending?.operationId !== reference.operationId) throw Error("CRM original segment journal unavailable");
    let result: CrmSegmentReceipt;
    try { result = CrmSegmentReceiptSchema.parse(await request(path, { method: "post", data: command, retryAuthentication: false })); }
    catch (error) { const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
      if (alive.current && (response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
        || response?.status === 409 && ["state_conflict", "revision_conflict"].includes(response.data?.code ?? ""))) {
        clearSettingsReference(storage(), key, reference); setJournal(read());
      } throw error;
    }
    await accept(reference, result); return result;
  });
  const reconcile = () => run(async () => {
    const current = read(); setJournal(current); if (!current.pending || current.blocked || !can("read")) throw Error("CRM original segment reference unavailable");
    const result = CrmSegmentReceiptLookupSchema.parse(await request(`/segment-operations/${encodeURIComponent(current.pending.operationId)}/read`,
      { method: "post", data: {}, retryAuthentication: false }));
    if (result.status !== "recorded") throw Error("CRM original segment result remains unresolved"); await accept(current.pending, result.receipt); return result;
  });
  return { host, request, queryKey, journal, busy, confirmed, dispatch, reconcile, can, available, isActive: () => alive.current,
    blocked: busy || Boolean(journal.pending) || journal.blocked, reset: () => setConfirmed(undefined) };
}
const states = { draft: ["草稿", "Draft"], active: ["已发布", "Published"], paused: ["已停用", "Disabled"] } as const;
const workers = { running: ["正在运行", "Running"], stopped: ["已停止", "Stopped"], disabled: ["未选装", "Disabled"], unavailable: ["不可用", "Unavailable"] } as const;
function Feedback({ operation }: { operation: ReturnType<typeof useSegmentOperation> }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  return <>{!operation.available && <Alert type="info" title={text("当前绑定未提供客户维护分群", "Customer maintenance segments unavailable on current binding")} />}
    {operation.journal.blocked && <Alert type="error" title={text("原操作引用不可恢复，请核对原记录", "Original reference unavailable; check original records")} />}
    {operation.journal.pending && <RecordDetailStack><Alert type="warning" title={text("原操作尚未核定", "Original operation unresolved")}
      description={text("先核对原结果，再继续修改或发布。", "Reconcile the original result before editing or publishing.")} />
      <ActionButton disabled={operation.busy || !operation.can("read")} onAction={operation.reconcile}
        label={text("核对原操作", "Reconcile original operation")} /></RecordDetailStack>}</>;
}
type Values = { name: string; kind?: string; lifecycle?: string; sourceId?: string; tags: string; maxCustomers: string; minimumAgeDays: string; sinceContactDays: string; reason: string };
const initialValues = (input?: CrmSegmentInput): Values => ({ name: input?.name ?? "", kind: input?.criteria.kind, lifecycle: input?.criteria.lifecycle,
  sourceId: input?.criteria.sourceId, tags: input?.criteria.tagsAll.join("\n") ?? "", maxCustomers: String(input?.maxCustomers ?? 100),
  minimumAgeDays: input?.criteria.minimumAgeDays ? String(input.criteria.minimumAgeDays) : "", sinceContactDays: input?.criteria.sinceContactDays ? String(input.criteria.sinceContactDays) : "", reason: "" });
const definitionFrom = (values: Values) => CrmSegmentInputSchema.parse({ name: values.name, maxCustomers: Number(values.maxCustomers), reentry: "once_per_version",
  criteria: { ...(values.kind ? { kind: values.kind } : {}), ...(values.lifecycle ? { lifecycle: values.lifecycle } : {}),
    ...(values.sourceId ? { sourceId: values.sourceId } : {}), tagsAll: values.tags.split(/\r?\n/).map(value => value.trim()).filter(Boolean),
    ...(values.minimumAgeDays.trim() ? { minimumAgeDays: Number(values.minimumAgeDays) } : {}),
    ...(values.sinceContactDays.trim() ? { sinceContactDays: Number(values.sinceContactDays) } : {}) } });
function Editor({ segment, operation, close }: { segment?: CrmSegment; operation: ReturnType<typeof useSegmentOperation>; close(): void }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh, [form] = Form.useForm<Values>();
  const [preview, setPreview] = useState<z.infer<typeof CrmSegmentPreviewSchema>>();
  const sources = useQuery({ queryKey: [...operation.queryKey, "segment-sources"], enabled: operation.can("manage"), retry: false,
    gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmCustomerOptionsSchema.parse(await operation.request("/customer-options", { signal })) });
  const editor = useCoreForm({ form, permissions: [...permissions, { resource: "segment", action: "manage" }],
    disabled: operation.blocked || !operation.can("manage"), onSave: async values => {
    const definition = definitionFrom(values), result = await operation.dispatch("manage", segment ? `/segments/${encodeURIComponent(segment.id)}/update` : "/segments", () =>
      segment ? UpdateCrmSegmentSchema.parse({ ...definition, operationId: crypto.randomUUID(), expectedRevision: segment.revision, reason: values.reason })
        : CreateCrmSegmentSchema.parse({ ...definition, operationId: crypto.randomUUID(), reason: values.reason }));
    return result;
  } });
  const disabled = editor.busy || operation.blocked || !operation.can("manage");
  const readPreview = async () => { const values = await form.validateFields(), definition = definitionFrom(values);
    if (disabled) throw Error("CRM segment preview unavailable");
    const result = CrmSegmentPreviewSchema.parse(await operation.request("/segments/preview", { method: "post", data: definition }));
    if (operation.isActive() && operation.can("manage") && JSON.stringify(definitionFrom(form.getFieldsValue(true))) === JSON.stringify(definition)) setPreview(result);
  };
  return <Form form={form} layout="vertical" initialValues={initialValues(segment?.definition)} {...editor.formProps}
    onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setPreview(undefined); }}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <RecordDetailStack><FormSection title={text("分群条件", "Segment criteria")}>
      <Form.Item name="name" label={text("名称", "Name")} rules={[{ required: true }]}><Input maxLength={100} disabled={disabled} /></Form.Item>
      <Form.Item name="kind" label={text("客户类型", "Customer type")}><Select allowClear disabled={disabled} options={[
        { value: "organization", label: text("企业", "Organization") }, { value: "person", label: text("个人", "Person") }]} /></Form.Item>
      <Form.Item name="lifecycle" label={text("生命周期", "Lifecycle")}><Select allowClear disabled={disabled} options={[
        { value: "prospect", label: text("潜在客户", "Prospect") }, { value: "customer", label: text("客户", "Customer") }, { value: "inactive", label: text("不活跃", "Inactive") }]} /></Form.Item>
      <Form.Item name="sourceId" label={text("来源", "Source")}><Select allowClear disabled={disabled || Boolean(sources.error)}
        options={sources.error ? [] : (sources.data?.sources ?? []).map(source => ({ value: source.id, label: source.name }))} /></Form.Item>
      <Form.Item name="tags" label={text("须同时具有的人工标签", "Required manual tags")} help={text("每行一个，与现有标签精确匹配。", "One per line, matched exactly against existing manual tags.")}>
        <Input.TextArea disabled={disabled} rows={3} /></Form.Item>
      <Form.Item name="minimumAgeDays" label={text("建档至少多少天", "Minimum days since creation")}><Input type="number" min={1} max={3650} disabled={disabled} /></Form.Item>
      <Form.Item name="sinceContactDays" label={text("距有效联系至少多少天", "Minimum days since effective contact")}
        help={text("核定销售活动和已确认邮件回复；从未联系时以建档时间为依据。", "Uses sales activities and confirmed replies; creation time is the baseline if never contacted.")}>
        <Input type="number" min={1} max={3650} disabled={disabled} /></Form.Item>
      <Form.Item name="maxCustomers" label={text("单次候选人数上限", "Candidate limit per evaluation")} rules={[{ required: true }]}><Input type="number" min={1} max={100} disabled={disabled} /></Form.Item>
      <Form.Item name="reason" label={text("保存原因", "Reason for saving")} rules={[{ required: true }]}><Input maxLength={240} disabled={disabled} /></Form.Item>
    </FormSection>
    <Alert type="info" title={text("同一版本每位客户只入组一次", "One entry per customer per version")}
      description={text("退出后不会自动重入。分群不会修改人工标签或恢复联系许可。", "Exited members do not re-enter automatically. Manual tags and contact permission stay under their original controls.")} />
    <ActionButton onAction={readPreview} disabled={disabled} label={text("预览当前名单", "Preview current matches")} />
    {preview && <Table rowKey="customerId" pagination={false} dataSource={preview.rows} columns={[
      { title: text("客户", "Customer"), dataIndex: "name" }, { title: text("联系时间依据", "Contact baseline"), dataIndex: "baselineAt" }]} />}
    <SaveButton form={form} onSave={editor.submit} disabled={disabled} label={text("保存草稿", "Save draft")} />
    <Button disabled={editor.busy || operation.busy} onClick={close}>{text("返回", "Back")}</Button></RecordDetailStack>
  </Form>;
}
function Publish({ segment, operation, worker }: { segment: CrmSegment; operation: ReturnType<typeof useSegmentOperation>; worker: keyof typeof workers }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [form] = Form.useForm<{ localTime: string; startsAt: string; endsAt: string; reason: string }>();
  const editor = useCoreForm({ form, permissions: [...permissions, { resource: "segment", action: "publish" }],
    disabled: operation.blocked || !operation.can("publish") || worker !== "running", onSave: values =>
    operation.dispatch("publish", `/segments/${encodeURIComponent(segment.id)}/publish`, () => PublishCrmSegmentSchema.parse({ operationId: crypto.randomUUID(),
      expectedRevision: segment.revision, draftHash: segment.definitionHash, localTime: values.localTime, weekdays: [0, 1, 2, 3, 4, 5, 6],
      startsAt: new Date(values.startsAt).toISOString(), endsAt: values.endsAt ? new Date(values.endsAt).toISOString() : null, reason: values.reason })) });
  const disabled = operation.blocked || editor.busy || !operation.can("publish") || worker !== "running";
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <FormSection title={text("发布每日计算", "Publish daily evaluation")}>
      <Form.Item name="localTime" label={text("每日时间（CRM业务时区）", "Daily time in CRM business time zone")} rules={[{ required: true }]}><Input type="time" disabled={disabled} /></Form.Item>
      <Form.Item name="startsAt" label={text("生效时间（本机时区）", "Starts at in this device time zone")} rules={[{ required: true }]}><Input type="datetime-local" disabled={disabled} /></Form.Item>
      <Form.Item name="endsAt" label={text("结束时间（可留空）", "Ends at (optional)")}><Input type="datetime-local" disabled={disabled} /></Form.Item>
      <Form.Item name="reason" label={text("发布原因", "Reason for publishing")} rules={[{ required: true }]}><Input maxLength={240} disabled={disabled} /></Form.Item>
      <SaveButton form={form} onSave={editor.submit} disabled={disabled} label={text("发布分群委托", "Publish segment delegation")} />
    </FormSection>
    {worker !== "running" && <Alert type="warning" title={text("执行者未运行，当前不能发布", "Worker not running; publication unavailable")} />}
  </Form>;
}
function Segments() {
  const operation = useSegmentOperation(), { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), host = operation.host;
  const queryKey = [...operation.queryKey, "segments", offset, limit];
  const query = useQuery({ queryKey, enabled: operation.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmSegmentPageSchema.parse(await operation.request("/segments/query", { method: "post", data: { offset, limit }, signal })) });
  return <CorePage actions={operation.can("manage") ? [{ id: "create-segment", kind: "navigate", label: text("新建分群", "New segment"), emphasis: "primary",
    permissions: [{ resource: "segment", action: "manage" }], to: { coreId: CRM_CORE_ID, pageId: "segment-create" } }] : []}>
    <Feedback operation={operation} />
    {operation.can("read") && <CoreList query={query} queryKey={queryKey} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: text("分群", "Segment"), render: (_, row: CrmSegment) => <DataTableText primary={row.definition.name} secondary={text("本人当前客户", "Currently owned customers")} /> },
      { title: text("状态", "State"), render: (_, row: CrmSegment) => text(states[row.state][0], states[row.state][1]) },
      { title: text("发布版本", "Published version"), render: (_, row: CrmSegment) => row.publication?.version ?? "—" },
      { title: text("操作", "Actions"), render: (_, row: CrmSegment) => <Button disabled={query.isFetching || Boolean(query.error)} onClick={() =>
        host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: "segment-detail", params: { segmentId: row.id } }))}>{text("查看", "View")}</Button> }
    ]} />}
  </CorePage>;
}
function Detail({ id }: { id: string }) {
  const operation = useSegmentOperation(id), { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [editing, setEditing] = useState(false), [includeExited, setIncludeExited] = useState(false), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const query = useQuery({ queryKey: [...operation.queryKey, "segment", id], enabled: operation.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmSegmentReadSchema.parse(await operation.request(`/segments/${encodeURIComponent(id)}/read`, { method: "post", data: {}, signal })) });
  const current = !query.error && !query.isFetching ? query.data?.segment : undefined;
  const memberKey = [...operation.queryKey, "segment-members", id, current?.publication?.version, offset, limit, includeExited];
  const members = useQuery({ queryKey: memberKey, enabled: Boolean(current?.publication) && operation.can("read"), retry: false,
    gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmSegmentMemberPageSchema.parse(await operation.request(`/segments/${encodeURIComponent(id)}/members/query`,
      { method: "post", data: { offset, limit, includeExited }, signal })) });
  useEffect(() => { if (!operation.confirmed) return; setEditing(false); setOffset(0); operation.reset(); void query.refetch(); }, [operation.confirmed?.operationId]);
  const actions = [{ id: "back", kind: "navigate" as const, label: text("返回分群", "Back to segments"), to: { coreId: CRM_CORE_ID, pageId: "segments" } },
    ...(current && !editing && current.state !== "active" && operation.can("manage") ? [{ id: "edit", kind: "open" as const, label: text("编辑条件", "Edit criteria"), open: () => setEditing(true) }] : []),
    ...(current?.state === "active" && operation.can("publish") ? [{ id: "disable", kind: "command" as const, label: text("停用分群", "Disable segment"),
      confirmation: text("停用后不再建立入组事实，历史记录保留。", "Stop creating membership facts while retaining history."), disabled: operation.blocked,
      execute: () => operation.dispatch("publish", `/segments/${encodeURIComponent(id)}/disable`, () => DisableCrmSegmentSchema.parse({ operationId: crypto.randomUUID(),
        expectedRevision: current.revision, reason: text("本人明确停用分群", "Owner explicitly disabled segment") })) }] : [])];
  return <CorePage actions={actions}><Feedback operation={operation} />
    {operation.can("read") && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch()}>
      {current && <RecordDetailStack>
        <RecordFacts items={[{ key: "name", label: text("名称", "Name"), value: current.definition.name }, { key: "state", label: text("状态", "State"), value: text(states[current.state][0], states[current.state][1]) },
          { key: "worker", label: text("执行者", "Worker"), value: text(workers[query.data!.worker][0], workers[query.data!.worker][1]) }, { key: "version", label: text("版本", "Version"), value: current.publication?.version ?? "—" },
          { key: "time-zone", label: text("业务时区", "Business time zone"), value: current.publication?.schedule.timeZone ?? "—" }]} />
        <Alert type="info" title={text("入组依据按当前权限核定", "Membership facts use current authorization")}
          description={text("名单只用于维护分析。后续跟进仍须当前对象、联系许可、审核和频率检查。", "The segment supports maintenance analysis. Follow-up still requires current object access, contact eligibility, review and frequency checks.")} />
        {editing ? <Editor key={current.revision} segment={current} operation={operation} close={() => setEditing(false)} />
          : <RecordFacts items={[{ key: "kind", label: text("客户类型", "Customer type"), value: current.definition.criteria.kind === "person" ? text("个人", "Person")
              : current.definition.criteria.kind === "organization" ? text("企业", "Organization") : text("所有类型", "All types") },
            { key: "lifecycle", label: text("生命周期", "Lifecycle"), value: current.definition.criteria.lifecycle === "prospect" ? text("潜在客户", "Prospect")
              : current.definition.criteria.lifecycle === "customer" ? text("客户", "Customer") : current.definition.criteria.lifecycle === "inactive" ? text("不活跃", "Inactive") : text("所有阶段", "All stages") },
            { key: "source", label: text("来源", "Source"), value: current.definition.criteria.sourceId ?? text("所有来源", "All sources") },
            { key: "tags", label: text("人工标签", "Manual tags"), value: current.definition.criteria.tagsAll.join("、") || "—" },
            { key: "minimum-age", label: text("最少建档天数", "Minimum age in days"), value: current.definition.criteria.minimumAgeDays ?? "—" },
            { key: "since-contact", label: text("最少未联系天数", "Minimum days since contact"), value: current.definition.criteria.sinceContactDays ?? "—" },
            { key: "limit", label: text("单次候选人数上限", "Candidate limit per evaluation"), value: current.definition.maxCustomers }]} />}
        {current.publication && current.publication.definitionHash !== current.definitionHash && <Alert type="info"
          title={text("下方成员仍属于原发布条件", "Members below retain the original published criteria")}
          description={text("当前修改尚未发布。发布新版本后重新入组，原版本的历史依据保留。", "Draft changes are unpublished. A new publication creates new membership facts while retaining the original version.")} />}
        {!editing && current.state !== "active" && operation.can("publish") && <Publish key={current.revision} segment={current} operation={operation} worker={query.data!.worker} />}
        {current.publication && <>
          <Checkbox checked={includeExited} onChange={event => { setIncludeExited(event.target.checked); setOffset(0); }}>{text("包含本人历史退出记录", "Include owned exited members")}</Checkbox>
          <CoreList query={members} queryKey={memberKey} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
            { title: text("客户", "Customer"), dataIndex: "name" },
            { title: text("当前条件", "Current criteria"), render: (_, row: { currentlyMatches: boolean }) => row.currentlyMatches ? text("符合", "Matches") : text("不符合", "Does not match") },
            { title: text("入组时间", "Entered at"), dataIndex: "enteredAt" }, { title: text("退出时间", "Exited at"), dataIndex: "exitedAt" },
            { title: text("联系时间依据", "Contact baseline"), dataIndex: "baselineAt" }
          ]} />
        </>}
      </RecordDetailStack>}
    </QueryState>}
  </CorePage>;
}
function Create() {
  const operation = useSegmentOperation();
  useEffect(() => { const result = operation.confirmed; if (result) operation.host.navigate(resolveCorePageLocation(operation.host.pages,
    { coreId: CRM_CORE_ID, pageId: "segment-detail", params: { segmentId: result.segmentId } })); }, [operation.confirmed?.operationId]);
  return <CorePage><Feedback operation={operation} />{operation.can("manage") && <Editor operation={operation} close={() => operation.host.navigate(resolveCorePageLocation(operation.host.pages,
    { coreId: CRM_CORE_ID, pageId: "segments" }))} />}</CorePage>;
}
function SegmentPage() {
  const host = useCorePageHost(), session = useAdminSession(), id = host.params?.segmentId;
  const key = JSON.stringify([host.lifetimeKey, session.tenant?.tenantId, session.user?.id, host.page.definition.id, id]);
  return host.page.definition.id === "segment-create" ? <Create key={key} /> : id ? <Detail key={key} id={id} /> : <Segments key={key} />;
}
export function crmSegmentPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "segments", path: "/segments", title: { default: "客户维护分群", translations: { "en-US": "Customer maintenance segments" } }, menu: { order: 85 }, permissions, component: SegmentPage },
    { id: "segment-create", path: "/segments/new", parent: "segments", title: { default: "新建分群", translations: { "en-US": "New segment" } },
      permissions: [...permissions, { resource: "segment", action: "manage" }], component: SegmentPage },
    { id: "segment-detail", path: "/segments/:segmentId", parent: "segments", title: { default: "分群详情", translations: { "en-US": "Segment details" } }, permissions, component: SegmentPage }];
}
