/** 客户归档贡献复用底座详情、表单、确认与会话围栏。浏览器只留原操作编号，unknown 先核原结果。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, ConfirmAction, Form, FormSection, Input, ListSection, QueryState, RecordDetailLayout, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CrmIdSchema, CrmCustomerSchema, CrmCustomerReceiptSchema, CrmCustomerReceiptLookupSchema,
  ArchiveCrmCustomerSchema, UnarchiveCrmCustomerSchema, CrmCustomerArchiveHistorySchema,
  type CrmCustomerArchiveEvent, type CrmCustomerReceipt } from "@rental-os/crm-core/contracts";

type Reference = { operationId: string };
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const reference = (value: unknown): Reference | null => {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("operationId" in value)) return null;
  const parsed = CrmIdSchema.safeParse(value.operationId); return parsed.success ? { operationId: parsed.data } : null;
};
const rejected = (error: unknown) => {
  const value = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return value?.status === 400 && value.data?.code === "input_invalid" || value?.status === 403 && value.data?.code === "denied"
    || value?.status === 404 && value.data?.code === "not_found" || value?.status === 409 && ["state_conflict", "revision_conflict"].includes(value.data?.code ?? "");
};
function Archive({ customerId, tenantId, userId }: { customerId: string; tenantId: string; userId: string }) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const journalKey = JSON.stringify(["core-operation", tenantId, userId, CRM_CORE_ID, "customer-archive", customerId]);
  const readJournal = () => readSettingsReference(storage(), journalKey, reference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failure, setFailure] = useState(false), [denied, setDenied] = useState(false);
  const [confirmed, setConfirmed] = useState<CrmCustomerReceipt>(), [before, setBefore] = useState<number>();
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [journalKey]);
  const enabled = !journal.pending && !journal.blocked && !confirmed && !denied;
  const customer = useQuery({ queryKey: [...queryKey, "archive-customer", customerId], enabled, retry: false, gcTime: 0, refetchOnWindowFocus: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = CrmCustomerSchema.parse(await request(`/customers/${encodeURIComponent(customerId)}`, { signal, retryAuthentication: false }));
      if (value.id !== customerId || value.tenantId !== tenantId || value.mergedIntoId) throw Error("CRM archive customer mismatch"); return value;
    } });
  const history = useQuery({ queryKey: [...queryKey, "customer-archive-history", customerId, before], enabled: enabled && customer.isSuccess && !customer.error && !customer.isFetching,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = CrmCustomerArchiveHistorySchema.parse(await request(`/customers/${encodeURIComponent(customerId)}/archive/history`, {
        method: "post", data: { before, limit: 30 }, signal, retryAuthentication: false }));
      if (value.customerId !== customerId) throw Error("CRM archive history mismatch"); return value;
    } });
  const action = customer.data?.archived ? "unarchive" : "archive";
  const explicit = session.user?.permissions?.includes(`crm:customer:${action}`) === true;
  const wide = session.user?.dataScope === "all" && session.user.permissions?.includes("crm:customer:read-tenant") && session.user.permissions?.includes("crm:customer:archive-tenant");
  const canWrite = explicit && host.canAccess(CRM_CORE_ID, [{ resource: "customer", action }]) && (customer.data?.ownerId === userId || wide);
  const blocked = !enabled || busy || !canWrite || !history.data?.available || Boolean(customer.error || history.error) || customer.isFetching || history.isFetching;
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error(text("当前浏览器不支持安全提交", "Safe submission is unavailable"));
    setBusy(true); setFailure(false);
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || !active.current) throw Error("CRM archive operation unavailable"); return work();
    }); } catch (error) { if (active.current) setFailure(true); throw error; }
    finally { if (active.current) setBusy(false); }
  };
  const confirm = async (original: Reference, result: CrmCustomerReceipt) => {
    if (original.operationId !== result.operationId || result.customerId !== customerId || !["archived", "unarchived"].includes(result.action)) throw Error("CRM archive receipt mismatch");
    if (!active.current) return;
    clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); setConfirmed(result);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const save = (values: { reason: string }) => run(async () => {
    const old = readJournal();
    if (blocked || old.pending || old.blocked || !customer.data) throw Error("CRM archive requires current facts and original operation reconciliation");
    const command = (action === "archive" ? ArchiveCrmCustomerSchema : UnarchiveCrmCustomerSchema).parse({
      ...values, operationId: crypto.randomUUID(), expectedRevision: customer.data.revision });
    const original = { operationId: command.operationId }; retainSettingsReference(storage(), journalKey, original);
    const saved = readJournal(); setJournal(saved);
    if (saved.blocked || saved.pending?.operationId !== original.operationId) throw Error("CRM archive journal unavailable");
    let result: CrmCustomerReceipt;
    try { result = CrmCustomerReceiptSchema.parse(await request(`/customers/${encodeURIComponent(customerId)}/${action}`, {
      method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      if (active.current && rejected(error)) {
        clearSettingsReference(storage(), journalKey, original); setJournal(readJournal());
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status === 403 || status === 404) { setDenied(true); client.removeQueries({ queryKey }); }
      }
      throw error;
    }
    if (result.action !== (action === "archive" ? "archived" : "unarchived")) throw Error("CRM archive action mismatch");
    await confirm(original, result); return result;
  });
  const reconcile = () => run(async () => {
    const original = readJournal().pending; if (!original) throw Error("CRM original archive operation missing");
    const found = CrmCustomerReceiptLookupSchema.parse(await request(`/customer-archive-operations/${encodeURIComponent(original.operationId)}`, { retryAuthentication: false }));
    if (found.status !== "recorded") throw Error(text("原结果仍待核对，请保留原操作编号", "Keep the original operation ID while the result remains unresolved"));
    await confirm(original, found.receipt); return found.receipt;
  });
  const [form] = Form.useForm<{ reason: string }>();
  const editor = useCoreForm({ form, permissions: [{ resource: "customer", action: "read" }, { resource: "customer", action }], disabled: blocked, onSave: save });
  return <RecordDetailLayout title={enabled && customer.data && !customer.error && !customer.isFetching ? customer.data.name : text("客户归档与恢复", "Customer archive and restore")}
    onBack={() => host.navigate(resolveCorePageLocation(host.pages, { coreId: CRM_CORE_ID, pageId: "customer-detail", params: { customerId } }))}
    header={<CorePage actions={[{ id: "back", kind: "navigate", slot: "navigation", label: text("客户详情", "Customer"), to: { coreId: CRM_CORE_ID, pageId: "customer-detail", params: { customerId } } }]}>{null}</CorePage>}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(journal.pending)} busy={busy || editor.busy} />
    {journal.blocked && <Alert type="error" title={text("原操作存储不可用，提交已暂停", "Original operation storage is unavailable")} />}
    {journal.pending && <Alert type="warning" title={text("归档操作结果待核对", "Archive result needs reconciliation")} description={<>
      <p>{journal.pending.operationId}</p><ActionButton label={text("核对原操作", "Check original operation")} disabled={busy} onAction={reconcile} />
    </>} />}
    {failure && <Alert type="error" title={text("操作未确认，请核对依赖、修订或原结果", "Check dependencies, revisions or the original result")} />}
    {denied && <Alert type="error" title={text("当前权限或归属已变化，请重新打开获权入口", "Access or ownership changed; reopen an authorized entry")} />}
    {confirmed && <><Alert type="success" title={text("原操作已确认", "Original operation confirmed")} description={confirmed.operationId} />
      <ActionButton label={text("重新读取当前客户", "Read current customer")} onAction={async () => {
        setConfirmed(undefined); setBefore(undefined); form.resetFields(); const result = await customer.refetch(); if (result.error) throw result.error;
      }} /></>}
    {enabled && <QueryState loading={customer.isPending || customer.isFetching || history.isPending} error={customer.error || history.error}
      onRetry={async () => { const found = await customer.refetch(); if (found.error) throw found.error; const rows = await history.refetch(); if (rows.error) throw rows.error; }}>
      {customer.data && history.data && !customer.error && !history.error && !customer.isFetching && !history.isFetching && <>
        <RecordFacts items={[
          { key: "state", label: text("记录状态", "Record state"), value: customer.data.archived ? text("已归档", "Archived") : text("经营中", "Active") },
          { key: "owner", label: text("原负责人", "Original owner"), value: customer.data.ownerId === userId ? text("本人", "Me") : customer.data.ownerId },
          { key: "revision", label: text("当前修订", "Current revision"), value: customer.data.revision }
        ]} />
        {!history.data.available && <Alert type="info" title={text("当前宿主未接入原在途上传观察，归档操作不可用", "Archive operations require the host's pending upload observation")} />}
        {canWrite && history.data.available && <Form form={form} layout="vertical" {...editor.formProps} onFinish={() => undefined}>
          <FormSection title={action === "archive" ? text("归档客户", "Archive customer") : text("取消归档", "Restore customer")}>
            <Alert type="info" title={text("须先结束开放商机并处置全部未完待办。恢复沿原负责人和关系，已并入记录不可恢复。", "Resolve open opportunities and all pending tasks first. Restore the original owner and relationships; merged records cannot be restored.")} />
            <Form.Item name="reason" label={text("核定原因", "Reason")} rules={[{ required: true, whitespace: true, max: 240 }]}>
              <Input.TextArea maxLength={240} disabled={blocked || editor.busy} /></Form.Item>
            <ConfirmAction label={action === "archive" ? text("归档客户", "Archive customer") : text("取消归档", "Restore customer")}
              tone={action === "archive" ? "danger" : "neutral"} prompt={text("核定当前依赖并提交？", "Confirm current dependencies and submit?")}
              disabled={blocked || editor.busy} onConfirm={async () => editor.submit(await form.validateFields())} />
          </FormSection>
        </Form>}
        <ListSection title={text("归档与恢复记录", "Archive and restore history")}>
          <Table<CrmCustomerArchiveEvent> rowKey="revision" pagination={false} dataSource={history.data.entries} columns={[
            { title: text("操作", "Action"), render: (_, row) => row.action === "archived" ? text("归档", "Archived") : text("取消归档", "Restored") },
            { title: text("修订", "Revision"), dataIndex: "revision" },
            { title: text("记录时间", "Recorded at"), render: (_, row) => new Date(row.at).toLocaleString(locale, { hour12: false }) },
            { title: text("原因", "Reason"), dataIndex: "reason" }
          ]} />
          {history.data.next && <ActionButton label={text("更早记录", "Older records")} onAction={async () => setBefore(history.data?.next)} />}
          {before && <ActionButton label={text("最新记录", "Latest records")} onAction={async () => setBefore(undefined)} />}
        </ListSection>
      </>}
    </QueryState>}
  </RecordDetailLayout>;
}
export function CrmCustomerArchivePage() {
  const host = useCorePageHost(), { tenant, user } = useAdminSession(), customerId = CrmIdSchema.safeParse(host.params?.customerId);
  if (!customerId.success || !tenant?.tenantId || !user?.id) return <CorePage><Alert type="error" title="当前客户或身份不可用" /></CorePage>;
  return <Archive key={JSON.stringify([host.lifetimeKey, customerId.data, tenant.tenantId, user.id])} customerId={customerId.data} tenantId={tenant.tenantId} userId={user.id} />;
}
export function crmCustomerArchivePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "customer-archive", path: "/customers/:customerId/archive", title: { default: "客户归档与恢复", translations: { "en-US": "Archive and restore customer" } },
    permissions: [{ resource: "customer", action: "read" }], component: CrmCustomerArchivePage }];
}
