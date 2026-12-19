/** 模板与授权只贡献CRM正文和动作，沿底座会话、表单、详情与原操作引用；不复制外壳或样式。 */
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isCoreVersionSupported, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCoreForm, useCorePageHost, useCoreRequest, useLocale, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ConfirmAction, Form, FormSection, Input, QueryState, RecordDetailLayout,
  RecordDetailStack, RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmIdSchema, CrmOutreachOptionsSchema, CreateCrmOutreachTemplateSchema, PreviewCrmOutreachTemplateSchema,
  CrmOutreachTemplatePreviewSchema, CrmOutreachTemplatePageSchema, CrmOutreachTemplateDetailSchema,
  CrmOutreachTemplateReceiptLookupSchema, DecideCrmOutreachTemplateSchema, UseCrmOutreachTemplateSchema,
  CrmLeadOutreachOptionsSchema, CreateCrmLeadOutreachTemplateSchema, PreviewCrmLeadOutreachTemplateSchema,
  CrmLeadOutreachTemplatePreviewSchema, CrmLeadOutreachTemplateDetailSchema, CrmLeadOutreachTemplateReceiptLookupSchema,
  DecideCrmLeadOutreachTemplateSchema, UseCrmLeadOutreachTemplateSchema, CrmAnyOutreachTemplateReceiptSchema,
  type CrmAnyOutreachTemplateReceipt, type CrmOutreachTemplateQuery,
  type CrmOutreachTemplateDefinition } from "@rental-os/crm-core/contracts";

type Scope = { customerId: string; contactId?: string } | { leadId: string };
const scopeBase = (scope: Scope) => "leadId" in scope ? `/leads/${encodeURIComponent(scope.leadId)}` : `/customers/${encodeURIComponent(scope.customerId)}`;
const sameScope = (target: Scope, scope: Scope) => "leadId" in target
  ? "leadId" in scope && target.leadId === scope.leadId
  : "customerId" in scope && target.customerId === scope.customerId && target.contactId === scope.contactId;
const templateTargetName = (variables: { leadName: string } | { customerName: string; contactName?: string }) =>
  "leadName" in variables ? variables.leadName : variables.contactName ?? variables.customerName;
type Reference = { operationId: string };
const reference = (input: unknown): Reference | null => {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("operationId" in input)) return null;
  const value = CrmIdSchema.safeParse(input.operationId); return value.success ? { operationId: value.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const beforeCommit = (error: unknown) => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
};
const required = (contact = false, lead = false) => [{ resource: "outreach-template", action: "read" }, { resource: "outreach", action: "read" },
  { resource: lead ? "lead" : "customer", action: "read" }, { resource: lead ? "lead-contact-point" : "contact-point", action: "read" },
  ...(contact ? [{ resource: "contact", action: "read" }] : [])];
const states = { draft: ["草稿", "Draft"], published: ["已发布", "Published"], revoked: ["已撤回", "Revoked"] } as const;
const modes = { per_message_review: ["逐次审核", "Per-message review"], bounded_automatic: ["授权范围内自动执行", "Automatic within authorization"] } as const;
const eligibility = { eligible: ["当前授权与关系有效", "Authorization and relationship are valid"], draft: ["草稿尚未发布", "Draft is not published"],
  revoked: ["原授权已撤回", "Authorization was revoked"], expired: ["原授权已过期", "Authorization expired"],
  relationship_changed: ["客户、关系或联系点已变化", "Customer, relationship or contact point changed"],
  contact_not_allowed: ["当前联系依据不允许触达", "Current contact evidence does not allow outreach"],
  quota_exhausted: ["已达到固定总额度", "Fixed total quota exhausted"],
  feedback_pending: ["反馈关联待核", "Feedback association pending"], feedback_received: ["原模板之后已有回复或退订", "Reply or unsubscribe received after the original template"] } as const;
