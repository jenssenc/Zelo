/** 有来源的人工到期依据及纠正历史；沿底座动作/表单，记录日期不代表合同有效或已发送提醒。 */
import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, CoreList, UnsavedChangesGuard, useCoreForm, useCorePageHost, useLocale } from "@rental-os/platform-admin/core";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { Alert, Button, DataTableText, Form, FormSection, Input, QueryState, RecordDetailStack, RecordFacts, SaveButton, Select, Table } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, SaveCrmMaintenanceDueDateSchema, RevokeCrmMaintenanceDueDateSchema, CrmMaintenanceDueDateListSchema,
  CrmMaintenanceDueDateReceiptSchema, CrmMaintenanceDueDateReceiptLookupSchema, CrmMaintenanceDueDateHistorySchema, type CrmMaintenanceDueDate } from "@rental-os/crm-core/contracts";
import { useMaintenanceOperation, MaintenanceFeedback } from "./maintenance-operation";
const permissions = [{ resource: "customer", action: "read" }, { resource: "maintenance-date", action: "read" }];
function useOperation(customerId: string, id?: string) { return useMaintenanceOperation({ resource: "maintenance-date", scope: [customerId, id ?? "new"],
  result: CrmMaintenanceDueDateReceiptSchema, lookup: CrmMaintenanceDueDateReceiptLookupSchema, matches: value => value.customerId === customerId && (!id || value.dueDateId === id) }); }
