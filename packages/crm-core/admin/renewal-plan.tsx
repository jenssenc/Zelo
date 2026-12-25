/** 在原任务内核对模型成果并补全 CRM 字段。表单值只留在本次本人阅读中，
 * 交办版本、模型成果及审批决定分别由服务端重新核实。 */
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { CRM_CORE_ID, CrmRenewalResultSchema, CrmRenewalProgressSchema, CrmRenewalProgressReceiptSchema,
  type CrmRenewalTaskRecord, type CrmRenewalProgress } from "@rental-os/crm-core/contracts";
import { Form, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useCorePageHost, useCoreRequest, useLocale,
  useOriginalTaskReadExpiry } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, ConfirmAction, Input, ListSection, QueryState, RecordDisclosure, RecordFacts } from "@rental-os/platform-admin/ui";
import { taskTimeFromZone, useCrmTaskSchedule } from "./task-schedule-time";
import { RenewalExcerpts, renewalRoleNames } from "./renewal-review";

type Result = ReturnType<typeof CrmRenewalResultSchema.parse>;
type Action<T> = T extends CrmRenewalProgress ? Omit<T, "expectedRevision" | "taskRevision"> : never;
type Draft = { title: string; dueAt: string; remindAt?: string };
export type RenewalDraft = { contentHash: string; timeZone: string; fields: Draft };
const path = (id: string) => "/agent/renewals/" + encodeURIComponent(id);

export function useRenewalProgress(task: CrmRenewalTaskRecord | undefined, current: () => boolean,
  available: () => boolean, refresh: () => Promise<CrmRenewalTaskRecord>) {
  const { request } = useCoreRequest(), host = useCorePageHost();
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const running = useRef(false);
  const authorized = task?.role === "coordinator" && task.business.state === "unconfirmed" && !task.cancellationRequested
    && !task.control.manualSaved && Date.parse(task.expiresAt) > Date.parse(task.checkedAt)
    && host.canAccess(CRM_CORE_ID, [{ resource: "agent", action: "run" }, { resource: "customer", action: "read" },
      { resource: "customer-field-name", action: "read" }, { resource: "task", action: "read" },
      { resource: "task", action: "create" }, { resource: "task", action: "process" }]);
  const allowed = authorized && task.control.state === "active";
  // 续签只更新本次交办的会话。暂停和接管仍需成员另行恢复。
  const canRenew = authorized && (["queued", "waiting_input", "waiting_confirmation"].includes(task.status)
    || task.status === "running" && task.approval?.state === "approved" && task.approval.expiresAt > task.checkedAt);
  async function submit(action: Action<CrmRenewalProgress>) {
    if (!task || !(action.action === "reauthorize" ? canRenew : allowed) || !available() || running.current) throw Error("AI_SCOPE_CHANGED");
    const data = CrmRenewalProgressSchema.parse({ ...action, expectedRevision: task.collaborationRevision, taskRevision: task.revision });
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const receipt = CrmRenewalProgressReceiptSchema.parse(await request(path(task.taskId) + "/progress", {
        method: "post", retryAuthentication: false, data }));
      const expected = action.action === "propose" ? "awaiting_approval" : action.action === "reauthorize" ? "reauthorized" : "read_original";
      if (receipt.taskId !== task.taskId || receipt.state !== expected) throw Error("AI_RESULT_UNKNOWN");
    } catch (error) {
      if (current()) setFailed(true);
      throw error;
    } finally {
      try { if (current()) await refresh(); }
      finally { running.current = false; setBusy(false); }
    }
  }
  return { busy, failed, allowed, canRenew, submit };
}
export type Progress = ReturnType<typeof useRenewalProgress>;

