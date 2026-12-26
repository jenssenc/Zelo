/** 在原任务内核对模型成果并补全 CRM 字段。未保存输入只留在本人当前页面，
 * 原草稿、提审和执行分别以相应的服务端收据为准。 */
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { CRM_CORE_ID, crmRenewalAwaitingSummary, crmRenewalProgressBlocker, CrmRenewalDraftHistorySchema, CrmRenewalResultSchema,
  CrmRenewalProgressSchema, CrmRenewalProgressReceiptSchema,
  type CrmRenewalTaskRecord, type CrmRenewalProgress, type CrmRenewalFollowupDraft } from "@rental-os/crm-core/contracts";
import { Form, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useCorePageHost, useCoreRequest, useLocale, useCoreForm, UnsavedChangesGuard,
  useOriginalTaskReadExpiry } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ConfirmAction, Input, ListSection, QueryState, RecordDisclosure, RecordFacts, SaveButton } from "@rental-os/platform-admin/ui";
import { taskTimeFromZone, taskWallTime, useCrmTaskSchedule } from "./task-schedule-time";
import { RenewalExcerpts, renewalRoleNames } from "./renewal-review";

type Result = ReturnType<typeof CrmRenewalResultSchema.parse>;
type Action<T> = T extends CrmRenewalProgress ? Omit<T, "expectedRevision" | "taskRevision"> : never;
type Draft = CrmRenewalFollowupDraft["fields"];
export type RenewalDraft = { resultId: string; contentHash: string; timeZone: string; fields: Draft; base?: string };
const path = (id: string) => "/agent/renewals/" + encodeURIComponent(id);

export function useRenewalProgress(task: CrmRenewalTaskRecord | undefined, current: () => boolean,
  available: () => boolean, refresh: () => Promise<CrmRenewalTaskRecord>) {
  const { request } = useCoreRequest(), host = useCorePageHost();
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const running = useRef(false);
  const authorized = task?.role === "coordinator" && task.business.state === "unconfirmed" && !task.cancellationRequested
    && ["queued", "running", "waiting_input", "waiting_confirmation"].includes(task.status)
    && !task.control.manualSaved && Date.parse(task.expiresAt) > Date.parse(task.checkedAt)
    && host.canAccess(CRM_CORE_ID, [{ resource: "agent", action: "run" }, { resource: "customer", action: "read" },
      { resource: "customer-field-name", action: "read" }, { resource: "task", action: "read" },
      { resource: "task", action: "create" }, { resource: "task", action: "process" }]);
  const blocker = task && crmRenewalProgressBlocker(task);
  const sessionCurrent = !task?.grantState || task.grantState === "current";
  const canDraft = authorized && sessionCurrent && task.control.state === "active" && task.status === "waiting_input" && !task.approval;
  const allowed = authorized && task.control.state === "active" && !blocker;
  const canReconcile = task?.role === "coordinator" && !task.control.manualSaved
    && host.canAccess(CRM_CORE_ID, [{ resource: "agent", action: "run" }]);
  // 续签只更新本次交办的会话。暂停和接管仍需成员另行恢复。
  const canRenew = authorized && (!blocker || blocker === "reauthorize") && (["queued", "waiting_input", "waiting_confirmation"].includes(task.status)
    || task.status === "running" && task.approval?.state === "approved" && task.approval.expiresAt > task.checkedAt);
  async function submit(action: Action<CrmRenewalProgress>) {
    const settlement = action.action === "reconcile" && !action.approval;
    const permitted = action.action === "reconcile" ? canReconcile : action.action === "reauthorize" ? canRenew
      : action.action === "save_draft" ? canDraft : allowed;
    if (!task || !permitted || !available() || running.current) throw Error("AI_SCOPE_CHANGED");
    const data = CrmRenewalProgressSchema.parse({ ...action, expectedRevision: task.collaborationRevision, taskRevision: task.revision });
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const receipt = CrmRenewalProgressReceiptSchema.parse(await request(path(task.taskId) + (settlement ? "/settlement" : "/progress"), {
        method: "post", retryAuthentication: false, data }));
      if (receipt.taskId !== task.taskId || !current()) throw Error("AI_RESULT_UNKNOWN");
      if (action.action === "save_draft") {
        if (receipt.state !== "draft_saved" || receipt.resultId !== action.resultId || receipt.contentHash !== action.contentHash
          || receipt.draft.revision !== (action.base?.revision ?? 0) + 1 || !sameFields(receipt.draft.fields, action.fields)) throw Error("AI_RESULT_UNKNOWN");
        return receipt.draft;
      }
      const expected = action.action === "propose" ? "awaiting_approval" : action.action === "reauthorize" ? "reauthorized" : "read_original";
      if (receipt.state !== expected) throw Error("AI_RESULT_UNKNOWN");
    } catch (error) {
      if (current() && action.action !== "save_draft") setFailed(true);
      throw error;
    } finally {
      try { if (current() && action.action !== "save_draft") await refresh(); }
      finally { running.current = false; setBusy(false); }
    }
  }
  return { busy, failed, allowed, blocker, canDraft, canRenew, canReconcile, submit };
}
export type Progress = ReturnType<typeof useRenewalProgress>;

