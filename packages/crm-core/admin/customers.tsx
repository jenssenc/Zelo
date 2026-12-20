/** 本人客户列表与编辑贡献。浏览器仅保存原操作引用，未知结果先核对，业务范围由服务端裁定。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard,
  useCoreForm, useCorePageHost, useCoreRequest, useLocale, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableStatus, FormSection, RecordFacts, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import "./crm-admin.css";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { CrmExportPreparation, crmExportPermissions, useCrmExportAccess } from "./exports";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { contactPointPermissions } from "./contact-points";
import { customerAccessPermissions } from "./customer-access";
import { crmOpportunityPagePermissions } from "./opportunities";
import { crmCustomerHandoffPermissions } from "./customer-handoff";
import { crmCustomerMergePermissions } from "./customer-merge";
import { CRM_CORE_ID, CreateCrmCustomerSchema, CrmCustomerOptionsSchema, CrmCustomerPageSchema,
  CrmCustomerReceiptLookupSchema, CrmCustomerReceiptSchema, CrmCustomerSchema, CrmIdSchema,
  UpdateCrmCustomerSchema, type CrmCustomer, type CrmCustomerReceipt } from "@rental-os/crm-core/contracts";

const permissions = (action: string) => [{ resource: "customer", action }];
const page = (pageId: string, customerId?: string) => ({ coreId: CRM_CORE_ID, pageId, ...(customerId ? { params: { customerId } } : {}) });
const lifecycleNames = { prospect: ["潜在客户", "Prospect"], customer: ["成交客户", "Customer"], inactive: ["暂不经营", "Inactive"] } as const;
const lifecycleTones: Record<CrmCustomer["lifecycle"], DataTableStatusTone> = {
  customer: "success",
  prospect: "info",
  inactive: "neutral",
};
const customerAvatarTones = [undefined, "violet", "jade", "success", "warning"] as const;
function customerAvatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return customerAvatarTones[hash % customerAvatarTones.length];
}
function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
function useNavigation() {
  const host = useCorePageHost();
  return (customerId: string) => {
    const target = host.pages.get(corePageKey(CRM_CORE_ID, "customer-detail"));
    if (!target || !host.canAccess(CRM_CORE_ID, target.definition.permissions)) throw new Error("CRM customer page unavailable");
    host.navigate(resolveCorePageLocation(host.pages, page("customer-detail", customerId)));
  };
}

export function CrmCustomersPage() {
  const { request, queryKey } = useCoreRequest(), text = useText(), navigate = useNavigation();
  const canExport = useCrmExportAccess(), [exporting, setExporting] = useState(false);
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(30), [search, setSearch] = useState("");
  const [kind, setKind] = useState<"organization" | "person">();
  const [includeArchived, setIncludeArchived] = useState(false);
  const key = [...queryKey, "customers", offset, limit, search.trim(), kind, includeArchived];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => CrmCustomerPageSchema.parse(await request("/customers/query", {
    method: "post", data: { offset, limit, search: search.trim() || undefined, kind, ...(includeArchived ? { includeArchived: true } : {}) }, signal, retryAuthentication: false
  })), retry: false, meta: { liveRefresh: false } });
  return <CorePage summary={text("当前获权的客户", "Customers you can access")} actions={[
    { id: "create", kind: "navigate", label: text("新建客户", "Create customer"), emphasis: "primary", permissions: permissions("create"), to: page("customer-create") },
    { id: "imports", kind: "navigate", label: text("导入批次", "Import batches"), permissions: [{ resource: "data", action: "import" }], to: page("imports") },
    ...(canExport ? [{ id: "export", kind: "open" as const, label: text("导出当前筛选", "Export applied filter"), permissions: crmExportPermissions,
      disabled: query.isFetching || Boolean(query.error), open: () => setExporting(true) }] : [])
  ]}>
    {exporting && canExport && query.data && !query.error && !query.isFetching && <CrmExportPreparation recordType="customer"
      filters={{ search: search.trim() || undefined, kind, includeArchived }} close={() => setExporting(false)} />}
    <CoreList<CrmCustomer> query={query} queryKey={key} rowKey="id"
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<><Input aria-label={text("客户名称", "Customer name")} placeholder={text("搜索客户名称", "Search customer name")}
        allowClear maxLength={160} value={search} onChange={event => { setSearch(event.target.value); setOffset(0); }} />
        <Select aria-label={text("客户类型", "Customer type")} placeholder={text("全部类型", "All types")} allowClear value={kind}
          options={[{ value: "organization", label: text("企业", "Organization") }, { value: "person", label: text("个人", "Person") }]}
          onChange={value => { setKind(value); setOffset(0); }} />
        <Select<"current" | "history"> value={includeArchived ? "history" : "current"} aria-label={text("归档范围", "Archive scope")}
          options={[{ value: "current", label: text("经营中客户", "Active customers") }, { value: "history", label: text("包含归档客户", "Include archived customers") }]}
          onChange={value => { setIncludeArchived(value === "history"); setOffset(0); }} /></>}
      columns={[
        {
          title: text("客户名称", "Customer"),
          key: "name",
          render: (_, row) => <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <span className="uxd-symbol" data-shape="circle" data-tone={row.archived ? "neutral" : customerAvatarTone(row.name || row.id)} aria-hidden="true">
              {(row.name || "?").slice(0, 1)}
            </span>
            <DataTableText primary={row.name} secondary={row.archived ? text("已归档", "Archived") : row.region || undefined} />
          </div>
        },
        { title: text("类型", "Type"), dataIndex: "kind", render: value => value === "person" ? text("个人", "Person") : text("企业", "Organization") },
        {
          title: text("经营阶段", "Lifecycle"),
          dataIndex: "lifecycle",
          render: (value: CrmCustomer["lifecycle"]) => <DataTableStatus variant="soft" tone={lifecycleTones[value]}>
            {text(lifecycleNames[value][0], lifecycleNames[value][1])}
          </DataTableStatus>
        },
        { title: text("行业", "Industry"), dataIndex: "industry", render: value => value || "—" },
        { title: text("标签", "Tags"), dataIndex: "tags", render: (value: string[]) => value.length ? value.join("、") : "—" },
        { title: text("操作", "Actions"), key: "actions", render: (_, row) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => navigate(row.id)}>{text("查看详情", "View")}</Button> }
      ]} />
  </CorePage>;
}

type Values = { name: string; kind: "organization" | "person"; sourceId: string; lifecycle: CrmCustomer["lifecycle"]; region: string; industry: string; tagsText: string };
type Reference = { operationId: string };
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const parseReference = (value: unknown): Reference | null => {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("operationId" in value)) return null;
  const parsed = CrmIdSchema.safeParse(value.operationId); return parsed.success ? { operationId: parsed.data } : null;
};
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found"
    || response?.status === 409 && ["revision_conflict", "state_conflict", "not_initialized"].includes(response.data?.code ?? "");
}
export function CrmCustomerEditorPage() {
  const host = useCorePageHost(), { tenant, user } = useAdminSession(), text = useText();
  if (!tenant?.tenantId || !user?.id) return <CorePage><Alert type="error" title={text("当前身份不可用", "Current identity is unavailable")} /></CorePage>;
  return <CustomerEditor key={JSON.stringify([host.lifetimeKey, host.params?.customerId, tenant.tenantId, user.id])}
    customerId={host.params?.customerId} tenantId={tenant.tenantId} userId={user.id} />;
}

function CustomerEditor({ customerId, tenantId, userId }: { customerId?: string; tenantId: string; userId: string }) {
  const { request, queryKey } = useCoreRequest(), host = useCorePageHost(), client = useQueryClient(), text = useText(), navigate = useNavigation();
  const [form] = Form.useForm<Values>(), active = useRef(false), revision = useRef<number | undefined>(undefined);
  const journalKey = JSON.stringify(["core-operation", tenantId, userId, CRM_CORE_ID, "customer", customerId ?? "create"]);
  const [journal, setJournal] = useState(() => readSettingsReference(storage(), journalKey, parseReference));
  const [reconciling, setReconciling] = useState(false), [receipt, setReceipt] = useState<CrmCustomerReceipt>();
  const [failure, setFailure] = useState(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const loadJournal = () => { const value = readSettingsReference(storage(), journalKey, parseReference); setJournal(value); return value; };
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === journalKey || event.key === null) loadJournal(); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [journalKey]);
  const query = useQuery({ queryKey: [...queryKey, "customer", customerId], enabled: Boolean(customerId), queryFn: async ({ signal }) => {
    const value = CrmCustomerSchema.parse(await request(`/customers/${encodeURIComponent(customerId!)}`, { signal }));
    if (value.tenantId !== tenantId || value.mergedIntoId) throw new Error("CRM customer scope mismatch");
    return value;
  }, retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const options = useQuery({ queryKey: [...queryKey, "customer-options"], queryFn: async ({ signal }) =>
    CrmCustomerOptionsSchema.parse(await request("/customer-options", { signal })), retry: false, meta: { liveRefresh: false } });
  const redirected = Boolean(customerId && query.data && query.data.id !== customerId);
  const own = !redirected && query.data?.ownerId === userId;
  const canSave = (!customerId || own) && host.canAccess(CRM_CORE_ID, permissions(customerId ? "update" : "create"));
  const blocked = !canSave || journal.blocked || Boolean(journal.pending) || reconciling || Boolean(receipt && !customerId)
    || options.isPending || options.isFetching || Boolean(options.error) || Boolean(customerId && (query.isPending || query.isFetching || query.error || !query.data || query.data.archived));
  const clear = (reference: Reference) => { clearSettingsReference(storage(), journalKey, reference); setJournal({ pending: null, blocked: false }); };
  const confirm = async (result: CrmCustomerReceipt, reference: Reference) => {
    if (result.operationId !== reference.operationId || customerId && result.customerId !== customerId
      || result.action !== (customerId ? "updated" : "created")) throw new Error("CRM receipt mismatch");
    clear(reference); setReceipt(result); editor.markClean();
    await client.invalidateQueries({ queryKey: ["core", CRM_CORE_ID], refetchType: "none" });
    if (customerId) { revision.current = undefined; const loaded = await query.refetch(); if (loaded.isError) setFailure(true); }
  };
  const save = async (values: Values) => {
    if (!navigator.locks) throw new Error(text("当前浏览器不支持安全保存", "This browser does not support safe saving"));
    return navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || !active.current || blocked || journal.pending) throw new Error(text("请先核对当前资料和原操作", "Check current data and the original operation first"));
      const original = loadJournal(); if (original.blocked || original.pending) throw new Error("CRM unresolved operation");
      const fields = { name: values.name, sourceId: values.sourceId, lifecycle: values.lifecycle, region: values.region ?? "", industry: values.industry ?? "",
        tags: (values.tagsText ?? "").split(/[,，、\n]/).map(value => value.trim()).filter(Boolean) };
      const input = customerId ? UpdateCrmCustomerSchema.parse({ ...fields, operationId: crypto.randomUUID(), expectedRevision: revision.current })
        : CreateCrmCustomerSchema.parse({ ...fields, kind: values.kind, operationId: crypto.randomUUID() });
      const reference = { operationId: input.operationId }; retainSettingsReference(storage(), journalKey, reference);
      setJournal({ pending: reference, blocked: false }); setFailure(false); setReceipt(undefined);
      let result: CrmCustomerReceipt;
      try {
        result = CrmCustomerReceiptSchema.parse(await request(customerId ? `/customers/${encodeURIComponent(customerId)}/update` : "/customers", {
          method: "post", data: input, retryAuthentication: false }));
        if (result.operationId !== reference.operationId || customerId && result.customerId !== customerId
          || result.action !== (customerId ? "updated" : "created")) throw new Error("CRM receipt mismatch");
      } catch (error) { if (active.current) { if (rejected(error)) clear(reference); else loadJournal(); setFailure(true); } throw error; }
      // 收据已经确认，后续刷新故障不重发业务。
      await confirm(result, reference); return result;
    });
  };
  const editor = useCoreForm({ form, onSave: save, permissions: permissions(customerId ? "update" : "create"), disabled: blocked });
  useEffect(() => {
    if (!redirected || !query.data || query.error || query.isFetching || editor.busy || reconciling || journal.pending || journal.blocked || !active.current) return;
    revision.current = undefined; form.resetFields(); editor.markClean(); navigate(query.data.id);
  }, [redirected, query.data, query.error, query.isFetching, editor.busy, reconciling, journal.pending, journal.blocked]);
  useEffect(() => {
    if (!query.data || redirected || query.error || editor.busy || editor.dirty || journal.pending || revision.current === query.data.revision) return;
    revision.current = query.data.revision;
    form.setFieldsValue({ ...query.data, tagsText: query.data.tags.join("、") }); editor.markClean();
  }, [query.data, query.error, editor.busy, editor.dirty, journal.pending]);
  const reconcile = async () => {
    const reference = loadJournal().pending; if (!reference) throw new Error("CRM original operation missing");
    setReconciling(true); setFailure(false);
    try { const result = CrmCustomerReceiptLookupSchema.parse(await request(`/customer-operations/${encodeURIComponent(reference.operationId)}`));
      if (result.status !== "recorded") throw new Error(text("原结果暂不可用，请保留编号稍后核对", "Keep the reference and check again later"));
      await confirm(result.receipt, reference);
    } catch (error) { if (active.current) setFailure(true); throw error; }
    finally { if (active.current) setReconciling(false); }
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: text("客户列表", "Customer list"), to: page("customers") }];
  if (customerId && own && !query.error) actions.push({ id: "history", kind: "navigate", label: text("客户时间线", "History"),
    permissions: permissions("read"), to: page("customer-history", customerId) });
  if (customerId && own && !query.error) actions.push({ id: "maintenance-dates", kind: "navigate", label: text("到期依据", "Expiry bases"),
    permissions: [...permissions("read"), { resource: "maintenance-date", action: "read" }], to: page("customer-maintenance-dates", customerId) });
  if (customerId && own && !query.error) actions.push({ id: "lead-records", kind: "navigate", label: text("线索交接记录", "Lead handoff records"),
    permissions: permissions("read"), to: page("customer-lead-records", customerId) });
  if (customerId && own && !query.error) actions.push({ id: "activities", kind: "navigate", label: text("活动记录", "Activities"),
    permissions: [{ resource: "customer", action: "read" }, { resource: "activity", action: "read" }],
    to: page("customer-activities", customerId) });
  if (customerId && own && !query.error) actions.push({ id: "tasks", kind: "navigate", label: text("客户待办", "Tasks"),
    permissions: [{ resource: "customer", action: "read" }, { resource: "task", action: "read" }], to: page("customer-tasks", customerId) });
  if (customerId && own && !query.error) actions.push({ id: "timeline", kind: "navigate", label: text("服务记录与跟进", "Services and follow-ups"),
    permissions: [{ resource: "customer", action: "read" }, { resource: "activity", action: "read" }, { resource: "task", action: "read" }],
    to: page("customer-timeline", customerId) });
  if (customerId && own && query.data?.kind === "organization" && !query.error)
    actions.push({ id: "contacts", kind: "navigate", label: text("企业联系人", "Contacts"),
      permissions: [{ resource: "customer", action: "read" }, { resource: "contact", action: "read" }],
      to: page("customer-contacts", customerId) });
  if (customerId && own && query.data && !query.error)
    actions.push({ id: "contact-points", kind: "navigate", label: text("联系方式与偏好", "Contact points and preferences"),
      permissions: contactPointPermissions(false), to: page("customer-contact-points", customerId) });
  if (customerId && !redirected && query.data && !query.error)
    actions.push({ id: "sharing", kind: "navigate", label: text("客户共享", "Customer sharing"),
      permissions: customerAccessPermissions, to: page("customer-access", customerId) });
  if (customerId && own && !query.error)
    actions.push({ id: "opportunities", kind: "navigate", label: text("商机", "Opportunities"),
      permissions: crmOpportunityPagePermissions, to: page("customer-opportunities", customerId) });
  if (customerId && own && !query.error && !query.data?.archived)
    actions.push({ id: "merge-preview", kind: "navigate", label: text("合并预览", "Merge preview"),
      permissions: crmCustomerMergePermissions, to: page("customer-merge", customerId) });
  if (customerId && !redirected && !query.error)
    actions.push({ id: "handoff", kind: "navigate", label: text("交接客户与跟进", "Hand off customer and follow-up"),
      permissions: crmCustomerHandoffPermissions, to: page("customer-handoff", customerId) });
  if (customerId && !redirected && query.data && !query.error)
    actions.push({ id: "archive", kind: "navigate", label: text("归档与恢复", "Archive and restore"),
      permissions: permissions("read"), disabled: Boolean(journal.pending) || journal.blocked || editor.busy || reconciling,
      to: page("customer-archive", customerId) });
  if (journal.pending) actions.push({ id: "reconcile", kind: "command", intent: "review", emphasis: "primary", label: text("核对原操作", "Read original operation"), execute: reconcile, disabled: reconciling });
  else if (receipt && !customerId) actions.push({ id: "created", kind: "open", label: text("查看已创建客户", "View created customer"), emphasis: "primary", open: () => navigate(receipt.customerId) });
  else if (canSave) actions.push({ id: "save", kind: "save", emphasis: "primary", label: text("保存客户", "Save customer"), form, onSave: editor.submit, disabled: blocked || editor.busy });
  const sources = [...(options.data?.sources ?? [])];
  if (query.data && !sources.some(source => source.id === query.data.sourceId)) sources.push({ id: query.data.sourceId, name: text("原来源（已停用）", "Original source (inactive)") });
  const goSubPage = (pageId: string) => {
    if (!customerId) return;
    const target = host.pages.get(corePageKey(CRM_CORE_ID, pageId));
    if (!target || !host.canAccess(CRM_CORE_ID, target.definition.permissions)) return;
    host.navigate(resolveCorePageLocation(host.pages, page(pageId, customerId)));
  };
  const quickLinks: Array<{ id: string; pageId: string; label: string }> = [];
  if (customerId && !redirected && query.data && !query.error) {
    if (own && host.canAccess(CRM_CORE_ID, [{ resource: "customer", action: "read" }, { resource: "task", action: "read" }]))
      quickLinks.push({ id: "tasks", pageId: "customer-tasks", label: text("客户待办与下一步行动", "Customer tasks") });
    if (own && host.canAccess(CRM_CORE_ID, [{ resource: "customer", action: "read" }, { resource: "activity", action: "read" }]))
      quickLinks.push({ id: "activities", pageId: "customer-activities", label: text("活动记录", "Activities") });
    if (own && host.canAccess(CRM_CORE_ID, [{ resource: "customer", action: "read" }, { resource: "activity", action: "read" }, { resource: "task", action: "read" }]))
      quickLinks.push({ id: "timeline", pageId: "customer-timeline", label: text("服务记录与跟进", "Services and follow-ups") });
    if (own && host.canAccess(CRM_CORE_ID, crmOpportunityPagePermissions))
      quickLinks.push({ id: "opportunities", pageId: "customer-opportunities", label: text("进行中的商机", "Opportunities") });
    if (own && query.data.kind === "organization" && host.canAccess(CRM_CORE_ID, [{ resource: "customer", action: "read" }, { resource: "contact", action: "read" }]))
      quickLinks.push({ id: "contacts", pageId: "customer-contacts", label: text("企业联系人", "Contacts") });
    if (own && host.canAccess(CRM_CORE_ID, contactPointPermissions(false)))
      quickLinks.push({ id: "contact-points", pageId: "customer-contact-points", label: text("联系方式与偏好", "Contact points") });
    if (host.canAccess(CRM_CORE_ID, crmCustomerHandoffPermissions))
      quickLinks.push({ id: "handoff", pageId: "customer-handoff", label: text("交接客户与跟进", "Hand off customer") });
    if (own && host.canAccess(CRM_CORE_ID, permissions("read")))
      quickLinks.push({ id: "history", pageId: "customer-history", label: text("客户时间线", "History") });
  }
  const sourceName = query.data ? (sources.find(s => s.id === query.data?.sourceId)?.name ?? "—") : "—";
  return <Form form={form} layout="vertical" initialValues={{ kind: "organization", lifecycle: "prospect", region: "", industry: "", tagsText: "" }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(journal.pending)} busy={editor.busy || reconciling} />
    <CorePage<Values> actions={actions}>
      <div className="crm-uxd-stack">
        {journal.blocked && <Alert type="error" title={text("无法读取原操作记录，已暂停保存", "Original operation storage is unavailable; saving is paused")} />}
        {journal.pending && <Alert type="warning" title={text("保存结果待核对", "Save result needs confirmation")} description={journal.pending.operationId} />}
        {failure && <Alert type="warning" title={text("操作未完成，请核对输入、权限或原结果", "Check the input, access or original result")} />}
        {receipt && <Alert type="success" title={text("保存已确认", "Save confirmed")} />}
        {query.data?.archived && !query.error && <Alert type="info" title={text("客户已归档，恢复后才能继续经营", "This customer is archived; restore it before resuming business")} />}
        {redirected && <Alert type="info" title={text("客户已并入主记录", "This customer has been merged")}
          description={journal.pending ? text("先核对旧客户的原操作，再进入当前主记录。", "Reconcile the original operation before opening the retained customer.")
            : text("正在打开当前获权的主客户。", "Opening the currently authorized retained customer.")} />}
        <QueryState loading={Boolean(customerId && query.isPending) || options.isPending} error={query.error || options.error}
          onRetry={async () => { await options.refetch(); if (customerId) await query.refetch(); }}>
          {!redirected && <>
            {customerId && query.data && <section className="crm-uxd-hero" aria-label={text("客户概览", "Customer summary")}>
              <div className="crm-uxd-hero-lead">
                <span className="uxd-symbol" data-shape="circle" data-tone={query.data.archived ? "neutral" : customerAvatarTone(query.data.name || query.data.id)} aria-hidden="true">
                  {(query.data.name || "?").slice(0, 1)}
                </span>
                <div className="crm-uxd-hero-copy">
                  <div className="crm-uxd-hero-title">
                    <h2>{query.data.name}</h2>
                    <DataTableStatus variant="soft" tone={lifecycleTones[query.data.lifecycle]}>
                      {text(lifecycleNames[query.data.lifecycle][0], lifecycleNames[query.data.lifecycle][1])}
                    </DataTableStatus>
                    {query.data.archived && <DataTableStatus variant="soft" tone="neutral">{text("已归档", "Archived")}</DataTableStatus>}
                  </div>
                  <p className="crm-uxd-hero-meta">
                    {[
                      query.data.kind === "person" ? text("个人客户", "Personal") : text("企业客户", "Enterprise"),
                      query.data.industry || null,
                      query.data.region || null,
                      `${text("修订", "Rev")} v${query.data.revision}`,
                    ].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </div>
            </section>}
            <div className={customerId && query.data ? "crm-uxd-detail-grid" : "crm-uxd-stack"}>
              <div className="crm-uxd-main-col">
                <FormSection title={text("客户资料", "Customer details")} description={text("新客户由你负责；企业联系人和联系偏好将在对应入口维护。", "You own new customers. Contacts and contact preferences use their dedicated workflows.")}>
                  <div className="crm-uxd-form-grid">
                    <Form.Item name="kind" label={text("客户类型", "Customer type")} rules={[{ required: true }]}>
                      <Select disabled={Boolean(customerId) || blocked || editor.busy} options={[{ value: "organization", label: text("企业", "Organization") }, { value: "person", label: text("个人", "Person") }]} />
                    </Form.Item>
                    <Form.Item name="lifecycle" label={text("经营阶段", "Lifecycle")} rules={[{ required: true }]}><Select disabled={blocked || editor.busy}
                      options={Object.entries(lifecycleNames).map(([value, labels]) => ({ value, label: text(labels[0], labels[1]) }))} /></Form.Item>
                    <Form.Item className="crm-uxd-form-full" name="name" label={text("客户名称", "Customer name")} rules={[{ required: true, whitespace: true, max: 160 }]}><Input maxLength={160} disabled={blocked || editor.busy} /></Form.Item>
                    <Form.Item name="sourceId" label={text("来源", "Source")} rules={[{ required: true }]}><Select disabled={blocked || editor.busy} options={sources.map(source => ({ value: source.id, label: source.name }))} /></Form.Item>
                    <Form.Item name="industry" label={text("行业", "Industry")}><Input maxLength={120} disabled={blocked || editor.busy} /></Form.Item>
                    <Form.Item name="region" label={text("地区", "Region")}><Input maxLength={120} disabled={blocked || editor.busy} /></Form.Item>
                    <Form.Item name="tagsText" label={text("标签", "Tags")} extra={text("使用逗号分隔，最多 20 个", "Separate with commas; up to 20 tags")}><Input maxLength={820} disabled={blocked || editor.busy} /></Form.Item>
                  </div>
                </FormSection>
              </div>
              {customerId && query.data && <aside className="crm-uxd-side-col" aria-label={text("档案摘要与关联入口", "Customer summary and links")}>
                <section className="crm-uxd-card">
                  <h3 className="crm-uxd-card-title">{text("档案摘要", "Customer facts")}</h3>
                  <RecordFacts items={[
                    { key: "kind", label: text("类型", "Type"), value: query.data.kind === "person" ? text("个人", "Personal") : text("企业", "Enterprise") },
                    { key: "source", label: text("来源", "Source"), value: sourceName },
                    { key: "industry", label: text("行业", "Industry"), value: query.data.industry || "—" },
                    { key: "region", label: text("地区", "Region"), value: query.data.region || "—" },
                    { key: "tags", label: text("标签", "Tags"), value: query.data.tags.length ? query.data.tags.join("、") : "—" },
                    { key: "revision", label: text("修订版本", "Revision"), value: `v${query.data.revision}` },
                  ]} />
                </section>
                {quickLinks.length > 0 && <section className="crm-uxd-card">
                  <h3 className="crm-uxd-card-title">{text("跟进与关联业务", "Related workflows")}</h3>
                  <ul className="crm-uxd-quick-links">
                    {quickLinks.map(item => <li key={item.id}>
                      <button type="button" className="crm-uxd-quick-link-btn" onClick={() => goSubPage(item.pageId)}>
                        <span>{item.label}</span>
                        <span className="crm-uxd-quick-link-arrow" aria-hidden="true">→</span>
                      </button>
                    </li>)}
                  </ul>
                </section>}
              </aside>}
            </div>
          </>}
        </QueryState>
      </div>
    </CorePage>
  </Form>;
}

export function crmCustomerPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "customers", path: "/customers", title: { default: "客户", translations: { "en-US": "Customers" } }, menu: { order: 20 }, permissions: permissions("read"), component: CrmCustomersPage },
    { id: "customer-create", path: "/customers/new", title: { default: "新建客户", translations: { "en-US": "Create customer" } }, permissions: [...permissions("read"), ...permissions("create")], component: CrmCustomerEditorPage },
    { id: "customer-detail", path: "/customers/:customerId", title: { default: "客户资料", translations: { "en-US": "Customer details" } }, permissions: permissions("read"), component: CrmCustomerEditorPage }
  ];
}