function FollowupFields({ result, progress, current, draft }: { result: Result; progress: Progress;
  current(): boolean; draft: RefObject<RenewalDraft | undefined> }) {
  const { locale } = useLocale(), schedule = useCrmTaskSchedule();
  const [form] = Form.useForm<Draft>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const zone = schedule.data?.timeZone;
  const restored = draft.current?.contentHash === result.contentHash && draft.current.timeZone === zone ? draft.current.fields : undefined;
  const submit = async () => {
    const fields = await form.validateFields();
    if (!zone || !current() || schedule.isError) throw Error("AI_SCOPE_CHANGED");
    const dueAt = taskTimeFromZone(fields.dueAt, zone);
    const remindAt = fields.remindAt ? taskTimeFromZone(fields.remindAt, zone) : undefined;
    await progress.submit({ action: "propose", resultId: result.resultId, contentHash: result.contentHash,
      command: { title: fields.title, dueAt, ...(remindAt ? { remindAt } : {}) } });
  };
  const validateTime = async (_: unknown, value?: string) => {
    if (!value || !zone) return;
    try { taskTimeFromZone(value, zone); }
    catch { throw Error(text("请填写有效的本地时间", "Enter a valid local time")); }
  };
  return <ListSection title={text("安排本人跟进", "Plan my follow-up")}>
    <QueryState loading={schedule.isPending} error={schedule.error} onRetry={() => schedule.refetch()}>
      {zone && <Form form={form} layout="vertical" initialValues={restored ?? { title: text("确认客户续租意向", "Confirm renewal plans") }}
        onValuesChange={(_, fields) => { if (current()) draft.current = { contentHash: result.contentHash, timeZone: zone, fields }; }}>
        <Form.Item name="title" label={text("跟进内容", "Follow-up")} rules={[{ required: true, whitespace: true, max: 160 }]}>
          <Input maxLength={160} disabled={progress.busy} />
        </Form.Item>
        <Form.Item name="dueAt" label={text("截止时间", "Due at") + " · " + zone} rules={[{ required: true }, { validator: validateTime }]}>
          <Input type="datetime-local" step="0.001" disabled={progress.busy} />
        </Form.Item>
        <Form.Item name="remindAt" dependencies={["dueAt"]} label={text("提醒时间（选填，默认在截止时提醒）", "Reminder (defaults to deadline)")}
          rules={[{ validator: validateTime }, { validator: async (_, value?: string) => {
            const due = form.getFieldValue("dueAt");
            if (value && due && taskTimeFromZone(value, zone) > taskTimeFromZone(due, zone))
              throw Error(text("提醒时间须在截止时间以内", "Reminder must be no later than the deadline"));
          } }]}>
          <Input type="datetime-local" step="0.001" disabled={progress.busy} />
        </Form.Item>
        <ActionButton disabled={progress.busy} label={text("提交本版安排供审批", "Submit this version for approval")} onAction={submit} />
      </Form>}
    </QueryState>
  </ListSection>;
}

