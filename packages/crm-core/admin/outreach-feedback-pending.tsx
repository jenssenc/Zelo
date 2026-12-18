/** 待核报告消费底座列表/详情及原会话；未完成关联的内容只作为来源报告显示。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { Alert, Button, DataTableText, ListFilterBar, ListFilterItem, ListSection, QueryState, RecordDetailLayout,
  RecordFacts, Select, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { CRM_CORE_ID, CrmIdSchema, CrmOutreachPendingSchema, CrmOutreachPendingPageSchema,
  CrmLeadOutreachPendingSchema, CrmLeadOutreachPendingPageSchema,
  type CrmAnyOutreachPending, type CrmOutreachFeedbackScope as Scope, type CrmOutreachPendingQuerySchema } from "@rental-os/crm-core/contracts";
import type { z } from "zod";

const required = (contact = false, lead = false) => [{ resource: "outreach-feedback", action: "read" }, { resource: "outreach", action: "read" },
  ...(lead ? [{ resource: "lead", action: "read" }, { resource: "lead-contact-point", action: "read" }]
    : [{ resource: "customer", action: "read" }, { resource: "contact-point", action: "read" }, ...(contact ? [{ resource: "contact", action: "read" }] : [])])];
const kinds = { reply: ["回复报告", "Reply report"], unsubscribe: ["退订报告", "Unsubscribe report"],
  delivered: ["送达报告", "Delivery report"], permanent_failure: ["永久退信报告", "Permanent bounce report"] } as const;
function Pending({ scope, eventId }: { scope: Scope; eventId?: string }) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const kindLabel = (kind: keyof typeof kinds) => text(kinds[kind][0], kinds[kind][1]);
  const [state, setState] = useState<"pending" | "linked" | "all">("pending");
  const [filter, setFilter] = useState<z.infer<typeof CrmOutreachPendingQuerySchema>>({ state: "pending", limit: 20 });
  const lead = "leadId" in scope, contactId = "customerId" in scope ? scope.contactId : undefined;
  const current = host.canAccess(CRM_CORE_ID, required(Boolean(contactId), lead))
    && session.user?.permissions?.includes("crm:outreach-feedback:read") === true && session.user.permissions.includes("crm:outreach:read");
  const base = `/${"leadId" in scope ? `leads/${encodeURIComponent(scope.leadId)}` : `customers/${encodeURIComponent(scope.customerId)}`}/outreach-feedback-pending`;
  const relation = lead ? {} : { contactId };
  const belongs = (value: CrmAnyOutreachPending) => "leadId" in scope ? "leadId" in value.report && value.report.leadId === scope.leadId
    : "customerId" in value.report && value.report.customerId === scope.customerId && value.report.contactId === scope.contactId;
  const query = useQuery({ queryKey: [...queryKey, "outreach-feedback-pending", scope, eventId, filter], enabled: current,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const options = { method: "post" as const, signal, retryAuthentication: false };
      if (eventId) {
        const detail = (lead ? CrmLeadOutreachPendingSchema : CrmOutreachPendingSchema).parse(await request(`${base}/${encodeURIComponent(eventId)}/read`, { ...options, data: relation }));
        if (detail.id !== eventId || !belongs(detail)) throw Error("CRM pending report scope mismatch");
        return { detail };
      }
      const page = (lead ? CrmLeadOutreachPendingPageSchema : CrmOutreachPendingPageSchema).parse(await request(`${base}/query`, { ...options, data: { ...filter, ...relation } }));
      if (page.rows.some(row => !belongs(row))) throw Error("CRM pending report page scope mismatch");
      return { page };
    } });
  const ready = current && query.isSuccess && !query.isFetching && !query.error;
  const page = ready ? query.data?.page : undefined, detail = ready ? query.data?.detail : undefined;
  const listId = lead ? "lead-outreach-pending" : contactId ? "contact-outreach-pending" : "customer-outreach-pending";
  const feedbackId = lead ? "lead-outreach-feedback" : contactId ? "contact-outreach-feedback" : "customer-outreach-feedback";
  const time = (value: string) => new Date(value).toLocaleString(locale, { hour12: false });
  const reload = async () => { const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM pending report read failed"); return result.data; };
  const content = <CorePage actions={[
    { id: "back", kind: "navigate", slot: "navigation", label: eventId ? text("待核报告", "Pending reports") : text("邮件反馈", "Mail feedback"),
      to: { coreId: CRM_CORE_ID, pageId: eventId ? listId : feedbackId, params: scope } },
    { id: "refresh", kind: "command", slot: "tools", label: text("重新读取", "Read again"), disabled: !current || query.isFetching, execute: reload }
  ]}>
    {!current && <Alert type="warning" title={text("当前待核报告范围不可读", "Pending report scope unavailable")} />}
    {current && !eventId && <ListFilterBar><ListFilterItem label={text("关联状态", "Association state")}><Select value={state} disabled={query.isFetching}
      options={[{ value: "pending", label: text("待核定", "Pending") }, { value: "linked", label: text("已关联", "Linked") }, { value: "all", label: text("全部", "All") }]}
      onChange={value => setState(value as typeof state)} /></ListFilterItem>
      <Button type="primary" disabled={query.isFetching} onClick={() => setFilter({ state: state === "all" ? undefined : state, limit: 20 })}>{text("查询", "Query")}</Button></ListFilterBar>}
    {current && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {detail && <>
        {detail.state === "pending" && <Alert type="warning" title={text("原邮件关联尚未核定", "Original mail association pending")}
          description={detail.report.kind === "delivered" ? text("尚无可核定的送达事实。", "Delivery has not been verified.")
            : text("该地址的后续派发已暂停，须由原受信来源沿同一事件核定。", "Further dispatch to this address is held until the original trusted source verifies this event.")} />}
        <RecordFacts items={[
          { key: "state", label: text("关联状态", "Association"), value: detail.state === "linked" ? text("原服务已关联", "Linked by original service") : text("待核定", "Pending") },
          { key: "kind", label: text("来源报告", "Source report"), value: kindLabel(detail.report.kind) },
          { key: "occurred", label: text("报告发生时间", "Reported occurrence"), value: time(detail.report.occurredAt) },
          { key: "recorded", label: text("保留时间", "Recorded"), value: time(detail.recordedAt) },
          { key: "reference", label: text("来源事件编号", "Source event reference"), value: detail.report.sourceEventId },
          { key: "recipient", label: text("报告中的地址", "Reported address"), value: detail.report.recipient }
        ]} />
        {detail.report.kind === "reply" && <RecordFacts items={[{ key: "text", label: text("来源回复原文", "Original reply report"), value: detail.report.text }]} />}
        {detail.resolution && <Button onClick={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID,
          pageId: lead ? "lead-outreach-feedback-detail" : contactId ? "contact-outreach-feedback-detail" : "customer-outreach-feedback-detail", params: { ...scope, eventId: detail.resolution!.receipt.eventId } }))}>
          {text("查看关联后的反馈", "View linked feedback")}</Button>}
      </>}
      {page && <>
        {page.ingress === "unavailable" && <Alert type="info" title={text("当前反馈入口未启用，原报告仍可读", "Feedback ingress disabled; original reports remain readable")} />}
        <ListSection title={text("待核邮件报告", "Pending mail reports")}><Table<CrmAnyOutreachPending> rowKey="id" dataSource={page.rows} pagination={false} columns={[
          { key: "at", title: text("时间", "Time"), render: (_, row) => <DataTableText primary={time(row.recordedAt)} secondary={kindLabel(row.report.kind)} /> },
          { key: "state", title: text("关联", "Association"), render: (_, row) => <DataTableText primary={row.state === "linked" ? text("已关联", "Linked") : text("待核定", "Pending")}
            secondary={row.state === "pending" && row.report.kind !== "delivered" ? text("后续派发已暂停", "Further dispatch held") : row.report.sourceEventId} /> },
          { key: "content", title: text("原报告", "Original report"), render: (_, row) => <DataTableText primary={row.report.kind === "reply" ? row.report.text.slice(0,100) : row.report.recipient} secondary={row.report.recipient} /> },
          { key: "actions", title: text("操作", "Actions"), render: (_, row) => <Button onClick={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID,
            pageId: lead ? "lead-outreach-pending-detail" : contactId ? "contact-outreach-pending-detail" : "customer-outreach-pending-detail", params: { ...scope, eventId: row.id } }))}>{text("查看报告", "View report")}</Button> }
        ]} /></ListSection>
        {filter.before && <Button onClick={() => setFilter({ ...filter, before: undefined })}>{text("第一页", "First page")}</Button>}
        {page.next && <Button onClick={() => setFilter({ ...filter, before: page.next! })}>{text("下一页", "Next page")}</Button>}
      </>}
    </QueryState>}
  </CorePage>;
  return eventId ? <RecordDetailLayout title={text("待核邮件报告", "Pending mail report")} header={<></>}
    onBack={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: listId, params: scope }))}>{content}</RecordDetailLayout> : content;
}
function CrmOutreachPendingPage() {
  const host = useCorePageHost(), customer = CrmIdSchema.safeParse(host.params?.customerId), contact = CrmIdSchema.optional().safeParse(host.params?.contactId), event = CrmIdSchema.optional().safeParse(host.params?.eventId);
  if (!customer.success || !contact.success || !event.success) return <CorePage><Alert type="error" title="当前待核报告范围不可用" /></CorePage>;
  const scope = { customerId: customer.data, ...(contact.data ? { contactId: contact.data } : {}) };
  return <Pending key={JSON.stringify([host.lifetimeKey, scope, event.data])} scope={scope} eventId={event.data} />;
}
function CrmLeadOutreachPendingPage() {
  const host = useCorePageHost(), lead = CrmIdSchema.safeParse(host.params?.leadId), event = CrmIdSchema.optional().safeParse(host.params?.eventId);
  if (!lead.success || !event.success) return <CorePage><Alert type="error" title="当前线索待核报告关系不可用" /></CorePage>;
  const scope = { leadId: lead.data };
  return <Pending key={JSON.stringify([host.lifetimeKey, scope, event.data])} scope={scope} eventId={event.data} />;
}
export function crmOutreachPendingPages(): CoreAdminContribution<ComponentType>["pages"] {
  const title = { default: "待核邮件报告", translations: { "en-US": "Pending mail reports" } };
  return [
    { id: "lead-outreach-pending", path: "/leads/:leadId/outreach-feedback-pending", title, parent: "lead-outreach-feedback", permissions: required(false, true), component: CrmLeadOutreachPendingPage },
    { id: "lead-outreach-pending-detail", path: "/leads/:leadId/outreach-feedback-pending/:eventId", title, parent: "lead-outreach-pending", permissions: required(false, true), component: CrmLeadOutreachPendingPage },
    { id: "customer-outreach-pending", path: "/customers/:customerId/outreach-feedback-pending", title, permissions: required(), component: CrmOutreachPendingPage },
    { id: "customer-outreach-pending-detail", path: "/customers/:customerId/outreach-feedback-pending/:eventId", title, parent: "customer-outreach-pending", permissions: required(), component: CrmOutreachPendingPage },
    { id: "contact-outreach-pending", path: "/customers/:customerId/contacts/:contactId/outreach-feedback-pending", title, permissions: required(true), component: CrmOutreachPendingPage },
    { id: "contact-outreach-pending-detail", path: "/customers/:customerId/contacts/:contactId/outreach-feedback-pending/:eventId", title, parent: "contact-outreach-pending", permissions: required(true), component: CrmOutreachPendingPage }
  ];
}