const sameFields = (a: Draft, b: Draft) => a.title === b.title && a.dueAt === b.dueAt && a.remindAt === b.remindAt;
const version = ({ revision, fingerprint }: CrmRenewalFollowupDraft) => ({ revision, fingerprint });
function localFields(fields: Draft, zone: string): Draft {
  return { title: fields.title, dueAt: fields.dueAt ? taskWallTime(fields.dueAt, zone) : "",
    remindAt: fields.remindAt ? taskWallTime(fields.remindAt, zone) : "" };
}

/** 同一当地时刻可能对应两个原时间。审批、草稿与历史均标明偏移量，保留原有毫秒。 */
export function renewalScheduleTime(iso: string, locale: string, timeZone?: string) {
  const value = new Date(iso);
  return value.toLocaleString(locale, { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "shortOffset",
    ...(value.getUTCMilliseconds() && { fractionalSecondDigits: 3 as const }) });
}

function DraftSummary({ saved, zone }: { saved: CrmRenewalFollowupDraft; zone?: string }) {
  const { locale } = useLocale(), en = locale === "en-US";
  const { title, dueAt, remindAt } = saved.fields;
  return <RecordFacts items={[
    { key: "version", label: en ? "Saved draft" : "已保存草稿", value: "v" + saved.revision + " · " + new Date(saved.savedAt).toLocaleString(locale) },
    { key: "title", label: en ? "Follow-up" : "跟进内容", value: title },
    { key: "due", label: en ? "Due" : "截止时间", value: dueAt ? renewalScheduleTime(dueAt, locale, zone) : en ? "To be set" : "待补充" },
    { key: "remind", label: en ? "Reminder" : "提醒时间", value: remindAt ? renewalScheduleTime(remindAt, locale, zone) : en ? "At deadline" : "截止时提醒" },
  ]} />;
}

