/** 线索触达正文消费公共表单、列表、动作和原会话；原键由既有线索journal管理，不储存正文。 */
import { useState, type ChangeEvent, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { resolveCorePageLocation, isCoreVersionSupported, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCorePageHost, useCoreRequest, useCoreForm, useLocale, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { ActionButton, Alert, Button, ConfirmAction, Form, FormSection, Input, ListFilterBar, ListFilterItem, QueryState,
  RecordDetailLayout, RecordDetailStack, RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmIdSchema, CrmLeadOutreachOptionsSchema, CrmLeadOutreachPageSchema, CrmLeadOutreachDetailSchema,
  PrepareCrmLeadOutreachSchema, DecideCrmLeadOutreachSchema, type CrmLeadOutreachQuery } from "@rental-os/crm-core/contracts";
import { CrmOutreachDispatchOptionsSchema, CrmOutreachDeliveryLookupSchema, DispatchCrmLeadOutreachSchema } from "@rental-os/crm-core/contracts";
import type { z } from "zod";
import { useLeadOutreachOperation, useLeadOutreachDeliveryOperation, LeadOperationNotice } from "./lead-operation";

const required = [{ resource: "lead", action: "read" }, { resource: "lead-contact-point", action: "read" }, { resource: "outreach", action: "read" }];
const states = { pending_approval: ["待审核", "Awaiting review"], approved: ["已批准", "Approved"], cancelled: ["已取消", "Cancelled"] } as const;
const deliveryStates = { dispatch_fenced: ["派发围栏已提交，结果待核", "Dispatch committed; result needs review"], accepted: ["SMTP已受理，送达未确认", "SMTP accepted; delivery is unconfirmed"],
  not_accepted: ["SMTP确定未受理", "SMTP did not accept the message"], unknown: ["原运输结果未知，只能核对", "Original transport result unknown; review only"] } as const;
const reasons = { eligible: ["当前联系资格有效", "Current contact eligibility is valid"], expired: ["原意图已过期", "The original intent expired"],
  lead_changed: ["线索状态或修订已变化", "Lead state or revision changed"], identity_unverified: ["线索身份尚未核定", "Lead identity is unresolved"],
  point_changed: ["联系方式已变化", "Contact point changed"], contact_not_allowed: ["当前联系依据不允许触达", "Current contact basis does not allow outreach"],
  cancelled: ["原意图已取消", "The original intent was cancelled"],
  feedback_received: ["原准备后已有回复或退订，旧内容已停止", "A reply or unsubscribe after preparation stopped the old content"],
  feedback_pending: ["原邮件报告待核定，后续派发已暂停", "An original mail report is pending; further dispatch is held"],
  authorization_unavailable: ["当前绑定未提供原模板授权", "Original template authorization is unavailable"],
  authorization_revoked: ["原模板授权已撤回", "Original template authorization revoked"],
  authorization_expired: ["原模板授权已过期", "Original template authorization expired"],
  authorization_changed: ["原模板或授权依据已变化", "Original template or authorization changed"] } as const;
function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
function useAccess() {
  const host = useCorePageHost(), { user } = useAdminSession();
  return (action: string) => user?.permissions?.includes(`crm:outreach:${action}`) === true
    && host.canAccess(CRM_CORE_ID, [...required, { resource: "outreach", action }]);
}
function useFeedbackAccess() {
  const host = useCorePageHost(), { user } = useAdminSession();
  return user?.permissions?.includes("crm:outreach-feedback:read") === true
    && host.canAccess(CRM_CORE_ID, [...required, { resource: "outreach-feedback", action: "read" }]);
}
type Draft = { pointId: string; purpose: "sales_follow_up" | "service" | "marketing"; message: { subject: string; text: string }; validForHours: number };
function LeadOutreachList({ leadId }: { leadId: string }) {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), text = useText(), { locale } = useLocale(), can = useAccess(), feedbackRead = useFeedbackAccess();
  const { user } = useAdminSession(), templateRead = user?.permissions?.includes("crm:outreach-template:read") === true
    && host.canAccess(CRM_CORE_ID, [...required, { resource: "outreach-template", action: "read" }]);
  const operation = useLeadOutreachOperation(leadId), [editing, setEditing] = useState(false), [form] = Form.useForm<Draft>();
  const [before, setBefore] = useState<CrmLeadOutreachQuery["before"]>(), [state, setState] = useState<CrmLeadOutreachQuery["state"]>();
  const base = `/leads/${encodeURIComponent(leadId)}/outreach`, enabled = !operation.locked && can("read");
  const query = useQuery({ queryKey: [...queryKey, "lead-outreach", leadId, before, state], enabled, retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const [options, page] = await Promise.all([request(`/leads/${encodeURIComponent(leadId)}/outreach-options`, { signal }),
        request(`${base}/query`, { method: "post", data: { before, state, limit: 20 }, signal, retryAuthentication: false })]);
      return { options: CrmLeadOutreachOptionsSchema.parse(options), page: CrmLeadOutreachPageSchema.parse(page) };
    } });
  const ready = enabled && query.isSuccess && !query.error && !query.isFetching;
  const mayPrepare = ready && query.data?.options.preparation === "available" && can("prepare");
  const editor = useCoreForm({ form, permissions: [...required, { resource: "outreach", action: "prepare" }], disabled: !mayPrepare,
    onSave: values => {
      if (!mayPrepare || !query.data) throw Error("CRM lead outreach needs current permission and recipients");
      const point = query.data.options.points.find(row => row.id === values.pointId); if (!point) throw Error("CRM current lead email is unavailable");
      return operation.dispatch(`${base}/prepare`, "prepared", operationId => PrepareCrmLeadOutreachSchema.parse({ ...values, operationId,
        expectedLeadRevision: query.data!.options.leadRevision, expectedPointRevision: point.revision }));
    } });
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked) throw Error("CRM original outreach operation remains unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM lead outreach read failed");
    operation.resetConfirmed(); setEditing(false); form.resetFields(); editor.markClean(); return result.data;
  };
  const navigate = (intentId: string) => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: "lead-outreach-detail", params: { leadId, intentId } }));
  return <Form form={form} layout="vertical" disabled={!ready || operation.busy} {...editor.formProps}><CorePage actions={[
    ...(ready && query.data?.options.templateAuthorizationsAvailable && templateRead ? [{ id: "templates", kind: "navigate" as const, slot: "navigation" as const,
      label: text("固定触达模板", "Fixed outreach templates"), to: { coreId: CRM_CORE_ID, pageId: "lead-outreach-templates", params: { leadId } } }] : []),
    ...(ready && templateRead && host.binding && isCoreVersionSupported(host.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.6.0" })
      && host.canAccess(CRM_CORE_ID, [{ resource: "outreach-run", action: "read" }]) ? [{ id: "runs", kind: "navigate" as const, slot: "navigation" as const,
        label: text("有限触达委托", "Bounded outreach delegations"), to: { coreId: CRM_CORE_ID, pageId: "lead-outreach-runs", params: { leadId } } }] : []),
    ...(ready && query.data?.options.feedbackRecordsAvailable && feedbackRead ? [{ id: "feedback", kind: "navigate" as const, slot: "navigation" as const,
      label: text("线索邮件反馈", "Lead mail feedback"), to: { coreId: CRM_CORE_ID, pageId: "lead-outreach-feedback", params: { leadId } } }] : []),
    { id: "back", kind: "navigate", slot: "navigation", label: text("线索详情", "Lead details"), to: { coreId: CRM_CORE_ID, pageId: "lead-detail", params: { leadId } } },
    { id: "points", kind: "navigate", slot: "tools", label: text("联系方式与偏好", "Contact details and preferences"),
      to: { coreId: CRM_CORE_ID, pageId: "lead-contact-points", params: { leadId } } }
  ]}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <LeadOperationNotice operation={operation} />
    <Alert type="info" title={text("准备和批准记录原意图；派发另核当前通道、联系资格与共享频控", "Preparation and approval record the intent; dispatch checks current channel, eligibility and shared limits")} />
    {operation.confirmed && <RecordDetailStack>
      <Button onClick={() => navigate(operation.confirmed!.intentId)}>{text("查看原意图", "View original intent")}</Button>
      <ActionButton label={text("重新读取", "Reload")} onAction={reload} disabled={operation.busy} />
    </RecordDetailStack>}
    {enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {ready && query.data && <>
        <RecordFacts items={[{ key: "lead", label: text("当前线索", "Current lead"), value: query.data.options.leadName }]} />
        {query.data.options.preparation !== "available" && <Alert type="warning" title={query.data.options.preparation === "identity_unverified"
          ? text("先核定线索身份及联系依据", "Confirm lead identity and contact basis first") : text("当前线索不接受新触达", "The current lead does not accept new outreach")} />}
        {editing ? <FormSection title={text("准备固定触达内容", "Prepare fixed outreach content")}>
          <Form.Item name="pointId" label={text("邮箱", "Email")} rules={[{ required: true }]}><Select options={query.data.options.points.map(row => ({ value: row.id, label: row.value }))} /></Form.Item>
          <Form.Item name="purpose" label={text("消息目的", "Message purpose")} rules={[{ required: true }]}><Select options={[
            { value: "sales_follow_up", label: text("销售跟进", "Sales follow-up") }, { value: "service", label: text("服务", "Service") }, { value: "marketing", label: text("营销", "Marketing") }
          ]} /></Form.Item>
          <Form.Item name={["message", "subject"]} label={text("主题", "Subject")} rules={[{ required: true, whitespace: true, max: 160 }]}><Input maxLength={160} /></Form.Item>
          <Form.Item name={["message", "text"]} label={text("正文", "Text")} rules={[{ required: true, whitespace: true, max: 10000 }]}><Input.TextArea maxLength={10000} rows={6} /></Form.Item>
          <Form.Item name="validForHours" label={text("有效时限（小时）", "Validity in hours")} rules={[{ required: true }, { type: "number", min: 1, max: 168 }]}
            getValueFromEvent={(event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value)}><Input type="number" min={1} max={168} /></Form.Item>
          <RecordDetailStack><SaveButton form={form} onSave={editor.submit} label={text("保存待审核意图", "Save for review")} disabled={!mayPrepare || editor.busy} />
            <ConfirmAction label={text("取消填写", "Cancel editing")} prompt={text("放弃当前未保存内容？", "Discard the unsaved content?")}
              disabled={operation.busy || editor.busy} onConfirm={async () => { setEditing(false); form.resetFields(); editor.markClean(); }} /></RecordDetailStack>
        </FormSection> : <>
          <ListFilterBar><ListFilterItem label={text("状态", "State")}><Select allowClear value={state} disabled={!ready}
            options={Object.entries(states).map(([value, label]) => ({ value, label: text(label[0], label[1]) }))}
            onChange={value => { setState(value as CrmLeadOutreachQuery["state"]); setBefore(undefined); }} /></ListFilterItem>
            {can("prepare") && <Button disabled={!mayPrepare || !query.data.options.points.length} onClick={() => {
              form.resetFields(); form.setFieldsValue({ purpose: "sales_follow_up", validForHours: 24 }); editor.markClean(); setEditing(true);
            }}>{text("准备触达意图", "Prepare outreach")}</Button>}
          </ListFilterBar>
          <Table rowKey="id" dataSource={query.data.page.rows} pagination={false} columns={[
            { title: text("主题", "Subject"), dataIndex: "subject" },
            { title: text("状态", "State"), key: "state", render: (_, row) => text(states[row.state][0], states[row.state][1]) },
            { title: text("有效至", "Valid until"), key: "expires", render: (_, row) => new Date(row.expiresAt).toLocaleString(locale, { hour12: false }) },
            { title: text("查看", "View"), key: "action", render: (_, row) => <Button onClick={() => navigate(row.id)}>{text("查看原意图", "View intent")}</Button> }
          ]} />
          <RecordDetailStack><Button disabled={!before || !ready} onClick={() => setBefore(undefined)}>{text("回到首批", "First page")}</Button>
            <Button disabled={!query.data.page.next || !ready} onClick={() => setBefore(query.data!.page.next ?? undefined)}>{text("下一批", "Next page")}</Button>
            <ActionButton label={text("重新读取", "Reload")} onAction={reload} disabled={operation.busy} /></RecordDetailStack>
        </>}
      </>}
    </QueryState>}
  </CorePage></Form>;
}
function LeadOutreachDetail({ leadId, intentId }: { leadId: string; intentId: string }) {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), text = useText(), { locale } = useLocale(), can = useAccess(), feedbackRead = useFeedbackAccess();
  const operation = useLeadOutreachOperation(leadId, intentId), [form] = Form.useForm<{ reason: string }>();
  const deliveryOperation = useLeadOutreachDeliveryOperation(leadId, intentId);
  const busy = operation.busy || deliveryOperation.busy;
  const base = `/leads/${encodeURIComponent(leadId)}/outreach/${encodeURIComponent(intentId)}`, enabled = !operation.locked && !deliveryOperation.locked && can("read");
  const query = useQuery({ queryKey: [...queryKey, "lead-outreach-detail", leadId, intentId], enabled, retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = CrmLeadOutreachDetailSchema.parse(await request(base, { signal }));
      if (value.intent.id !== intentId || value.intent.snapshot.leadId !== leadId) throw Error("CRM original lead outreach relation mismatch");
      let dispatchOptions: z.infer<typeof CrmOutreachDispatchOptionsSchema> | undefined;
      let delivery: z.infer<typeof CrmOutreachDeliveryLookupSchema>["delivery"] | undefined;
      if (value.dispatchRecordsAvailable) {
        const [options, result] = await Promise.all([
          request(`/leads/${encodeURIComponent(leadId)}/outreach-dispatch/options`, { signal }), request(`${base}/delivery`, { signal })
        ]);
        dispatchOptions = CrmOutreachDispatchOptionsSchema.parse(options); delivery = CrmOutreachDeliveryLookupSchema.parse(result).delivery;
        if (delivery && (delivery.intentId !== intentId || delivery.state !== value.dispatch)) throw Error("CRM original dispatch changed; reload current facts");
      }
      return { ...value, dispatchOptions, delivery };
    } });
  const ready = enabled && query.isSuccess && !query.error && !query.isFetching;
  const decide = (action: "approve" | "cancel", reason: string) => {
    if (!ready || !query.data || !can(action)) throw Error("CRM lead outreach needs current facts and permission");
    return operation.dispatch(`${base}/${action}`, action === "approve" ? "approved" : "cancelled", operationId => DecideCrmLeadOutreachSchema.parse({
      operationId, expectedRevision: query.data!.intent.revision, contentHash: query.data!.intent.contentHash, reason }));
  };
  const mayApprove = ready && query.data?.eligibility === "eligible" && query.data.intent.state === "pending_approval" && can("approve");
  const maySend = ready && query.data?.eligibility === "eligible" && query.data.intent.state === "approved" && query.data.dispatch === "not_dispatched"
    && query.data.dispatchOptions?.dispatchAvailable && !query.data.dispatchOptions.controls.settings.paused && can("send");
  const editor = useCoreForm({ form, permissions: [...required, { resource: "outreach", action: "approve" }], disabled: !mayApprove,
    onSave: values => decide("approve", values.reason) });
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked || deliveryOperation.journal.pending || deliveryOperation.journal.blocked)
      throw Error("CRM original lead outreach result remains unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM lead outreach read failed");
    operation.resetConfirmed(); deliveryOperation.resetConfirmed(); form.resetFields(); editor.markClean(); return result.data;
  };
  const back = { coreId: CRM_CORE_ID, pageId: "lead-outreach", params: { leadId } };
  return <RecordDetailLayout title={text("线索触达意图", "Lead outreach intent")} header={<></>} onBack={() => host.navigate(resolveCorePageLocation(host.pages, back))}>
    <Form form={form} layout="vertical" disabled={!ready || busy} {...editor.formProps}><CorePage actions={[
      { id: "back", kind: "navigate", slot: "navigation", label: text("线索触达", "Lead outreach"), to: back },
      ...(ready && query.data?.feedbackRecordsAvailable && feedbackRead ? [{ id: "feedback", kind: "navigate" as const, slot: "navigation" as const,
        label: text("线索邮件反馈", "Lead mail feedback"), to: { coreId: CRM_CORE_ID, pageId: "lead-outreach-feedback", params: { leadId } } }] : [])
    ]}>
      <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending || deliveryOperation.journal.pending)} busy={editor.busy || busy} />
      <LeadOperationNotice operation={operation} />
      <LeadOperationNotice operation={deliveryOperation} />
      <Alert type="info" title={text("批准只记录审核，SMTP受理也不表示送达；未知结果只能核原派发", "Approval records review; SMTP acceptance is not delivery. Reconcile unknown results using the original dispatch")} />
      {(operation.confirmed || deliveryOperation.confirmed) && <ActionButton label={text("读取当前原意图与派发", "Read current intent and dispatch")} onAction={reload} disabled={busy} />}
      {enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
        {ready && query.data && <>
          <RecordFacts items={[
            { key: "lead", label: text("当前线索", "Current lead"), value: query.data.leadName },
            { key: "recipient", label: text("固定收件人", "Fixed recipient"), value: query.data.intent.snapshot.recipient },
            { key: "state", label: text("状态", "State"), value: text(states[query.data.intent.state][0], states[query.data.intent.state][1]) },
            { key: "eligibility", label: text("当前资格", "Current eligibility"), value: text(reasons[query.data.eligibility][0], reasons[query.data.eligibility][1]) },
            { key: "subject", label: text("主题", "Subject"), value: query.data.intent.snapshot.message.subject },
            { key: "content", label: text("固定正文", "Fixed content"), value: query.data.intent.snapshot.message.text },
            { key: "expires", label: text("有效至", "Valid until"), value: new Date(query.data.intent.snapshot.expiresAt).toLocaleString(locale, { hour12: false }) },
            ...(query.data.intent.approval ? [{ key: "approval", label: text("原批准原因", "Original approval reason"), value: query.data.intent.approval.reason }] : []),
            ...(query.data.intent.cancellation ? [{ key: "cancelled", label: text("原取消原因", "Original cancellation reason"), value: query.data.intent.cancellation.reason }] : [])
          ]} />
          {query.data.dispatchOptions && <RecordFacts items={[
            { key: "channel", label: text("当前通道", "Current channel"), value: query.data.dispatchOptions.channel === "configured" ? text("SMTP已配置", "SMTP configured") : text("不可用", "Unavailable") },
            { key: "paused", label: text("租户触达", "Tenant outreach"), value: query.data.dispatchOptions.controls.settings.paused ? text("已总停发", "Paused") : text("未暂停，仍核频控", "Not paused; limits still apply") },
            { key: "timezone", label: text("CRM时区", "CRM time zone"), value: query.data.dispatchOptions.timeZone },
            { key: "tenantLimit", label: text("租户24小时上限", "Tenant 24-hour limit"), value: query.data.dispatchOptions.controls.settings.tenant24HourLimit },
            { key: "destinationLimit", label: text("同地址/目的24小时上限", "Address/purpose 24-hour limit"), value: query.data.dispatchOptions.controls.settings.destination24HourLimit }
          ]} />}
          {query.data.delivery && <RecordFacts items={[
            { key: "dispatchState", label: text("原派发结果", "Original dispatch result"), value: text(deliveryStates[query.data.delivery.state][0], deliveryStates[query.data.delivery.state][1]) },
            { key: "message", label: text("原邮件标识", "Original message identifier"), value: query.data.delivery.messageId },
            { key: "fencedAt", label: text("围栏提交时间", "Dispatch committed at"), value: new Date(query.data.delivery.fencedAt).toLocaleString(locale, { hour12: false }) }
          ]} />}
          {query.data.delivery?.recovery === "manual_review" && <Alert type="warning" title={text("保留原派发等待可信证据，不换键或通道重发", "Keep the original dispatch for trusted evidence; do not resend with a new key or channel")} />}
          {!query.data.dispatchRecordsAvailable && <Alert type="info" title={text("当前绑定尚未提供线索派发记录", "The current binding does not provide lead dispatch records")} />}
          {query.data.intent.state !== "cancelled" && (can("approve") || can("cancel") || can("send")) && <FormSection title={text("原意图处理", "Review original intent")}>
            <Form.Item name="reason" label={text("处理原因", "Reason")} rules={[{ required: true, whitespace: true, max: 240 }]}><Input.TextArea maxLength={240} /></Form.Item>
            <RecordDetailStack>{can("approve") && <SaveButton form={form} onSave={editor.submit} label={text("批准固定内容", "Approve fixed content")} disabled={!mayApprove || busy} />}
              {can("cancel") && <ConfirmAction tone="danger" label={text("取消原意图", "Cancel original intent")} disabled={!ready || busy || !["not_dispatched", "not_accepted"].includes(query.data.dispatch)}
                prompt={text("取消这次尚未派发的固定线索触达？", "Cancel this fixed, undispatched lead outreach?")}
                onConfirm={async () => { const values = await form.validateFields(); return decide("cancel", values.reason); }} />}
              {can("send") && <ConfirmAction label={text("派发固定内容", "Dispatch fixed content")} disabled={!maySend || busy}
                prompt={text("按原批准内容派发？发送前再核当前资格和共享频控，受理后不能承诺撤回。", "Dispatch the approved content? Current eligibility and shared limits are checked again; an accepted message cannot be promised withdrawn.")}
                onConfirm={async () => {
                  if (!maySend || !query.data?.dispatchOptions) throw Error("CRM lead dispatch needs current approved content, channel and controls");
                  const values = await form.validateFields();
                  return deliveryOperation.dispatch(`${base}/dispatch`, "dispatch_requested", operationId => DispatchCrmLeadOutreachSchema.parse({ operationId,
                    expectedRevision: query.data!.intent.revision, contentHash: query.data!.intent.contentHash,
                    expectedControlsRevision: query.data!.dispatchOptions!.controls.revision, reason: values.reason }));
                }} />}</RecordDetailStack>
          </FormSection>}
        </>}
      </QueryState>}
    </CorePage></Form>
  </RecordDetailLayout>;
}
function LeadOutreachPage() {
  const host = useCorePageHost(), text = useText(), lead = CrmIdSchema.safeParse(host.params?.leadId), intent = CrmIdSchema.optional().safeParse(host.params?.intentId);
  if (!lead.success || !intent.success) return <CorePage><Alert type="error" title={text("当前线索触达入口不可用", "Lead outreach entry is unavailable")} /></CorePage>;
  const key = JSON.stringify([host.lifetimeKey, lead.data, intent.data]);
  return intent.data ? <LeadOutreachDetail key={key} leadId={lead.data} intentId={intent.data} /> : <LeadOutreachList key={key} leadId={lead.data} />;
}
export function crmLeadOutreachPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "lead-outreach", path: "/leads/:leadId/outreach", parent: "lead-detail", title: { default: "线索触达", translations: { "en-US": "Lead outreach" } },
      permissions: required, component: LeadOutreachPage },
    { id: "lead-outreach-detail", path: "/leads/:leadId/outreach/:intentId", parent: "lead-outreach", title: { default: "触达意图详情", translations: { "en-US": "Outreach intent" } },
      permissions: required, component: LeadOutreachPage }
  ];
}
