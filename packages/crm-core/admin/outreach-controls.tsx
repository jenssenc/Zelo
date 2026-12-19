/** 触达控制和固定内容派发消费底座表单/动作；浏览器只保存原操作号，不缓存正文或自行重发。 */
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCoreForm, useCorePageHost, useCoreRequest, useLocale, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ConfirmAction, Form, FormSection, Input, QueryState, RecordDetailStack, RecordFacts, SaveButton, Switch } from "@rental-os/platform-admin/ui";
import { useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { CRM_CORE_ID, CrmIdSchema, CrmOutreachControlsViewSchema, SaveCrmOutreachControlsSchema, CrmOutreachControlsReceiptSchema,
  CrmOutreachControlsReceiptLookupSchema, CrmOutreachDispatchOptionsSchema, CrmOutreachDeliveryLookupSchema,
  DispatchCrmOutreachSchema, CrmOutreachDeliveryReceiptSchema, CrmOutreachDeliveryReceiptLookupSchema,
  type CrmOutreachControls, type CrmOutreachDetailSchema } from "@rental-os/crm-core/contracts";
import type { z } from "zod";

type Scope = { customerId: string; contactId?: string };
type Reference = { operationId: string };
const reference = (input: unknown): Reference | null => {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 || !("operationId" in input)) return null;
  const parsed = CrmIdSchema.safeParse(input.operationId); return parsed.success ? { operationId: parsed.data } : null;
};
const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const beforeCommit = (error: unknown) => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
};
function useOutreachCommand(kind: "controls" | "delivery", scope?: Scope, intentId?: string) {
  const host = useCorePageHost(), session = useAdminSession(), { request, queryKey } = useCoreRequest(), client = useQueryClient();
  const key = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "outreach-" + kind, scope, intentId]);
  const readJournal = () => readSettingsReference(storage(), key, reference), [journal, setJournal] = useState(readJournal);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), [denied, setDenied] = useState(false), [confirmed, setConfirmed] = useState(false);
  const alive = useRef(false), relation = scope?.contactId ? { contactId: scope.contactId } : {};
  const can = (action: string) => session.user?.permissions?.includes(`crm:outreach:${action}`) === true
    && host.canAccess(CRM_CORE_ID, [{ resource: "outreach", action }]);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const changed = (event: StorageEvent) => { if (event.key === null || event.key === key) setJournal(readJournal()); };
    window.addEventListener("storage", changed); return () => window.removeEventListener("storage", changed); }, [key]);
  const run = async <T,>(work: () => Promise<T>) => {
    if (!navigator.locks) throw Error("CRM safe outreach operation unavailable"); setBusy(true); setFailed(false);
    try { return await navigator.locks.request(key, { ifAvailable: true }, async lock => {
      if (!lock || !alive.current) throw Error("CRM outreach command unavailable"); return work();
    }); } catch (error) { if (alive.current) setFailed(true); throw error; }
    finally { if (alive.current) setBusy(false); }
  };
  const accept = async (original: Reference, input: unknown) => {
    const receipt = kind === "controls" ? CrmOutreachControlsReceiptSchema.parse(input) : CrmOutreachDeliveryReceiptSchema.parse(input);
    if (receipt.operationId !== original.operationId || kind === "delivery" && (!("customerId" in receipt) || receipt.customerId !== scope?.customerId
      || receipt.contactId !== scope?.contactId || receipt.intentId !== intentId)) throw Error("CRM original outreach receipt mismatch");
    if (!alive.current) return;
    clearSettingsReference(storage(), key, original); setJournal(readJournal()); setConfirmed(true);
    await client.invalidateQueries({ queryKey, refetchType: "none" });
  };
  const dispatch = (make: () => { operationId: string }) => run(async () => {
    const existing = readJournal();
    if (existing.pending || existing.blocked || denied || !can(kind === "controls" ? "configure" : "send")) throw Error("CRM current action or original reconciliation required");
    const command = make(), original = { operationId: command.operationId };
    retainSettingsReference(storage(), key, original); const retained = readJournal(); setJournal(retained);
    if (retained.blocked || retained.pending?.operationId !== original.operationId) throw Error("CRM original operation storage unavailable");
    let response: unknown;
    try { response = await request(kind === "controls" ? "/outreach-controls" : `/customers/${encodeURIComponent(scope!.customerId)}/outreach/${encodeURIComponent(intentId!)}/dispatch`,
      { method: "post", data: command, retryAuthentication: false }); }
    catch (error) {
      if (alive.current && beforeCommit(error)) {
        clearSettingsReference(storage(), key, original); setJournal(readJournal());
        if ((error as { response?: { status?: number } })?.response?.status === 403) { setDenied(true); client.removeQueries({ queryKey }); }
      }
      throw error;
    }
    await accept(original, response); return response;
  });
  const reconcile = () => run(async () => {
    const original = readJournal().pending; if (!original || !can("read")) throw Error("CRM original reference or current read access missing");
    const response = await request(kind === "controls" ? `/outreach-control-operations/${encodeURIComponent(original.operationId)}`
      : `/customers/${encodeURIComponent(scope!.customerId)}/outreach-delivery-operations/${encodeURIComponent(original.operationId)}/read`,
    { method: kind === "controls" ? "get" : "post", ...(kind === "delivery" ? { data: relation } : {}), retryAuthentication: false });
    const value = kind === "controls" ? CrmOutreachControlsReceiptLookupSchema.parse(response) : CrmOutreachDeliveryReceiptLookupSchema.parse(response);
    if (value.status !== "recorded") throw Error("CRM original outreach result remains unresolved");
    await accept(original, value.receipt); return value.receipt;
  });
  const reset = () => { setConfirmed(false); setFailed(false); };
  return { kind, request, queryKey, relation, journal, busy, failed, denied, confirmed, can, dispatch, reconcile, reset,
    enabled: can("read") && !journal.pending && !journal.blocked && !denied && !confirmed };
}
function Feedback({ operation }: { operation: ReturnType<typeof useOutreachCommand> }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  return <>
    {!operation.can("read") && <Alert type="error" title={text("当前账号未获得显式触达读取权", "Explicit outreach read access is required")} />}
    {operation.journal.blocked && <Alert type="error" title={text("原操作存储不可用，提交已暂停", "Original operation storage is unavailable")} />}
    {operation.journal.pending && <Alert type="warning" title={text("原触达操作待核对，不能换键重做", "Reconcile the original operation before proceeding")}
      description={<ActionButton label={text("核对原操作", "Check original operation")} onAction={operation.reconcile} disabled={operation.busy} />} />}
    {operation.failed && <Alert type="error" title={text("请核对当前资料或原操作结果", "Check current facts or the original result")} />}
    {operation.denied && <Alert type="error" title={text("当前权限已变化，请重新进入获权入口", "Access changed; reopen an authorized entry")} />}
    {operation.confirmed && <Alert type="success" title={text("原操作已记录", "Original operation recorded")}
      description={operation.kind === "delivery" ? text("发送请求已记录不表示邮件送达；请读取原运输结果。", "A dispatch request does not prove delivery; read the original transport result.") : undefined} />}
  </>;
}
const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const minute = (text: string) => { if (!/^\d{2}:\d{2}$/.test(text)) throw Error("CRM quiet time invalid"); const [h, m] = text.split(":").map(Number);
  if (h > 23 || m > 59) throw Error("CRM quiet time invalid"); return h * 60 + m; };
