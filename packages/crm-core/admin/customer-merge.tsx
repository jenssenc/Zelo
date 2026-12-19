/** 本人客户合并贡献；表单、确认、原操作账与缓存生命周期消费底座公开接点。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CoreAdminContribution, type CorePageLocation } from "@rental-os/core-contracts";
import { CorePage, UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreRequest, useLocale, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { Alert, ActionButton, Checkbox, ConfirmAction, Form, FormSection, Input, ListSection, QueryState, RecordDetailLayout, RecordFacts, SaveButton,
  Select, Table } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CrmIdSchema, CrmCustomerSchema, CrmCustomerPageSchema, PrepareCrmCustomerMergeSchema,
  CrmCustomerMergePreviewSchema, CrmCustomerMergeReceiptSchema, CrmCustomerMergeReceiptLookupSchema,
  CommitCrmCustomerMergeSchema, CrmCustomerMergeCommitReceiptSchema, CrmCustomerMergeCommitLookupSchema,
  type CommitCrmCustomerMerge, type CrmCustomerMergeCommitReceipt,
  type CrmCustomerMergeBlocker, type CrmCustomerMergePreview, type CrmCustomerMergeReceipt } from "@rental-os/crm-core/contracts";

export const crmCustomerMergePermissions = [{ resource: "customer", action: "read" }, { resource: "data", action: "merge" }];
const blockerText: Record<CrmCustomerMergeBlocker, [string, string]> = {
  archived: ["先按原恢复流程处理归档客户", "Restore archived customers through their original workflow"],
  different_kind: ["企业与个人不能合并", "Organizations and people cannot be merged"],
  reference_access: ["存在当前不可读的业务引用，需获权人员处理", "Some business references require an authorized operator"],
  person_scope: ["自然人还关联其他客户关系，须核定全部关系", "The person has other customer relationships that require review"],
  contact_collision: ["两客户存在相同自然人的有效联系人关系，须明确去向", "Active relationships refer to the same person; resolve them explicitly"],
  visibility_expansion: ["共享或商机投影范围可能扩大，须先调整明确授权", "Sharing or opportunity projections may expand; adjust explicit grants first"],
  service_reference: ["跨 Core 服务引用须由原来源参与核定", "Cross-Core service references require their original source authority"],
  retained_reference: ["当前版本尚未提供原转化或交接记录的合并读取", "This version cannot read original conversions or handoffs after a merge"],
  write_access: ["缺少迁移当前业务引用的操作权", "Permission to move current business references is missing"],
  merged_record: ["已并入记录不能再次作为合并输入", "An already merged record cannot be a merge input"],
  pending_upload: ["并入客户还有未完成上传，请先核对原文件会话", "Reconcile pending uploads on the source customer first"],
  pending_outreach: ["客户还有待审核或已批准的触达意图，请先取消原意图", "Cancel pending or approved outreach intents before merging"],
  maintenance_reference: ["存在原维护触发或当前版本尚不能交接的到期依据，须先核定原执行", "Original maintenance triggers or unsupported expiry bases require their original execution review"]
};
const fields = { name: ["名称", "Name"], sourceId: ["来源", "Source"], lifecycle: ["经营阶段", "Lifecycle"], region: ["地区", "Region"],
  industry: ["行业", "Industry"], tags: ["标签", "Tags"] } as const;
const references = { "maintenance-date": ["到期依据", "Expiry basis"], contact: ["联系人关系", "Contact relationship"], "contact-point": ["联系点与偏好", "Contact points and preferences"],
  opportunity: ["商机", "Opportunity"], activity: ["手工活动", "Manual activity"], "customer-task": ["客户待办", "Customer task"],
  "opportunity-task": ["商机待办", "Opportunity task"], attachment: ["附件关联", "Attachment binding"], "lead-conversion": ["原线索转化", "Original lead conversion"],
  "lead-record": ["原线索交接记录", "Original lead record handoff"] } as const;
const states = { current: ["观察仍有效", "Observation is current"], blocked: ["存在待处理引用", "References require review"],
  stale: ["资料或引用已变化", "Data or references changed"], expired: ["预览已过期", "Preview expired"], restricted: ["当前范围不可读", "Current scope is restricted"],
  merged: ["合并已记录", "Merge recorded"] } as const;
type Reference = { operationId: string };
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const parseReference = (input: unknown): Reference | null => {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("operationId" in input)) return null;
  const value = CrmIdSchema.safeParse(input.operationId); return value.success ? { operationId: value.data } : null;
};
function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
function useNavigation() { const host = useCorePageHost(); return (to: CorePageLocation) => {
  const page = host.pages.get(corePageKey(CRM_CORE_ID, to.pageId));
  if (!page || !host.canAccess(CRM_CORE_ID, page.definition.permissions)) throw Error("CRM merge page unavailable");
  host.navigate(resolveCorePageLocation(host.pages, to));
}; }
type Values = { targetId: string; reason: string };
function Prepare({ customerId }: { customerId: string }) {
  const text = useText(), host = useCorePageHost(), session = useAdminSession(), open = useNavigation(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const [form] = Form.useForm<Values>(), active = useRef(false), requestController = useRef<AbortController | undefined>(undefined);
  const [search, setSearch] = useState(""), [applied, setApplied] = useState(""), [failure, setFailure] = useState(false), [denied, setDenied] = useState(false), [reconciling, setReconciling] = useState(false);
  const journalKey = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "customer-merge-preview", customerId]);
  const readJournal = () => readSettingsReference(storage(), journalKey, parseReference), [journal, setJournal] = useState(readJournal);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; requestController.current?.abort(); }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === journalKey || event.key === null) setJournal(readJournal()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [journalKey]);
  const source = useQuery({ queryKey: [...queryKey, "merge-source", customerId], retry: false, gcTime: 0, refetchOnWindowFocus: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmCustomerSchema.parse(await request(`/customers/${encodeURIComponent(customerId)}`, { signal, retryAuthentication: false })) });
  const targetOptions = (term: string) => ({ queryKey: [...queryKey, "merge-targets", customerId, term, source.data?.kind], retry: false as const, gcTime: 0,
    queryFn: async ({ signal }: { signal: AbortSignal }) => CrmCustomerPageSchema.parse(await request("/customers/query", { method: "post", signal, retryAuthentication: false,
      data: { kind: source.data?.kind, search: term || undefined, offset: 0, limit: 100 } })) });
  const targets = useQuery({ ...targetOptions(applied), enabled: Boolean(source.data && !source.error), refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const candidates = search.trim() === applied ? (targets.data?.rows ?? []).filter(row => row.id !== customerId && row.ownerId === session.user?.id && !row.archived) : [];
  const targetId = Form.useWatch("targetId", form), target = candidates.find(row => row.id === targetId);
  const own = source.data?.id === customerId && source.data.ownerId === session.user?.id && !source.data.archived;
  const blocked = denied || !own || Boolean(source.error || targets.error || source.isFetching || targets.isFetching || !target
    || journal.pending || journal.blocked || reconciling) || !session.user?.permissions?.includes("crm:data:merge");
  const finish = async (original: Reference, input: unknown) => {
    const receipt = CrmCustomerMergeReceiptSchema.parse(input);
    if (receipt.operationId !== original.operationId) throw Error("CRM merge original receipt mismatch");
    if (active.current) { clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); editor.markClean();
      await client.invalidateQueries({ queryKey, refetchType: "none" });
      open({ coreId: CRM_CORE_ID, pageId: "customer-merge-preview", params: { previewId: receipt.previewId } }); }
    return receipt;
  };
  const save = async (values: Values) => {
    if (!navigator.locks || blocked || !active.current || !host.canAccess(CRM_CORE_ID, crmCustomerMergePermissions)) throw Error("CRM merge preview unavailable");
    return navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || requestController.current) throw Error("CRM merge preview busy");
      const loaded = readJournal(); if (loaded.pending || loaded.blocked) throw Error("CRM original merge preview unresolved");
      const command = PrepareCrmCustomerMergeSchema.parse({ ...values, operationId: crypto.randomUUID(), sourceId: customerId,
        sourceRevision: source.data?.revision, targetRevision: target?.revision });
      const original = { operationId: command.operationId }; retainSettingsReference(storage(), journalKey, original); const saved = readJournal(); setJournal(saved);
      if (saved.blocked || saved.pending?.operationId !== original.operationId) throw Error("CRM merge journal unavailable");
      const controller = new AbortController(); requestController.current = controller; setFailure(false);
      try { return await finish(original, await request("/customer-merge-previews", { method: "post", data: command, signal: controller.signal, retryAuthentication: false })); }
      catch (error) { if (active.current) {
        setFailure(true); const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
        if (response?.status === 403 || response?.status === 404) { setDenied(true); client.removeQueries({ queryKey }); }
        if (response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
          || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "")) {
          clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); }
      } throw error; }
      finally { requestController.current = undefined; }
    });
  };
  const editor = useCoreForm({ form, onSave: save, permissions: crmCustomerMergePermissions, disabled: blocked });
  const reconcile = async () => {
    if (!active.current || !host.canAccess(CRM_CORE_ID, crmCustomerMergePermissions) || !navigator.locks || reconciling) throw Error("CRM merge receipt unavailable");
    setReconciling(true); setFailure(false); const controller = new AbortController(); requestController.current = controller;
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      const original = readJournal().pending; if (!lock || !original) throw Error("CRM original merge request unavailable");
      const result = CrmCustomerMergeReceiptLookupSchema.parse(await request(`/customer-merge-operations/${encodeURIComponent(original.operationId)}`, { signal: controller.signal, retryAuthentication: false }));
      if (result.status !== "recorded") throw Error("CRM original merge preview remains unknown"); return finish(original, result.receipt);
    }); } catch (error) { if (active.current) setFailure(true); throw error; }
    finally { requestController.current = undefined; if (active.current) setReconciling(false); }
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: text("客户详情", "Customer details"),
    to: { coreId: CRM_CORE_ID, pageId: "customer-detail", params: { customerId } } }];
  return <Form form={form} layout="vertical" clearOnDestroy {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(journal.pending)} busy={editor.busy || reconciling} />
    <CorePage<Values> actions={actions}>
      <Alert type="info" title={text("先核明两条记录属于同一主体，再保存引用预览", "Verify that both records identify the same party before preparing a preview")}
        description={text("预览不会改变客户或引用。核对字段、联系限制及全部引用后，在下一页确认合并。", "A preview changes no customer or reference. Review fields, contact restrictions and all references before confirming on the next page.")} />
      {journal.blocked && <Alert type="error" title={text("原请求存储不可用，准备已暂停", "Original request storage unavailable; preparation paused")} />}
      {journal.pending && <Alert type="warning" title={text("先核对原预览请求", "Reconcile the original preview request")} description={<>
        <p>{journal.pending.operationId}</p><ActionButton label={text("核对原请求", "Reconcile original request")} onAction={reconcile} disabled={editor.busy || reconciling || denied} />
      </>} />}
      {failure && <Alert type="error" title={text("预览未确认，请核对资料、权限和原请求", "Preview unconfirmed; check data, access and original request")} />}
      {!denied && <QueryState loading={source.isPending || source.isFetching || targets.isFetching} error={source.error || targets.error}
        onRetry={async () => { await source.refetch(); await targets.refetch(); }}>
        {own && !source.error && <>
          <RecordFacts items={[{ key: "source", label: text("准备并入的客户", "Customer to merge"), value: source.data?.name },
            { key: "revision", label: text("当前修订", "Current revision"), value: source.data?.revision }]} />
          <FormSection title={text("保留的主客户", "Retained customer")}>
            <Input aria-label={text("目标客户名称", "Target customer name")} placeholder={text("搜索本人负责的客户", "Search customers you own")} maxLength={160}
              value={search} disabled={editor.busy || reconciling || Boolean(journal.pending)} onChange={event => { setSearch(event.target.value); form.setFieldValue("targetId", undefined); }} />
            <ActionButton label={text("搜索", "Search")} disabled={editor.busy || reconciling || Boolean(journal.pending) || targets.isFetching}
              onAction={async () => { if (!active.current || !host.canAccess(CRM_CORE_ID, crmCustomerMergePermissions)) throw Error("CRM merge search unavailable");
                const term = search.trim(); setApplied(term); form.setFieldValue("targetId", undefined); await client.fetchQuery(targetOptions(term)); }} />
            <Form.Item name="targetId" label={text("主客户", "Retained customer")} rules={[{ required: true }]}>
              <Select disabled={editor.busy || reconciling || Boolean(journal.pending) || targets.isFetching || Boolean(targets.error)}
                options={candidates.map(row => ({ value: row.id, label: row.name }))} />
            </Form.Item>
            {targets.data && targets.data.total > 100 && <Alert type="info" title={text("结果较多，请细化客户名称后搜索", "Refine the customer name to narrow the results")} />}
            <Form.Item name="reason" label={text("同一主体的核明依据", "Evidence identifying the same party")} rules={[{ required: true, whitespace: true, max: 240 }]}>
              <Input.TextArea maxLength={240} disabled={editor.busy || reconciling || Boolean(journal.pending)} />
            </Form.Item>
            <SaveButton form={form} onSave={editor.submit} disabled={blocked} label={text("保存合并预览", "Save merge preview")} />
          </FormSection>
        </>}
        {!own && source.data && <Alert type="warning" title={text("当前客户不在本人有效经营范围", "The customer is outside your active ownership scope")} />}
      </QueryState>}
      {denied && <Alert type="error" title={text("权限或归属已变化，已隐藏旧资料", "Access or ownership changed; previous details are hidden")} />}
    </CorePage>
  </Form>;
}
type CommitValues = Omit<CommitCrmCustomerMerge, "operationId" | "identityConfirmed"> & { identityConfirmed: boolean };
const commitPermissions = [...crmCustomerMergePermissions, { resource: "customer", action: "update" }];
function MergeCommit({ previewId, preview, onConfirmed, onRestricted }: { previewId: string; preview?: CrmCustomerMergePreview;
  onConfirmed(): Promise<void>; onRestricted(): void }) {
  const host = useCorePageHost(), text = useText(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const [form] = Form.useForm<CommitValues>(), active = useRef(false), controller = useRef<AbortController | undefined>(undefined);
  const sourceDates = preview?.references?.filter(ref => ref.recordType === "maintenance-date" && ref.customerId === preview.source?.id) ?? [];
  const dateChoicesKey = JSON.stringify(sourceDates.map(ref => [ref.id, ref.revision]));
  useEffect(() => { form.setFieldValue("maintenancePlan", undefined); }, [previewId, dateChoicesKey, form]);
  const journalKey = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "customer-merge-commit", previewId]);
  const readJournal = () => readSettingsReference(storage(), journalKey, parseReference), [journal, setJournal] = useState(readJournal);
  const [reconciling, setReconciling] = useState(false), [failure, setFailure] = useState(false), [receipt, setReceipt] = useState<CrmCustomerMergeCommitReceipt>();
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === journalKey || event.key === null) setJournal(readJournal()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [journalKey]);
  const blocked = !preview?.commitAvailable || preview.status !== "current" || !preview.source || !preview.target || receipt !== undefined
    || journal.blocked || Boolean(journal.pending) || reconciling || !navigator.locks
    || !session.user?.permissions?.includes("crm:data:merge") || !host.canAccess(CRM_CORE_ID, commitPermissions);
  const validateReceipt = (original: Reference, input: unknown) => {
    const result = CrmCustomerMergeCommitReceiptSchema.parse(input);
    if (result.operationId !== original.operationId || result.previewId !== previewId
      || preview?.source && result.sourceId !== preview.source.id || preview?.target && result.targetId !== preview.target.id)
      throw Error("CRM original merge receipt mismatch");
    return result;
  };
  const finish = async (original: Reference, result: CrmCustomerMergeCommitReceipt) => {
    if (active.current) {
      clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); setReceipt(result); setFailure(false); editor.markClean();
      await client.invalidateQueries({ queryKey, refetchType: "none" });
      await onConfirmed();
    }
    return result;
  };
  const save = async (values: CommitValues) => {
    if (!active.current || blocked || !navigator.locks) throw Error("CRM merge commit unavailable");
    return navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      const current = readJournal();
      if (!lock || controller.current || current.pending || current.blocked || !active.current || !host.canAccess(CRM_CORE_ID, commitPermissions))
        throw Error("CRM original merge operation unresolved");
      const command = CommitCrmCustomerMergeSchema.parse({ ...values, operationId: crypto.randomUUID(),
        ...(sourceDates.length ? { maintenancePlan: { dates: sourceDates.map((ref, index) => ({ id: ref.id, expectedRevision: ref.revision,
          disposition: values.maintenancePlan?.dates[index]?.disposition })) } } : { maintenancePlan: undefined }) }), original = { operationId: command.operationId };
      retainSettingsReference(storage(), journalKey, original); const saved = readJournal(); setJournal(saved);
      if (saved.blocked || saved.pending?.operationId !== original.operationId) throw Error("CRM merge operation storage unavailable");
      const abort = new AbortController(); controller.current = abort; setFailure(false);
      let result: CrmCustomerMergeCommitReceipt;
      try { result = validateReceipt(original, await request(`/customer-merge-previews/${encodeURIComponent(previewId)}/commit`, {
        method: "post", data: command, signal: abort.signal, retryAuthentication: false })); }
      catch (error) {
        if (active.current) {
          setFailure(true); const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
          if (response?.status === 403 || response?.status === 404) { onRestricted(); client.removeQueries({ queryKey }); }
          if (response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
            || response?.status === 404 && response.data?.code === "not_found"
            || response?.status === 409 && ["revision_conflict", "state_conflict", "not_initialized"].includes(response.data?.code ?? "")) {
            clearSettingsReference(storage(), journalKey, original); setJournal(readJournal());
          }
        }
        throw error;
      } finally { controller.current = undefined; }
      return finish(original, result);
    });
  };
  const editor = useCoreForm({ form, onSave: save, permissions: commitPermissions, disabled: blocked });
  const observation = JSON.stringify([preview?.status, preview?.source?.id, preview?.source?.revision, preview?.target?.id, preview?.target?.revision]);
  useEffect(() => { form.resetFields(); editor.markClean(); }, [observation]);
  const reconcile = async () => {
    if (!active.current || !navigator.locks || controller.current || !host.canAccess(CRM_CORE_ID, crmCustomerMergePermissions))
      throw Error("CRM original merge receipt unavailable");
    setReconciling(true); const abort = new AbortController(); controller.current = abort;
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      const original = readJournal().pending; if (!lock || !original) throw Error("CRM original merge operation missing");
      const result = CrmCustomerMergeCommitLookupSchema.parse(await request(`/customer-merge-commit-operations/${encodeURIComponent(original.operationId)}`,
        { signal: abort.signal, retryAuthentication: false }));
      if (result.status !== "recorded") throw Error("CRM original merge result remains unknown");
      return finish(original, validateReceipt(original, result.receipt));
    }); } catch (error) { if (active.current) setFailure(true); throw error; }
    finally { controller.current = undefined; if (active.current) setReconciling(false); }
  };
  const initialValues = { identityConfirmed: false, fieldChoices: { name: "target", sourceId: "target", lifecycle: "target", region: "target", industry: "target", tags: "target" } };
  return <Form form={form} layout="vertical" clearOnDestroy initialValues={initialValues} {...editor.formProps} onFinish={undefined}>
    <UnsavedChangesGuard dirty={!receipt && editor.dirty || Boolean(journal.pending)} busy={editor.busy || reconciling} />
    {journal.blocked && <Alert type="error" title={text("原操作存储不可用，合并已暂停", "Original operation storage unavailable; merging paused")} />}
    {journal.pending && <Alert type="warning" title={text("先核对原合并操作，不要再次提交", "Reconcile the original merge before submitting again")} description={<>
      <p>{journal.pending.operationId}</p><ActionButton label={text("核对原合并", "Reconcile original merge")} onAction={reconcile} disabled={reconciling || editor.busy} />
    </>} />}
    {failure && <Alert type="warning" title={text("合并尚未确认，请检查当前预览或核对原操作", "Merge is unconfirmed; check the current preview or original operation")} />}
    {receipt && <Alert type="success" title={text("原合并已确认", "Original merge confirmed")} description={receipt.operationId} />}
    {preview?.status === "current" && preview.source && preview.target && <FormSection title={text("字段去向与合并确认", "Field choices and confirmation")}>
      <Alert type="warning" title={text("联系偏好保留更严格限制，历史原文与文件身份不改", "Stricter contact restrictions remain; original history and file identities are preserved")}
        description={text("合并后旧客户不能再写入业务；首期不提供一键拆分。", "The old customer cannot receive new business. One-click splitting is not available.")} />
      {Object.entries(fields).map(([field, names]) => <Form.Item key={field} name={["fieldChoices", field]} label={text(names[0], names[1])} rules={[{ required: true }]}>
        <Select disabled={blocked || editor.busy} options={[{ value: "target", label: text("保留主记录值", "Keep retained value") },
          { value: "source", label: text("采用并入记录值", "Use merged value") }, ...(field === "tags" ? [{ value: "union", label: text("合并两边标签", "Combine tags") }] : [])]} />
      </Form.Item>)}
      {Boolean(sourceDates.length) && <FormSection title={text("到期依据去向", "Expiry basis disposition")}>
        <Alert type="info" title={text("逐项保留到主客户或撤销", "Retain each basis on the master customer or revoke it")}
          description={text("保留会关闭原依据，并在主客户建立带原合并来源的新依据。原日期、修订和收据保留；联系许可另行核定。", "Retaining closes the original basis and creates a linked basis on the master customer. Original dates, revisions and receipts remain; contact eligibility is checked separately.")} />
        {sourceDates.map((ref, index) => <Form.Item key={ref.id} name={["maintenancePlan", "dates", index, "disposition"]}
          label={`${ref.maintenanceDate?.title ?? ref.id} · ${ref.maintenanceDate?.expiresAt ?? ""}`} rules={[{ required: true }]}>
          <Select disabled={blocked || editor.busy} options={[{ value: "retain", label: text("保留到主客户", "Retain on master customer") },
            { value: "revoke", label: text("撤销原依据", "Revoke original basis") }]} />
        </Form.Item>)}
      </FormSection>}
      <Form.Item name="identityConfirmed" valuePropName="checked" rules={[{ validator: (_, value) => value === true ? Promise.resolve()
        : Promise.reject(Error(text("请确认两条记录属于同一主体", "Confirm both records identify the same party"))) }]}>
        <Checkbox disabled={blocked || editor.busy}>{text("已核明两条客户属于同一主体", "Both customers have been verified as the same party")}</Checkbox>
      </Form.Item>
      <ConfirmAction label={text("合并客户", "Merge customers")} disabled={blocked || editor.busy}
        prompt={text(`将「${preview.source.name}」及其当前引用并入「${preview.target.name}」？`, `Merge “${preview.source.name}” and its current references into “${preview.target.name}”?`)}
        onConfirm={async () => editor.submit(await form.validateFields())} />
    </FormSection>}
  </Form>;
}
function Preview({ previewId }: { previewId: string }) {
  const host = useCorePageHost(), text = useText(), { request, queryKey } = useCoreRequest(), open = useNavigation();
  const query = useQuery({ queryKey: [...queryKey, "customer-merge-preview", previewId], retry: false, gcTime: 0, refetchOnWindowFocus: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => CrmCustomerMergePreviewSchema.parse(await request(`/customer-merge-previews/${encodeURIComponent(previewId)}`, { signal, retryAuthentication: false })) });
  const [restricted, setRestricted] = useState(false);
  const preview = !restricted && !query.error && !query.isFetching ? query.data : undefined;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "list", kind: "navigate", label: text("客户列表", "Customers"), to: { coreId: CRM_CORE_ID, pageId: "customers" } },
    { id: "reload", kind: "command", label: text("重新核对", "Recheck"), permissions: crmCustomerMergePermissions, disabled: query.isFetching,
      execute: async () => { const result = await query.refetch(); if (result.isError) throw result.error; setRestricted(false); } }];
  if (preview?.source) actions.push({ id: "prepare", kind: "navigate", label: text("重新准备", "Prepare again"), permissions: crmCustomerMergePermissions,
    to: { coreId: CRM_CORE_ID, pageId: "customer-merge", params: { customerId: preview.source.id } } });
  if (preview?.status === "merged" && preview.targetId) actions.push({ id: "retained", kind: "navigate", label: text("查看主客户", "View retained customer"),
    to: { coreId: CRM_CORE_ID, pageId: "customer-detail", params: { customerId: preview.targetId } } });
  const render = (value: string | string[]) => Array.isArray(value) ? value.join("、") : value;
  return <CorePage actions={actions}>
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={async () => { const result = await query.refetch(); if (result.isError) throw result.error; }}>
      {preview && <RecordDetailLayout title={text("客户合并预览", "Customer merge preview")} header={<></>}
        onBack={() => open({ coreId: CRM_CORE_ID, pageId: "customers" })}>
        <RecordFacts items={[{ key: "state", label: text("状态", "State"), value: text(states[preview.status][0], states[preview.status][1]) },
          { key: "created", label: text("准备时间", "Prepared at"), value: new Date(preview.createdAt).toLocaleString() },
          { key: "expires", label: text("有效期至", "Valid until"), value: new Date(preview.expiresAt).toLocaleString() }]} />
        {preview.status !== "merged" && <Alert type="info" title={text("预览尚未改变客户，需明确确认才提交合并", "The preview changes no customer; merging requires explicit confirmation")} />}
        {preview.source && preview.target && <RecordFacts items={[{ key: "source", label: text("并入记录", "Merged record"), value: preview.source.name },
          { key: "target", label: text("保留主记录", "Retained record"), value: preview.target.name },
          { key: "reason", label: text("核明依据", "Verification evidence"), value: preview.reason }]} />}
        {preview.blockers?.map(blocker => <Alert key={blocker} type="warning" title={text(...blockerText[blocker])} />)}
        {preview.conflicts && <ListSection title={text("字段冲突", "Field differences")}><Table<NonNullable<CrmCustomerMergePreview["conflicts"]>[number]>
          rowKey="field" dataSource={preview.conflicts} pagination={false} columns={[
            { key: "field", title: text("字段", "Field"), render: (_, row) => text(fields[row.field][0], fields[row.field][1]) },
            { key: "source", title: text("并入记录", "Merged record"), render: (_, row) => render(row.source) },
            { key: "target", title: text("保留记录", "Retained record"), render: (_, row) => render(row.target) }
          ]} /></ListSection>}
        {Boolean(preview.preferenceConflicts?.length) && <ListSection title={text("联系偏好冲突", "Contact preference conflicts")}>
          <Table<NonNullable<CrmCustomerMergePreview["preferenceConflicts"]>[number]> pagination={false}
            rowKey={row => JSON.stringify([row.sourcePointId, row.targetPointId, row.channel, row.purpose])} dataSource={preview.preferenceConflicts} columns={[
              { key: "channel", title: text("渠道", "Channel"), render: (_, row) => row.channel === "email" ? text("邮件", "Email")
                : row.channel === "call" ? text("电话", "Call") : text("短信", "SMS") },
              { key: "purpose", title: text("用途", "Purpose"), render: (_, row) => row.purpose === "sales_follow_up" ? text("销售跟进", "Sales follow-up")
                : row.purpose === "service" ? text("服务通知", "Service") : text("营销", "Marketing") },
              { key: "source", title: text("并入记录", "Merged record"), render: (_, row) => row.sourceDecision === "allowed" ? text("允许", "Allowed")
                : row.sourceDecision === "denied" ? text("拒绝", "Denied") : text("未核明", "Unknown") },
              { key: "target", title: text("主记录", "Retained record"), render: (_, row) => row.targetDecision === "allowed" ? text("允许", "Allowed")
                : row.targetDecision === "denied" ? text("拒绝", "Denied") : text("未核明", "Unknown") },
              { key: "effective", title: text("合并后限制", "Merged restriction"), render: (_, row) => row.retireTarget ? text("停用联系点", "Retire contact point")
                : row.effectiveDecision === "denied" ? text("拒绝联系", "Denied") : row.effectiveDecision === "unknown" ? text("依据未核明", "Unknown") : text("保留原允许依据", "Keep original permission evidence") }
            ]} />
        </ListSection>}
        {preview.references && <ListSection title={text("当前获权引用", "Currently authorized references")}><Table<NonNullable<CrmCustomerMergePreview["references"]>[number]>
          rowKey={row => JSON.stringify([row.recordType, row.customerId, row.parentId, row.id])} dataSource={preview.references} pagination={false} columns={[
            { key: "type", title: text("记录类型", "Record type"), render: (_, row) => text(references[row.recordType][0], references[row.recordType][1]) },
            { key: "customer", title: text("当前客户", "Current customer"), render: (_, row) => row.customerId === preview.source?.id ? preview.source.name : preview.target?.name },
            { key: "id", title: text("原记录编号", "Original record ID"), dataIndex: "id" }, { key: "revision", title: text("修订", "Revision"), dataIndex: "revision" }
          ]} /></ListSection>}
        {preview.status === "restricted" || preview.status === "stale" || preview.status === "expired" ? <Alert type="warning"
          title={text("旧预览正文已隐藏，请从当前获权客户重新准备", "Previous preview details are hidden; prepare from currently authorized customers")} /> : null}
      </RecordDetailLayout>}
    </QueryState>
    {restricted && <Alert type="warning" title={text("当前权限已变化，旧资料已隐藏", "Access changed; previous details are hidden")} />}
    <MergeCommit previewId={previewId} preview={preview} onRestricted={() => setRestricted(true)}
      onConfirmed={async () => { await query.refetch(); }} />
  </CorePage>;
}
export function CrmCustomerMergePage() { const host = useCorePageHost(), id = CrmIdSchema.safeParse(host.params?.customerId), text = useText();
  return id.success ? <Prepare key={host.lifetimeKey} customerId={id.data} /> : <CorePage><Alert type="error" title={text("客户入口不可用", "Customer entry unavailable")} /></CorePage>; }
export function CrmCustomerMergePreviewPage() { const host = useCorePageHost(), id = CrmIdSchema.safeParse(host.params?.previewId), text = useText();
  return id.success ? <Preview key={host.lifetimeKey} previewId={id.data} /> : <CorePage><Alert type="error" title={text("预览入口不可用", "Preview entry unavailable")} /></CorePage>; }
export function crmCustomerMergePages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "customer-merge", path: "/customers/:customerId/merge", parent: "customer-detail", title: { default: "客户合并预览", translations: { "en-US": "Customer merge preview" } },
    permissions: crmCustomerMergePermissions, component: CrmCustomerMergePage },
  { id: "customer-merge-preview", path: "/customer-merge-previews/:previewId", title: { default: "合并引用核对", translations: { "en-US": "Merge reference review" } },
    permissions: crmCustomerMergePermissions, component: CrmCustomerMergePreviewPage }
]; }
