/** CRM触达正文沿底座表单/列表/详情与原会话。只存原操作号，批准和送达分别呈现。 */
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCoreForm, useCorePageHost, useCoreRequest, useLocale, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ConfirmAction, Form, FormSection, Input, QueryState, RecordDetailLayout, RecordDetailStack,
  RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { OutreachDispatchControls } from "./outreach-controls";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CrmIdSchema, CrmOutreachOptionsSchema, CrmOutreachPageSchema, CrmOutreachDetailSchema,
  CrmOutreachReceiptSchema, CrmOutreachReceiptLookupSchema, PrepareCrmOutreachSchema, DecideCrmOutreachSchema,
  type CrmOutreachQuery, type CrmOutreachReceipt } from "@rental-os/crm-core/contracts";

type Scope = { customerId: string; contactId?: string };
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
const states = { pending_approval: ["待审核", "Awaiting review"], approved: ["已批准", "Approved"], cancelled: ["已取消", "Cancelled"] } as const;
const reasons = { eligible: ["当前联系资格有效", "Current contact eligibility is valid"], expired: ["原意图已过期", "The original intent expired"],
  customer_changed: ["客户或归属修订已变化", "The customer or ownership revision changed"], relationship_changed: ["联系人关系已变化", "The contact relationship changed"],
  point_changed: ["联系方式修订已变化", "The contact point revision changed"], contact_not_allowed: ["当前联系依据不允许触达", "Current contact evidence does not allow outreach"],
  cancelled: ["原意图已取消", "The original intent was cancelled"], authorization_unavailable: ["当前绑定未提供原模板授权", "Original template authorization is unavailable"],
  authorization_changed: ["原模板授权或当前执行资格已变化", "Original template authorization or current execution eligibility changed"],
  authorization_revoked: ["原模板授权已撤回", "Original template authorization was revoked"],
  feedback_pending: ["反馈关联待核", "Feedback association pending"], feedback_received: ["已收到回复或退订，旧内容已停发", "Reply or unsubscribe received; old content blocked"] } as const;
const required = (contact = false) => [{ resource: "outreach", action: "read" }, { resource: "customer", action: "read" },
  { resource: "contact-point", action: "read" }, ...(contact ? [{ resource: "contact", action: "read" }] : [])];