type Draft = { paused: boolean; tenant24HourLimit: number; destination24HourLimit: number; minimumIntervalHours: number;
  quietEnabled: boolean; quietStart: string; quietEnd: string; reason: string };
const draft = (value: CrmOutreachControls): Draft => ({ ...value.settings, quietEnabled: Boolean(value.settings.quietHours),
  quietStart: time(value.settings.quietHours?.startMinute ?? 1320), quietEnd: time(value.settings.quietHours?.endMinute ?? 480), reason: "" });
function ControlsBody() {
  const operation = useOutreachCommand("controls"), { locale } = useLocale(), [form] = Form.useForm<Draft>(), [editing, setEditing] = useState(false);
  const quietEnabled = Form.useWatch("quietEnabled", form) === true;
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const query = useQuery({ queryKey: [...operation.queryKey, "outreach-controls"], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmOutreachControlsViewSchema.parse(await operation.request("/outreach-controls", { signal, retryAuthentication: false })) });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error;
  const editor = useCoreForm({ form, permissions: [{ resource: "outreach", action: "configure" }], disabled: !ready || operation.busy,
    onSave: values => operation.dispatch(() => {
      if (!ready || !query.data) throw Error("CRM current outreach controls required");
      return SaveCrmOutreachControlsSchema.parse({ operationId: crypto.randomUUID(), expectedRevision: query.data.revision,
        settings: { paused: values.paused, tenant24HourLimit: values.tenant24HourLimit, destination24HourLimit: values.destination24HourLimit,
          minimumIntervalHours: values.minimumIntervalHours, quietHours: values.quietEnabled ? { startMinute: minute(values.quietStart), endMinute: minute(values.quietEnd) } : null }, reason: values.reason });
    }) });
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked) throw Error("CRM original outreach control unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM controls read failed");
    operation.reset(); setEditing(false); form.resetFields(); editor.markClean(); return result.data;
  };
  const number = (event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value);
  return <Form form={form} layout="vertical" {...editor.formProps}><CorePage>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={operation.busy || editor.busy} />
    <Feedback operation={operation} />
    <Alert type="info" title={text("限制跨规则和负责人生效；SMTP受理不表示送达", "Limits apply across rules and owners; SMTP acceptance does not prove delivery")}
      description={text("未知或已跨派发围栏的占用不会因超时释放。安静时段按CRM当前时区判断。", "Unknown dispatches retain their allocation. Quiet hours use the current CRM time zone.")} />
    {operation.confirmed && <ActionButton label={text("读取当前配置", "Read current controls")} onAction={reload} disabled={operation.busy} />}
    {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {ready && query.data && <>
        {editing ? <FormSection title={text("触达控制", "Outreach controls")}>
          <Form.Item name="paused" label={text("总停发", "Pause all dispatches")} valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="tenant24HourLimit" label={text("租户滚动24小时上限", "Tenant rolling 24-hour limit")} rules={[{ required: true }, { type: "number", min: 1, max: 10000 }]}
            getValueFromEvent={number}><Input type="number" min={1} max={10000} /></Form.Item>
          <Form.Item name="destination24HourLimit" label={text("同地址同目的24小时上限", "Same address and purpose 24-hour limit")} rules={[{ required: true }, { type: "number", min: 1, max: 10 }]}
            getValueFromEvent={number}><Input type="number" min={1} max={10} /></Form.Item>
          <Form.Item name="minimumIntervalHours" label={text("同地址同目的最小间隔（小时）", "Minimum interval in hours")} rules={[{ required: true }, { type: "number", min: 1, max: 720 }]}
            getValueFromEvent={number}><Input type="number" min={1} max={720} /></Form.Item>
          <Form.Item name="quietEnabled" label={text("使用安静时段", "Use quiet hours")} valuePropName="checked"><Switch /></Form.Item>
          <Form.Item name="quietStart" label={text("安静时段开始", "Quiet hours start")} rules={[{ required: quietEnabled }]}><Input type="time" disabled={!quietEnabled} /></Form.Item>
          <Form.Item name="quietEnd" label={text("安静时段结束", "Quiet hours end")} rules={[{ required: quietEnabled }]}><Input type="time" disabled={!quietEnabled} /></Form.Item>
          <Form.Item name="reason" label={text("修改原因", "Reason")} rules={[{ required: true }, { max: 240 }]}><Input.TextArea maxLength={240} /></Form.Item>
          <RecordDetailStack><SaveButton form={form} onSave={editor.submit} label={text("保存控制", "Save controls")} disabled={operation.busy} />
            <Button disabled={operation.busy} onClick={() => { setEditing(false); form.resetFields(); editor.markClean(); }}>{text("取消编辑", "Cancel editing")}</Button></RecordDetailStack>
        </FormSection> : <>
          <RecordFacts items={[
            { key: "pause", label: text("总停发", "Paused"), value: query.data.settings.paused ? text("已停发", "Paused") : text("允许按原批准办理", "Dispatch remains subject to original approval") },
            { key: "tenant", label: text("租户24小时上限", "Tenant 24-hour limit"), value: query.data.settings.tenant24HourLimit },
            { key: "destination", label: text("同地址同目的24小时上限", "Address and purpose 24-hour limit"), value: query.data.settings.destination24HourLimit },
            { key: "interval", label: text("最小间隔（小时）", "Minimum interval in hours"), value: query.data.settings.minimumIntervalHours },
            { key: "timeZone", label: text("CRM当前时区", "Current CRM time zone"), value: query.data.timeZone },
            { key: "quiet", label: text("安静时段", "Quiet hours"), value: query.data.settings.quietHours ? `${time(query.data.settings.quietHours.startMinute)}–${time(query.data.settings.quietHours.endMinute)}` : text("未设置", "Not configured") }
          ]} />
          <RecordDetailStack>{operation.can("configure") && <Button onClick={() => { form.setFieldsValue(draft(query.data!)); editor.markClean(); setEditing(true); }}>{text("编辑控制", "Edit controls")}</Button>}
            <ActionButton label={text("重新读取", "Reload")} onAction={reload} disabled={operation.busy} /></RecordDetailStack>
        </>}
      </>}
    </QueryState>}
  </CorePage></Form>;
}
export function OutreachDispatchControls({ scope, detail }: { scope: Scope; detail: z.infer<typeof CrmOutreachDetailSchema> }) {
  const operation = useOutreachCommand("delivery", scope, detail.intent.id), { locale } = useLocale(), [form] = Form.useForm<{ reason: string }>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const base = `/customers/${encodeURIComponent(scope.customerId)}/outreach/${encodeURIComponent(detail.intent.id)}`;
  const query = useQuery({ queryKey: [...operation.queryKey, "outreach-delivery", scope, detail.intent.id], enabled: operation.enabled,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const [options, result] = await Promise.all([
        operation.request(`/customers/${encodeURIComponent(scope.customerId)}/outreach-dispatch/options`, { method: "post", data: operation.relation, signal, retryAuthentication: false }),
        operation.request(`${base}/delivery/read`, { method: "post", data: operation.relation, signal, retryAuthentication: false })
      ]);
      return { options: CrmOutreachDispatchOptionsSchema.parse(options), delivery: CrmOutreachDeliveryLookupSchema.parse(result).delivery };
    } });
  const ready = operation.enabled && query.isSuccess && !query.isFetching && !query.error;
  const enabled = ready && query.data?.options.dispatchAvailable && !query.data.options.controls.settings.paused && !query.data.delivery
    && detail.intent.state === "approved" && detail.eligibility === "eligible" && operation.can("send");
  const reload = async () => {
    if (operation.journal.pending || operation.journal.blocked) throw Error("CRM original dispatch unresolved");
    const result = await query.refetch(); if (result.error || !result.data) throw result.error ?? Error("CRM original delivery read failed");
    operation.reset(); form.resetFields(); return result.data;
  };
  const labels = { dispatch_fenced: ["已跨派发围栏，待核对", "Dispatch fenced; needs reconciliation"], accepted: ["SMTP已受理，未证明送达", "SMTP accepted; delivery unproven"],
    not_accepted: ["SMTP确认未受理", "SMTP did not accept"], unknown: ["原结果未知，只能人工核对", "Unknown result; manual review required"] } as const;
  return <Form form={form} component={false} disabled={operation.busy}><FormSection title={text("原派发与运输结果", "Original dispatch and transport result")}>
    <UnsavedChangesGuard dirty={Boolean(operation.journal.pending)} busy={operation.busy} /><Feedback operation={operation} />
    {operation.confirmed && <ActionButton label={text("读取原运输结果", "Read original transport result")} onAction={reload} disabled={operation.busy} />}
    {operation.enabled && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={reload}>
      {ready && query.data && <>
        {query.data.delivery ? <RecordFacts items={[
          { key: "state", label: text("运输结果", "Transport result"), value: text(labels[query.data.delivery.state][0], labels[query.data.delivery.state][1]) },
          { key: "message", label: text("原邮件编号", "Original Message-ID"), value: query.data.delivery.messageId },
          { key: "at", label: text("派发围栏时间", "Dispatch fence time"), value: new Date(query.data.delivery.fencedAt).toLocaleString(locale, { hour12: false }) }
        ]} /> : <>
          {!query.data.options.dispatchAvailable && <Alert type="info" title={text("当前真实SMTP通道不可用", "The SMTP channel is unavailable")} />}
          {query.data.options.controls.settings.paused && <Alert type="warning" title={text("CRM当前已总停发", "CRM dispatches are paused")} />}
          <p>{text("发送前会核对原批准、当前联系资格、频控和安静时段。SMTP不提供原生幂等或原结果查询，unknown不能重发。", "Dispatch rechecks approval, contact eligibility, limits and quiet hours. SMTP has no native idempotency or original-result query; unknown results cannot be resent.")}</p>
          {operation.can("send") && <>
            <Form.Item name="reason" label={text("发送原因", "Dispatch reason")} rules={[{ required: true }, { max: 240 }]}><Input.TextArea maxLength={240} disabled={!enabled} /></Form.Item>
            <ConfirmAction label={text("发送固定内容", "Send fixed content")} disabled={!enabled || operation.busy}
              prompt={text("按原批准内容发送一次？提交后不能用取消证明邮件撤回。", "Dispatch the original approved content once? Cancellation cannot retract an accepted email.")}
              onConfirm={async () => { const values = await form.validateFields(); return operation.dispatch(() => {
                if (!enabled || !query.data) throw Error("CRM current original dispatch required");
                return DispatchCrmOutreachSchema.parse({ ...operation.relation, operationId: crypto.randomUUID(), expectedRevision: detail.intent.revision,
                  contentHash: detail.intent.contentHash, expectedControlsRevision: query.data.options.controls.revision, reason: values.reason });
              }); }} />
          </>}
        </>}
        <ActionButton label={text("重新读取原结果", "Reload original result")} onAction={reload} disabled={operation.busy} />
      </>}
    </QueryState>}
  </FormSection></Form>;
}
function CrmOutreachControlsPage() {
  const host = useCorePageHost(), { tenant, user } = useAdminSession();
  if (!tenant?.tenantId || !user?.id) return <CorePage><Alert type="error" title="当前身份不可用" /></CorePage>;
  return <ControlsBody key={JSON.stringify([host.lifetimeKey, tenant.tenantId, user.id])} />;
}
export function crmOutreachControlsPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "outreach-controls", path: "/outreach-controls", title: { default: "触达控制", translations: { "en-US": "Outreach controls" } },
    menu: { order: 72 }, permissions: [{ resource: "outreach", action: "read" }], component: CrmOutreachControlsPage }];
}