/** 历史只读。翻页不替换编辑表单的基版，也不能把旧稿带进提审。 */
export function DraftHistory({ taskId, revision, resultId, current, zone }: {
  taskId: string; revision: number; resultId?: string; current(): boolean; zone?: string;
}) {
  const { request, queryKey } = useCoreRequest(), en = useLocale().locale === "en-US";
  const [selected, select] = useState(revision);
  const read = useQuery({ queryKey: [...queryKey, "renewal-drafts", taskId, resultId, selected],
    retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!current()) throw Error("AI_SCOPE_CHANGED");
      const started = performance.now();
      const data = CrmRenewalDraftHistorySchema.parse(await request(path(taskId) + "/drafts/" + selected + "/history", { signal }));
      const until = started + Math.min(ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, Date.parse(data.visibleUntil) - Date.parse(data.checkedAt));
      if (signal.aborted || !current() || performance.now() >= until || data.taskId !== taskId || resultId && resultId !== data.resultId
        || data.latestRevision < selected || data.drafts.length !== Math.min(2, selected)
        || data.drafts.some((version, index) => version.revision !== selected - index)) throw Error("AI_REVISION_CONFLICT");
      return { data, until };
    } });
  const until = read.data?.until ?? Infinity;
  useOriginalTaskReadExpiry(until, () => { if (current() && !read.isFetching && !read.error) void read.refetch(); });
  const page = current() && !read.isFetching && !read.error && performance.now() < until ? read.data?.data : undefined;
  return <ListSection title={en ? "Saved follow-up drafts" : "已保存的跟进草稿"}>
    <QueryState loading={read.isFetching} error={read.error} onRetry={read.refetch}>
      {page && <>
        <div className="crm-uxd-pager">
          <span>{en ? "Latest" : "最新版本"} · v{page.latestRevision}</span>
          <div className="crm-uxd-row-actions">
            <Button disabled={selected <= 2} onClick={() => select(selected - 1)}>{en ? "Earlier" : "更早版本"}</Button>
            <Button disabled={selected === page.latestRevision} onClick={() => select(selected + 1)}>{en ? "Newer" : "更新版本"}</Button>
            {selected < page.latestRevision - 1 && <Button onClick={() => select(page.latestRevision)}>{en ? "Latest" : "查看最新"}</Button>}
          </div>
        </div>
        {page.drafts.map(saved => <DraftSummary key={saved.fingerprint} saved={saved} zone={zone} />)}
      </>}
    </QueryState>
  </ListSection>;
}

function SavedVersions({ result, versions, current, zone }: { result: Result; versions: CrmRenewalFollowupDraft[]; current(): boolean; zone?: string }) {
  const en = useLocale().locale === "en-US", [earlier, showEarlier] = useState(false);
  const [latest, previous] = versions;
  if (!latest) return null;
  return <RecordDisclosure title={(en ? "View saved versions" : "查看已保存版本") + " · v" + latest.revision}>
    <DraftSummary saved={latest} zone={zone} />{previous && <DraftSummary saved={previous} zone={zone} />}
    {previous && previous.revision > 1 && (earlier
      ? <DraftHistory key={latest.fingerprint} taskId={result.taskId} revision={previous.revision} resultId={result.resultId} current={current} zone={zone} />
      : <Button onClick={() => showEarlier(true)}>{en ? "View earlier versions" : "查看更早版本"}</Button>)}
  </RecordDisclosure>;
}