function useOutreachOperation(scope: Scope, intentId?: string) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const journalKey = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "outreach", scope.customerId, scope.contactId, intentId ?? "prepare"]);
  const readJournal = () => readSettingsReference(storage(), journalKey, reference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), [denied, setDenied] = useState(false);
  const [confirmed, setConfirmed] = useState<CrmOutreachReceipt>(), alive = useRef(false);
  const base = `/customers/${encodeURIComponent(scope.customerId)}/outreach`, relation = { contactId: scope.contactId };
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", onStorage); return () => window.removeEventListener("storage", onStorage); }, [journalKey]);
  const can = (action: string) => session.user?.permissions?.includes(`crm:outreach:${action}`) === true
    && host.canAccess(CRM_CORE_ID, [{ resource: "outreach", action }]);
  const accept = async (original: Reference, receipt: CrmOutreachReceipt) => {
    if (receipt.operationId !== original.operationId || receipt.customerId !== scope.customerId || receipt.contactId !== scope.contactId
      || intentId && receipt.intentId !== intentId) throw Error("CRM original outreach receipt mismatch");
    if (!alive.current) return;
    clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); setConfirmed(receipt);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error("CRM safe submission unavailable");
    setBusy(true); setFailed(false);
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || !alive.current) throw Error("CRM outreach operation unavailable"); return work();
    }); } catch (error) { if (alive.current) setFailed(true); throw error; }
    finally { if (alive.current) setBusy(false); }
  };
  const dispatch = (action: "prepare" | "approve" | "cancel", make: () => { operationId: string }) => run(async () => {
    const existing = readJournal();
    if (existing.pending || existing.blocked || denied || !can(action)) throw Error("CRM outreach needs current access and original reconciliation");
    const command = make(), original = { operationId: command.operationId };
    retainSettingsReference(storage(), journalKey, original); const stored = readJournal(); setJournal(stored);
    if (stored.blocked || stored.pending?.operationId !== original.operationId) throw Error("CRM original outreach journal unavailable");
    let receipt: CrmOutreachReceipt;
    try { receipt = CrmOutreachReceiptSchema.parse(await request(action === "prepare" ? `${base}/prepare` : `${base}/${encodeURIComponent(intentId!)}/${action}`,
      { method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      if (alive.current && beforeCommit(error)) {
        clearSettingsReference(storage(), journalKey, original); setJournal(readJournal());
        if ((error as { response?: { status?: number } })?.response?.status === 403) { setDenied(true); client.removeQueries({ queryKey }); }
      }
      throw error;
    }
    if (receipt.action !== ({ prepare: "prepared", approve: "approved", cancel: "cancelled" } as const)[action]) throw Error("CRM outreach receipt action mismatch");
    await accept(original, receipt); return receipt;
  });
  const reconcile = () => run(async () => {
    const original = readJournal().pending; if (!original) throw Error("CRM original outreach reference missing");
    const value = CrmOutreachReceiptLookupSchema.parse(await request(`/customers/${encodeURIComponent(scope.customerId)}/outreach-operations/${encodeURIComponent(original.operationId)}/read`,
      { method: "post", data: relation, retryAuthentication: false }));
    if (value.status !== "recorded") throw Error("CRM original outreach result remains unresolved");
    await accept(original, value.receipt); return value.receipt;
  });
  const reset = () => { setConfirmed(undefined); setFailed(false); };
  return { request, queryKey, base, relation, journal, busy, failed, denied, confirmed, can, dispatch, reconcile, reset,
    enabled: can("read") && !journal.pending && !journal.blocked && !denied && !confirmed };
}
function OperationFeedback({ operation }: { operation: ReturnType<typeof useOutreachOperation> }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  return <>
    {operation.journal.blocked && <Alert type="error" title={text("原操作存储不可用，提交已暂停", "Original operation storage is unavailable")} />}
    {operation.journal.pending && <Alert type="warning" title={text("原触达操作待核对", "Outreach operation unresolved")} description={<>
      <p>{operation.journal.pending.operationId}</p><ActionButton label={text("核对原操作", "Check original operation")} disabled={operation.busy} onAction={operation.reconcile} />
    </>} />}
    {operation.failed && <Alert type="error" title={text("操作尚未确认，请核对当前资料或原收据", "Check current facts or the original receipt")} />}
    {operation.denied && <Alert type="error" title={text("当前权限已变化，请重新进入获权入口", "Access changed; reopen an authorized entry")} />}
    {operation.confirmed && <Alert type="success" title={text("原触达操作已记录", "Original outreach operation recorded")}
      description={text("此结果不表示邮件已经派发或送达。", "This result does not indicate dispatch or delivery.")} />}
  </>;
}
type Draft = { pointId: string; purpose: "sales_follow_up" | "service" | "marketing"; message: { subject: string; text: string }; validForHours: number };
function OutreachList({ scope }: { scope: Scope }) {
  const host = useCorePageHost(), operation = useOutreachOperation(scope), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const label = (value: readonly [string, string]) => text(value[0], value[1]);
  const [cursor, setCursor] = useState<CrmOutreachQuery["before"]>(), [editing, setEditing] = useState(false), [form] = Form.useForm<Draft>();
  const query = useQuery({ queryKey: [...operation.queryKey, "outreach-list", scope.customerId, scope.contactId, cursor], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const [options, page] = await Promise.all([
        operation.request(`${operation.base}/options`, { method: "post", data: operation.relation, signal, retryAuthentication: false }),
        operation.request(`${operation.base}/query`, { method: "post", data: { ...operation.relation, before: cursor, limit: 20 }, signal, retryAuthentication: false })
      ]); return { options: CrmOutreachOptionsSchema.parse(options), page: CrmOutreachPageSchema.parse(page) };
    } });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error, blocked = !ready || operation.busy;
  const editor = useCoreForm({ form, permissions: [...required(Boolean(scope.contactId)), { resource: "outreach", action: "prepare" }], disabled: blocked || !operation.can("prepare"),
    onSave: values => operation.dispatch("prepare", () => {
      if (!ready || !query.data) throw Error("CRM outreach requires current recipient choices");
      const point = query.data.options.points.find(value => value.id === values.pointId); if (!point) throw Error("CRM current email choice missing");
      return PrepareCrmOutreachSchema.parse({ ...values, ...operation.relation, operationId: crypto.randomUUID(),
        expectedCustomerRevision: query.data.options.customerRevision, expectedPointRevision: point.revision });
    }) });
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked) throw Error("CRM original outreach operation unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM outreach read failed");
    operation.reset(); setEditing(false); form.resetFields(); editor.markClean(); return result.data;
  };
  const params = { ...scope }, detailId = scope.contactId ? "contact-outreach-detail" : "customer-outreach-detail";
  return <Form form={form} layout="vertical" disabled={blocked} {...editor.formProps}><CorePage actions={[
    { id: "back", kind: "navigate", slot: "navigation", label: text("联系方式与偏好", "Contact points"),
      to: { coreId: CRM_CORE_ID, pageId: scope.contactId ? "contact-contact-points" : "customer-contact-points", params } },
    { id: "templates", kind: "navigate", slot: "tools", label: text("固定触达模板", "Fixed outreach templates"),
      permissions: [{ resource: "outreach-template", action: "read" }],
      to: { coreId: CRM_CORE_ID, pageId: scope.contactId ? "contact-outreach-templates" : "customer-outreach-templates", params } }
  ]}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
    <OperationFeedback operation={operation} />
    {operation.confirmed && <RecordDetailStack>
      <Button onClick={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: detailId, params: { ...scope, intentId: operation.confirmed!.intentId } }))}>
        {text("查看原意图", "View original intent")}</Button><ActionButton label={text("重新读取", "Reload")} onAction={reload} disabled={operation.busy} />
    </RecordDetailStack>}
    {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {ready && query.data && <>
        <Alert type="info" title={query.data.options.delivery === "configured"
          ? text("手工内容逐次审核；派发另核当前通道与触达限制", "Manual content uses individual review; dispatch checks the channel and controls")
          : text("当前触达通道未装配，不能派发", "The current outreach channel is unavailable")} />
        <RecordFacts items={[{ key: "customer", label: text("当前客户", "Current customer"), value: query.data.options.customerName }]} />
        {editing ? <FormSection title={text("准备固定触达内容", "Prepare fixed outreach content")}>
          <Form.Item name="pointId" label={text("邮箱", "Email")} rules={[{ required: true }]}><Select options={query.data.options.points.map(value => ({ value: value.id, label: value.value }))} /></Form.Item>
          <Form.Item name="purpose" label={text("消息目的", "Purpose")} rules={[{ required: true }]}><Select options={[
            { value: "sales_follow_up", label: text("销售跟进", "Sales follow-up") }, { value: "service", label: text("服务", "Service") }, { value: "marketing", label: text("营销", "Marketing") }
          ]} /></Form.Item>
          <Form.Item name={["message", "subject"]} label={text("主题", "Subject")} rules={[{ required: true }, { max: 160 }]}><Input maxLength={160} /></Form.Item>
          <Form.Item name={["message", "text"]} label={text("正文", "Text")} rules={[{ required: true }, { max: 10000 }]}><Input.TextArea rows={6} maxLength={10000} /></Form.Item>
          <Form.Item name="validForHours" label={text("有效时限（小时）", "Validity in hours")} rules={[{ required: true }, { type: "number", min: 1, max: 168 }]}
            getValueFromEvent={(event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value)}>
            <Input type="number" min={1} max={168} /></Form.Item>
          <RecordDetailStack><SaveButton form={form} onSave={editor.submit} label={text("保存待审核意图", "Save for review")} disabled={blocked || !operation.can("prepare")} />
            <Button disabled={operation.busy} onClick={() => { setEditing(false); form.resetFields(); editor.markClean(); }}>{text("取消编辑", "Cancel editing")}</Button></RecordDetailStack>
        </FormSection> : <>
          {operation.can("prepare") && <Button disabled={blocked || !query.data.options.points.length} onClick={() => {
            form.resetFields(); form.setFieldsValue({ purpose: "sales_follow_up", validForHours: 24 }); editor.markClean(); setEditing(true);
          }}>{text("准备触达意图", "Prepare outreach")}</Button>}
          <Table rowKey="id" dataSource={query.data.page.rows} pagination={false} columns={[
            { title: text("主题", "Subject"), dataIndex: "subject" },
            { title: text("状态", "State"), key: "state", render: (_, value) => label(states[value.state]) },
            { title: text("有效至", "Valid until"), key: "expires", render: (_, value) => new Date(value.expiresAt).toLocaleString(locale, { hour12: false }) },
            { title: text("查看", "View"), key: "open", render: (_, value) => <Button onClick={() => host.navigate(resolveCorePageLocation(host.pages,
              { coreId: CRM_CORE_ID, pageId: detailId, params: { ...scope, intentId: value.id } }))}>{text("查看原意图", "View intent")}</Button> }
          ]} />
          <RecordDetailStack><Button disabled={!cursor || blocked} onClick={() => setCursor(undefined)}>{text("回到首批", "First page")}</Button>
            <Button disabled={!query.data.page.next || blocked} onClick={() => setCursor(query.data!.page.next ?? undefined)}>{text("下一批", "Next page")}</Button>
            <ActionButton label={text("重新读取", "Reload")} onAction={reload} disabled={operation.busy} /></RecordDetailStack>
        </>}
      </>}
    </QueryState>}
  </CorePage></Form>;
}
function OutreachDetail({ scope, intentId }: { scope: Scope; intentId: string }) {
  const host = useCorePageHost(), session = useAdminSession(), operation = useOutreachOperation(scope, intentId), { locale } = useLocale(), [form] = Form.useForm<{ reason: string }>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const label = (value: readonly [string, string]) => text(value[0], value[1]);
  const query = useQuery({ queryKey: [...operation.queryKey, "outreach-detail", scope.customerId, scope.contactId, intentId], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = CrmOutreachDetailSchema.parse(await operation.request(`${operation.base}/${encodeURIComponent(intentId)}/read`,
        { method: "post", data: operation.relation, signal, retryAuthentication: false }));
      if (value.intent.id !== intentId || value.intent.snapshot.customerId !== scope.customerId || value.intent.snapshot.contactId !== scope.contactId)
        throw Error("CRM outreach detail relation mismatch"); return value;
    } });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error;
  const decide = (action: "approve" | "cancel", reason: string) => operation.dispatch(action, () => {
    if (!ready || !query.data) throw Error("CRM outreach needs current fixed content");
    return DecideCrmOutreachSchema.parse({ ...operation.relation, operationId: crypto.randomUUID(), expectedRevision: query.data.intent.revision,
      contentHash: query.data.intent.contentHash, reason });
  });
  const approve = ready && query.data?.intent.state === "pending_approval" && query.data.eligibility === "eligible" && operation.can("approve");
  const editor = useCoreForm({ form, permissions: [...required(Boolean(scope.contactId)), { resource: "outreach", action: "approve" }],
    disabled: !approve || operation.busy, onSave: values => decide("approve", values.reason) });
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked) throw Error("CRM original outreach operation unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM outreach detail read failed");
    operation.reset(); form.resetFields(); editor.markClean(); return result.data;
  };
  const listId = scope.contactId ? "contact-outreach" : "customer-outreach";
  return <RecordDetailLayout title={text("触达意图详情", "Outreach intent")}
    onBack={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: listId, params: { ...scope } }))} header={<></>}>
    <Form form={form} layout="vertical" {...editor.formProps}><CorePage actions={[
      { id: "back", kind: "navigate", slot: "navigation", label: text("触达意图", "Outreach intents"), to: { coreId: CRM_CORE_ID, pageId: listId, params: { ...scope } } }
    ]}>
      <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
      <OperationFeedback operation={operation} />
      <Alert type="info" title={text("批准只保存审核事实，发送须另核当前资格与通道", "Approval records the review; dispatch separately checks current eligibility and channel")} />
      {operation.confirmed && <ActionButton label={text("读取当前原意图", "Read current intent")} onAction={reload} disabled={operation.busy} />}
      {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
        {ready && query.data && <>
          <RecordFacts items={[
            { key: "customer", label: text("当前客户", "Current customer"), value: query.data.customerName },
            { key: "recipient", label: text("固定收件人", "Fixed recipient"), value: query.data.intent.snapshot.recipient },
            { key: "state", label: text("状态", "State"), value: label(states[query.data.intent.state]) },
            { key: "eligibility", label: text("当前资格", "Current eligibility"), value: label(reasons[query.data.eligibility]) },
            { key: "subject", label: text("主题", "Subject"), value: query.data.intent.snapshot.message.subject },
            { key: "text", label: text("固定正文", "Fixed text"), value: query.data.intent.snapshot.message.text },
            { key: "expires", label: text("有效至", "Valid until"), value: new Date(query.data.intent.snapshot.expiresAt).toLocaleString(locale, { hour12: false }) },
            ...(query.data.intent.approval ? [{ key: "approval", label: text("原批准原因", "Original approval reason"), value: query.data.intent.approval.reason }] : []),
            ...(query.data.intent.approval?.basis ? [{ key: "approval-basis", label: text("批准依据", "Approval basis"), value: text("原有界授权自动批准", "Automatic approval under the original bounded authorization") }] : []),
            ...(query.data.intent.cancellation ? [{ key: "cancellation", label: text("取消原因", "Cancellation reason"), value: query.data.intent.cancellation.reason }] : [])
          ]} />
          {query.data.intent.state !== "cancelled" && (operation.can("approve") || operation.can("cancel")) && <FormSection title={text("原意图处理", "Review original intent")}>
            <Form.Item name="reason" label={text("处理原因", "Reason")} rules={[{ required: true }, { max: 240 }]}><Input.TextArea maxLength={240} disabled={operation.busy} /></Form.Item>
            <RecordDetailStack>
              {operation.can("approve") && <SaveButton form={form} label={text("批准固定内容", "Approve fixed content")} onSave={editor.submit} disabled={!approve || operation.busy} />}
              {operation.can("cancel") && <ConfirmAction tone="danger" label={text("取消原意图", "Cancel original intent")} disabled={!ready || operation.busy || !["not_dispatched", "not_accepted"].includes(query.data.dispatch)}
                prompt={text("取消这次尚未派发的固定触达意图？", "Cancel this fixed, undispatched outreach intent?")}
                onConfirm={async () => { const values = await form.validateFields(); return decide("cancel", values.reason); }} />}
            </RecordDetailStack>
          </FormSection>}
          {query.data.feedbackRecordsAvailable && session.user?.permissions?.includes("crm:outreach-feedback:read") === true
            && host.canAccess(CRM_CORE_ID, [{ resource: "outreach-feedback", action: "read" }]) && <ActionButton label={text("查看邮件反馈", "View mail feedback")}
              onAction={async () => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID,
                pageId: scope.contactId ? "contact-outreach-feedback" : "customer-outreach-feedback", params: { ...scope } }))} />}
          {query.data.dispatchRecordsAvailable && <OutreachDispatchControls scope={scope} detail={query.data} />}
        </>}
      </QueryState>}
    </CorePage></Form>
  </RecordDetailLayout>;
}
function CrmOutreachPage() {
  const host = useCorePageHost(), customer = CrmIdSchema.safeParse(host.params?.customerId), contact = CrmIdSchema.optional().safeParse(host.params?.contactId);
  const intent = CrmIdSchema.optional().safeParse(host.params?.intentId);
  if (!customer.success || !contact.success || !intent.success) return <CorePage><Alert type="error" title="当前触达关系不可用" /></CorePage>;
  const scope = { customerId: customer.data, ...(contact.data ? { contactId: contact.data } : {}) }, key = JSON.stringify([host.lifetimeKey, scope, intent.data]);
  return intent.data ? <OutreachDetail key={key} scope={scope} intentId={intent.data} /> : <OutreachList key={key} scope={scope} />;
}
export function crmOutreachPages(): CoreAdminContribution<ComponentType>["pages"] {
  const title = { default: "触达意图", translations: { "en-US": "Outreach intents" } }, detail = { default: "触达意图详情", translations: { "en-US": "Outreach intent" } };
  return [
    { id: "customer-outreach", path: "/customers/:customerId/outreach", title, permissions: required(), component: CrmOutreachPage },
    { id: "customer-outreach-detail", path: "/customers/:customerId/outreach/:intentId", title: detail, parent: "customer-outreach", permissions: required(), component: CrmOutreachPage },
    { id: "contact-outreach", path: "/customers/:customerId/contacts/:contactId/outreach", title, permissions: required(true), component: CrmOutreachPage },
    { id: "contact-outreach-detail", path: "/customers/:customerId/contacts/:contactId/outreach/:intentId", title: detail, parent: "contact-outreach", permissions: required(true), component: CrmOutreachPage }
  ];
}