export function RenewalEvidence({ orders, selection, knowledge }: {
  orders: Result["sources"]; selection: Result["selection"]; knowledge: Result["knowledge"];
}) {
  const { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const at = (time: string | null) => time ? new Date(time).toLocaleString(locale) : text("待核对", "Unconfirmed");
  const field = { endAt: text("约定结束", "Scheduled end"), effectiveEndAt: text("有效结束", "Effective end"),
    carrierRentalDueAt: text("承租到期", "Rental due") }[selection.timeField];
  return <>
    <p>{orders.customerId} · {text("客户版本", "Customer version")} {orders.revision}</p>
    <p>{field} · {at(selection.from)} – {at(new Date(Date.parse(selection.until) - 1).toISOString())}</p>
    <p>{text("核对时间", "Checked")} · {at(orders.observedAt)}</p>
    {orders.orders.map(row => <RecordFacts key={row.hash} items={[
      { key: "order", label: text("订单 / 空间", "Order / workspace"), value: row.orderId + " · " + row.workspaceId },
      { key: "status", label: text("状态", "Status"), value: row.status },
      { key: "date", label: field, value: at(row[selection.timeField]) },
      { key: "revision", label: text("订单修订", "Order updated"), value: at(row.revision) },
      { key: "mapping", label: text("关联版本", "Mapping version"), value: row.mappingRevision },
    ]} />)}
    <RenewalExcerpts items={knowledge} />
  </>;
}

export function RenewalModel({ observation }: { observation: Result["actualModel"] }) {
  const en = useLocale().locale === "en-US";
  if (observation?.state !== "observed" || observation.evidence !== "live" || observation.resultStatus !== "completed")
    return <p>{en ? "Actual model unverified" : "实际模型尚未核实"}</p>;
  const source = observation.serviceMode === "tenant_managed"
    ? observation.model + (en ? " · Billed by provider" : " · 供应商直接计费")
    : (en ? "Platform AI" : "平台 AI 计费");
  return <p>{en ? "Actual model" : "实际调用"} · {source} · {en ? "Configuration" : "配置"} v{observation.configRevision}</p>;
}

export function RenewalAnalyses({ analyses }: Pick<Result, "analyses">) {
  const { locale } = useLocale(), en = locale === "en-US";
  return <>{analyses.map(item => <RecordDisclosure key={item.resultId}
    title={renewalRoleNames[item.role][en ? 1 : 0] + " v" + item.roleVersion
      + (item.generation === 2 ? (en ? " · Supplement" : " · 补充分析") : "")}
    description={(en ? "Plan v" : "计划 v") + item.planRevision + " · " + new Date(item.generatedAt).toLocaleString(locale)}>
    <RenewalModel observation={item.actualModel} />
    <div className="crm-renewal-recommendation">{item.text}</div>
  </RecordDisclosure>)}</>;
}

export function RenewalPlan({ task, progress, current, showResult, draft }: { task: CrmRenewalTaskRecord; progress: Progress;
  current(): boolean; showResult: boolean; draft: RefObject<RenewalDraft | undefined> }) {
  const { request } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [visible, setVisible] = useState<{ data: Result; until: number }>();
  const [failed, setFailed] = useState(false);
  const active = useRef(false);
  useOriginalTaskReadExpiry(visible?.until ?? Infinity, () => setVisible(undefined));
  const readable = () => active.current && current();
  const read = async (signal?: AbortSignal) => {
    if (!readable()) throw Error("AI_SCOPE_CHANGED");
    const started = performance.now();
    setFailed(false);
    try {
      const data = CrmRenewalResultSchema.parse(await request(path(task.taskId) + "/result", { signal }));
      const until = started + Math.min(ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, Date.parse(data.visibleUntil) - Date.parse(data.checkedAt));
      if (signal?.aborted || !readable() || until <= performance.now() || data.taskId !== task.taskId) throw Error("AI_SCOPE_CHANGED");
      setVisible({ data, until });
    } catch (error) { if (!signal?.aborted && readable()) setFailed(true); throw error; }
  };
  useLayoutEffect(() => {
    active.current = true;
    const controller = new AbortController();
    if (showResult) void read(controller.signal).catch(() => { /* 原读口失败时保留重读入口。 */ });
    return () => { active.current = false; controller.abort(); };
  }, [showResult, task.taskId, task.revision]);
  if (task.status === "queued" && progress.allowed && !task.approval) {
    const blocked = !task.modelUsage || !task.resourceUsage || task.resourceUsage.some(row => row.pending > 0)
      || task.participants.some(item => item.needsReconciliation || item.role !== "coordinator" && item.status
      && !["queued", "succeeded"].includes(item.status));
    if (blocked) return <Alert type="warning" title={text("专业任务尚未核清，请查看分工进度。", "Check the outstanding specialist tasks.")} />;
    return <ConfirmAction label={text("生成跟进方案", "Generate follow-up plan")} disabled={progress.busy}
      prompt={text("按本次交办的分工和预算调用模型生成方案？待办需另行批准。", "Use the assigned roles and budget to generate a plan? The follow-up requires approval.")}
      onConfirm={() => progress.submit({ action: "analyze" })} />;
  }
  if (!(task.hasAnalysis ?? (task.approval || ["waiting_input", "succeeded", "partially_succeeded"].includes(task.status)))) return null;
  if (!visible || visible.until <= performance.now() || !current()) return <div className="crm-uxd-stack">
    {failed && <Alert type="warning" title={text("请核对原成果及客户、订单的读取权限。", "Check access to the original analysis, customer and orders.")} />}
    <ActionButton label={task.status === "waiting_input" && progress.allowed ? text("查看方案并安排跟进", "Review plan and schedule follow-up")
      : text("查看原方案", "Open original analysis")} onAction={() => read()} />
  </div>;
  const { data: result, until } = visible;
  return <div className="crm-uxd-detail-grid">
    <ListSection title={text("销售助手建议", "Sales assistant recommendation")}>
      <RecordFacts items={[
        { key: "customer", label: text("客户", "Customer"), value: result.customerName },
        { key: "goal", label: text("原目标", "Goal"), value: result.goal },
        { key: "time", label: text("生成时间", "Generated"), value: new Date(result.generatedAt).toLocaleString(locale) },
        { key: "orders", label: text("所选订单", "Selected orders"), value: result.sources.orders.map(order => order.orderId).join("、") },
      ]} />
      {result.sources.mappingCoverage === "partial" && <Alert type="warning" title={text("仅覆盖部分关联订单", "Partial linked order coverage")} />}
      {!result.knowledge.length && <p>{text("本次未选知识片段，续租政策需人工确认。", "No knowledge excerpts selected. Confirm renewal terms manually.")}</p>}
      <RenewalModel observation={result.actualModel} />
      <div className="crm-renewal-recommendation">{result.recommendation}</div>
      <RecordDisclosure title={text("查看客户与订单依据", "Customer and order evidence")}>
        <RenewalEvidence orders={result.sources} selection={result.selection} knowledge={result.knowledge} />
      </RecordDisclosure>
      <RenewalAnalyses analyses={result.analyses} />
    </ListSection>
    {task.status === "waiting_input" && progress.allowed && !task.approval && <FollowupFields result={result}
      progress={progress} draft={draft} current={() => readable() && until > performance.now()} />}
  </div>;
}