const local = (at?: string) => { if (!at) return ""; const date = new Date(at); date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); return date.toISOString().slice(0, 16); };
function Editor({ customerId, date, operation, close }: { customerId: string; date?: CrmMaintenanceDueDate; operation: ReturnType<typeof useOperation>; close(): void }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [form] = Form.useForm<{ title: string; expiresAt: string; source: string; note: string; verification: "reported" | "verified"; reason: string }>();
  const editor = useCoreForm({ form, permissions: [...permissions, { resource: "customer", action: "update" }, { resource: "maintenance-date", action: "manage" }],
    disabled: operation.blocked || !operation.can("manage"), onSave: values => operation.dispatch("manage", date
      ? `/customers/${encodeURIComponent(customerId)}/maintenance-dates/${encodeURIComponent(date.id)}/update` : `/customers/${encodeURIComponent(customerId)}/maintenance-dates`,
    () => SaveCrmMaintenanceDueDateSchema.parse({ ...values, expiresAt: new Date(values.expiresAt).toISOString(), operationId: crypto.randomUUID(), expectedRevision: date?.revision ?? 0 })) });
  const disabled = editor.busy || operation.blocked || !operation.can("manage");
  return <Form form={form} layout="vertical" {...editor.formProps} initialValues={{ title: date?.title ?? "", expiresAt: local(date?.expiresAt), source: date?.source ?? "", note: date?.note ?? "", verification: date?.verification ?? "reported", reason: "" }}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <RecordDetailStack><FormSection title={date ? text("纠正到期依据", "Correct expiry basis") : text("新增到期依据", "New expiry basis")}>
      <Form.Item name="title" label={text("事项", "Item")} rules={[{ required: true }]}><Input maxLength={160} disabled={disabled} /></Form.Item>
      <Form.Item name="expiresAt" label={text("明确到期时间（本机时区）", "Exact expiry in device time zone")} rules={[{ required: true }]}><Input type="datetime-local" disabled={disabled} /></Form.Item>
      <Form.Item name="source" label={text("依据来源", "Source")} rules={[{ required: true }]}><Input maxLength={120} disabled={disabled} /></Form.Item>
      <Form.Item name="note" label={text("依据说明", "Evidence description")} rules={[{ required: true }]}><Input.TextArea maxLength={240} rows={3} disabled={disabled} /></Form.Item>
      <Form.Item name="verification" label={text("核验状态", "Verification")} rules={[{ required: true }]}><Select disabled={disabled} options={[
        { value: "reported", label: text("人工报告", "Reported") }, { value: "verified", label: text("人工已核验", "Human verified") }]} /></Form.Item>
      <Form.Item name="reason" label={text("保存或纠正原因", "Reason for saving or correcting")} rules={[{ required: true }]}><Input maxLength={240} disabled={disabled} /></Form.Item>
      <SaveButton form={form} onSave={editor.submit} disabled={disabled} label={text("保存到期依据", "Save expiry basis")} />
      <Button disabled={editor.busy || operation.busy} onClick={close}>{text("返回", "Back")}</Button>
    </FormSection></RecordDetailStack>
  </Form>;
}
function Dates({ customerId, id }: { customerId: string; id?: string }) {
  const operation = useOperation(customerId, id), { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [editing, setEditing] = useState(false), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const queryKey = [...operation.queryKey, "maintenance-dates", customerId], query = useQuery({ queryKey, enabled: operation.can("read"), retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmMaintenanceDueDateListSchema.parse(await operation.request(`/customers/${encodeURIComponent(customerId)}/maintenance-dates/query`, { method: "post", data: {}, signal })) });
  const rows = !query.error && !query.isFetching ? query.data?.rows : undefined, selected = id ? rows?.find(date => date.id === id) : undefined;
  const historyOnly = Boolean(query.data?.historyOnly);
  useEffect(() => { if (historyOnly) setEditing(false); }, [historyOnly]);
  const historyKey = [...operation.queryKey, "maintenance-date-history", customerId, id, selected?.revision, offset, limit];
  const history = useQuery({ queryKey: historyKey, enabled: Boolean(selected) && operation.can("read"), retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmMaintenanceDueDateHistorySchema.parse(await operation.request(`/customers/${encodeURIComponent(customerId)}/maintenance-dates/${encodeURIComponent(id!)}/history/query`, { method: "post", data: { offset, limit }, signal })) });
  useEffect(() => { const receipt = operation.confirmed; if (!receipt) return; setEditing(false); setOffset(0); operation.reset();
    if (!id) operation.host.navigate(resolveCorePageLocation(operation.host.pages, { coreId: CRM_CORE_ID, pageId: "customer-maintenance-date-detail", params: { customerId, dueDateId: receipt.dueDateId } }));
    else void query.refetch();
  }, [operation.confirmed?.operationId]);
  const facts = selected ? [{ key: "title", label: text("事项", "Item"), value: selected.title }, { key: "expiry", label: text("到期时间", "Expiry"), value: selected.expiresAt },
    { key: "source", label: text("来源", "Source"), value: selected.source }, { key: "note", label: text("依据说明", "Evidence"), value: selected.note },
    { key: "verification", label: text("核验", "Verification"), value: selected.verification === "verified" ? text("人工已核验", "Human verified") : text("人工报告", "Reported") },
    { key: "revision", label: text("修订", "Revision"), value: selected.revision }, { key: "state", label: text("状态", "State"), value: selected.revoked ? text("已撤销", "Revoked") : text("有效依据", "Active basis") }] : [];
  return <CorePage actions={[{ id: "back", kind: "navigate", label: id ? text("返回到期依据", "Back to expiry bases") : text("返回客户", "Back to customer"), to: { coreId: CRM_CORE_ID,
    pageId: id ? "customer-maintenance-dates" : "customer-detail", params: { customerId } } },
    ...(!historyOnly && !editing && rows && operation.can("manage") && (!id || selected && !selected.revoked) ? [{ id: "edit", kind: "open" as const, emphasis: "primary" as const,
      label: id ? text("纠正依据", "Correct basis") : text("新增到期依据", "New expiry basis"), disabled: operation.blocked, open: () => setEditing(true) }] : []),
    ...(historyOnly && query.data?.currentCustomerId ? [{ id: "master", kind: "navigate" as const, label: text("查看主客户", "View master customer"),
      to: { coreId: CRM_CORE_ID, pageId: "customer-detail", params: { customerId: query.data.currentCustomerId } } }] : []),
    ...(selected?.mergeOrigin ? [{ id: "origin", kind: "navigate" as const, label: text("核对原到期依据", "Review original expiry basis"),
      to: { coreId: CRM_CORE_ID, pageId: "customer-maintenance-date-detail", params: { customerId: selected.mergeOrigin.customerId, dueDateId: selected.mergeOrigin.dateId } } }] : []),
    ...(!historyOnly && selected && !selected.revoked && operation.can("manage") ? [{ id: "revoke", kind: "command" as const, danger: true, label: text("撤销依据", "Revoke basis"), disabled: operation.blocked,
      confirmation: text("撤销后不再形成新的续约触发，原日期和历史保留。", "Stop new renewal triggers while retaining the original date and history."),
      execute: () => operation.dispatch("manage", `/customers/${encodeURIComponent(customerId)}/maintenance-dates/${encodeURIComponent(selected.id)}/revoke`, () => RevokeCrmMaintenanceDueDateSchema.parse({ operationId: crypto.randomUUID(),
        expectedRevision: selected.revision, reason: text("本人明确撤销原到期依据", "Owner explicitly revoked expiry basis") })) }] : [])]}>
    <MaintenanceFeedback operation={operation} />{operation.can("read") && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch()}>
      {rows && <RecordDetailStack><Alert type="info" title={text("续约仅使用明确的原到期依据", "Renewal requires an explicit sourced expiry")}
        description={text("保存依据不会改变合同或商机状态，也不表示已建立待办或发出联系。纠正后原日期修订仍可核对。", "Saving a basis changes neither contract nor opportunity state and does not create a task or send a message. Original date revisions remain readable.")} />
        {historyOnly && <Alert type="info" title={text("原客户已合并，此处只核对原日期与修订", "The original customer was merged; this view retains dates and revisions for review")} />}
        {id && !selected && <Alert type="info" title={text("当前范围中没有该到期依据", "Expiry basis unavailable in current scope")} />}
        {selected && <RecordFacts items={facts} />}
        {!historyOnly && editing && (!id || selected) && <Editor key={selected?.revision ?? "new"} customerId={customerId} date={selected} operation={operation} close={() => setEditing(false)} />}
        {!id && !editing && <Table dataSource={rows} rowKey="id" pagination={false} sorting={false} onRefresh={() => query.refetch()} columns={[
          { title: text("事项", "Item"), render: (_, row: CrmMaintenanceDueDate) => <DataTableText primary={row.title} secondary={row.source} /> }, { title: text("到期时间", "Expiry"), dataIndex: "expiresAt" },
          { title: text("状态", "State"), render: (_, row: CrmMaintenanceDueDate) => row.revoked ? text("已撤销", "Revoked") : text("有效依据", "Active basis") },
          { title: text("操作", "Actions"), render: (_, row: CrmMaintenanceDueDate) => <Button disabled={query.isFetching || Boolean(query.error)} onClick={() => operation.host.navigate(resolveCorePageLocation(operation.host.pages,
            { coreId: CRM_CORE_ID, pageId: "customer-maintenance-date-detail", params: { customerId, dueDateId: row.id } }))}>{text("查看", "View")}</Button> }
        ]} />}
        {selected && <CoreList query={history} queryKey={historyKey} rowKey={row => String(row.date.revision)} pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
          { title: text("修订", "Revision"), render: (_, row: { date: CrmMaintenanceDueDate }) => row.date.revision }, { title: text("原到期时间", "Original expiry"), render: (_, row: { date: CrmMaintenanceDueDate }) => row.date.expiresAt },
          { title: text("原来源", "Original source"), render: (_, row: { date: CrmMaintenanceDueDate }) => <DataTableText primary={row.date.source} secondary={row.date.note} /> },
          { title: text("记录时间", "Recorded at"), dataIndex: "at" }, { title: text("纠正原因", "Correction reason"), dataIndex: "reason" }
        ]} />}
      </RecordDetailStack>}
    </QueryState>}</CorePage>;
}
function DatePage() {
  const host = useCorePageHost(), session = useAdminSession(), customerId = host.params?.customerId, id = host.params?.dueDateId;
  const key = JSON.stringify([host.lifetimeKey, session.tenant?.tenantId, session.user?.id, customerId, id]);
  return customerId ? <Dates key={key} customerId={customerId} id={id} /> : null;
}
export function crmMaintenanceDatePages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "customer-maintenance-dates", path: "/customers/:customerId/maintenance-dates", parent: "customer-detail", title: { default: "到期依据", translations: { "en-US": "Expiry bases" } }, permissions, component: DatePage },
  { id: "customer-maintenance-date-detail", path: "/customers/:customerId/maintenance-dates/:dueDateId", parent: "customer-maintenance-dates", title: { default: "到期依据详情", translations: { "en-US": "Expiry basis" } }, permissions, component: DatePage }
]; }
