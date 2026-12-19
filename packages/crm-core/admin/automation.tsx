/** 只贡献CRM首次跟进正文；保存、确认、主题与身份寿命沿底座，unknown只核原操作编号。 */
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCoreForm, useCorePageHost, useCoreRequest, useLocale, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, ConfirmAction, Form, FormSection, Input, QueryState, RecordFacts, SaveButton } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CrmIdSchema, CrmAutomationSettingsSchema, CrmFirstFollowUpInputSchema, CrmAutomationDraftPreviewSchema,
  CrmAutomationReceiptSchema, CrmAutomationReceiptLookupSchema, SaveCrmFirstFollowUpSchema,
  PublishCrmFirstFollowUpSchema, DisableCrmFirstFollowUpSchema, type CrmFirstFollowUpInput, type CrmAutomationReceipt } from "@rental-os/crm-core/contracts";

type Reference = { operationId: string };
const reference = (input: unknown): Reference | null => {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("operationId" in input)) return null;
  const parsed = CrmIdSchema.safeParse(input.operationId); return parsed.success ? { operationId: parsed.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const rejected = (error: unknown) => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid"
    || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 409 && response.data?.code === "revision_conflict";
};
const permissions = [{ resource: "automation", action: "read" }];
function CrmAutomationBody() {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const journalKey = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "first-follow-up"]);
  const readJournal = () => readSettingsReference(storage(), journalKey, reference);
  const [journal, setJournal] = useState(readJournal), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), [denied, setDenied] = useState(false);
  const [confirmed, setConfirmed] = useState<CrmAutomationReceipt>(), [preview, setPreview] = useState<{ hash: string; revision: number }>();
  const [form] = Form.useForm<CrmFirstFollowUpInput>(), active = useRef(false), hydrated = useRef<number | undefined>(undefined);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { const change = (event: StorageEvent) => { if (event.key === null || event.key === journalKey) setJournal(readJournal()); };
    window.addEventListener("storage", change); return () => window.removeEventListener("storage", change); }, [journalKey]);
  const enabled = Boolean(session.user?.id) && !journal.pending && !journal.blocked && !denied && !confirmed;
  const query = useQuery({ queryKey: [...queryKey, "first-follow-up"], enabled, retry: false, gcTime: 0,
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = CrmAutomationSettingsSchema.parse(await request("/automation/first-follow-up", { signal, retryAuthentication: false }));
      if (value.rule && value.rule.ownerId !== session.user?.id) throw Error("CRM automation rule owner mismatch"); return value;
    } });
  const explicit = (action: string) => session.user?.permissions?.includes(`crm:automation:${action}`) === true
    && host.canAccess(CRM_CORE_ID, [{ resource: "automation", action }]);
  const valid = enabled && query.isSuccess && !query.error && !query.isFetching;
  const blocked = !valid || busy;
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error(text("当前浏览器不支持安全提交", "Safe submission is unavailable"));
    setBusy(true); setFailed(false);
    try { return await navigator.locks.request(journalKey, { ifAvailable: true }, async lock => {
      if (!lock || !active.current) throw Error("CRM automation operation unavailable"); return work();
    }); } catch (error) { if (active.current) setFailed(true); throw error; }
    finally { if (active.current) setBusy(false); }
  };
  const confirm = async (original: Reference, result: CrmAutomationReceipt) => {
    if (result.operationId !== original.operationId) throw Error("CRM automation original operation mismatch");
    if (!active.current) return;
    clearSettingsReference(storage(), journalKey, original); setJournal(readJournal()); setConfirmed(result); setPreview(undefined);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const dispatch = async (action: "save" | "publish" | "disable", command: { operationId: string }) => {
    const old = readJournal();
    if (blocked || old.pending || old.blocked || !active.current) throw Error("CRM automation needs current facts and original reconciliation");
    const original = { operationId: command.operationId }; retainSettingsReference(storage(), journalKey, original);
    const stored = readJournal(); setJournal(stored);
    if (stored.blocked || stored.pending?.operationId !== original.operationId) throw Error("CRM automation journal unavailable");
    let result: CrmAutomationReceipt;
    try { result = CrmAutomationReceiptSchema.parse(await request(`/automation/first-follow-up/${action}`, {
      method: "post", data: command, retryAuthentication: false })); }
    catch (error) {
      if (active.current && rejected(error)) {
        clearSettingsReference(storage(), journalKey, original); setJournal(readJournal());
        if ((error as { response?: { status?: number } })?.response?.status === 403) { setDenied(true); form.resetFields(); client.removeQueries({ queryKey }); }
      }
      throw error;
    }
    if (result.action !== ({ save: "saved", publish: "published", disable: "disabled" } as const)[action]) throw Error("CRM automation result action mismatch");
    await confirm(original, result); return result;
  };
  const editor = useCoreForm({ form, permissions: [...permissions, { resource: "automation", action: "manage" }], disabled: blocked || !explicit("manage"),
    onSave: values => run(() => dispatch("save", SaveCrmFirstFollowUpSchema.parse({ ...values, operationId: crypto.randomUUID(), expectedRevision: query.data?.rule?.revision ?? 0 }))) });
  useEffect(() => {
    if (!valid || !query.data || editor.dirty || editor.busy || hydrated.current === (query.data.rule?.revision ?? 0)) return;
    form.resetFields(); form.setFieldsValue(query.data.rule?.draft ?? { name: text("新客户首次跟进", "New customer follow-up"), title: text("联系新客户并确认需求", "Contact the new customer and confirm their needs"), delayHours: 24 });
    hydrated.current = query.data.rule?.revision ?? 0; editor.markClean();
  }, [valid, query.data, editor.dirty, editor.busy]);
  const reload = async () => {
    if (journal.pending || journal.blocked) throw Error("CRM automation original operation unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM automation read failed");
    if (!active.current) return;
    form.resetFields(); form.setFieldsValue(result.data.rule?.draft ?? { name: text("新客户首次跟进", "New customer follow-up"), title: text("联系新客户并确认需求", "Contact the new customer and confirm their needs"), delayHours: 24 });
    editor.markClean(); hydrated.current = result.data.rule?.revision ?? 0; setPreview(undefined); setConfirmed(undefined); setFailed(false);
    return result.data;
  };
  const reconcile = () => run(async () => {
    const original = readJournal().pending; if (!original) throw Error("CRM original automation operation missing");
    const result = CrmAutomationReceiptLookupSchema.parse(await request(`/automation/operations/${encodeURIComponent(original.operationId)}`, { retryAuthentication: false }));
    if (result.status !== "recorded") throw Error(text("原结果仍待核对，请保留原编号", "Keep the original ID while the result remains unresolved"));
    await confirm(original, result.receipt); return result.receipt;
  });
  const previewDraft = () => run(async () => {
    if (blocked || editor.dirty || !query.data?.rule) throw Error(text("请先保存并读取当前草稿", "Save and reload the current draft first"));
    const revision = query.data.rule.revision, values = CrmFirstFollowUpInputSchema.parse(query.data.rule.draft);
    const result = CrmAutomationDraftPreviewSchema.parse(await request("/automation/first-follow-up/preview", { method: "post", data: values, retryAuthentication: false }));
    if (JSON.stringify(result.draft) !== JSON.stringify(values)) throw Error("CRM automation preview mismatch");
    if (active.current) setPreview({ hash: result.hash, revision }); return result;
  });
  return <CorePage actions={[{ id: "executions", kind: "navigate", label: text("执行记录", "Execution records"),
    permissions: [...permissions, { resource: "customer", action: "read" }, { resource: "task", action: "read" }],
    to: { coreId: CRM_CORE_ID, pageId: "automation-executions" } }]}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(journal.pending)} busy={busy || editor.busy} />
    {journal.blocked && <Alert type="error" title={text("原操作存储不可用，提交已暂停", "Original operation storage is unavailable")} />}
    {journal.pending && <Alert type="warning" title={text("自动化操作结果待核对", "Automation result needs reconciliation")} description={<>
      <p>{journal.pending.operationId}</p><ActionButton label={text("核对原操作", "Check original operation")} disabled={busy} onAction={reconcile} />
    </>} />}
    {failed && <Alert type="error" title={text("操作尚未确认，请核对权限、修订或原结果", "Check access, revisions or the original result")} />}
    {denied && <Alert type="error" title={text("当前权限已变化，请重新进入获权入口", "Access changed; reopen an authorized entry")} />}
    {confirmed && <><Alert type="success" title={text("原自动化操作已确认", "Original automation operation confirmed")} description={confirmed.operationId} />
      <ActionButton label={text("读取当前模板", "Read current template")} disabled={busy || editor.busy} onAction={reload} /></>}
    {enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {valid && query.data && <>
        <RecordFacts items={[
          { key: "state", label: text("发布状态", "Publication"), value: query.data.rule?.enabled ? text("已启用", "Enabled") : text("未启用", "Disabled") },
          { key: "version", label: text("运行规则版本", "Published version"), value: query.data.rule?.publishedVersion ?? text("未发布", "Unpublished") },
          { key: "worker", label: text("自动执行", "Automatic execution"), value: query.data.worker === "running" ? text("已运行", "Running") : text("未运行", "Not running") }
        ]} />
        {query.data.worker !== "running" && <Alert type="info" title={text("自动执行尚未启用，可先保存草稿", "Automatic execution is not enabled; drafts can be saved")} />}
        {query.data.eventHandoff !== "configured" && <Alert type="info" title={text("客户事件尚未接入，发布不可用", "Customer events are unavailable; publication is disabled")} />}
        <Form form={form} layout="vertical" {...editor.formProps} onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setPreview(undefined); }}>
          <FormSection title={text("新客户首次跟进", "First follow-up for new customers")}
            description={text("对发布后新建的本人客户建立一次待办。已有未完待办或活动时跳过。", "Create one task for customers you create after publication. Skip customers with pending tasks or activities.")}>
            <Form.Item name="name" label={text("规则名称", "Rule name")} rules={[{ required: true, whitespace: true, max: 100 }]}><Input maxLength={100} disabled={blocked || editor.busy || !explicit("manage")} /></Form.Item>
            <Form.Item name="title" label={text("跟进待办", "Follow-up task")} rules={[{ required: true, whitespace: true, max: 160 }]}><Input maxLength={160} disabled={blocked || editor.busy || !explicit("manage")} /></Form.Item>
            <Form.Item name="delayHours" label={text("创建后多少小时跟进", "Hours after creation")} rules={[{ required: true, type: "integer", min: 1, max: 720 }]}
              getValueFromEvent={(event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value)}>
              <Input type="number" min={1} max={720} step={1} disabled={blocked || editor.busy || !explicit("manage")} />
            </Form.Item>
            <SaveButton label={text("保存草稿", "Save draft")} form={form} onSave={editor.submit} disabled={blocked || editor.busy || !explicit("manage")} />
            <ActionButton label={text("预览发布", "Preview publication")} disabled={blocked || editor.busy || editor.dirty || !query.data.rule || !explicit("manage")} onAction={previewDraft} />
            <ConfirmAction label={text("发布规则", "Publish rule")} prompt={text("以本人为执行委托，发布当前草稿？", "Publish this draft with your current delegated authority?")}
              disabled={blocked || editor.busy || editor.dirty || !explicit("publish") || !preview || !query.data.rule || query.data.worker !== "running" || query.data.eventHandoff !== "configured" || preview.revision !== query.data.rule.revision}
              onConfirm={() => run(() => dispatch("publish", PublishCrmFirstFollowUpSchema.parse({ operationId: crypto.randomUUID(),
                expectedRevision: query.data!.rule!.revision, draftHash: preview!.hash })))} />
            <ConfirmAction label={text("停用规则", "Disable rule")} tone="danger" prompt={text("停止新的自动跟进，保留已派发的原结果？", "Stop new follow-ups and retain dispatched results?")}
              disabled={blocked || editor.busy || editor.dirty || !explicit("publish") || !query.data.rule?.enabled}
              onConfirm={() => run(() => dispatch("disable", DisableCrmFirstFollowUpSchema.parse({ operationId: crypto.randomUUID(), expectedRevision: query.data!.rule!.revision })))} />
            <ConfirmAction label={text("重新读取", "Reload")} prompt={text("放弃未保存的填写并读取当前模板？", "Discard unsaved input and reload the current template?")}
              disabled={busy || editor.busy} onConfirm={reload} />
          </FormSection>
        </Form>
      </>}
    </QueryState>}
  </CorePage>;
}
function CrmAutomationPage() {
  const host = useCorePageHost(), { tenant, user } = useAdminSession();
  if (!tenant?.tenantId || !user?.id) return <CorePage><Alert type="error" title="当前身份不可用" /></CorePage>;
  return <CrmAutomationBody key={JSON.stringify([host.lifetimeKey, tenant.tenantId, user.id])} />;
}
export function crmAutomationPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "automation", path: "/automation", title: { default: "自动跟进", translations: { "en-US": "Automatic follow-up" } },
    menu: { order: 70 }, permissions, component: CrmAutomationPage }];
}
