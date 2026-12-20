/** 交接先预览后确认。浏览器只留原操作编号，结果未知时禁止换键提交。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, UnsavedChangesGuard, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ConfirmAction, DataTableText, Input, ListSection, QueryState, Select } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CrmIdSchema, CommitCrmCustomerHandoffSchema, CrmCustomerAccessCandidatesSchema,
  CrmCustomerHandoffPlanSchema, CrmCustomerHandoffPreviewSchema, CrmCustomerHandoffReceiptLookupSchema,
  CrmCustomerHandoffReceiptSchema, CrmCustomerHandoffScopeSchema, type CrmCustomerHandoffPlan,
  type CrmCustomerHandoffScope, type CrmCustomerHandoffReceipt } from "@rental-os/crm-core/contracts";
import { Table } from "@rental-os/platform-admin/ui";
import type { z } from "zod";
import "./crm-admin.css";

export const crmCustomerHandoffPermissions = [{ resource: "customer", action: "read" }, { resource: "customer", action: "transfer" },
  { resource: "opportunity", action: "read" }, { resource: "opportunity", action: "transfer" },
  { resource: "contact", action: "read" }, { resource: "contact-point", action: "read" },
  { resource: "task", action: "read" }, { resource: "task", action: "process" }];
const receiptPagePermissions = [{ resource: "customer", action: "read" }, { resource: "customer", action: "transfer" },
  { resource: "opportunity", action: "transfer" }];
type Reference = { operationId: string };
type Preview = z.infer<typeof CrmCustomerHandoffPreviewSchema>;
type Decision = CrmCustomerHandoffPlan["tasks"][number]["decision"];
type Draft = { customerOwnerId: string; opportunityOwners: Record<string, string>; tasks: Record<string, { decision: Decision; note: string }>; reason: string };
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const parseReference = (value: unknown): Reference | null => {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("operationId" in value)) return null;
  const id = CrmIdSchema.safeParse(value.operationId); return id.success ? { operationId: id.data } : null;
};
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied" || response?.status === 404 && response.data?.code === "not_found"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
function start(scope: CrmCustomerHandoffScope): Draft {
  return { customerOwnerId: scope.customer.ownerId, opportunityOwners: Object.fromEntries(scope.opportunities.map(row => [row.id, row.ownerId])),
    tasks: Object.fromEntries(scope.tasks.map(row => [`${row.kind}:${row.id}`, { decision: "retain", note: "" }])), reason: "" };
}
export function CrmCustomerHandoffPage() {
  const host = useCorePageHost(), session = useAdminSession(), id = CrmIdSchema.safeParse(host.params?.customerId);
  if (!id.success || !session.tenant?.tenantId || !session.user?.id) return <CorePage><p>客户交接入口不可用。</p></CorePage>;
  return <Handoff key={JSON.stringify([host.lifetimeKey, session.tenant.tenantId, session.user.id, id.data])}
    customerId={id.data} tenantId={session.tenant.tenantId} userId={session.user.id} />;
}
function Handoff({ customerId, tenantId, userId }: { customerId: string; tenantId: string; userId: string }) {
  const { request, queryKey } = useCoreRequest(), client = useQueryClient(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const base = `/customers/${encodeURIComponent(customerId)}/handoff`, key = [...queryKey, "customer-handoff", customerId];
  const journalKey = JSON.stringify(["core-operation", tenantId, userId, CRM_CORE_ID, "customer-handoff", customerId]);
  const readJournal = () => readSettingsReference(storage(), journalKey, parseReference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failure, setFailure] = useState(false);
  const [draft, setDraft] = useState<Draft>(), [dirty, setDirty] = useState(false), [preview, setPreview] = useState<Preview>();
  const [confirmed, setConfirmed] = useState<CrmCustomerHandoffReceipt>(), [search, setSearch] = useState(""), [after, setAfter] = useState<string>();
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", sync); return () => window.removeEventListener("storage", sync);
  }, [journalKey]);
  const locked = busy || Boolean(journal.pending) || journal.blocked || Boolean(confirmed);
  const scope = useQuery({ queryKey: [...key, "scope"], enabled: !journal.pending && !journal.blocked && !confirmed, retry: false,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = CrmCustomerHandoffScopeSchema.parse(await request(base, { signal }));
      if (value.customer.id !== customerId) throw Error("CRM handoff scope mismatch"); return value;
    } });
  useEffect(() => { if (scope.data && !scope.error && !draft && !locked) setDraft(start(scope.data)); }, [scope.data, scope.error, draft, locked]);
  const candidates = useQuery({ queryKey: [...key, "members", search, after], enabled: scope.isSuccess && !locked, retry: false,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmCustomerAccessCandidatesSchema.parse(
      await request(`${base}/candidates`, { method: "post", data: { search, after, limit: 50 }, signal })) });
  const choices = new Map<string, string>();
  for (const row of candidates.data?.rows ?? []) choices.set(row.memberId, row.displayName);
  if (scope.data) for (const id of [scope.data.customer.ownerId, ...scope.data.opportunities.map(row => row.ownerId)])
    if (!choices.has(id)) choices.set(id, id);
  if (draft) for (const id of [draft.customerOwnerId, ...Object.values(draft.opportunityOwners)]) if (!choices.has(id)) choices.set(id, id);
  const options = [...choices].map(([value, label]) => ({ value, label }));
  const edit = (update: (value: Draft) => Draft) => { if (draft && !locked) { setDraft(update(draft)); setPreview(undefined); setDirty(true); setFailure(false); } };
  const plan = (): CrmCustomerHandoffPlan => {
    if (!draft || !scope.data || scope.error || scope.isFetching) throw Error("CRM handoff scope unavailable");
    return CrmCustomerHandoffPlanSchema.parse({ expectedRevision: scope.data.customer.revision, customerOwnerId: draft.customerOwnerId, reason: draft.reason,
      opportunities: scope.data.opportunities.map(row => ({ opportunityId: row.id, expectedRevision: row.revision, ownerId: draft.opportunityOwners[row.id] })),
      tasks: scope.data.tasks.map(row => {
        const value = draft.tasks[`${row.kind}:${row.id}`];
        return { kind: row.kind, taskId: row.id, expectedRevision: row.revision, decision: value.decision,
          ...(["completed", "cancelled"].includes(value.decision) ? { note: value.note } : {}) };
      }) });
  };
  const run = async <T,>(work: () => Promise<T>) => {
    setBusy(true); setFailure(false);
    try {
      if (!navigator.locks) throw Error("CRM operation lock unavailable");
      return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
        if (!lock || !active.current) throw Error("CRM operation busy"); return work();
      });
    } catch (error) { if (active.current) setFailure(true); throw error; }
    finally { if (active.current) setBusy(false); }
  };
  const confirm = async (reference: Reference, receipt: CrmCustomerHandoffReceipt) => {
    if (receipt.operationId !== reference.operationId || receipt.customerId !== customerId) throw Error("CRM handoff receipt mismatch");
    if (!active.current) return;
    clearSettingsReference(storage(), journalKey, reference); setJournal(readJournal()); setConfirmed(receipt); setPreview(undefined); setDraft(undefined); setDirty(false);
    await client.invalidateQueries({ queryKey });
  };
  const inspect = () => run(async () => {
    if (readJournal().pending || readJournal().blocked) throw Error("CRM original operation unresolved");
    const current = await request(`${base}/preview`, { method: "post", data: plan(), retryAuthentication: false });
    if (active.current) setPreview(CrmCustomerHandoffPreviewSchema.parse(current));
  });
  const commit = () => run(async () => {
    const pending = readJournal();
    if (pending.pending || pending.blocked || !preview || locked || !active.current) throw Error("CRM handoff cannot be dispatched");
    const reference = { operationId: crypto.randomUUID() }, command = CommitCrmCustomerHandoffSchema.parse({ ...preview.plan,
      previewFingerprint: preview.previewFingerprint, operationId: reference.operationId });
    retainSettingsReference(storage(), journalKey, reference); setJournal(readJournal());
    if (readJournal().pending?.operationId !== reference.operationId || readJournal().blocked) throw Error("CRM handoff journal unavailable");
    try {
      const receipt = CrmCustomerHandoffReceiptSchema.parse(await request(`${base}/commit`, { method: "post", data: command, retryAuthentication: false }));
      await confirm(reference, receipt);
    } catch (error) {
      if (rejected(error)) {
        clearSettingsReference(storage(), journalKey, reference);
        if (active.current) { setJournal(readJournal()); setPreview(undefined); }
      }
      throw error;
    }
  });
  const reconcile = () => run(async () => {
    const reference = readJournal().pending; if (!reference) throw Error("CRM original operation missing");
    const original = CrmCustomerHandoffReceiptLookupSchema.parse(await request(`${base}/operations/${encodeURIComponent(reference.operationId)}`, { retryAuthentication: false }));
    if (original.status !== "recorded") throw Error("CRM handoff result remains unknown");
    await confirm(reference, original.receipt);
  });
  const decisionOptions: Array<{ value: Decision; label: string }> = [
    { value: "retain", label: text("保留处理人", "Retain assignee") }, { value: "transfer", label: text("交给新负责人", "Transfer to object owner") },
    { value: "completed", label: text("记录实际已完成", "Record actual completion") }, { value: "cancelled", label: text("取消", "Cancel") }
  ];
  return <CorePage summary={text("逐项核定客户、商机、未完待办及最小联系投影，再确认交接。", "Review customers, opportunities, pending tasks and limited contact access before handoff.")}
    actions={[{ id: "back", kind: "navigate", label: text("客户列表", "Customers"), to: { coreId: CRM_CORE_ID, pageId: "customers" } }]}>
    <UnsavedChangesGuard dirty={dirty || Boolean(journal.pending)} busy={busy} />
    {journal.blocked && <Alert type="error" title={text("无法读取原操作记录，交接已暂停", "Original operation storage is unavailable")} />}
    {journal.pending && <Alert type="warning" title={text("交接结果待核对", "Handoff result needs confirmation")} description={<>
      <p>{journal.pending.operationId}</p><ActionButton label={text("核对原交接", "Check original handoff")} disabled={busy} onAction={reconcile} />
    </>} />}
    {failure && <Alert type="error" title={text("方案未确认，请核对接收资格、对象修订和待办处置；未知结果需核对原操作。", "Check recipient access, object revisions and task decisions. Reconcile any unknown result.")} />}
    {confirmed && <Alert type="success" title={text("交接已确认", "Handoff confirmed")} description={`${confirmed.operationId} · ${text("商机", "Opportunities")} ${confirmed.opportunityCount} · ${text("待办", "Tasks")} ${confirmed.taskCount}`} />}
    {!journal.pending && !journal.blocked && !confirmed && <QueryState loading={scope.isPending} error={scope.error} onRetry={async () => { await scope.refetch(); }}>
      {scope.data && !scope.error && draft && <div className="crm-uxd-stack">
        <section className="crm-uxd-hero" aria-label={text("交接客户", "Handoff customer")}>
          <div className="crm-uxd-hero-lead">
            <span className="uxd-symbol" data-tone="violet" aria-hidden="true">⇄</span>
            <div className="crm-uxd-hero-copy">
              <div className="crm-uxd-hero-title"><h2>{scope.data.customer.name}</h2></div>
              <p className="crm-uxd-hero-meta">{text("客户与跟进交接", "Customer & follow-up handoff")} · {text("当前负责人", "Current owner")} {choices.get(scope.data.customer.ownerId) ?? scope.data.customer.ownerId}</p>
            </div>
          </div>
        </section>
        {scope.data.serviceHandoffRequired && <Alert type="warning" title={text("仍有原服务跟进待办。更换客户负责人前须由原获权来源处理。", "Source service tasks must be handled before changing the customer owner.")} />}
        <div className="crm-uxd-detail-grid">
          <div className="crm-uxd-main-col">
            <section className="crm-uxd-card" aria-label={text("交接范围", "Handoff scope")}>
              <h3 className="crm-uxd-card-title">{text("交接范围", "Handoff scope")}</h3>
              <div className="crm-uxd-form-grid">
                <label className="crm-uxd-field">
                  <span>{text("查找接收人", "Find a recipient")}</span>
                  <Input maxLength={80} value={search} disabled={locked} placeholder={text("输入姓名筛选候选成员", "Filter candidates")} onChange={event => { setSearch(event.target.value); setAfter(undefined); }} />
                </label>
                <label className="crm-uxd-field">
                  <span>{text("交接后的客户负责人", "Customer owner after handoff")}</span>
                  <Select value={draft.customerOwnerId} options={options} disabled={locked} style={{ width: "100%" }}
                    onChange={value => edit(current => ({ ...current, customerOwnerId: value }))} />
                </label>
              </div>
              {(candidates.error || candidates.data?.next || after) && <div className="crm-uxd-toolbar">
                {candidates.error && <Alert type="warning" title={text("接收人列表暂不可用", "Recipient list unavailable")} />}
                {candidates.data?.next && <Button size="small" disabled={locked} onClick={() => setAfter(candidates.data?.next)}>{text("下一批成员", "More members")}</Button>}
                {after && <Button size="small" disabled={locked} onClick={() => setAfter(undefined)}>{text("首批成员", "First members")}</Button>}
              </div>}
              <ListSection title={text("商机管理归属", "Opportunity ownership")}>
                <Table rowKey="id" size="small" pagination={false} scroll={{ x: "max-content" }} dataSource={scope.data.opportunities} columns={[
                  { title: text("商机", "Opportunity"), render: (_: unknown, row: CrmCustomerHandoffScope["opportunities"][number]) => <DataTableText primary={row.title}
                    secondary={row.status === "open" ? text("开放", "Open") : row.status === "won" ? text("已赢单，保留关闭快照", "Won; closing snapshot retained") : text("已失单，保留关闭快照", "Lost; closing snapshot retained")} /> },
                  { title: text("交接后的负责人", "Owner after handoff"), render: (_: unknown, row: CrmCustomerHandoffScope["opportunities"][number]) => <Select
                    aria-label={`${row.title} ${text("负责人", "owner")}`} options={options} value={draft.opportunityOwners[row.id]} disabled={locked} style={{ minWidth: 160 }}
                    onChange={value => edit(current => ({ ...current, opportunityOwners: { ...current.opportunityOwners, [row.id]: value } }))} /> },
                  { title: text("保留商机时的关系范围", "Limited relationship access"), render: (_: unknown, row: CrmCustomerHandoffScope["opportunities"][number]) =>
                    <DataTableText primary={row.contacts.map(contact => contact.displayName).join("、") || text("客户名称", "Customer name")}
                      secondary={row.points.map(point => point.value).join("、") || text("未指定联系点", "No selected contact points")} /> }
                ]} />
              </ListSection>
              <ListSection title={text("未完待办逐项处置", "Pending task decisions")}>
                <Table rowKey={row => `${row.kind}:${row.id}`} size="small" pagination={false} scroll={{ x: "max-content" }} dataSource={scope.data.tasks} columns={[
                  { title: text("待办", "Task"), render: (_: unknown, row: CrmCustomerHandoffScope["tasks"][number]) => <DataTableText primary={row.title}
                    secondary={row.kind === "customer" ? text("客户待办", "Customer task") : scope.data!.opportunities.find(item => item.id === row.opportunityId)?.title} /> },
                  { title: text("处置", "Decision"), render: (_: unknown, row: CrmCustomerHandoffScope["tasks"][number]) => <Select<Decision>
                    aria-label={`${row.title} ${text("处置", "decision")}`} options={decisionOptions} value={draft.tasks[`${row.kind}:${row.id}`].decision} disabled={locked} style={{ minWidth: 168 }}
                    onChange={decision => edit(current => ({ ...current, tasks: { ...current.tasks, [`${row.kind}:${row.id}`]: { decision, note: "" } } }))} /> },
                  { title: text("实际完成情况或取消原因", "Completion details or cancellation reason"), render: (_: unknown, row: CrmCustomerHandoffScope["tasks"][number]) => {
                    const value = draft.tasks[`${row.kind}:${row.id}`];
                    return value.decision === "completed" || value.decision === "cancelled" ? <Input maxLength={240} disabled={locked} value={value.note}
                      aria-label={`${row.title} ${text("处置说明", "decision note")}`} onChange={event => edit(current => ({ ...current, tasks: {
                        ...current.tasks, [`${row.kind}:${row.id}`]: { ...value, note: event.target.value }
                      } }))} /> : <span className="crm-uxd-note">{text("按交接后的对象权限核定", "Validated against the object's current access")}</span>;
                  } }
                ]} />
              </ListSection>
              <label className="crm-uxd-field">
                <span>{text("交接原因", "Handoff reason")}</span>
                <Input maxLength={240} value={draft.reason} disabled={locked} placeholder={text("填写交接原因（核定预览前必填）", "Enter handoff reason")} onChange={event => edit(current => ({ ...current, reason: event.target.value }))} />
              </label>
              <div className="crm-uxd-toolbar" style={{ justifyContent: "space-between", paddingTop: 4 }}>
                <span className="crm-uxd-note">{text("预览只核对接收资格和影响范围。", "Preview validates recipient eligibility and impact scope only.")}</span>
                <div className="crm-uxd-toolbar">
                  <ActionButton variant="secondary" label={text("重新读取方案", "Reload plan")} disabled={locked} onAction={async () => {
                    const result = await scope.refetch(); if (result.error || !result.data) throw Error("CRM handoff refresh failed");
                    if (active.current) { setDraft(start(result.data)); setPreview(undefined); setDirty(false); }
                  }} />
                  <ActionButton label={text("核定交接预览", "Review handoff")} disabled={locked || scope.isFetching || !draft.reason.trim()} onAction={inspect} />
                </div>
              </div>
            </section>
          </div>
          <aside className="crm-uxd-side-col" aria-label={text("交接摘要", "Handoff summary")}>
            <section className="crm-uxd-card">
              <h3 className="crm-uxd-card-title">{text("负责人变化", "Owner change")}</h3>
              <div className="crm-uxd-owner-transfer">
                <div className="crm-uxd-owner-node">
                  <span className="uxd-symbol" data-shape="circle" aria-hidden="true">
                    {(choices.get(scope.data.customer.ownerId) ?? scope.data.customer.ownerId).slice(0, 1)}
                  </span>
                  <strong>{choices.get(scope.data.customer.ownerId) ?? scope.data.customer.ownerId}</strong>
                </div>
                <span className="crm-uxd-owner-arrow" aria-hidden="true">→</span>
                <div className="crm-uxd-owner-node">
                  <span className="uxd-symbol" data-shape="circle" data-tone="violet" aria-hidden="true">
                    {(choices.get(draft.customerOwnerId) ?? draft.customerOwnerId).slice(0, 1)}
                  </span>
                  <strong>{choices.get(draft.customerOwnerId) ?? draft.customerOwnerId}</strong>
                </div>
              </div>
              <p className="crm-uxd-note">{text("接收资格以交接预览为准。", "Recipient eligibility is confirmed during preview.")}</p>
            </section>
            <section className="crm-uxd-card">
              <h3 className="crm-uxd-card-title">{text("本次涉及", "Impact summary")}</h3>
              <ul className="crm-uxd-kv-list">
                <li className="crm-uxd-kv-row"><span>{text("客户", "Customer")}</span><strong>{text("1 家", "1")}</strong></li>
                <li className="crm-uxd-kv-row"><span>{text("商机", "Opportunities")}</span><strong>{text(`${scope.data.opportunities.length} 项`, String(scope.data.opportunities.length))}</strong></li>
                <li className="crm-uxd-kv-row"><span>{text("未完待办", "Pending tasks")}</span><strong>{text(`${scope.data.tasks.length} 项`, String(scope.data.tasks.length))}</strong></li>
              </ul>
            </section>
            {preview && <section className="crm-uxd-card" aria-label={text("交接预览确认", "Confirmed preview")}>
              <h3 className="crm-uxd-card-title">{text("交接预览已核定", "Preview verified")}</h3>
              <p className="crm-uxd-note">{text("接收资格已核定", "Recipients validated")}：{preview.members.map(row => row.displayName).join("、")}</p>
              <p className="crm-uxd-note">{text("仅保留商机投影", "Limited opportunity projections")}：{preview.projectedOpportunities.map(id => preview.scope.opportunities.find(row => row.id === id)!.title).join("、") || text("无", "None")}</p>
              <ConfirmAction label={text("确认交接", "Confirm handoff")} prompt={text("按此预览交接全部选定对象？当前负责人可能立即失去相应读取权。", "Apply this plan? Current owners may immediately lose access.")}
                disabled={locked || scope.isFetching} onConfirm={commit} />
            </section>}
          </aside>
        </div>
      </div>}
    </QueryState>}
  </CorePage>;
}
export function crmCustomerHandoffPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "customer-handoff", path: "/customers/:customerId/handoff", title: { default: "客户与跟进交接", translations: { "en-US": "Customer handoff" } },
    permissions: receiptPagePermissions, component: CrmCustomerHandoffPage }];
}
