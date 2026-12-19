/** 只读原邮件反馈，消费底座列表/详情/动作与唯一会话。客户消息按纯文本显示，不新增壳或全局样式。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, DataTableText, ListFilterBar, ListFilterItem, ListSection, QueryState, RecordDetailLayout,
  RecordDetailStack, RecordFacts, Select, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { CRM_CORE_ID, CrmIdSchema, CrmOutreachFeedbackKindSchema, CrmOutreachFeedbackPageSchema, CrmOutreachFeedbackSchema,
  CrmLeadOutreachFeedbackPageSchema, CrmLeadOutreachFeedbackSchema,
  type CrmAnyOutreachFeedback, type CrmOutreachFeedbackScope as Scope, type CrmOutreachFeedbackQuerySchema } from "@rental-os/crm-core/contracts";
import type { z } from "zod";

const permissions = (contact = false, lead = false) => [{ resource: "outreach-feedback", action: "read" }, { resource: "outreach", action: "read" },
  ...(lead ? [{ resource: "lead", action: "read" }, { resource: "lead-contact-point", action: "read" }]
    : [{ resource: "customer", action: "read" }, { resource: "contact-point", action: "read" }, ...(contact ? [{ resource: "contact", action: "read" }] : [])])];
const kinds = { reply: ["客户回复", "Customer reply"], unsubscribe: ["关系退订", "Relationship unsubscribe"],
  delivered: ["通道报告送达", "Reported delivery"], permanent_failure: ["永久退信", "Permanent bounce"] } as const;
const purposes = { sales_follow_up: ["销售跟进", "Sales follow-up"], service: ["服务联系", "Service contact"], marketing: ["营销", "Marketing"] } as const;
const originalStates = { dispatch_fenced: ["原发送尚未核定", "Original dispatch unresolved"], accepted: ["原SMTP已受理", "Original SMTP accepted"],
  not_accepted: ["原SMTP未受理", "Original SMTP not accepted"], unknown: ["原发送结果未知", "Original dispatch unknown"] } as const;
function Feedback({ scope, eventId }: { scope: Scope; eventId?: string }) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const label = (value: readonly [string, string]) => text(value[0], value[1]);
  const [kind, setKind] = useState<z.infer<typeof CrmOutreachFeedbackKindSchema>>();
  const [queryInput, setQueryInput] = useState<z.infer<typeof CrmOutreachFeedbackQuerySchema>>({ limit: 20 });
  const lead = "leadId" in scope, contactId = "customerId" in scope ? scope.contactId : undefined;
  const current = host.canAccess(CRM_CORE_ID, permissions(Boolean(contactId), lead))
    && session.user?.permissions?.includes("crm:outreach-feedback:read") === true && session.user.permissions.includes("crm:outreach:read");
  const base = `/${"leadId" in scope ? `leads/${encodeURIComponent(scope.leadId)}` : `customers/${encodeURIComponent(scope.customerId)}`}/outreach-feedback`;
  const relation = lead ? {} : { contactId };
  const belongs = (value: CrmAnyOutreachFeedback) => "leadId" in scope ? "leadId" in value.report && value.report.leadId === scope.leadId
    : "customerId" in value.report && value.report.customerId === scope.customerId && value.report.contactId === scope.contactId;
  const query = useQuery({ queryKey: [...queryKey, "outreach-feedback", scope, eventId, queryInput], enabled: current,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const options = { method: "post" as const, signal, retryAuthentication: false };
      if (eventId) {
        const detail = (lead ? CrmLeadOutreachFeedbackSchema : CrmOutreachFeedbackSchema).parse(await request(`${base}/${encodeURIComponent(eventId)}/read`, { ...options, data: relation }));
        if (detail.id !== eventId || !belongs(detail)) throw Error("CRM original feedback relation mismatch");
        return { detail };
      }
      const page = (lead ? CrmLeadOutreachFeedbackPageSchema : CrmOutreachFeedbackPageSchema).parse(await request(`${base}/query`, { ...options, data: { ...queryInput, ...relation } }));
      if (page.rows.some(row => !belongs(row))) throw Error("CRM feedback page relation mismatch");
      return { page };
    } });
  const ready = current && query.isSuccess && !query.isFetching && !query.error;
  const detail = ready ? query.data?.detail : undefined, page = ready ? query.data?.page : undefined;
  const listId = lead ? "lead-outreach-feedback" : contactId ? "contact-outreach-feedback" : "customer-outreach-feedback";
  const detailId = lead ? "lead-outreach-feedback-detail" : contactId ? "contact-outreach-feedback-detail" : "customer-outreach-feedback-detail";
  const intentId = lead ? "lead-outreach-detail" : contactId ? "contact-outreach-detail" : "customer-outreach-detail";
  const time = (at: string) => new Date(at).toLocaleString(locale, { hour12: false });
  const open = (id: string) => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: detailId, params: { ...scope, eventId: id } }));
  const openIntent = (value: CrmAnyOutreachFeedback) => host.navigate(resolveCorePageLocation(host.pages,
    { coreId: CRM_CORE_ID, pageId: intentId, params: { ...scope, intentId: value.report.intentId } }));
  const reload = async () => { const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM feedback read failed"); return result.data; };
  const content = <CorePage actions={[
    ...(!eventId && page?.pendingRecordsAvailable ? [{ id: "pending", kind: "navigate" as const, slot: "navigation" as const,
      label: text("待核邮件报告", "Pending mail reports"), to: { coreId: CRM_CORE_ID,
        pageId: lead ? "lead-outreach-pending" : contactId ? "contact-outreach-pending" : "customer-outreach-pending", params: scope } }] : []),
    { id: "back", kind: "navigate", slot: "navigation", label: eventId ? text("邮件反馈", "Mail feedback") : text("触达意图", "Outreach intents"),
      to: { coreId: CRM_CORE_ID, pageId: eventId ? listId : lead ? "lead-outreach" : contactId ? "contact-outreach" : "customer-outreach", params: scope } },
    { id: "refresh", kind: "command", slot: "tools", label: text("重新读取", "Read again"), execute: reload, disabled: !current || query.isFetching }
  ]}>
    {!current && <Alert type="warning" title={text("当前本人反馈范围不可读", "Current owned feedback scope unavailable")} />}
    {current && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {detail && detail.id === eventId && belongs(detail) && <>
        <RecordFacts items={[
          { key: "kind", label: text("反馈", "Feedback"), value: label(kinds[detail.report.kind]) },
          { key: "occurred", label: text("发生时间", "Occurred"), value: time(detail.report.occurredAt) },
          { key: "recorded", label: text("接纳时间", "Recorded"), value: time(detail.recordedAt) },
          { key: "purpose", label: text("原联系目的", "Original purpose"), value: label(purposes[detail.purpose]) },
          { key: "source", label: text("来源", "Source"), value: text("原服务身份的已关联邮件报告", "Original service identity's linked mail report") },
          { key: "stopped", label: text("后续触达", "Further outreach"), value: detail.receipt.outboundStopped
            ? text("已阻断旧内容及对应后继", "Old content and corresponding successors blocked") : text("仅记录送达报告", "Delivery report recorded only") },
          { key: "runs", label: text("同时停止的有限委托", "Bounded delegations stopped"), value: detail.receipt.stoppedRuns },
          { key: "preference", label: text("联系资格", "Contact eligibility"), value: detail.receipt.contactDecision === "denied"
            ? detail.report.kind === "permanent_failure" ? text("该邮箱的全部联系目的已抑制", "All purposes for this mailbox suppressed") : text("原关系及联系目的已拒绝", "Original relationship and purpose denied")
            : text("未新增或恢复联系许可", "No contact permission added or restored") },
          { key: "dispatch", label: text("接纳时的原发送结果", "Original dispatch at recording"), value: label(originalStates[detail.receipt.originalDeliveryState]) },
          { key: "reference", label: text("来源事件编号", "Source event reference"), value: detail.report.sourceEventId }
        ]} />
        {detail.report.kind === "reply" && <RecordFacts items={[{ key: "reply", label: text("回复原文", "Reply text"), value: detail.report.text }]} />}
        <ActionButton label={text("查看原触达", "View original outreach")} onAction={async () => openIntent(detail)} disabled={!current || query.isFetching} />
        {detail.receipt.originalDeliveryState === "unknown" && <Alert type="warning" title={text("原邮件结果仍未知，反馈不会授权重发", "Original mail remains unknown; feedback does not authorize another send")} />}
      </>}
      {page && <>
        {page.ingress === "unavailable" && <Alert type="info" title={text("当前未启用反馈接入，历史记录仍可读取", "Feedback ingress is disabled; original records remain readable")} />}
        <ListFilterBar><ListFilterItem label={text("反馈类型", "Feedback type")}><Select value={kind ?? ""} disabled={query.isFetching}
          options={[{ value: "", label: text("全部", "All") }, ...Object.entries(kinds).map(([value, name]) => ({ value, label: label(name) }))]}
          onChange={value => setKind(value ? CrmOutreachFeedbackKindSchema.parse(value) : undefined)} /></ListFilterItem>
          <Button type="primary" disabled={query.isFetching} onClick={() => setQueryInput({ kind, limit: 20 })}>{text("查询", "Query")}</Button></ListFilterBar>
        <ListSection title={text("邮件反馈", "Mail feedback")}><Table<CrmAnyOutreachFeedback> rowKey="id" dataSource={page.rows} pagination={false} columns={[
          { key: "at", title: text("时间", "Time"), render: (_, row) => <DataTableText primary={time(row.report.occurredAt)} secondary={`${text("接纳", "Recorded")}: ${time(row.recordedAt)}`} /> },
          { key: "kind", title: text("反馈", "Feedback"), render: (_, row) => <DataTableText primary={label(kinds[row.report.kind])} secondary={label(purposes[row.purpose])} /> },
          { key: "result", title: text("处理", "Handling"), render: (_, row) => <DataTableText primary={row.report.kind === "reply" ? row.report.text.slice(0,100)
            : row.receipt.contactDecision === "denied" ? text("已记录联系拒绝", "Contact denial recorded") : label(kinds[row.report.kind])}
            secondary={row.receipt.outboundStopped ? text("旧内容及后继已停止", "Old content and successors stopped") : label(originalStates[row.receipt.originalDeliveryState])} /> },
          { key: "actions", title: text("操作", "Actions"), render: (_, row) => <Button disabled={query.isFetching || !current} onClick={() => open(row.id)}>{text("查看反馈", "View feedback")}</Button> }
        ]} /></ListSection>
        <RecordDetailStack>
          {queryInput.before && <Button disabled={query.isFetching} onClick={() => setQueryInput({ ...queryInput, before: undefined })}>{text("第一页", "First page")}</Button>}
          {page.next && <Button disabled={query.isFetching} onClick={() => setQueryInput({ ...queryInput, before: page.next! })}>{text("下一页", "Next page")}</Button>}
        </RecordDetailStack>
      </>}
    </QueryState>}
  </CorePage>;
  return eventId ? <RecordDetailLayout title={text("邮件反馈详情", "Mail feedback detail")} header={<></>}
    onBack={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: listId, params: scope }))}>{content}</RecordDetailLayout> : content;
}
function CrmOutreachFeedbackPage() {
  const host = useCorePageHost(), customer = CrmIdSchema.safeParse(host.params?.customerId), contact = CrmIdSchema.optional().safeParse(host.params?.contactId);
  const event = CrmIdSchema.optional().safeParse(host.params?.eventId);
  if (!customer.success || !contact.success || !event.success) return <CorePage><Alert type="error" title="当前邮件反馈关系不可用" /></CorePage>;
  const scope = { customerId: customer.data, ...(contact.data ? { contactId: contact.data } : {}) };
  return <Feedback key={JSON.stringify([host.lifetimeKey, scope, event.data])} scope={scope} eventId={event.data} />;
}
function CrmLeadOutreachFeedbackPage() {
  const host = useCorePageHost(), lead = CrmIdSchema.safeParse(host.params?.leadId), event = CrmIdSchema.optional().safeParse(host.params?.eventId);
  if (!lead.success || !event.success) return <CorePage><Alert type="error" title="当前线索反馈关系不可用" /></CorePage>;
  const scope = { leadId: lead.data };
  return <Feedback key={JSON.stringify([host.lifetimeKey, scope, event.data])} scope={scope} eventId={event.data} />;
}
export function crmOutreachFeedbackPages(): CoreAdminContribution<ComponentType>["pages"] {
  const title = { default: "邮件反馈", translations: { "en-US": "Mail feedback" } }, detail = { default: "邮件反馈详情", translations: { "en-US": "Mail feedback detail" } };
  return [
    { id: "lead-outreach-feedback", path: "/leads/:leadId/outreach-feedback", title, parent: "lead-outreach", permissions: permissions(false, true), component: CrmLeadOutreachFeedbackPage },
    { id: "lead-outreach-feedback-detail", path: "/leads/:leadId/outreach-feedback/:eventId", title: detail, parent: "lead-outreach-feedback", permissions: permissions(false, true), component: CrmLeadOutreachFeedbackPage },
    { id: "customer-outreach-feedback", path: "/customers/:customerId/outreach-feedback", title, permissions: permissions(), component: CrmOutreachFeedbackPage },
    { id: "customer-outreach-feedback-detail", path: "/customers/:customerId/outreach-feedback/:eventId", title: detail, parent: "customer-outreach-feedback", permissions: permissions(), component: CrmOutreachFeedbackPage },
    { id: "contact-outreach-feedback", path: "/customers/:customerId/contacts/:contactId/outreach-feedback", title, permissions: permissions(true), component: CrmOutreachFeedbackPage },
    { id: "contact-outreach-feedback-detail", path: "/customers/:customerId/contacts/:contactId/outreach-feedback/:eventId", title: detail, parent: "contact-outreach-feedback", permissions: permissions(true), component: CrmOutreachFeedbackPage }
  ];
}
