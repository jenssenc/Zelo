/** 公共规则只贡献CRM正文、获权动作与原键核对；会话、表单、详情和列表均消费底座正式适配。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isCoreVersionSupported, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCorePageHost, useCoreRequest, useCoreForm, useLocale, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ConfirmAction, Form, FormSection, Input, QueryState, RecordDetailLayout,
  RecordDetailStack, RecordFacts, SaveButton, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmIdSchema, CrmOutreachPublicRuleIdSchema, PublishCrmOutreachRuleSchema, StopCrmOutreachRuleSchema,
  CrmOutreachTemplateDetailSchema, CrmOutreachRulePageSchema, CrmOutreachRuleViewSchema, CrmOutreachRuleReceiptSchema,
  CrmOutreachRuleReceiptLookupSchema, type CrmOutreachRuleReceipt, type CrmOutreachRuleQuerySchema } from "@rental-os/crm-core/contracts";
import type { z } from "zod";
type Scope = { customerId: string; contactId?: string };
type Reference = { operationId: string };
const parseReference = (input: unknown): Reference | null => {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("operationId" in input)) return null;
  const value = CrmIdSchema.safeParse(input.operationId); return value.success ? { operationId: value.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const required = (contact = false) => [{ resource: "automation", action: "read" }, { resource: "outreach-run", action: "read" },
  { resource: "outreach", action: "read" }, { resource: "outreach-template", action: "read" }, { resource: "customer", action: "read" },
  { resource: "contact-point", action: "read" }, ...(contact ? [{ resource: "contact", action: "read" }] : [])];
const publishPermissions = [{ resource: "automation", action: "publish" }, { resource: "automation", action: "run" },
  { resource: "outreach-run", action: "schedule" }, { resource: "outreach-template", action: "use" },
  { resource: "outreach", action: "prepare" }, { resource: "outreach", action: "send" }];
const localTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const isoTime = (input: string) => { const date = new Date(input); if (!Number.isFinite(date.getTime())) throw Error("CRM rule time invalid"); return date.toISOString(); };
const integer = (input: string) => { if (!/^[1-9][0-9]*$/u.test(input)) throw Error("CRM rule count invalid"); return Number(input); };
function useRuleOperation(scope: Scope, objectKey: string, ruleId?: string) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const journalKey = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "outreach-rule", scope, objectKey]);
  const readJournal = () => readSettingsReference(storage(), journalKey, parseReference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), [denied, setDenied] = useState(false);
  const [confirmed, setConfirmed] = useState<CrmOutreachRuleReceipt>(), alive = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [journalKey]);
  const can = (action: "read" | "publish") => session.user?.permissions?.includes(`crm:automation:${action}`) === true
    && host.canAccess(CRM_CORE_ID, [{ resource: "automation", action }]);
  const available = Boolean(host.binding && isCoreVersionSupported(host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.41" }));
  const enabled = available && !denied && host.canAccess(CRM_CORE_ID, required(Boolean(scope.contactId)));
  const base = `/customers/${encodeURIComponent(scope.customerId)}`, relation = { contactId: scope.contactId };
  const accept = async (original: Reference, receipt: CrmOutreachRuleReceipt) => {
    if (receipt.operationId !== original.operationId || ruleId && receipt.ruleId !== ruleId) throw Error("CRM original public rule receipt mismatch");
    if (!alive.current) return;
    clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); setConfirmed(receipt);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error("CRM safe public rule submission unavailable"); setBusy(true); setFailed(false);
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || !alive.current) throw Error("CRM original public rule operation unavailable"); return work();
    }); } catch (error) { if (alive.current) setFailed(true); throw error; } finally { if (alive.current) setBusy(false); }
  };
  const dispatch = (path: string, make: () => { operationId: string }, action: "published" | "disabled") => run(async () => {
    const current = readJournal(); if (current.pending || current.blocked || denied || !can("publish") || !available)
      throw Error("CRM public rule needs original reconciliation and current access");
    const command = make(), original = { operationId: command.operationId }; retainSettingsReference(storage(), journalKey, original);
    const stored = readJournal(); setJournal(stored); if (stored.blocked || stored.pending?.operationId !== original.operationId) throw Error("CRM rule journal unavailable");
    let receipt: CrmOutreachRuleReceipt;
    try { receipt = CrmOutreachRuleReceiptSchema.parse(await request(path, { method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
      if (alive.current && (response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
        || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? ""))) {
        clearSettingsReference(storage(), journalKey, original); setJournal(readJournal());
        if (response?.status === 403) { setDenied(true); client.removeQueries({ queryKey }); }
      } throw error;
    }
    if (receipt.action !== action) throw Error("CRM original public rule action mismatch"); await accept(original, receipt); return receipt;
  });
  const reconcile = () => run(async () => {
    const current = readJournal(); setJournal(current); if (!current.pending || current.blocked || !can("read")) throw Error("CRM original rule reference unavailable");
    const value = CrmOutreachRuleReceiptLookupSchema.parse(await request(`${base}/outreach-rule-operations/${encodeURIComponent(current.pending.operationId)}/read`,
      { method: "post", data: relation, retryAuthentication: false }));
    if (value.status !== "recorded") throw Error("CRM original public rule result remains unresolved"); await accept(current.pending, value.receipt); return value;
  });
  return { host, request, queryKey, base, relation, journal, busy, failed, confirmed, enabled, available, can, dispatch, reconcile,
    reset: () => { setConfirmed(undefined); setFailed(false); } };
}
function Feedback({ operation }: { operation: ReturnType<typeof useRuleOperation> }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  return <>
    {!operation.available && <Alert type="info" title={text("当前绑定未提供公共触达规则", "Public outreach rules unavailable on current binding")} />}
    {operation.available && !operation.enabled && <Alert type="warning" title={text("当前本人关系不可读", "Current owned relationship unavailable")} />}
    {operation.journal.blocked && <Alert type="error" title={text("原操作引用不可恢复，请沿服务端原记录核对", "Original reference unavailable; use original server records")} />}
    {operation.journal.pending && <RecordDetailStack><Alert type="warning" title={text("原公共规则操作尚未核定", "Original public rule operation unresolved")}
      description={text("不能换键提交。核对只读原收据，不会重新发布或发送。", "Do not submit a new key. Reconciliation only reads the original receipt.")} />
      <ActionButton label={text("核对原操作", "Reconcile original operation")} disabled={operation.busy || !operation.can("read")} onAction={operation.reconcile} /></RecordDetailStack>}
    {operation.failed && <Alert type="error" title={text("处理未完成，先核原结果或读取当前状态", "Operation incomplete; reconcile or read current state")} />}
    {operation.confirmed && <Alert type="success" title={text("原公共规则操作已确认", "Original public rule operation confirmed")}
      description={text("规则登记成功不表示邮件已受理或送达，结果沿原有限委托与派发记录读取。", "Rule registration does not mean acceptance or delivery; read original run and dispatch evidence.")} />}
  </>;
}
function RulePublisher({ scope, authorizationId }: { scope: Scope; authorizationId: string }) {
  const operation = useRuleOperation(scope, `publish:${authorizationId}`), { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [form] = Form.useForm<{ name: string; firstAt: string; occurrences: string; intervalHours: string; reason: string }>();
  const query = useQuery({ queryKey: [...operation.queryKey, "public-outreach-rule-template", scope, authorizationId], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmOutreachTemplateDetailSchema.parse(await operation.request(`${operation.base}/outreach-templates/${encodeURIComponent(authorizationId)}/read`,
      { method: "post", data: operation.relation, signal, retryAuthentication: false })) });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error && query.data?.authorization.id === authorizationId
    && query.data.authorization.definition.customerId === scope.customerId && query.data.authorization.definition.contactId === scope.contactId;
  const writable = operation.can("publish") && operation.host.canAccess(CRM_CORE_ID, publishPermissions);
  const editor = useCoreForm({ form, permissions: [...required(Boolean(scope.contactId)), ...publishPermissions],
    disabled: !ready || !writable || operation.busy || Boolean(operation.journal.pending || operation.journal.blocked || operation.confirmed),
    onSave: values => operation.dispatch(`${operation.base}/outreach-rules`, () => {
      if (!ready || query.data?.eligibility !== "eligible" || !writable) throw Error("CRM public rule template no longer eligible");
      return PublishCrmOutreachRuleSchema.parse({ ...scope, authorizationId, operationId: crypto.randomUUID(), name: values.name,
        expectedAuthorizationRevision: query.data.authorization.revision, definitionHash: query.data.authorization.definitionHash,
        firstAt: isoTime(values.firstAt), occurrences: integer(values.occurrences), intervalHours: integer(values.intervalHours), reason: values.reason });
    }, "published") });
  const listId = scope.contactId ? "contact-outreach-rules" : "customer-outreach-rules", detailId = scope.contactId ? "contact-outreach-rule-detail" : "customer-outreach-rule-detail";
  const reload = async () => { const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM rule template read failed"); return result.data; };
  return <Form form={form} layout="vertical" initialValues={{ firstAt: localTime(new Date(Date.now() + 600000)), occurrences: "1", intervalHours: "24" }} {...editor.formProps}>
    <CorePage actions={[{ id: "back", kind: "navigate", slot: "navigation", label: text("公共触达规则", "Public outreach rules"), to: { coreId: CRM_CORE_ID, pageId: listId, params: scope } }]}>
      <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
      <Feedback operation={operation} />
      {operation.confirmed && <ActionButton label={text("查看原公共规则", "View original public rule")} onAction={async () => operation.host.navigate(resolveCorePageLocation(operation.host.pages,
        { coreId: CRM_CORE_ID, pageId: detailId, params: { ...scope, ruleId: operation.confirmed!.ruleId } }))} />}
      {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>{ready && query.data && <>
        <RecordFacts items={[{ key: "name", label: text("原固定模板", "Original fixed template"), value: query.data.authorization.definition.name },
          { key: "recipient", label: text("固定收件人", "Fixed recipient"), value: query.data.authorization.definition.recipient },
          { key: "text", label: text("固定正文", "Fixed text"), value: query.data.message.text },
          { key: "mode", label: text("审核方式", "Review mode"), value: query.data.authorization.definition.mode === "bounded_automatic" ? text("原有界授权内自动", "Automatic within original limits") : text("逐次审核", "Review each message") },
          { key: "expiry", label: text("原有效至", "Original expiry"), value: new Date(query.data.authorization.definition.expiresAt).toLocaleString(locale) }]} />
        <Alert type="info" title={text("规则登记后由后台建立有限委托", "The rule creates a bounded delegation in the background")}
          description={text("首次时间精确到分钟，错过窗口不补发。规则和有限触达消费均须已选装；停用规则会阻止后继，已发送结果仍按原键核对。", "Use a minute-precise first time; missed windows are skipped. Both workers must be enabled. Disabling stops later actions while retaining original results.")} />
        <FormSection title={text("公共触达安排", "Public outreach schedule")}>
          <Form.Item name="name" label={text("规则名称", "Rule name")} rules={[{ required: true }, { max: 100 }]}><Input maxLength={100} /></Form.Item>
          <Form.Item name="firstAt" label={text("首次时间（本地时间）", "First time (local time)")} rules={[{ required: true }]}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="occurrences" label={text("最多次数（1～20）", "Maximum occurrences (1–20)")} rules={[{ required: true }, { pattern: /^[1-9][0-9]*$/ }]}><Input inputMode="numeric" /></Form.Item>
          <Form.Item name="intervalHours" label={text("间隔小时（24～720）", "Interval hours (24–720)")} rules={[{ required: true }, { pattern: /^[1-9][0-9]*$/ }]}><Input inputMode="numeric" /></Form.Item>
          <Form.Item name="reason" label={text("委托说明", "Delegation reason")} rules={[{ required: true }, { max: 240 }]}><Input.TextArea maxLength={240} /></Form.Item>
          <SaveButton form={form} label={text("发布有限规则", "Publish bounded rule")} disabled={!ready || !writable || query.data.eligibility !== "eligible"
            || operation.busy || Boolean(operation.journal.pending || operation.journal.blocked || operation.confirmed)} onSave={editor.submit} />
        </FormSection>
      </>}</QueryState>}
    </CorePage>
  </Form>;
}
function RuleRecords({ scope, ruleId }: { scope: Scope; ruleId?: string }) {
  const operation = useRuleOperation(scope, ruleId ?? "list", ruleId), { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [before, setBefore] = useState<z.infer<typeof CrmOutreachRuleQuerySchema>["before"]>(), [stopping, setStopping] = useState(false);
  const [form] = Form.useForm<{ reason: string }>();
  const query = useQuery({ queryKey: [...operation.queryKey, "public-outreach-rules", scope, ruleId, before], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => ruleId ? { detail: CrmOutreachRuleViewSchema.parse(await operation.request(`${operation.base}/outreach-rules/${encodeURIComponent(ruleId)}/read`,
      { method: "post", data: operation.relation, signal, retryAuthentication: false })) } : {
      page: CrmOutreachRulePageSchema.parse(await operation.request(`${operation.base}/outreach-rules/query`, { method: "post", data: { ...operation.relation, before, limit: 20 }, signal, retryAuthentication: false })) } });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error;
  const detail = ready ? query.data?.detail : undefined, page = ready ? query.data?.page : undefined;
  const editor = useCoreForm({ form, permissions: [...required(Boolean(scope.contactId)), { resource: "automation", action: "publish" }],
    disabled: !detail || !stopping || !operation.can("publish") || operation.busy || Boolean(operation.journal.pending || operation.journal.blocked || operation.confirmed),
    onSave: values => operation.dispatch(`${operation.base}/outreach-rules/${encodeURIComponent(ruleId!)}/stop`, () => {
      if (!detail || !detail.rule.enabled || detail.rule.id !== ruleId) throw Error("CRM original public rule unavailable");
      return StopCrmOutreachRuleSchema.parse({ ...operation.relation, operationId: crypto.randomUUID(), expectedRevision: detail.rule.revision, reason: values.reason });
    }, "disabled") });
  const listId = scope.contactId ? "contact-outreach-rules" : "customer-outreach-rules", detailId = scope.contactId ? "contact-outreach-rule-detail" : "customer-outreach-rule-detail";
  const open = (id: string) => operation.host.navigate(resolveCorePageLocation(operation.host.pages, { coreId: CRM_CORE_ID, pageId: detailId, params: { ...scope, ruleId: id } }));
  const source = (value: "current" | "changed" | "disabled") => value === "current" ? text("原规则有效", "Original rule current") : value === "disabled" ? text("原规则已停用", "Original rule disabled") : text("原规则依据变化，后继不可执行", "Original rule changed; later actions blocked");
  const reload = async () => { if (operation.journal.pending || operation.journal.blocked) throw Error("CRM rule original operation unresolved");
    setStopping(false); form.resetFields(); editor.markClean(); const result = await query.refetch();
    if (result.error || !result.data) throw result.error ?? Error("CRM rule read failed"); operation.reset(); return result.data; };
  const content = <Form form={form} layout="vertical" {...editor.formProps}><CorePage actions={[{ id: "back", kind: "navigate", slot: "navigation", label: text(ruleId ? "公共触达规则" : "触达意图", ruleId ? "Public outreach rules" : "Outreach intents"),
    to: { coreId: CRM_CORE_ID, pageId: ruleId ? listId : scope.contactId ? "contact-outreach" : "customer-outreach", params: scope } },
    { id: "refresh", kind: "command", slot: "tools", label: text("读取当前状态", "Read current state"), disabled: operation.busy || Boolean(operation.journal.pending || operation.journal.blocked), execute: reload }]}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
    <Feedback operation={operation} />
    {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>{detail && <>
      <RecordFacts items={[{ key: "name", label: text("规则", "Rule"), value: detail.rule.name }, { key: "state", label: text("来源状态", "Source state"), value: source(detail.source) },
        { key: "first", label: text("原首次时间", "Original first time"), value: new Date(detail.rule.firstAt).toLocaleString(locale) },
        { key: "limit", label: text("最多次数／间隔小时", "Maximum / interval hours"), value: `${detail.rule.occurrences} / ${detail.rule.intervalHours}` },
        { key: "rule-worker", label: text("规则消费", "Rule worker"), value: detail.ruleWorker === "running" ? text("运行中", "Running") : text("未启动", "Not running") },
        { key: "outreach-worker", label: text("有限触达消费", "Outreach worker"), value: detail.outreachWorker === "running" ? text("运行中", "Running") : text("未启动", "Not running") },
        { key: "run", label: text("原有限委托", "Original bounded run"), value: detail.run ? text("已登记，派发沿原记录", "Registered; read original dispatch evidence") : text("尚无原结果，不重建", "No original result; do not recreate") }]} />
      {detail.run && <Button onClick={() => operation.host.navigate(resolveCorePageLocation(operation.host.pages, { coreId: CRM_CORE_ID,
        pageId: scope.contactId ? "contact-outreach-run-detail" : "customer-outreach-run-detail", params: { ...scope, runId: detail.run!.id } }))}>{text("查看原有限委托", "View original bounded run")}</Button>}
      {!stopping && detail.rule.enabled && operation.can("publish") && !operation.confirmed && <Button danger disabled={operation.busy || Boolean(operation.journal.pending || operation.journal.blocked)}
        onClick={() => { setStopping(true); form.resetFields(); editor.markClean(); }}>{text("停用原规则", "Disable original rule")}</Button>}
      {stopping && <FormSection title={text("停用原规则", "Disable original rule")}>
        <Form.Item name="reason" label={text("原因", "Reason")} rules={[{ required: true }, { max: 240 }]}><Input.TextArea maxLength={240} /></Form.Item>
        <RecordDetailStack><ConfirmAction tone="danger" label={text("确认停用", "Confirm disable")} disabled={operation.busy || !detail.rule.enabled || !operation.can("publish") || Boolean(operation.journal.pending || operation.journal.blocked || operation.confirmed)}
          prompt={text("停止原规则和后继派发？已跨围栏的结果保留，不能承诺撤回邮件。", "Disable the rule and later dispatches? Existing fenced results are retained; messages cannot be recalled.")}
          onConfirm={async () => editor.submit(await form.validateFields())} />
          <Button disabled={operation.busy} onClick={() => { setStopping(false); form.resetFields(); editor.markClean(); }}>{text("取消处理", "Cancel decision")}</Button></RecordDetailStack>
      </FormSection>}
    </>}
    {page && <><Table rowKey={row => row.rule.id} dataSource={page.rows} pagination={false} columns={[
      { title: text("规则", "Rule"), key: "name", render: (_value, row) => row.rule.name },
      { title: text("来源状态", "Source state"), key: "state", render: (_value, row) => source(row.source) },
      { title: text("原首次时间", "Original first time"), key: "first", render: (_value, row) => new Date(row.rule.firstAt).toLocaleString(locale) },
      { title: text("已确认受理／最多次数", "Accepted / maximum"), key: "counts", render: (_value, row) => `${row.run?.confirmed ?? "—"} / ${row.rule.occurrences}` },
      { title: text("操作", "Actions"), key: "actions", render: (_value, row) => <Button onClick={() => open(row.rule.id)}>{text("查看", "View")}</Button> }
    ]} /><RecordDetailStack>{before && <Button onClick={() => setBefore(undefined)}>{text("首页", "First page")}</Button>}{page.next && <Button onClick={() => setBefore(page.next!)}>{text("下一页", "Next page")}</Button>}</RecordDetailStack></>}
    </QueryState>}
  </CorePage></Form>;
  return ruleId ? <RecordDetailLayout title={text("公共触达规则", "Public outreach rule")} header={<></>}
    onBack={() => operation.host.navigate(resolveCorePageLocation(operation.host.pages, { coreId: CRM_CORE_ID, pageId: listId, params: scope }))}>{content}</RecordDetailLayout> : content;
}
function CrmOutreachRulePage() {
  const host = useCorePageHost(), customer = CrmIdSchema.safeParse(host.params?.customerId), contact = CrmIdSchema.optional().safeParse(host.params?.contactId),
    authorization = CrmIdSchema.optional().safeParse(host.params?.authorizationId), rule = CrmOutreachPublicRuleIdSchema.optional().safeParse(host.params?.ruleId);
  if (!customer.success || !contact.success || !authorization.success || !rule.success) return <CorePage><Alert type="error" title="当前公共触达规则范围不可用" /></CorePage>;
  const scope = { customerId: customer.data, ...(contact.data ? { contactId: contact.data } : {}) }, key = JSON.stringify([host.lifetimeKey, scope, authorization.data, rule.data]);
  return authorization.data ? <RulePublisher key={key} scope={scope} authorizationId={authorization.data} /> : <RuleRecords key={key} scope={scope} ruleId={rule.data} />;
}
export function crmOutreachRulePages(): CoreAdminContribution<ComponentType>["pages"] {
  const title = { default: "公共触达规则", translations: { "en-US": "Public outreach rules" } }, publish = { default: "发布公共触达规则", translations: { "en-US": "Publish public outreach rule" } };
  return [
    { id: "customer-outreach-rules", path: "/customers/:customerId/outreach-rules", title, parent: "customer-outreach", permissions: required(), component: CrmOutreachRulePage },
    { id: "customer-outreach-rule-detail", path: "/customers/:customerId/outreach-rules/:ruleId", title, parent: "customer-outreach-rules", permissions: required(), component: CrmOutreachRulePage },
    { id: "customer-outreach-rule-publish", path: "/customers/:customerId/outreach-templates/:authorizationId/rule", title: publish, parent: "customer-outreach-template-detail", permissions: [...required(), ...publishPermissions], component: CrmOutreachRulePage },
    { id: "contact-outreach-rules", path: "/customers/:customerId/contacts/:contactId/outreach-rules", title, parent: "contact-outreach", permissions: required(true), component: CrmOutreachRulePage },
    { id: "contact-outreach-rule-detail", path: "/customers/:customerId/contacts/:contactId/outreach-rules/:ruleId", title, parent: "contact-outreach-rules", permissions: required(true), component: CrmOutreachRulePage },
    { id: "contact-outreach-rule-publish", path: "/customers/:customerId/contacts/:contactId/outreach-templates/:authorizationId/rule", title: publish, parent: "contact-outreach-template-detail", permissions: [...required(true), ...publishPermissions], component: CrmOutreachRulePage }
  ];
}