function useTemplateOperation(scope: Scope, authorizationId?: string) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const lead = "leadId" in scope, contactId = "contactId" in scope ? scope.contactId : undefined;
  const journalKey = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "outreach-template", scope, authorizationId ?? "create"]);
  const readJournal = () => readSettingsReference(storage(), journalKey, reference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), [denied, setDenied] = useState(false);
  const [confirmed, setConfirmed] = useState<CrmAnyOutreachTemplateReceipt>(), alive = useRef(false);
  const base = `${scopeBase(scope)}/outreach-templates`, relation = lead ? {} : { contactId };
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", onStorage); return () => window.removeEventListener("storage", onStorage); }, [journalKey]);
  const can = (action: string) => session.user?.permissions?.includes(`crm:outreach-template:${action}`) === true
    && host.canAccess(CRM_CORE_ID, [{ resource: "outreach-template", action }]);
  const automaticAllowed = ["crm:outreach:approve", "crm:outreach:send", "crm:outreach-template:use"].every(code => session.user?.permissions?.includes(code))
    && host.canAccess(CRM_CORE_ID, [{ resource: "outreach", action: "approve" }, { resource: "outreach", action: "send" }, { resource: "outreach-template", action: "use" }]);
  const accept = async (original: Reference, receipt: CrmAnyOutreachTemplateReceipt) => {
    if (receipt.operationId !== original.operationId || !sameScope(receipt, scope)
      || authorizationId && receipt.authorizationId !== authorizationId) throw Error("CRM original template receipt mismatch");
    if (!alive.current) return;
    clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); setConfirmed(receipt);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error("CRM safe submission unavailable"); setBusy(true); setFailed(false);
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || !alive.current) throw Error("CRM template operation unavailable"); return work();
    }); } catch (error) { if (alive.current) setFailed(true); throw error; } finally { if (alive.current) setBusy(false); }
  };
  const dispatch = (action: "create" | "publish" | "revoke" | "use", make: () => { operationId: string }) => run(async () => {
    const existing = readJournal(); if (existing.pending || existing.blocked || denied || !can(action)) throw Error("CRM template needs current access and original reconciliation");
    const command = make(), original = { operationId: command.operationId };
    retainSettingsReference(storage(), journalKey, original); const stored = readJournal(); setJournal(stored);
    if (stored.blocked || stored.pending?.operationId !== original.operationId) throw Error("CRM original template journal unavailable");
    let receipt: CrmAnyOutreachTemplateReceipt;
    try { receipt = CrmAnyOutreachTemplateReceiptSchema.parse(await request(action === "create" ? base : `${base}/${encodeURIComponent(authorizationId!)}/${action === "use" ? "prepare" : action}`,
      { method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      if (alive.current && beforeCommit(error)) {
        clearSettingsReference(storage(), journalKey, original); setJournal(readJournal());
        if ((error as { response?: { status?: number } })?.response?.status === 403) { setDenied(true); client.removeQueries({ queryKey }); }
      }
      throw error;
    }
    if (receipt.action !== ({ create: "template_created", publish: "template_published", revoke: "template_revoked", use: "intent_prepared" } as const)[action]
      || action === "use" && (!receipt.intentId || !receipt.intentRevision)) throw Error("CRM original template receipt action mismatch");
    await accept(original, receipt); return receipt;
  });
  const reconcile = () => run(async () => {
    const original = readJournal().pending; if (!original) throw Error("CRM original template reference missing");
    const value = (lead ? CrmLeadOutreachTemplateReceiptLookupSchema : CrmOutreachTemplateReceiptLookupSchema).parse(await request(`${scopeBase(scope)}/outreach-template-operations/${encodeURIComponent(original.operationId)}/read`,
      { method: "post", data: relation, retryAuthentication: false }));
    if (value.status !== "recorded") throw Error("CRM original template result remains unresolved");
    await accept(original, value.receipt); return value.receipt;
  });
  const reset = () => { setConfirmed(undefined); setFailed(false); };
  return { request, queryKey, base, relation, lead, contactId, journal, busy, failed, denied, confirmed, can, automaticAllowed, dispatch, reconcile, reset,
    isActive: () => alive.current, enabled: can("read") && !journal.pending && !journal.blocked && !denied && !confirmed };
}
function TemplateFeedback({ operation }: { operation: ReturnType<typeof useTemplateOperation> }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  return <>
    {operation.journal.blocked && <Alert type="error" title={text("原操作引用不可用，提交已暂停", "Original operation reference is unavailable")} />}
    {operation.journal.pending && <Alert type="warning" title={text("原模板操作待核对", "Original template operation unresolved")} description={<>
      <p>{operation.journal.pending.operationId}</p><ActionButton label={text("核对原操作", "Check original operation")} disabled={operation.busy} onAction={operation.reconcile} />
    </>} />}
    {operation.failed && <Alert type="error" title={text("操作未确认，请核对当前资料或原收据", "Check current facts or the original receipt")} />}
    {operation.denied && <Alert type="error" title={text("当前权限已变化，请重新进入获权入口", "Access changed; reopen an authorized entry")} />}
    {operation.confirmed && <Alert type="success" title={text("原模板操作已记录", "Original template operation recorded")}
      description={text("准备或发布授权不表示邮件已经派发或送达。", "Preparation or publication does not indicate dispatch or delivery.")} />}
  </>;
}
type Draft = { pointId: string; template: Pick<CrmOutreachTemplateDefinition, "name" | "mode" | "purpose" | "messageLifetimeHours" | "totalIntentLimit" | "rolling24HourLimit">
  & { message: { subject: string; text: string }; validForHours: number } };
const numeric = (event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value);
function TemplateList({ scope }: { scope: Scope }) {
  const host = useCorePageHost(), operation = useTemplateOperation(scope), { locale } = useLocale(), [form] = Form.useForm<Draft>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh, label = (value: readonly [string, string]) => text(value[0], value[1]);
  const [editing, setEditing] = useState(false), [cursor, setCursor] = useState<CrmOutreachTemplateQuery["before"]>();
  const [preview, setPreview] = useState<ReturnType<typeof CrmOutreachTemplatePreviewSchema.parse> | ReturnType<typeof CrmLeadOutreachTemplatePreviewSchema.parse>>();
  const previewInput = operation.lead ? PreviewCrmLeadOutreachTemplateSchema : PreviewCrmOutreachTemplateSchema;
  const previewOutput = operation.lead ? CrmLeadOutreachTemplatePreviewSchema : CrmOutreachTemplatePreviewSchema;
  const query = useQuery({ queryKey: [...operation.queryKey, "outreach-template-list", scope, cursor], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const [options, page] = await Promise.all([
        operation.lead ? operation.request(`${scopeBase(scope)}/outreach-options`, { signal, retryAuthentication: false })
          : operation.request(`${scopeBase(scope)}/outreach/options`, { method: "post", data: operation.relation, signal, retryAuthentication: false }),
        operation.request(`${operation.base}/query`, { method: "post", data: { ...operation.relation, before: cursor, limit: 20 }, signal, retryAuthentication: false })
      ]); return { options: (operation.lead ? CrmLeadOutreachOptionsSchema : CrmOutreachOptionsSchema).parse(options), page: CrmOutreachTemplatePageSchema.parse(page) };
    } });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error, blocked = !ready || operation.busy;
  const make = (values: Draft) => {
    if (!ready || !query.data) throw Error("CRM template requires current recipient choices");
    const point = query.data.options.points.find(value => value.id === values.pointId); if (!point) throw Error("CRM current email choice missing");
    return { ...values, ...operation.relation, ...("leadRevision" in query.data.options ? { expectedLeadRevision: query.data.options.leadRevision }
      : { expectedCustomerRevision: query.data.options.customerRevision }), expectedPointRevision: point.revision };
  };
  const editor = useCoreForm({ form, permissions: [...required(Boolean(operation.contactId), operation.lead), { resource: "outreach-template", action: "create" }],
    disabled: blocked || !operation.can("create"), onSave: values => operation.dispatch("create", () => (operation.lead ? CreateCrmLeadOutreachTemplateSchema : CreateCrmOutreachTemplateSchema).parse({ ...make(values), operationId: crypto.randomUUID() })) });
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked) throw Error("CRM original template operation unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM template read failed");
    operation.reset(); setEditing(false); setPreview(undefined); form.resetFields(); editor.markClean(); return result.data;
  };
  const detailId = operation.lead ? "lead-outreach-template-detail" : operation.contactId ? "contact-outreach-template-detail" : "customer-outreach-template-detail";
  const open = (id: string) => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: detailId, params: { ...scope, authorizationId: id } }));
  return <Form form={form} layout="vertical" disabled={blocked} {...editor.formProps}
    onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setPreview(undefined); }}><CorePage actions={[
      { id: "back", kind: "navigate", slot: "navigation", label: text("触达意图", "Outreach intents"),
        to: { coreId: CRM_CORE_ID, pageId: operation.lead ? "lead-outreach" : operation.contactId ? "contact-outreach" : "customer-outreach", params: { ...scope } } }
    ]}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
    <TemplateFeedback operation={operation} />
    {operation.confirmed && <RecordDetailStack><Button onClick={() => open(operation.confirmed!.authorizationId)}>{text("查看原模板", "View original template")}</Button>
      <ActionButton label={text("重新读取", "Reload")} disabled={operation.busy} onAction={reload} /></RecordDetailStack>}
    {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {ready && query.data && <>
        <RecordFacts items={[{ key: "target", label: operation.lead ? text("当前线索", "Current lead") : text("当前客户", "Current customer"),
          value: "leadName" in query.data.options ? query.data.options.leadName : query.data.options.customerName }]} />
        {editing ? <FormSection title={text("固定触达模板", "Fixed outreach template")}>
          <Form.Item name={["template", "name"]} label={text("模板名称", "Template name")} rules={[{ required: true }, { max: 100 }]}><Input maxLength={100} /></Form.Item>
          <Form.Item name="pointId" label={text("获权邮箱", "Authorized email")} rules={[{ required: true }]}><Select options={query.data.options.points.map(point => ({ value: point.id, label: point.value }))} /></Form.Item>
          <Form.Item name={["template", "mode"]} label={text("执行模式", "Execution mode")} rules={[{ required: true }]}><Select options={Object.entries(modes).map(([value, names]) => ({ value, label: label(names) }))} /></Form.Item>
          <Form.Item name={["template", "purpose"]} label={text("联系目的", "Contact purpose")} rules={[{ required: true }]}><Select options={[
            { value: "sales_follow_up", label: text("销售跟进", "Sales follow-up") }, { value: "service", label: text("服务", "Service") }, { value: "marketing", label: text("营销", "Marketing") }
          ]} /></Form.Item>
          <Form.Item name={["template", "message", "subject"]} label={text("固定主题", "Fixed subject")} rules={[{ required: true }, { max: 160 }]}><Input maxLength={160} /></Form.Item>
          <Form.Item name={["template", "message", "text"]} label={text("固定正文", "Fixed text")} rules={[{ required: true }, { max: 10000 }]}><Input.TextArea rows={6} maxLength={10000} /></Form.Item>
          <Alert type="info" title={text("变量限于当前获权名称", "Variables are limited to authorized names")}
            description={operation.lead ? text("可用 {{leadName}}。发布后线索、邮箱和内容固定，变化后须新建模板。", "Use {{leadName}}. Published lead, email and content are fixed; changes need a new template.")
              : text("可用 {{customerName}}；企业联系人关系可用 {{contactName}}。发布后内容和关系固定，变化后须新建模板。", "Use {{customerName}} and, for an organization contact, {{contactName}}. Published content and relationship are fixed.")} />
          <Form.Item name={["template", "validForHours"]} label={text("授权有效期（小时）", "Authorization validity in hours")} rules={[{ required: true }, { type: "number", min: 1, max: 720 }]} getValueFromEvent={numeric}>
            <Input type="number" min={1} max={720} /></Form.Item>
          <Form.Item name={["template", "messageLifetimeHours"]} label={text("每条意图有效期（小时）", "Intent validity in hours")} rules={[{ required: true }, { type: "number", min: 1, max: 168 }]} getValueFromEvent={numeric}>
            <Input type="number" min={1} max={168} /></Form.Item>
          <Form.Item name={["template", "totalIntentLimit"]} label={text("固定总意图额度", "Fixed total intent quota")} rules={[{ required: true }, { type: "number", min: 1, max: 100 }]} getValueFromEvent={numeric}>
            <Input type="number" min={1} max={100} /></Form.Item>
          <Form.Item name={["template", "rolling24HourLimit"]} label={text("滚动24小时派发额度", "Rolling 24-hour dispatch quota")} rules={[{ required: true }, { type: "number", min: 1, max: 20 }]} getValueFromEvent={numeric}>
            <Input type="number" min={1} max={20} /></Form.Item>
          {preview && <RecordFacts items={[{ key: "recipient", label: text("预览收件人", "Preview recipient"), value: preview.recipient },
            { key: "subject", label: text("预览主题", "Preview subject"), value: preview.message.subject }, { key: "text", label: text("预览正文", "Preview text"), value: preview.message.text }]} />}
          <RecordDetailStack><ActionButton label={text("预览固定内容", "Preview fixed content")} disabled={blocked || !operation.can("create")}
            onAction={async () => { const values = await form.validateFields(), command = previewInput.parse(make(values));
              const value = previewOutput.parse(await operation.request(`${operation.base}/preview`,
                { method: "post", data: command, retryAuthentication: false }));
              if (operation.isActive() && JSON.stringify(previewInput.parse(make(form.getFieldsValue()))) === JSON.stringify(command)) setPreview(value);
              return value; }} />
            <SaveButton form={form} onSave={editor.submit} label={text("保存模板草稿", "Save template draft")} disabled={blocked || !operation.can("create")} />
            <Button disabled={operation.busy} onClick={() => { setEditing(false); setPreview(undefined); form.resetFields(); editor.markClean(); }}>{text("取消编辑", "Cancel editing")}</Button></RecordDetailStack>
        </FormSection> : <>
          {operation.can("create") && <Button disabled={blocked || !query.data.options.points.length} onClick={() => {
            form.resetFields(); form.setFieldsValue({ template: { mode: "per_message_review", purpose: "sales_follow_up", validForHours: 24,
              messageLifetimeHours: 24, totalIntentLimit: 1, rolling24HourLimit: 1 } }); editor.markClean(); setEditing(true);
          }}>{text("新建固定模板", "Create fixed template")}</Button>}
          <Table rowKey="id" dataSource={query.data.page.rows} pagination={false} columns={[
            { title: text("模板", "Template"), dataIndex: "name" }, { title: text("模式", "Mode"), key: "mode", render: (_, value) => label(modes[value.mode]) },
            { title: text("状态", "State"), key: "state", render: (_, value) => label(states[value.state]) },
            { title: text("有效至", "Valid until"), key: "expiry", render: (_, value) => new Date(value.expiresAt).toLocaleString(locale, { hour12: false }) },
            { title: text("查看", "View"), key: "open", render: (_, value) => <Button onClick={() => open(value.id)}>{text("查看模板", "View template")}</Button> }
          ]} />
          <RecordDetailStack><Button disabled={!cursor || blocked} onClick={() => setCursor(undefined)}>{text("回到首批", "First page")}</Button>
            <Button disabled={!query.data.page.next || blocked} onClick={() => setCursor(query.data!.page.next ?? undefined)}>{text("下一批", "Next page")}</Button>
            <ActionButton label={text("重新读取", "Reload")} disabled={operation.busy} onAction={reload} /></RecordDetailStack>
        </>}
      </>}
    </QueryState>}
  </CorePage></Form>;
}
function TemplateDetail({ scope, authorizationId }: { scope: Scope; authorizationId: string }) {
  const host = useCorePageHost(), operation = useTemplateOperation(scope, authorizationId), { locale } = useLocale(), [form] = Form.useForm<{ reason: string }>();
  const [mode, setMode] = useState<"publish" | "revoke">();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh, label = (value: readonly [string, string]) => text(value[0], value[1]);
  const query = useQuery({ queryKey: [...operation.queryKey, "outreach-template-detail", scope, authorizationId], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = (operation.lead ? CrmLeadOutreachTemplateDetailSchema : CrmOutreachTemplateDetailSchema).parse(await operation.request(`${operation.base}/${encodeURIComponent(authorizationId)}/read`,
        { method: "post", data: operation.relation, signal, retryAuthentication: false }));
      if (value.authorization.id !== authorizationId || !sameScope(value.authorization.definition, scope))
        throw Error("CRM template detail relation mismatch"); return value;
    } });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error, authorization = ready ? query.data?.authorization : undefined;
  const decide = (action: "publish" | "revoke", reason: string) => operation.dispatch(action, () => {
    if (!ready || !authorization) throw Error("CRM template needs the current fixed authorization");
    return (operation.lead ? DecideCrmLeadOutreachTemplateSchema : DecideCrmOutreachTemplateSchema).parse({ ...operation.relation, operationId: crypto.randomUUID(), expectedRevision: authorization.revision, definitionHash: authorization.definitionHash, reason });
  });
  const editor = useCoreForm({ form, permissions: [...required(Boolean(operation.contactId), operation.lead), ...(mode ? [{ resource: "outreach-template", action: mode }] : [])],
    disabled: !ready || operation.busy || !mode || !operation.can(mode), onSave: values => {
      if (!mode) throw Error("CRM template decision not selected"); return decide(mode, values.reason);
    } });
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked) throw Error("CRM original template operation unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM template detail read failed");
    operation.reset(); setMode(undefined); form.resetFields(); editor.markClean(); return result.data;
  };
  const listId = operation.lead ? "lead-outreach-templates" : operation.contactId ? "contact-outreach-templates" : "customer-outreach-templates", params = { ...scope };
  const openIntent = (id: string) => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID,
    pageId: operation.lead ? "lead-outreach-detail" : operation.contactId ? "contact-outreach-detail" : "customer-outreach-detail", params: { ...scope, intentId: id } }));
  const prepare = () => operation.dispatch("use", () => {
    if (!ready || !authorization || query.data?.eligibility !== "eligible") throw Error("CRM original template authorization no longer eligible");
    return (operation.lead ? UseCrmLeadOutreachTemplateSchema : UseCrmOutreachTemplateSchema).parse({ ...operation.relation, operationId: crypto.randomUUID(), expectedRevision: authorization.revision, definitionHash: authorization.definitionHash });
  });
  return <RecordDetailLayout title={text("触达模板与授权", "Outreach template and authorization")} header={<></>}
    onBack={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: listId, params }))}>
    <Form form={form} layout="vertical" {...editor.formProps}><CorePage actions={[
      { id: "back", kind: "navigate", slot: "navigation", label: text("固定触达模板", "Fixed outreach templates"), to: { coreId: CRM_CORE_ID, pageId: listId, params } },
      ...((!operation.lead || host.binding && isCoreVersionSupported(host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.6.0" }))
        && host.canAccess(CRM_CORE_ID, [{ resource: "outreach-run", action: "read" }]) ? [{ id: "runs", kind: "navigate" as const, slot: "navigation" as const,
        label: text("有限触达委托", "Bounded outreach delegations"), to: { coreId: CRM_CORE_ID, pageId: operation.lead ? "lead-outreach-runs" : operation.contactId ? "contact-outreach-runs" : "customer-outreach-runs", params } }] : []),
      ...(authorization?.state === "published" && ready && query.data?.persistentConsumer !== "unavailable" && query.data?.eligibility === "eligible"
        && host.canAccess(CRM_CORE_ID, [{ resource: "outreach-run", action: "schedule" }]) ? [{ id: "schedule", kind: "navigate" as const,
          label: text("安排有限触达", "Schedule bounded outreach"), to: { coreId: CRM_CORE_ID, pageId: operation.lead ? "lead-outreach-schedule" : operation.contactId ? "contact-outreach-schedule" : "customer-outreach-schedule", params: { ...scope, authorizationId } } }] : []),
      ...(!operation.lead && host.binding && isCoreVersionSupported(host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.41" })
        && host.canAccess(CRM_CORE_ID, [{ resource: "automation", action: "read" }, { resource: "outreach-run", action: "read" }])
        ? [{ id: "rules", kind: "navigate" as const, slot: "navigation" as const, label: text("公共触达规则", "Public outreach rules"),
          to: { coreId: CRM_CORE_ID, pageId: operation.contactId ? "contact-outreach-rules" : "customer-outreach-rules", params } },
          ...(authorization?.state === "published" && ready && query.data?.eligibility === "eligible" && host.canAccess(CRM_CORE_ID, [
            { resource: "automation", action: "publish" }, { resource: "automation", action: "run" }, { resource: "outreach-run", action: "schedule" },
            { resource: "outreach-template", action: "use" }, { resource: "outreach", action: "prepare" }, { resource: "outreach", action: "send" }])
            ? [{ id: "publish-rule", kind: "navigate" as const, label: text("发布公共触达规则", "Publish public outreach rule"),
              to: { coreId: CRM_CORE_ID, pageId: operation.contactId ? "contact-outreach-rule-publish" : "customer-outreach-rule-publish", params: { ...scope, authorizationId } } }] : [])] : [])
    ]}>
      <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
      <TemplateFeedback operation={operation} />
      {operation.confirmed && <RecordDetailStack>{operation.confirmed.intentId && <Button onClick={() => openIntent(operation.confirmed!.intentId!)}>{text("查看原触达意图", "View original intent")}</Button>}
        <ActionButton label={text("读取当前原授权", "Read current authorization")} disabled={operation.busy} onAction={reload} /></RecordDetailStack>}
      {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
        {ready && query.data && authorization && <>
          <RecordFacts items={[
            { key: "name", label: text("模板", "Template"), value: authorization.definition.name }, { key: "state", label: text("状态", "State"), value: label(states[authorization.state]) },
            { key: "mode", label: text("模式", "Mode"), value: label(modes[authorization.definition.mode]) },
            { key: "recipient", label: text("固定收件人", "Fixed recipient"), value: authorization.definition.recipient },
            { key: "scope", label: text("固定关系", "Fixed relationship"), value: templateTargetName(authorization.definition.template.variables) },
            { key: "subject", label: text("固定主题", "Fixed subject"), value: query.data.message.subject }, { key: "text", label: text("固定正文", "Fixed text"), value: query.data.message.text },
            { key: "expiry", label: text("有效至", "Valid until"), value: new Date(authorization.definition.expiresAt).toLocaleString(locale, { hour12: false }) },
            { key: "total", label: text("原总意图额度占用", "Original total intent quota used"), value: `${query.data.consumedIntents} / ${authorization.definition.totalIntentLimit}` },
            { key: "daily", label: text("滚动24小时派发上限", "Rolling 24-hour dispatch limit"), value: authorization.definition.rolling24HourLimit },
            { key: "eligibility", label: text("当前资格", "Current eligibility"), value: label(eligibility[query.data.eligibility]) },
            ...(authorization.publication ? [{ key: "publication", label: text("原发布原因", "Original publication reason"), value: authorization.publication.reason }] : []),
            ...(authorization.revocation ? [{ key: "revocation", label: text("原撤回原因", "Original revocation reason"), value: authorization.revocation.reason }] : [])
          ]} />
          <Alert type="info" title={query.data.persistentConsumer === "running" ? text("有限触达消费正在运行", "Bounded outreach consumer is running")
            : query.data.persistentConsumer === "unavailable" ? text("当前范围未接入有限触达", "Bounded outreach is unavailable for this scope")
              : query.data.persistentConsumer === "disabled" ? text("有限触达消费未选装", "Bounded outreach consumer is disabled") : text("有限触达消费已停止", "Bounded outreach consumer is stopped")}
            description={operation.lead ? query.data.persistentConsumer === "unavailable"
              ? text("可按原模板准备意图；当前绑定尚未提供有限线索排期。派发仍核当前资格和共享频控。", "Prepare intents from the original template; this binding does not provide bounded lead schedules. Dispatch checks current eligibility and shared limits.")
              : text("可安排本人线索的有限排期。派发重核原授权、联系资格和共享频控；受信回复及退订停止后继，待核报告先冻结。", "Schedule bounded outreach for owned leads. Dispatch rechecks original authorization, contact eligibility and shared limits; verified replies and unsubscribes stop successors, and pending reports hold them.")
              : text("可安排有限排期。派发仍核当前资格、总停发、安静时段及共享频控；受信回复和退订会阻断旧内容及后继。", "Schedule bounded occurrences. Dispatch checks current eligibility and shared controls; trusted replies and unsubscribe block old content and successors.")} />
          {!mode && <RecordDetailStack>
            {authorization.state === "draft" && operation.can("publish") && <Button disabled={operation.busy} onClick={() => { setMode("publish"); form.resetFields(); editor.markClean(); }}>{text("发布固定授权", "Publish fixed authorization")}</Button>}
            {authorization.state !== "revoked" && operation.can("revoke") && <Button danger disabled={operation.busy} onClick={() => { setMode("revoke"); form.resetFields(); editor.markClean(); }}>{text("撤回原授权", "Revoke authorization")}</Button>}
            {authorization.state === "published" && operation.can("use") && <ActionButton label={text("按原模板准备意图", "Prepare intent from original template")}
              disabled={operation.busy || query.data.eligibility !== "eligible" || authorization.definition.mode === "bounded_automatic" && !operation.automaticAllowed} onAction={prepare} />}
          </RecordDetailStack>}
          {mode && <FormSection title={text(mode === "publish" ? "发布固定授权" : "撤回原授权", mode === "publish" ? "Publish fixed authorization" : "Revoke authorization")}>
            <Form.Item name="reason" label={text("原因", "Reason")} rules={[{ required: true }, { max: 240 }]}><Input.TextArea maxLength={240} /></Form.Item>
            <RecordDetailStack><ConfirmAction tone={mode === "revoke" ? "danger" : "neutral"}
              label={text(mode === "publish" ? "确认发布" : "确认撤回", mode === "publish" ? "Confirm publication" : "Confirm revocation")}
              disabled={operation.busy || !operation.can(mode) || mode === "publish" && authorization.definition.mode === "bounded_automatic" && !operation.automaticAllowed}
              prompt={mode === "publish" ? text("发布当前固定关系、正文、有效期及额度？自动模式不再逐条审核，新的派发仍逐次核当前边界。", "Publish this fixed relationship, content, validity and quota? Automatic mode skips individual review; dispatch still checks current bounds.")
                : text("撤回后停止新准备和派发，已跨派发点的邮件仍按原结果核对，不能承诺撤回。", "Stop new preparation and dispatch. Messages already past the dispatch point still require original-result reconciliation.")}
              onConfirm={async () => { const values = await form.validateFields(); return editor.submit(values); }} />
              <Button disabled={operation.busy} onClick={() => { setMode(undefined); form.resetFields(); editor.markClean(); }}>{text("取消处理", "Cancel decision")}</Button></RecordDetailStack>
          </FormSection>}
        </>}
      </QueryState>}
    </CorePage></Form>
  </RecordDetailLayout>;
}
function CrmOutreachTemplatePage() {
  const host = useCorePageHost(), customer = CrmIdSchema.optional().safeParse(host.params?.customerId), contact = CrmIdSchema.optional().safeParse(host.params?.contactId);
  const lead = CrmIdSchema.optional().safeParse(host.params?.leadId);
  const authorization = CrmIdSchema.optional().safeParse(host.params?.authorizationId);
  if (!customer.success || !contact.success || !lead.success || !authorization.success || Boolean(customer.data) === Boolean(lead.data)
    || lead.data && contact.data) return <CorePage><Alert type="error" title="当前模板关系不可用" /></CorePage>;
  const scope: Scope = lead.data ? { leadId: lead.data } : { customerId: customer.data!, ...(contact.data ? { contactId: contact.data } : {}) };
  const key = JSON.stringify([host.lifetimeKey, scope, authorization.data]);
  return authorization.data ? <TemplateDetail key={key} scope={scope} authorizationId={authorization.data} /> : <TemplateList key={key} scope={scope} />;
}
export function crmOutreachTemplatePages(): CoreAdminContribution<ComponentType>["pages"] {
  const title = { default: "固定触达模板", translations: { "en-US": "Fixed outreach templates" } }, detail = { default: "触达模板与授权", translations: { "en-US": "Outreach template and authorization" } };
  return [
    { id: "customer-outreach-templates", path: "/customers/:customerId/outreach-templates", title, parent: "customer-outreach", permissions: required(), component: CrmOutreachTemplatePage },
    { id: "customer-outreach-template-detail", path: "/customers/:customerId/outreach-templates/:authorizationId", title: detail, parent: "customer-outreach-templates", permissions: required(), component: CrmOutreachTemplatePage },
    { id: "contact-outreach-templates", path: "/customers/:customerId/contacts/:contactId/outreach-templates", title, parent: "contact-outreach", permissions: required(true), component: CrmOutreachTemplatePage },
    { id: "contact-outreach-template-detail", path: "/customers/:customerId/contacts/:contactId/outreach-templates/:authorizationId", title: detail, parent: "contact-outreach-templates", permissions: required(true), component: CrmOutreachTemplatePage },
    { id: "lead-outreach-templates", path: "/leads/:leadId/outreach-templates", title, parent: "lead-outreach", permissions: required(false, true), component: CrmOutreachTemplatePage },
    { id: "lead-outreach-template-detail", path: "/leads/:leadId/outreach-templates/:authorizationId", title: detail, parent: "lead-outreach-templates", permissions: required(false, true), component: CrmOutreachTemplatePage }
  ];
}