function FollowupFields({ result, progress, current, draft, zone, reload }: { result: Result; progress: Progress; zone: string;
  current(): boolean; draft: RefObject<RenewalDraft | undefined>; reload(): Promise<void> }) {
  const { locale } = useLocale();
  const [form] = Form.useForm<Draft>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const { contentHash, resultId } = result;
  const restored = draft.current?.resultId === resultId && draft.current.contentHash === contentHash && draft.current.timeZone === zone
    ? draft.current : undefined;
  const [versions, setVersions] = useState(result.drafts ?? []);
  const [latest] = versions;
  const matchesSaved = !!restored && !!latest && sameFields(restored.fields, localFields(latest.fields, zone));
  const [changed, setChanged] = useState(!!restored && !matchesSaved);
  const [failed, setFailed] = useState(false);
  const [conflict, setConflict] = useState(!!restored && !matchesSaved && restored.base !== latest?.fingerprint);
  const blocked = failed || conflict || progress.busy;
  const initial = restored?.fields ?? (latest ? localFields(latest.fields, zone) : { title: text("确认客户续租意向", "Confirm renewal plans") });
  const fieldsFor = (fields: Draft): Draft => ({ title: fields.title.trim(),
    ...(fields.dueAt && { dueAt: taskTimeFromZone(fields.dueAt, zone, latest?.fields.dueAt) }),
    ...(fields.remindAt && { remindAt: taskTimeFromZone(fields.remindAt, zone, latest?.fields.remindAt) }) });
  const editor = useCoreForm({ form, disabled: blocked || !!latest && !changed, permissions: [{ resource: "agent", action: "run" }],
    async onSave(fields) {
      if (!current()) throw Error("AI_SCOPE_CHANGED");
      try {
        const saved = await progress.submit({ action: "save_draft", resultId, contentHash,
          base: latest ? version(latest) : null, fields: fieldsFor(fields) });
        if (!current() || !saved) throw Error("AI_RESULT_UNKNOWN");
        setVersions(latest ? [saved, latest] : [saved]);
        const local = form.getFieldsValue();
        const edited = !sameFields(local, fields);
        draft.current = edited ? { resultId, contentHash, timeZone: zone, fields: local, base: saved.fingerprint } : undefined;
        setChanged(edited);
      } catch (error) {
        if (current()) setFailed(true);
        throw error;
      }
    } });
  const useLatest = async () => {
    if (!current() || !latest) throw Error("AI_SCOPE_CHANGED");
    form.setFieldsValue(localFields(latest.fields, zone));
    draft.current = undefined;
    editor.markClean(); setChanged(false); setConflict(false);
  };
  const submit = async () => {
    const fields = fieldsFor(await form.validateFields());
    if (!current() || blocked || !latest || !fields.dueAt || !sameFields(latest.fields, fields)) throw Error("AI_SCOPE_CHANGED");
    await progress.submit({ action: "propose", resultId, contentHash, draft: version(latest), command: { ...fields, dueAt: fields.dueAt } });
  };
  const validateTime = async (_: unknown, value?: string) => {
    if (!value || !zone) return;
    try { taskTimeFromZone(value, zone); }
    catch { throw Error(text("请填写有效的本地时间", "Enter a valid local time")); }
  };
  return <ListSection title={text("安排本人跟进", "Plan my follow-up")}>
    <UnsavedChangesGuard dirty={changed} busy={editor.busy || progress.busy} />
    {failed && <Alert type="warning" title={text("保存结果待核对，已保留本页输入。", "Save unverified. Your edits are retained.")}
      action={<ActionButton label={text("核对原草稿", "Check saved draft")} onAction={reload} />} />}
    <SavedVersions result={result} versions={versions} current={current} zone={zone} />
    {conflict && latest && <Alert type="warning" title={text("已保存版本有变化，请核对后选择。", "The saved version changed. Compare before continuing.")}
      description={<><DraftSummary saved={latest} zone={zone} /><div className="crm-uxd-row-actions">
        <ActionButton label={text("采用已保存版", "Use saved version")} onAction={useLatest} />
        <ActionButton variant="secondary" label={text("保留我的修改继续编辑", "Keep editing my changes")} onAction={async () => {
          if (!current() || !draft.current) throw Error("AI_SCOPE_CHANGED");
          draft.current.base = latest.fingerprint; setConflict(false);
        }} />
      </div></>} />}
    <Form form={form} layout="vertical" initialValues={initial} {...editor.formProps}
      onValuesChange={(delta, fields) => {
        editor.formProps.onValuesChange?.(delta, fields);
        if (!current()) return;
        draft.current = { resultId, contentHash, timeZone: zone, fields, base: conflict ? restored?.base : latest?.fingerprint };
        setChanged(true);
      }}>
        <Form.Item name="title" label={text("跟进内容", "Follow-up")} rules={[{ required: true, whitespace: true, max: 160 }]}>
          <Input maxLength={160} disabled={progress.busy} />
        </Form.Item>
        <Form.Item name="dueAt" label={text("截止时间（提审前必填）", "Due at (required for approval)") + " · " + zone} rules={[{ validator: validateTime }]}>
          <Input type="datetime-local" step="0.001" disabled={progress.busy} />
        </Form.Item>
        <Form.Item name="remindAt" dependencies={["dueAt"]} label={text("提醒时间（选填，默认在截止时提醒）", "Reminder (defaults to deadline)")}
          rules={[{ validator: validateTime }, { validator: async (_, value?: string) => {
            const due = form.getFieldValue("dueAt");
            if (value && due && taskTimeFromZone(value, zone, latest?.fields.remindAt) > taskTimeFromZone(due, zone, latest?.fields.dueAt))
              throw Error(text("提醒时间须在截止时间以内", "Reminder must be no later than the deadline"));
          } }]}>
          <Input type="datetime-local" step="0.001" disabled={progress.busy} />
        </Form.Item>
      <div className="crm-uxd-row-actions">
        <SaveButton form={form} onSave={editor.submit} disabled={blocked || editor.busy || !!latest && !changed} label={text("保存草稿", "Save draft")} />
        <ActionButton disabled={!progress.allowed || blocked || editor.busy || changed || !latest?.fields.dueAt}
          label={text("提交已保存版供审批", "Submit saved draft for approval")} onAction={submit} />
      </div>
    </Form>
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

export function RenewalPlan({ task, progress, current, showResult, showDrafts, draft }: { task: CrmRenewalTaskRecord; progress: Progress;
  current(): boolean; showResult: boolean; showDrafts: boolean; draft: RefObject<RenewalDraft | undefined> }) {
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
    } catch (error) {
      if (!signal?.aborted && readable()) { setVisible(undefined); setFailed(true); }
      throw error;
    }
  };
  useLayoutEffect(() => {
    active.current = true;
    const controller = new AbortController();
    if (showResult) void read(controller.signal).catch(() => { /* 原读口失败时保留重读入口。 */ });
    return () => { active.current = false; controller.abort(); };
  }, [showResult, task.taskId, task.revision]);
  if (task.status === "queued" && progress.allowed && !task.approval) {
    const specialists = task.participants.filter(item => item.role !== "coordinator");
    const pending = specialists.filter(item => item.status !== "succeeded");
    const ready = specialists.length > 0 && !pending.length;
    return <div className="crm-uxd-stack">
      {crmRenewalAwaitingSummary(task) && <p>{text("专业分析已完成，可在分工进度中查看各岗位依据。汇总后将锁定本次分工。",
        "Review the completed analyses under role progress. Summarizing will lock the assignments.")}</p>}
      <div className="crm-uxd-row-actions">
        <ConfirmAction label={ready ? text("汇总跟进方案", "Summarize analyses") : text("生成跟进方案", "Generate follow-up plan")}
          disabled={progress.busy} prompt={text("按本次交办的分工和预算调用模型生成方案？待办需另行批准。",
            "Use the assigned roles and budget to generate a plan? The follow-up requires approval.")}
          onConfirm={() => progress.submit({ action: "analyze" })} />
        {pending.length > 0 && <ConfirmAction disabled={progress.busy} label={text("先做专业分析", "Run specialists first")}
          prompt={text("按原预算完成尚未办理的专业分析，等我核对后再汇总？",
            "Run the remaining analyses within the original budget and wait for my review before summarizing?")}
          onConfirm={() => progress.submit({ action: "specialists" })} />}
      </div>
    </div>;
  }
  if (!(task.hasAnalysis ?? (task.approval || ["waiting_input", "succeeded", "partially_succeeded"].includes(task.status)))) return null;
  if (!visible || visible.until <= performance.now() || !current()) return <div className="crm-uxd-stack">
    {failed && <Alert type="warning" title={text("请核对原成果及客户、订单的读取权限。", "Check access to the original analysis, customer and orders.")} />}
    <ActionButton label={progress.canDraft ? text("查看方案并安排跟进", "Review plan and schedule follow-up")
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
    {progress.canDraft ? <ScheduledFollowup result={result}
      progress={progress} draft={draft} current={() => readable() && until > performance.now()} reload={() => read()} />
      : showDrafts && result.drafts && <SavedVersions result={result} versions={result.drafts} current={() => readable() && until > performance.now()} />}
  </div>;
}

function ScheduledFollowup(props: Omit<Parameters<typeof FollowupFields>[0], "zone">) {
  const schedule = useCrmTaskSchedule(), { locale } = useLocale();
  if (!props.result.drafts) return <Alert type="warning" title={locale === "en-US" ? "Check access to your saved drafts." : "请核对本人草稿读取权限。"} />;
  return <QueryState loading={schedule.isPending} error={schedule.error} onRetry={() => schedule.refetch()}>
    {schedule.data && <FollowupFields {...props} key={schedule.data.timeZone + props.result.checkedAt} zone={schedule.data.timeZone} />}
  </QueryState>;
}
