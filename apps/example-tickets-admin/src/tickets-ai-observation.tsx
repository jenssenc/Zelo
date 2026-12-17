/** 当前本人原Task的只读检索和事件/收据投影。时间只筛选原创建时间，分页不假称全量。
 * 切换身份清空结果；从此页不能创建、批准、执行或重新发送 unknown。
 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { TICKETS_AI_TASK_ATTENTION, TICKETS_AI_TASK_HTTP as contract, TICKETS_START_TOOL, matchesTicketsOriginalReceipt, ticketsOriginalReceiptReference,
  type TicketsAiTaskAction, type TicketsAiTaskResponses } from "@rental-os/example-tickets-core/ai-http";
import { TICKETS_HTTP } from "@rental-os/example-tickets-core/http";
import { AI_TASK_STATUSES_DRAFT } from "@rental-os/platform-contracts/ai-task";
import { bindAiTaskMetadataWindow, bindAiTaskPreviewWindow, isAiTaskAttentionPage, isAiTaskMetadataPage, isAiTaskMetadataQuery, projectAiTaskMetadataWindow,
  type AiTaskMetadataQueryDraft, type AiTaskMetadataWindow } from "@rental-os/platform-contracts";
import { CorePage, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, ORIGINAL_TASK_METADATA_READ_WINDOW_MS, useAgentTaskNavigation, useCorePageHost, useCoreRequest, useCoreSession,
  useLocale, useOriginalTaskReadExpiry, useOriginalTaskReadRecorder } from "@rental-os/platform-admin/core";
import { useAdminRuntime } from "@rental-os/platform-admin/runtime";
import { ActionButton, Alert, Button, DatePicker, SearchField, Select, Table } from "@rental-os/platform-admin/ui";
import { ticketsAgentTaskSource, ticketsTaskSearchScenes } from "./tickets-agent-task-source";
import { readTicketsAttentionQuery, readTicketsHistoryState, readTicketsReceiptQuery, ticketsHistoryScope, ticketsHistoryState, ticketsHistoryWithoutFocus,
  type TicketsHistoryView, type TicketsOriginalAttentionFocus, type TicketsOriginalReceiptFocus } from "./tickets-task-history-location";
import { watchTicketsTaskChanges } from "./tickets-task-changes";
import styles from "./tickets-ai-debug.module.css";

type Result = TicketsAiTaskResponses["result"];
type Approval = TicketsAiTaskResponses["approval"];
type TaskMetadata = TicketsAiTaskResponses["taskList"]["items"][number];
type EventsRead = { after: string; page: TicketsAiTaskResponses["taskEvents"] };
type AttentionRecord = { original: TicketsAiTaskResponses["taskAttention"]["items"][number]["original"]; until: number };
type TicketDetailRead = { taskId: string; abort: AbortController };
type TicketListRead = { generation: number; until: number; view: TicketsHistoryView; window: AiTaskMetadataWindow };
type ReadLifetime = { signal: AbortSignal; abort: AbortController; detail?: TicketDetailRead; check(): void };
type OriginalReadFailure = "changed" | "denied" | "unavailable";
type OriginalRead<T> = { state: "observed"; value: T } | { state: OriginalReadFailure };
class LinkedTaskReadUnavailable extends Error {}
function staleListAnchor(error: unknown) {
  const failure = error as { code?: unknown; message?: unknown; response?: { data?: { code?: unknown } } } | null;
  return [failure?.code, failure?.message, failure?.response?.data?.code].some(code => code === 'AI_INVALID_INPUT'
    || code === 'AI_REVISION_CONFLICT' || code === 'AI_PROPOSAL_STALE');
}
function originalReadFailure(error: unknown): OriginalReadFailure | "interrupted" {
  const failure = error as { name?: unknown; code?: unknown; message?: unknown; response?: { status?: unknown; data?: { code?: unknown } } } | null;
  const codes = [failure?.response?.data?.code, failure?.code, failure?.message];
  if (failure?.response?.status === 401 || failure?.name === "AbortError"
    || codes.some(code => code === "AI_SCOPE_CHANGED" || code === "ERR_CANCELED")) return "interrupted";
  if (failure?.response?.status === 403 || codes.includes("AI_ACCESS_DENIED")) return "denied";
  return codes.some(code => code === "AI_REVISION_CONFLICT" || code === "AI_PROPOSAL_STALE") ? "changed" : "unavailable";
}
async function observeOriginalRead<T>(read: ReadLifetime, request: () => Promise<T>): Promise<OriginalRead<T>> {
  try {
    const value = await request();
    read.check();
    return { state: "observed", value };
  }
  catch (error) {
    read.check();
    const state = originalReadFailure(error);
    if (state === "interrupted") throw error;
    return { state };
  }
}
const originalFocusFailure = (read?: OriginalRead<unknown>, incomplete?: boolean): OriginalReadFailure =>
  read?.state === "denied" ? "denied" : read?.state === "unavailable" || incomplete ? "unavailable" : "changed";
const observedValue = <T,>(read?: OriginalRead<T>) => read?.state === "observed" ? read.value : undefined;
async function optionalOriginalRead<T>(read: ReadLifetime, request: () => Promise<T>): Promise<T | undefined> {
  return observedValue(await observeOriginalRead(read, request));
}
const statusNames: Record<typeof AI_TASK_STATUSES_DRAFT[number], [string, string]> = {
  queued: ["待准备", "Queued"], running: ["进行中", "Running"], waiting_input: ["等待输入", "Awaiting input"],
  waiting_confirmation: ["等待批准", "Awaiting approval"], waiting_external: ["等待原结果", "Awaiting original result"],
  cancel_requested: ["已请求取消", "Cancellation requested"], succeeded: ["完成", "Completed"], partially_succeeded: ["部分完成", "Partly completed"],
  failed: ["失败", "Failed"], cancelled: ["已取消", "Cancelled"]
};

function sameOriginalApproval(first: Approval, next: Approval | undefined) {
  return !!next && next.taskId === first.taskId && next.proposalId === first.proposalId && next.proposalRevision === first.proposalRevision
    && next.payloadHash === first.payloadHash && next.status === first.status
    && next.original.command.operationId === first.original.command.operationId
    && next.original.command.ticketId === first.original.command.ticketId && JSON.stringify(next.decision) === JSON.stringify(first.decision);
}

function matchesOriginalException(value: Result | undefined, task: TaskMetadata, focus: TicketsOriginalAttentionFocus):
  value is Result & { step: NonNullable<Result["step"]> } {
  const step = value?.step;
  return focus.kind === "exception" && !!value && !!step && value.taskId === task.taskId && value.taskId === focus.taskId
    && value.taskRevision === task.revision && value.taskStatus === task.status && task.revision >= focus.taskRevision
    && step.stepId === focus.id && step.revision >= focus.revision
    && (step.status === "unknown" ? step.effect === "possible" && value.taskReconciliationRequired
      : step.revision > focus.revision && (step.status === "succeeded" || step.status === "failed"));
}

function TicketDecisionRecord({ approval, locale }: { approval: Approval; locale: string }) {
  const { decision } = approval;
  if (!decision || approval.status !== (decision.decision === "approved" ? "CONFIRMED" : "CANCELLED")) return null;
  const english = locale === "en-US";
  const title = english ? "Original human decision" : "原人类决定";
  return <section aria-label={title}>
    <h3>{title}</h3>
    <p>{decision.decision === "approved" ? english ? "Approval recorded" : "已记录批准"
      : english ? "Rejection recorded" : "已记录拒绝"} · <code>{decision.approvalId}</code>
      {' · '}<time dateTime={decision.issuedAt}>{new Date(decision.issuedAt).toLocaleString(locale)}</time></p>
    <p><code>{approval.proposalId}</code> · v{approval.proposalRevision}</p>
    <p>{english ? "The decision does not establish ticket execution or rollback." : "该决定不证明工单操作已执行或已回滚。"}</p>
  </section>;
}
export function TicketsAiObservationPage() {
  const [search] = useSearchParams(), host = useCorePageHost(), { locale } = useLocale(), runtime = useAdminRuntime();
  const location = useLocation(), navigate = useNavigate();
  const visibility = useRef(0), [visibilityRevision, setVisibilityRevision] = useState(0);
  useLayoutEffect(() => {
    const changed = () => setVisibilityRevision(++visibility.current);
    let checked = runtime.getSession().sessionVerified;
    const unsubscribe = runtime.subscribe(() => {
      const before = checked;
      checked = runtime.getSession().sessionVerified;
      if (before && !checked) changed();
    });
    document.addEventListener("visibilitychange", changed);
    window.addEventListener("popstate", changed);
    return () => { unsubscribe(); document.removeEventListener("visibilitychange", changed); window.removeEventListener("popstate", changed); };
  }, [runtime]);
  const scope = ticketsHistoryScope(runtime);
  const visibilityCurrent = () => !document.hidden && visibility.current === visibilityRevision
    && !!scope && ticketsHistoryScope(runtime)?.key === scope.key;
  const requested = search.getAll("taskId"), locator = requested.length === 1 ? contract.result.body.safeParse({ taskId: requested[0] }) : undefined;
  const taskId = locator?.success ? locator.data.taskId : undefined;
  const focus = readTicketsAttentionQuery(search, taskId), receipt = readTicketsReceiptQuery(search, taskId);
  const retained = readTicketsHistoryState(location.state, scope, taskId);
  const invalidTask = requested.length > 0 && !taskId;
  const invalidFocus = focus === null || receipt === null || (!focus && !receipt && retained?.invalidFocus);
  if (invalidTask || invalidFocus) {
    const allowed = () => visibilityCurrent() && host.page.path === location.pathname
      && host.pages.get(host.page.key) === host.page && host.canAccess(host.page.coreId, host.page.definition.permissions);
    const en = locale === "en-US";
    return <CorePage><Alert type="warning" title={invalidTask ? (en ? "Invalid original task link" : "原任务定位无效")
      : (en ? "Invalid original item or receipt link" : "原事项或收据定位无效")}
      action={allowed() && <Button onClick={() => {
        if (!allowed()) return;
        const path = taskId ? `${host.page.path}?taskId=${encodeURIComponent(taskId)}` : host.page.path;
        const view = taskId && retained && ticketsHistoryWithoutFocus(retained);
        navigate(path, { replace: true, state: view ? ticketsHistoryState(scope, view, taskId) : null });
      }}>{taskId ? (en ? "View original task record" : "查看原任务记录")
        : (en ? "Return to task list" : "返回原任务列表")}</Button>} /></CorePage>;
  }
  return <CorePage>{!document.hidden && <TicketsTaskObservations key={JSON.stringify([host.lifetimeKey, runtime.currentSessionEpoch(),
    taskId, focus, receipt, visibilityRevision])} taskId={taskId} focusFromUrl={focus} receiptFromUrl={receipt}
    visibilityCurrent={visibilityCurrent} />}</CorePage>;
}

function TicketsTaskObservations({ taskId, focusFromUrl, receiptFromUrl, visibilityCurrent }: { taskId?: string;
  focusFromUrl?: TicketsOriginalAttentionFocus; receiptFromUrl?: TicketsOriginalReceiptFocus; visibilityCurrent(): boolean }) {
  const { request } = useCoreRequest(), host = useCorePageHost(), cores = useCoreSession(), { locale } = useLocale();
  const runtime = useAdminRuntime(), epoch = runtime.currentSessionEpoch(), navigate = useNavigate(), taskOrigin = useAgentTaskNavigation();
  const location = useLocation(), scope = ticketsHistoryScope(runtime);
  const [retained] = useState(() => readTicketsHistoryState(location.state, scope, taskId));
  const focus = focusFromUrl ?? (receiptFromUrl ? undefined : retained?.attention);
  const receiptFocus = receiptFromUrl ?? (focusFromUrl ? undefined : retained?.receipt);
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const en = locale === "en-US", text = (zh: string, english: string) => en ? english : zh;
  const [range, setRange] = useState<ComponentProps<typeof DatePicker.RangePicker>["value"]>(null);
  const [dates, setDates] = useState({ from: retained?.filters.createdFrom, before: retained?.filters.createdBefore });
  const { from, before } = dates;
  const [status, setStatus] = useState(retained?.filters.status);
  const [searchDraft, setSearchDraft] = useState(retained?.filters.query ?? "");
  const searchDraftRef = useRef(searchDraft);
  const updateSearchDraft = (value: string) => { searchDraftRef.current = value; setSearchDraft(value); };
  const hasUnappliedSearch = () => searchDraftRef.current.trim() !== (retained?.filters.query ?? "");
  const [listRead, setListRead] = useState<TicketListRead>(), [result, setResult] = useState<Result>();
  const latestList = useRef<TicketListRead | undefined>(undefined), listGeneration = useRef(0);
  const [metadata, setMetadata] = useState<TaskMetadata>();
  const [focused, setFocused] = useState<AttentionRecord>(), [focusIssue, setFocusIssue] = useState<OriginalReadFailure | "scope">();
  const [source, setSource] = useState<TicketsAiTaskResponses["originalInput"]>(), [approval, setApproval] = useState<TicketsAiTaskResponses["approval"]>();
  const [eventRetryCursor, setEventRetryCursor] = useState<string>();
  const [diagnostics, setDiagnostics] = useState<TicketsAiTaskResponses['taskDiagnostics']>();
  const [diagnosticsFailed, setDiagnosticsFailed] = useState(false);
  const [ticketOpenIssue, setTicketOpenIssue] = useState<"ticket" | "return">();
  const [eventRead, setEventRead] = useState<EventsRead>(), [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"denied" | "unavailable">();
  const [invalid, setInvalid] = useState(false), [filtersChanged, setFiltersChanged] = useState(false);
  const [selectedRead, setSelectedRead] = useState<TicketDetailRead>(), [expiredTaskId, setExpiredTaskId] = useState<string>();
  const [detailDeadline, setDetailDeadline] = useState(Infinity), currentDeadline = useRef(Infinity);
  const selectedReadRef = useRef<TicketDetailRead | undefined>(undefined);
  const boundary = useRef<AbortController | null>(null), flight = useRef<ReadLifetime | null>(null);
  const navigating = useRef(false);
  useLayoutEffect(() => {
    const controller = new AbortController(); boundary.current = controller;
    return () => { controller.abort(); if (boundary.current === controller) { boundary.current = null; flight.current = null; } };
  }, []);
  const consume = async <Action extends TicketsAiTaskAction>(action: Action, value: unknown, read: ReadLifetime): Promise<TicketsAiTaskResponses[Action]> => {
    read.check();
    const route = contract[action], data = route.body.parse(value);
    const output = await request(route.path, { method: "post", data, signal: read.signal, retryAuthentication: false });
    read.check();
    return route.response.parse(output) as TicketsAiTaskResponses[Action];
  };
  const publishDetailDeadline = (deadline: number) => { currentDeadline.current = deadline; setDetailDeadline(deadline); };
  const clearResult = () => {
    setResult(undefined); setSource(undefined); setApproval(undefined);
    setDiagnostics(undefined); setDiagnosticsFailed(false); setTicketOpenIssue(undefined);
  };
  const clearDetail = () => {
    selectedReadRef.current?.abort.abort(); selectedReadRef.current = undefined;
    setSelectedRead(undefined); setExpiredTaskId(undefined); publishDetailDeadline(Infinity);
    setMetadata(undefined); setEventRead(undefined); setEventRetryCursor(undefined); clearResult();
    setFocused(undefined); setFocusIssue(undefined);
  };
  const pageCurrent = (owner: AbortController) => boundary.current === owner && !owner.signal.aborted && visibilityCurrent()
    && window.location.pathname === location.pathname && window.location.search === location.search && window.location.hash === location.hash
    && !navigating.current && !!scope && ticketsHistoryScope(runtime)?.key === scope.key && runtime.currentSessionEpoch() === epoch
    && host.canAccess(host.page.coreId, host.page.definition.permissions);
  const retireFlight = () => { const read = flight.current; flight.current = null; read?.abort.abort(); };
  const goToHistory = (view?: TicketsHistoryView, target?: string, replace = !taskId && !target) => {
    const owner = boundary.current;
    if (!owner || !pageCurrent(owner) || host.page.path !== location.pathname || host.pages.get(host.page.key) !== host.page) return;
    // Commit only the applied view. The new route starts its own original read.
    navigating.current = true; retireFlight(); publishList(); clearDetail();
    navigate(target ? `${host.page.path}?taskId=${encodeURIComponent(target)}` : host.page.path,
      { state: view && ticketsHistoryState(scope, view, target), replace });
  };
  const publishList = (value?: TicketListRead) => { latestList.current = value; setListRead(value); };
  const changeFilters = () => {
    if (latestList.current || retained) setFiltersChanged(true);
    ++listGeneration.current;
    publishList();
  };
  const listCurrent = (value: TicketListRead) => {
    const owner = boundary.current;
    return !!owner && pageCurrent(owner) && latestList.current === value && value.generation === listGeneration.current;
  };
  const projectList = (value: TicketListRead) => {
    const now = performance.now();
    return listCurrent(value) && value.until > now ? projectAiTaskMetadataWindow(value.window, now) : undefined;
  };
  const page = listRead && projectList(listRead);
  const listExpired = !!listRead && listCurrent(listRead) && (!page || page.needsRecheck);
  useOriginalTaskReadExpiry(listRead && page ? Math.min(listRead.until, page.nextExpiry) : Infinity, () => {});
  const listFilterGeneration = listGeneration.current;
  const incomingAnchor = !taskId && !filtersChanged && searchDraft.trim() === (retained?.filters.query ?? "")
    ? retained?.anchors.at(-1) : undefined;
  useOriginalTaskReadExpiry(incomingAnchor?.until ?? Infinity, deadline => {
    if (!retained || incomingAnchor?.until !== deadline || deadline > performance.now()
      || listGeneration.current !== listFilterGeneration || hasUnappliedSearch()) return;
    // Retire this continuation even while its request is still pending. The
    // same applied filters are kept; never replace an unapplied search draft.
    goToHistory({ filters: retained.filters, anchors: [], restarted: true });
  });
  const detailCurrent = (detail: TicketDetailRead) => selectedReadRef.current === detail && !detail.abort.signal.aborted
    && currentDeadline.current > performance.now();
  useOriginalTaskReadExpiry(detailDeadline, deadline => {
    const owner = boundary.current, detail = selectedReadRef.current;
    if (!owner || !pageCurrent(owner) || !detail || detail !== selectedRead || currentDeadline.current !== deadline) return;
    // Release a timed-out request before another read can acquire this slot.
    // Its late completion cannot clear the new selection or loading state.
    if (flight.current?.detail === detail) { retireFlight(); setBusy(false); }
    clearDetail(); setExpiredTaskId(detail.taskId);
  });
  const perform = async (run: (read: ReadLifetime) => Promise<void>, detail?: TicketDetailRead, replace = false, requested = () => true) => {
    const owner = boundary.current;
    if (!owner || !pageCurrent(owner) || flight.current) throw Error("AI_SCOPE_CHANGED");
    if (detail && replace) {
      clearDetail(); selectedReadRef.current = detail; setSelectedRead(detail);
      publishDetailDeadline(performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS);
    }
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, owner.signal, runtime.currentSessionSignal(), ...(detail ? [detail.abort.signal] : [])]);
    const live = () => pageCurrent(owner) && !signal.aborted && requested() && (!detail || detailCurrent(detail));
    const read: ReadLifetime = { signal, abort, detail, check() { if (!live() || flight.current !== read) throw Error("AI_SCOPE_CHANGED"); } };
    if (!live()) throw Error("AI_SCOPE_CHANGED");
    flight.current = read; setBusy(true); setFailed(undefined);
    try { await run(read); }
    catch (error) {
      if (live() && flight.current === read && !(error instanceof LinkedTaskReadUnavailable)) {
        setFailed(originalReadFailure(error) === "denied" ? "denied" : "unavailable"); publishList(); clearDetail();
      }
      throw error;
    }
    finally { if (flight.current === read) { flight.current = null; if (pageCurrent(owner)) setBusy(false); } }
  };
  const withDisplayedDetail = async (id: string, run: (read: ReadLifetime) => Promise<void>) => {
    const detail = selectedReadRef.current;
    if (detail?.taskId !== id || !detailCurrent(detail)) throw Error("AI_SCOPE_CHANGED");
    return perform(run, detail);
  };
  const load = async (view: TicketsHistoryView) => {
    const anchor = view.anchors.at(-1), anchorCurrent = () => !anchor || anchor.until > performance.now();
    if (listGeneration.current !== listFilterGeneration || flight.current) return;
    const restart = () => goToHistory({ filters: view.filters, anchors: [], restarted: true });
    if (!anchorCurrent()) { restart(); return; }
    const searchSceneCodes = ticketsTaskSearchScenes(view.filters.query ?? "");
    const query: AiTaskMetadataQueryDraft = { ...view.filters, ...(searchSceneCodes.length ? { searchSceneCodes } : {}),
      ...(anchor ? { cursor: anchor.cursor } : {}), limit: 20 };
    try {
      await perform(async read => {
        setInvalid(false); setFiltersChanged(false); publishList();
        const start = performance.now(), observed = await consume("taskList", query, read);
        if (!anchorCurrent()) throw Error('AI_REVISION_CONFLICT');
        if (!isAiTaskMetadataPage(observed, { ...query, sceneCode: TICKETS_START_TOOL.scene })
          || observed.nextCursor && view.anchors.some(item => item.cursor === observed.nextCursor)) throw Error("AI_RESOURCE_UNAVAILABLE");
        read.check();
        publishList({ generation: listFilterGeneration, view,
          until: Math.min(start + ORIGINAL_TASK_METADATA_READ_WINDOW_MS, anchor?.until ?? Infinity),
          window: bindAiTaskMetadataWindow(observed, start, ORIGINAL_TASK_METADATA_READ_WINDOW_MS) });
      }, undefined, false, () => listGeneration.current === listFilterGeneration);
    } catch (error) {
      if (anchor && listGeneration.current === listFilterGeneration && staleListAnchor(error)) { restart(); return; }
      throw error;
    }
  };
  const findTasks = (value: string) => {
    const query = value.trim().slice(0, 160);
    const filters = { ...(query ? { query } : {}), ...(status ? { status } : {}),
      ...(from ? { createdFrom: from } : {}), ...(before ? { createdBefore: before } : {}) };
    if (!isAiTaskMetadataQuery(filters)) { setInvalid(true); return; }
    goToHistory({ filters, anchors: [], restarted: false });
  };
  const exactMetadata = async (taskId: string, read: ReadLifetime) => {
    const query = { taskIds: [taskId], limit: 1, sceneCode: TICKETS_START_TOOL.scene };
    const started = performance.now();
    const value = await consume("taskList", { taskIds: query.taskIds, limit: 1 }, read);
    if (!isAiTaskMetadataPage(value, query) || value.nextCursor !== null) throw Error("AI_RESOURCE_UNAVAILABLE");
    const row = bindAiTaskMetadataWindow(value, started, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS).records[0];
    if (!row) throw Error("AI_ACCESS_DENIED");
    // Rereading an event or diagnostic can only shorten this open detail's lifetime.
    if (row.until < currentDeadline.current) publishDetailDeadline(row.until);
    read.check();
    return value.items[0];
  };
  const recheckMetadata = async (expected: TaskMetadata, read: ReadLifetime) => {
    const after = await exactMetadata(expected.taskId, read);
    if (JSON.stringify(after) !== JSON.stringify(expected)) throw Error("AI_REVISION_CONFLICT");
    read.check();
  };
  const readOriginalEvents = async (expected: TaskMetadata, after: string, read: ReadLifetime): Promise<EventsRead> => {
    const limit = 30, page = await consume("taskEvents", { taskId: expected.taskId, after, limit }, read);
    if (page.taskId !== expected.taskId) throw Error("AI_RESOURCE_UNAVAILABLE");
    if ("events" in page) {
      let cursor = BigInt(after), revision = 0;
      if (page.events.length > limit || (page.hasMore && !page.events.length)) throw Error("AI_RESOURCE_UNAVAILABLE");
      for (const event of page.events) {
        if (event.taskId !== expected.taskId || BigInt(event.cursor) <= cursor || event.taskRevision < revision
          || event.taskRevision > expected.revision) throw Error("AI_RESOURCE_UNAVAILABLE");
        cursor = BigInt(event.cursor); revision = event.taskRevision;
      }
      if (page.nextCursor !== cursor.toString()) throw Error("AI_RESOURCE_UNAVAILABLE");
    }
    return { after, page };
  };
  const readFields = async (value: Result, read: ReadLifetime, include: { input: boolean; approval: boolean }) => {
    const input = include.input ? await optionalOriginalRead(read, () => consume("originalInput", { operationId: value.operationId }, read)) : undefined;
    const decision = include.approval && value.step ? await readOwnerApproval(value.taskId, read) : undefined;
    return {
      input: input?.binding?.original.command.ticketId === value.ticketId && input.binding.original.command.operationId === value.operationId ? input : undefined,
      approval: decision?.taskId === value.taskId && decision.original.command.ticketId === value.ticketId
        && decision.original.command.operationId === value.operationId ? decision : undefined,
    };
  };
  const recheckDisplayedDetail = async (expected: TaskMetadata, read: ReadLifetime) => {
    const fields = result?.taskId === expected.taskId ? await readFields(result, read, { input: !!source, approval: !!approval }) : undefined;
    const fresh = result && await optionalOriginalRead(read, () => consume("result", { taskId: expected.taskId }, read));
    const verified = fresh && JSON.stringify(fresh) === JSON.stringify(result) ? fresh : undefined;
    const recorded = !verified && approval ? await readStoredOwnerDecision(expected.taskId, read) : undefined;
    await recheckMetadata(expected, read);
    read.check();
    setResult(verified); setSource(verified ? fields?.input : undefined); setApproval(verified ? fields?.approval : recorded);
    // Diagnostic samples need their own current observation, even when the
    // task and its receipt still match.
    setDiagnostics(undefined); setDiagnosticsFailed(false);
    return verified;
  };
  const currentFocusScope = (selection?: { taskId: string; tenantId: string; subjectId: string }) => {
    const { tenant, user } = runtime.getSession();
    return !!selection && selection.taskId === taskId && selection.tenantId === tenant?.tenantId && selection.subjectId === user?.id;
  };
  const focusScope = () => currentFocusScope(focus);
  const readOwnerApproval = async (id: string, read: ReadLifetime, selection?: TicketsOriginalAttentionFocus) => {
    const value = await optionalOriginalRead(read, () => consume("approval", { taskId: id }, read));
    read.check();
    const { tenant, user, sessionVerified } = runtime.getSession();
    return sessionVerified && tenant?.tenantId && user?.id && value?.taskId === id
      && value.original.principal.subjectId === user.id && value.original.principal.tenantId === tenant.tenantId
      && (!selection || currentFocusScope(selection) && value.proposalId === selection.id && value.proposalRevision === selection.revision)
      ? value : undefined;
  };
  const readStoredOwnerDecision = async (id: string, read: ReadLifetime) => {
    const first = await readOwnerApproval(id, read);
    const next = first?.decision && await readOwnerApproval(id, read);
    return first && next && sameOriginalApproval(first, next) ? next : undefined;
  };
  const receiptMatches = (value: Result, expected: TaskMetadata) => !!receiptFocus && currentFocusScope(receiptFocus)
    && value.taskId === expected.taskId && value.taskRevision === expected.revision && value.taskStatus === expected.status
    && value.originalReceipt?.ticket.tenantId === receiptFocus.tenantId && matchesTicketsOriginalReceipt(value, receiptFocus);
  const readFocus = async (expected: TaskMetadata, read: ReadLifetime) => {
    if (!focus || !focusScope() || focus.taskId !== expected.taskId) throw Error("AI_SCOPE_CHANGED");
    if (focus.taskRevision !== expected.revision) return { incomplete: false };
    const query = { taskId: expected.taskId }, started = performance.now();
    const page = await consume("taskAttention", query, read);
    if (!isAiTaskAttentionPage(page, query, TICKETS_AI_TASK_ATTENTION.attentionKinds, TICKETS_AI_TASK_ATTENTION))
      throw Error("AI_RESOURCE_UNAVAILABLE");
    const row = bindAiTaskPreviewWindow(page, started, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS).records[0];
    if (!row || JSON.stringify(row.item.task) !== JSON.stringify(expected)) return { incomplete: page.incomplete };
    const { original } = row.item;
    if (original.kind !== focus.kind || original.id !== focus.id || original.revision !== focus.revision) return { incomplete: page.incomplete };
    const remaining = original.expiresAt === null ? Infinity : Date.parse(original.expiresAt) - Date.parse(page.readValidity?.checkedAt ?? "");
    if (Number.isNaN(remaining)) return { incomplete: true };
    const until = Math.min(row.until, started + remaining);
    return until > performance.now() ? { item: { original, until }, incomplete: page.incomplete } : { incomplete: false };
  };
  const finishDetail = (final: TaskMetadata, read: ReadLifetime) => {
    read.check();
    setMetadata(final);
    const detail = read.detail, owner = boundary.current;
    recordRead(final.taskId, () => !!owner && pageCurrent(owner) && !!detail && !read.signal.aborted && detailCurrent(detail));
  };
  const readTask = (id: string) => perform(async read => {
    if (focus && !focusScope() || receiptFocus && !currentFocusScope(receiptFocus)) { setFocusIssue("scope"); return; }
    const initial = await exactMetadata(id, read);
    if (receiptFocus) {
      // The exact receipt does not depend on proposal, original input or
      // event visibility. The original result reader rechecks the operation.
      const receipt = await observeOriginalRead(read, () => consume("result", { taskId: id }, read));
      const original = observedValue(receipt);
      const final = await exactMetadata(id, read);
      const same = JSON.stringify(initial) === JSON.stringify(final);
      if (same && original && receiptMatches(original, final)) setResult(original);
      else setFocusIssue(same ? originalFocusFailure(receipt) : "changed");
      finishDetail(final, read);
      return;
    }
    if (focus) {
      const first = await observeOriginalRead(read, () => readFocus(initial, read));
      const before = observedValue(first);
      const resultRead = (focus.kind === "exception" || before?.item)
        ? await observeOriginalRead(read, () => consume("result", { taskId: id }, read)) : undefined;
      const original = observedValue(resultRead);
      const matches = original?.taskId === id && original.taskRevision === initial.revision && original.taskStatus === initial.status
        && (focus.kind === "approval" || matchesOriginalException(original, initial, focus) && original.step.revision === focus.revision)
        ? original : undefined;
      // A finished item no longer qualifies for attention, but the same
      // proposal and its recorded decision have their own original read ACL.
      const proposal = focus.kind === "approval" ? await readOwnerApproval(id, read, focus) : undefined;
      const last = before?.item && await observeOriginalRead(read, () => readFocus(initial, read));
      const after = observedValue(last);
      const nextProposal = proposal && await readOwnerApproval(id, read, focus);
      const verifiedProposal = proposal && sameOriginalApproval(proposal, nextProposal)
        && (!matches || proposal.original.command.ticketId === matches.ticketId && proposal.original.command.operationId === matches.operationId)
        ? nextProposal : undefined;
      const proposalClosed = !!nextProposal?.decision;
      const sameItem = before?.item && after?.item && JSON.stringify(after.item.original) === JSON.stringify(before.item.original);
      // A retired pending item cannot authorize a different Step. The result
      // port independently checks the immutable ticket action and original key.
      const historicalRead = !sameItem && matchesOriginalException(original, initial, focus)
        ? await observeOriginalRead(read, () => consume("result", { taskId: id }, read)) : undefined;
      const historical = observedValue(historicalRead);
      const final = await exactMetadata(id, read);
      read.check();
      const same = JSON.stringify(initial) === JSON.stringify(final);
      if (same && !proposalClosed && sameItem && before?.item && after?.item) {
        const until = Math.min(currentDeadline.current, before.item.until, after.item.until);
        if (until > performance.now()) {
          publishDetailDeadline(until);
          setFocused({ original: after.item.original, until });
          setApproval(verifiedProposal?.status === "PENDING_CONFIRMATION" && !verifiedProposal.decision ? verifiedProposal : undefined);
          setResult(matches);
        } else setFocusIssue("changed");
      } else {
        if (same && verifiedProposal && verifiedProposal.status !== "NOT_OBSERVED") setApproval(verifiedProposal);
        if (same && matchesOriginalException(historical, final, focus) && JSON.stringify(historical) === JSON.stringify(original))
          setResult(historical);
        else if (!same || !verifiedProposal?.decision) {
          const states = [first, last, resultRead, historicalRead].map(value => value?.state);
          setFocusIssue(!same ? "changed" : states.includes("denied") ? "denied"
            : states.includes("unavailable") || before?.incomplete || after?.incomplete ? "unavailable" : "changed");
        }
      }
      finishDetail(final, read);
      return;
    }
    const original = await optionalOriginalRead(read, () => consume("result", { taskId: id }, read));
    const matching = original?.taskId === id && original.taskRevision === initial.revision ? original : undefined;
    const timeline = await optionalOriginalRead(read, () => readOriginalEvents(initial, "0", read));
    // A proposal can acquire a decision without changing the Task revision.
    // Read its current record after the timeline, then recheck result and Task.
    const fields = matching ? await readFields(matching, read, { input: true, approval: true }) : undefined;
    const delivery = matching && await optionalOriginalRead(read, () => consume("result", { taskId: id }, read));
    const verified = delivery && JSON.stringify(delivery) === JSON.stringify(matching) ? delivery : undefined;
    const recorded = !verified ? await readStoredOwnerDecision(id, read) : undefined;
    const final = await exactMetadata(id, read);
    read.check();
    const same = JSON.stringify(initial) === JSON.stringify(final);
    if (same && verified) {
      setResult(verified); setSource(fields?.input); setApproval(fields?.approval);
    } else if (same && recorded) {
      setApproval(recorded);
    }
    if (same && timeline) setEventRead(timeline);
    else setEventRetryCursor("0");
    finishDetail(final, read);
  }, { taskId: id, abort: new AbortController() }, true);
  const readEventPage = (expected: TaskMetadata, after: string) => withDisplayedDetail(expected.taskId, async read => {
    setEventRead(undefined); setEventRetryCursor(undefined);
    const observation = await observeOriginalRead(read, () => readOriginalEvents(expected, after, read));
    const next = observedValue(observation);
    await recheckDisplayedDetail(expected, read);
    if (!next) {
      setEventRetryCursor(observation.state === "changed" ? "0" : after);
      throw new LinkedTaskReadUnavailable("AI_RESOURCE_UNAVAILABLE");
    }
    setEventRead(next);
  });
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (taskId) void readTask(taskId).catch(() => undefined);
      else if (retained) void load(retained).catch(() => undefined);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [taskId, retained]);
  const refreshOriginal = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    refreshOriginal.current = () => {
      const owner = boundary.current;
      if (!owner || !pageCurrent(owner)) return;
      if (taskId) {
        retireFlight(); clearDetail();
        void readTask(taskId).catch(() => undefined);
      } else if (retained && !filtersChanged && listGeneration.current === listFilterGeneration) {
        if (hasUnappliedSearch()) {
          retireFlight(); setBusy(false); changeFilters();
          return;
        }
        // Reordering can change page boundaries. Keep the applied filters,
        // retire the old cursor and let the new route read the first page.
        goToHistory({ filters: retained.filters, anchors: [], restarted: retained.anchors.length > 0 });
      }
    };
  });
  useLayoutEffect(() => watchTicketsTaskChanges(runtime, () => refreshOriginal.current()), [runtime, scope?.key]);
  const detailPage = host.pages.get(corePageKey(host.page.coreId, "detail"));
  const canOpenTicket = () => detailPage && host.pages.get(detailPage.key) === detailPage && cores.canAccess(detailPage.coreId, detailPage.definition.permissions);
  const openOriginalTicket = (expected: TaskMetadata, displayed: Result) => withDisplayedDetail(expected.taskId, async read => {
    setTicketOpenIssue(undefined);
    const historicalException = focus?.kind === "exception" && !focused;
    const sameTask = (value: Result | undefined): value is Result => value?.taskId === expected.taskId
      && value.taskRevision === expected.revision && value.taskStatus === expected.status
      && (!receiptFocus || receiptMatches(value, expected))
      && (focus?.kind !== "exception" || focusScope() && matchesOriginalException(value, expected, focus));
    const tenantId = runtime.getSession().tenant?.tenantId;
    // Ordinary GUI access depends on the linked object's current business read, apart from history access.
    const target = sameTask(displayed) && tenantId && detailPage && canOpenTicket() ? await optionalOriginalRead(read, async () => {
      const route = TICKETS_HTTP.get, { ticketId } = route.params.parse({ ticketId: displayed.ticketId });
      const path = `/${route.path.replace(":ticketId", encodeURIComponent(ticketId))}`;
      const ticket = route.response.parse(await request(path, { method: "get", signal: read.signal, retryAuthentication: false }));
      if (ticket.id !== ticketId || ticket.tenantId !== tenantId) return;
      return resolveCorePageLocation(host.pages, { coreId: detailPage.coreId, pageId: detailPage.definition.id, params: { ticketId } });
    }) : undefined;
    // The business lookup may wait. Recheck the original result after it so
    // the route is never opened from a receipt that changed during that wait.
    const resultRead = await observeOriginalRead(read, () => consume("result", { taskId: expected.taskId }, read));
    const latest = observedValue(resultRead);
    const verified = sameTask(latest) && JSON.stringify(latest) === JSON.stringify(displayed);
    await recheckMetadata(expected, read);
    if (focus && !historicalException) {
      const itemRead = await observeOriginalRead(read, () => readFocus(expected, read));
      const latestItem = observedValue(itemRead);
      if (!latestItem?.item || !focused || focused.until <= performance.now()
        || JSON.stringify(latestItem.item.original) !== JSON.stringify(focused.original)) {
        setFocused(undefined); clearResult(); setFocusIssue(originalFocusFailure(itemRead, latestItem?.incomplete));
        throw new LinkedTaskReadUnavailable("AI_REVISION_CONFLICT");
      }
    }
    read.check();
    const original = historicalException && latest ? ticketsOriginalReceiptReference(latest) : undefined;
    if (!verified || historicalException && (!original || !scope || latest?.originalReceipt?.ticket.tenantId !== scope.tenantId)) {
      clearResult();
      if (receiptFocus || historicalException) setFocusIssue(originalFocusFailure(resultRead));
      throw new LinkedTaskReadUnavailable("AI_RESOURCE_UNAVAILABLE");
    }
    if (!target || !canOpenTicket() || runtime.getSession().tenant?.tenantId !== tenantId) {
      setTicketOpenIssue("ticket");
      throw new LinkedTaskReadUnavailable("AI_RESOURCE_UNAVAILABLE");
    }
    const origin = taskOrigin({ coreId: ticketsAgentTaskSource.coreId, sourceId: ticketsAgentTaskSource.id, taskId: expected.taskId });
    read.check();
    const listView = retained && ticketsHistoryWithoutFocus(retained);
    const exactReceipt = receiptFocus ?? (original && scope ? { ...original, tenantId: scope.tenantId, subjectId: scope.subjectId } : undefined);
    const view = focus || exactReceipt ? { ...(listView ?? { filters: {}, anchors: [], restarted: false }),
      attention: exactReceipt ? undefined : focus, receipt: exactReceipt } : listView;
    const history = view && ticketsHistoryState(scope, view, expected.taskId);
    // Leaving an original record requires a return to this same Task and exact view.
    if (!origin || !scope || origin.zeloAgentTask.tenantId !== scope.tenantId || origin.zeloAgentTask.subjectId !== scope.subjectId
      || (view && !history)) {
      setTicketOpenIssue("return");
      throw new LinkedTaskReadUnavailable("AI_RESOURCE_UNAVAILABLE");
    }
    navigate(target, { state: { ...history, ...origin } });
  });
  const originalTicketAction = (expected: TaskMetadata, displayed: Result) => <>
    {canOpenTicket() && <ActionButton intent="review" disabled={busy} onAction={() => openOriginalTicket(expected, displayed)}
      label={ticketOpenIssue === "return" ? text("重新核对返回定位", "Check the return link again")
        : ticketOpenIssue === "ticket" ? text("重试打开原工单", "Try opening the original ticket again")
          : text("查看原工单", "Open original ticket")} />}
    {ticketOpenIssue && <Alert type="warning" title={ticketOpenIssue === "return"
      ? text("暂时无法保留返回到此原记录的定位。", "The return link to this original record is unavailable.")
      : text("当前无法打开原工单。", "The original ticket cannot be opened now.")} />}
  </>;
  const owner = boundary.current;
  const detailVisible = owner && pageCurrent(owner) && selectedRead && detailCurrent(selectedRead);
  const events = detailVisible ? eventRead?.page : undefined;
  if (receiptFocus && taskId) {
    const receipt = detailVisible && metadata && result && receiptMatches(result, metadata) ? result.originalReceipt : undefined;
    return <section className={styles.stack} aria-busy={busy} aria-label={text("指定原工单收据", "Selected original ticket receipt")}>
      <div className={styles.actions}>
        <Button onClick={() => goToHistory(retained && ticketsHistoryWithoutFocus(retained), taskId)}>
          {text("查看原任务记录", "View original task record")}</Button>
        <ActionButton intent="review" label={text("重新核对此原收据", "Check this original receipt again")}
          disabled={busy || !currentFocusScope(receiptFocus)} onAction={() => readTask(taskId)} />
      </div>
      {busy && !receipt && <p role="status">{text("正在核对原工单收据…", "Checking the original ticket receipt…")}</p>}
      {!busy && !receipt && (focusIssue || failed || expiredTaskId) && <Alert type="warning" title={failed === "denied"
        ? text("当前无权读取所选原任务。", "The selected original task is not accessible.")
        : focusIssue === "denied" ? text("当前无权读取所选原收据。", "The selected original receipt is not accessible.")
        : focusIssue === "scope"
        ? text("当前范围无法查看此原收据。", "This original receipt is unavailable in the current scope.")
        : focusIssue === "changed" ? text("无法核实指定的原收据修订。", "The selected original receipt revision could not be verified.")
          : expiredTaskId ? text("上次核对已到期。", "The last check has expired.")
            : text("原收据暂无法核对。", "The original receipt could not be checked.")} />}
      {receipt && metadata && result && <>
        <p>{text("业务原收据", "Original business receipt")} <code>{receipt.operationId}</code> · {receipt.ticket.state} · v{receipt.ticket.revision}</p>
        <p>{text("原任务", "Original task")} <code>{receiptFocus.taskId}</code> · {text("原运行", "Original run")} <code>{receiptFocus.runId}</code>
          {' · '}{text("原步骤", "Original step")} <code>{receiptFocus.stepId}</code></p>
        {originalTicketAction(metadata, result)}
      </>}
    </section>;
  }
  if (focus && taskId) {
    const item = detailVisible && focusScope() && focused && focused.until > performance.now() ? focused.original : undefined;
    const recorded = detailVisible && focusScope() && !item ? approval : undefined;
    const visibleResult = detailVisible && focusScope() ? result : undefined;
    const exception = !item && metadata && matchesOriginalException(visibleResult, metadata, focus) ? visibleResult : undefined;
    const receipt = visibleResult?.originalReceipt?.ticket.tenantId === focus.tenantId && ticketsOriginalReceiptReference(visibleResult)
      ? visibleResult.originalReceipt : undefined;
    return <section className={styles.stack} aria-busy={busy} aria-label={text("原工单事项", "Original ticket item")}>
      <div className={styles.actions}>
        <Button onClick={() => goToHistory(retained && ticketsHistoryWithoutFocus(retained), taskId)}>
          {text("查看原任务记录", "View original task record")}</Button>
        <ActionButton intent="review" label={text("重新核对此原事项", "Check this original item again")} disabled={busy || !focusScope()}
          onAction={() => readTask(taskId)} />
      </div>
      {busy && !item && <p role="status">{text("正在核对原工单事项…", "Checking the original ticket item…")}</p>}
      {!busy && !item && (focusIssue || failed || expiredTaskId) && <Alert type="warning" title={failed === "denied"
        ? text("当前无权读取所选原任务。", "The selected original task is not accessible.")
        : focusIssue === "denied" ? text("当前无权读取所选原事项。", "The selected original item is not accessible.")
        : focusIssue === "scope"
        ? text("当前范围无法查看此原事项。", "This original item is unavailable in the current scope.")
        : focusIssue === "changed" ? text("原事项已处理、失效或修订发生变化。", "This original item is no longer open at the linked revision.")
          : expiredTaskId ? text("上次核对已到期。", "The last check has expired.")
            : text("原事项暂无法核对。", "The original item could not be checked.")} />}
      {recorded?.decision && <TicketDecisionRecord approval={recorded} locale={locale} />}
      {recorded?.status === "PENDING_CONFIRMATION" && <section aria-label={text("原提案记录", "Original proposal record")}>
        <h3>{text("原提案记录", "Original proposal record")}</h3>
        <p><code>{recorded.proposalId}</code> · v{recorded.proposalRevision}</p>
        <p>{text("提案对应原工单", "Original ticket for this proposal")} <code>{recorded.original.command.ticketId}</code>
          {' · '}{text("工单修订", "Ticket revision")} {recorded.original.command.expectedRevision}</p>
      </section>}
      {exception && <section aria-label={text("原步骤记录", "Original step record")}>
        <h3>{text("原步骤记录", "Original step record")}</h3>
        <p>{text("原运行", "Original run")} <code>{exception.runId}</code>
          {' · '}{text("原步骤", "Original step")} <code>{exception.step.stepId}</code> · v{exception.step.revision}</p>
        <p>{exception.step.status === "unknown" ? text("原步骤仍待核对。", "The original step still needs verification.")
          : exception.step.status === "succeeded" ? text("原步骤已记录成功。", "The original step recorded success.")
          : text("原步骤已记录失败。", "The original step recorded failure.")}</p>
        {receipt && metadata ? <>
          <p>{text("业务原收据", "Original business receipt")} <code>{receipt.operationId}</code> · {receipt.ticket.state} · v{receipt.ticket.revision}</p>
          {originalTicketAction(metadata, exception)}
        </> : <p>{text("未核到该步骤的业务收据，不能据此认定未执行或可重试。",
          "No business receipt was verified for this step. That does not establish that it never ran or can be retried.")}</p>}
      </section>}
      {item && <>
        <h3>{item.kind === "approval" ? text("待确认原提案", "Original pending proposal") : text("原步骤结果待核对", "Unresolved original step")}</h3>
        <p><code>{item.id}</code> · v{item.revision}
          {item.expiresAt && <> · <time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleString(locale)}</time></>}</p>
        {approval && <p>{text("提案对应原工单", "Original ticket for this proposal")} <code>{approval.original.command.ticketId}</code>
          {' · '}{text("工单修订", "Ticket revision")} {approval.original.command.expectedRevision}</p>}
        {item.kind === "exception" && <p>{text("原步骤结果尚未确认。", "The original step outcome has not been confirmed.")}
          {result && <> · {text("原运行", "Original run")} <code>{result.runId}</code></>}</p>}
        {receipt && <p>{text("业务原收据", "Original business receipt")} <code>{receipt.operationId}</code>
          {' · '}{receipt.ticket.state} · v{receipt.ticket.revision}</p>}
        {metadata && result && originalTicketAction(metadata, result)}
      </>}
    </section>;
  }
  return <div className={styles.stack} aria-busy={busy} data-tickets-ai-observation="tasks">
    <p>{text("仅查看当前成员受权的工单任务。读取轨迹不会执行动作；未取得原记录时不能推断未消耗。", "View ticket tasks authorized for the current member. Reading history does not execute actions. Missing records do not prove no consumption.")}</p>
    {taskId ? <div className={styles.actions}>
      <Button onClick={() => goToHistory(retained)}>{text("返回本人任务", "Back to my tasks")}</Button>
      <ActionButton intent="review" label={text("重新读取原任务", "Read original task again")} disabled={busy} onAction={() => readTask(taskId)} />
    </div> : <div className={styles.actions}>
      <SearchField label={text("搜索任务编号或场景", "Search task ID or scene")} placeholder={text("任务编号或场景", "Task ID or scene")}
        value={searchDraft} disabled={busy} onValueChange={value => updateSearchDraft(value.slice(0, 160))} onSearch={findTasks}
        onClear={() => { updateSearchDraft(""); if (retained?.filters.query) findTasks(""); }} />
      <DatePicker.RangePicker showTime allowEmpty={[true, true]} value={range} disabled={busy} onChange={value => {
        changeFilters(); setRange(value); setInvalid(false);
        setDates({ from: value?.[0]?.isValid() ? value[0].toISOString() : undefined,
          before: value?.[1]?.isValid() ? value[1].toISOString() : undefined });
      }} aria-label={text("任务创建时间范围", "Task creation time range")}
        placeholder={[!range && from ? new Date(from).toLocaleString(locale) : text("创建起点", "Created from"),
          !range && before ? new Date(before).toLocaleString(locale) : text("创建终点（不含）", "Created before (exclusive)")]} />
      {!range && (from || before) && <Button disabled={busy} onClick={() => {
        changeFilters(); setDates({ from: undefined, before: undefined }); setInvalid(false);
      }}>{text("清除已保存的时间筛选", "Clear saved time filter")}</Button>}
      <Select allowClear aria-label={text("任务状态", "Task status")} value={status} disabled={busy} options={AI_TASK_STATUSES_DRAFT.map(value => ({ value, label: statusNames[value][en ? 1 : 0] }))}
        onChange={value => { changeFilters(); setStatus(value as typeof status); }} />
      <Button disabled={busy} onClick={() => findTasks(searchDraft)}>{text("查询本人任务", "Find my tasks")}</Button>
    </div>}
    {invalid && <Alert type="error" title={text("请填写带时区的有效起止时间", "Enter valid times with a timezone")} />}
    {busy && !taskId && <p role="status">{text("正在核对原任务…", "Checking original tasks…")}</p>}
    {failed && !invalid && <Alert type="warning" title={failed === "denied"
      ? text("当前无权读取原任务记录", "Original task history is not accessible") : text("当前轨迹不可读", "Task history is unavailable")}
      description={text("核对当前身份、权限和原数据。尚未取得记录不是空任务或可重做的证明。", "Check current identity, access and original data. An unavailable record is not proof of an empty task or permission to repeat it.")}
      action={!taskId && retained && !filtersChanged && <ActionButton intent="review" label={text("重新读取", "Read again")} disabled={busy}
        onAction={() => load(retained)} />} />}
    {filtersChanged && <p role="status">{text("筛选已改变，请重新查询。", "Filters changed. Run the query again.")}</p>}
    {!taskId && retained?.restarted && <p role="status">{text("原分页已失效或发生变化，按同一筛选从第一页读取。", "The original page changed or expired. Reading the first page with the same filters.")}</p>}
    {listExpired && <Alert type="warning" title={text("部分原任务或续页已到期，请重新查询。", "Some original tasks or the next page have expired. Run the query again.")}
      action={listRead && <ActionButton intent="review" label={text("重新查询", "Run query again")} disabled={busy} onAction={() => load(listRead.view)} />} />}
    {page && (!listExpired || !!page.items.length) && <>
      {!page.items.length && <p>{text("此受权范围和时间内尚无任务。", "No tasks were found in this authorized scope and time range.")}</p>}
      <Table rowKey="taskId" dataSource={page.items} pagination={false} columns={[
        { title: text("原任务", "Original task"), dataIndex: "taskId", render: (value: string) => <code>{value}</code> },
        { title: text("状态", "Status"), dataIndex: "status", render: (value: typeof AI_TASK_STATUSES_DRAFT[number]) => statusNames[value][en ? 1 : 0] },
        { title: text("创建时间", "Created at"), dataIndex: "createdAt", render: (value: string) => new Date(value).toLocaleString(locale) },
        { title: text("操作", "Action"), key: "actions", render: (_, item) => <Button disabled={busy} onClick={() => {
            if (!listRead || !projectList(listRead)?.items.some(row => row.taskId === item.taskId && row.revision === item.revision))
              return;
            goToHistory(listRead.view, item.taskId);
          }}>{text("读取轨迹与原结果", "Read history and original result")}</Button> }
      ]} />
      <p className={styles.meta}>{text("当前页按最近更新时间排列；创建时间按本机时区选择，终点不含。", "This page is ordered by last update. Creation times use your local timezone; the end is exclusive.")}</p>
      {listRead && <div className={styles.actions}>
        {!!listRead.view.anchors.length && <Button disabled={busy} onClick={() => {
          if (!listCurrent(listRead)) return;
          const anchors = listRead.view.anchors.slice(0, -1);
          const previous = anchors.at(-1);
          if (previous && previous.until <= performance.now())
            goToHistory({ filters: listRead.view.filters, anchors: [], restarted: true });
          else goToHistory({ ...listRead.view, anchors, restarted: false });
        }}>{text("上一页", "Previous page")}</Button>}
        {page.nextCursor && <Button disabled={busy} onClick={() => {
          const next = listRead.window.next;
          if (next && next.cursor === projectList(listRead)?.nextCursor) goToHistory({ ...listRead.view,
            anchors: [...listRead.view.anchors, next], restarted: false });
        }}>{text("下一页", "Next page")}</Button>}
      </div>}
    </>}
    {expiredTaskId && <Alert type="warning" title={text("原详情已到期，请重新读取此任务。", "Read this original task again to see its current details.")}
      action={!taskId && <ActionButton intent="review" label={text("重新读取原任务", "Read original task again")} disabled={busy}
        onAction={() => readTask(expiredTaskId)} />} />}
    {detailVisible && metadata && !result && <Alert type="warning" title={text("已核对原任务摘要；原结果当前不可读", "Original task summary verified; result unavailable")}
      description={<><code>{metadata.taskId}</code> · {statusNames[metadata.status][en ? 1 : 0]} · <time dateTime={metadata.updatedAt}>
        {new Date(metadata.updatedAt).toLocaleString(locale)}</time></>} />}
    {detailVisible && metadata && !result && approval?.decision && <TicketDecisionRecord approval={approval} locale={locale} />}
    {detailVisible && result && <section className={styles.stack} aria-label={text("原任务轨迹", "Original task history")}>
      <h3>{text("原任务轨迹", "Original task history")}</h3>
      <p>{text("原工具", "Original tool")} <code>{TICKETS_START_TOOL.code}</code> · v{TICKETS_START_TOOL.version}</p>
      {source?.binding && <p>{text("事实来源", "Fact source")}：core:example-tickets:ticket · <code>{source.binding.original.fact.id}</code> · {text("原版本", "Original revision")} {source.binding.original.fact.revision}
        <br />{source.binding.original.fact.subject}</p>}
      {approval ? <p>{text("批准对象", "Approval target")}：<code>{approval.proposalId}</code> · v{approval.proposalRevision} · {approval.status}
        <br />{approval.decision ? text(`原人类决定：${approval.decision.decision === "approved" ? "批准" : "拒绝"}；有效期至 ${new Date(approval.decision.expiresAt).toLocaleString(locale)}`,
          `Original human decision: ${approval.decision.decision}; expires ${new Date(approval.decision.expiresAt).toLocaleString(locale)}`)
          : text("尚无已记录的人类决定。准备不是批准。", "No human decision is recorded. Preparation is not approval.")}</p>
        : <p>{result.step ? text("原批准记录当前不可读。", "The original approval record is unavailable.")
          : text("原任务尚未登记待批准步骤。", "No approval step has been registered for this task.")}</p>}
      <TicketsAiOriginalUsage result={result} />
      {metadata && originalTicketAction(metadata, result)}
      <ActionButton intent="review" label={text("读取本任务脱敏诊断", "Read this task's redacted diagnostics")} disabled={busy} onAction={() => withDisplayedDetail(result.taskId, async read => {
        if (!metadata || metadata.taskId !== result.taskId) throw Error("AI_SCOPE_CHANGED");
        setDiagnostics(undefined); setDiagnosticsFailed(false);
        const snapshot = await optionalOriginalRead(read, () => consume("taskDiagnostics", { taskId: result.taskId }, read));
        const verified = await recheckDisplayedDetail(metadata, read);
        if (!snapshot || !verified) {
          setDiagnosticsFailed(true);
          throw new LinkedTaskReadUnavailable("AI_RESOURCE_UNAVAILABLE");
        }
        setDiagnostics(snapshot);
      })} />
      {diagnosticsFailed && <Alert type="warning" title={text("原诊断暂无法读取", "Original diagnostics are unavailable")} />}
      {diagnostics && <section aria-label={text('本任务脱敏诊断', 'Redacted task diagnostics')}>
        <p>{text('仅本进程有限观察，采样默认关闭；重启或缺样本不证明未执行，关联标识不能授权或恢复动作。',
          'A bounded process observation with sampling off by default. Restarts and missing samples do not prove no execution; correlation IDs cannot authorize or recover actions.')}</p>
        {!diagnostics.observations.length && <p>{text('尚无本对象的受权样本。', 'No authorized sample is available for this object.')}</p>}
        <ul>{diagnostics.observations.map((row, index) => <li key={`${row.correlationId}:${index}`}><code>{row.correlationId}</code> · {row.state} · {row.error}
          {' · '}{new Date(row.observedAt).toLocaleString(locale)}</li>)}</ul>
        {diagnostics.truncated && <p>{text('仅显示最近20条，不能当作完整任务账。', 'Only the latest 20 observations are shown, not the complete task ledger.')}</p>}
      </section>}
      <ActionButton intent="review" label={text("复制脱敏任务摘要", "Copy redacted task summary")} disabled={busy} onAction={() => withDisplayedDetail(result.taskId, async read => {
        const latest = await consume("result", { taskId: result.taskId }, read);
        if (JSON.stringify(latest) !== JSON.stringify(result)) throw Error("Original task changed");
        // 复制前重新受权；不复制事实正文、完整事件载荷、提示词或供应商数据。
        const summary = { format: "zelo-ticket-task-observation-1", taskId: latest.taskId, taskStatus: latest.taskStatus,
          tool: TICKETS_START_TOOL, business: latest.business, taskReconciliationRequired: latest.taskReconciliationRequired,
          resources: latest.resources ?? null, originalReceipt: latest.originalReceipt ? { operationId: latest.originalReceipt.operationId,
            ticketId: latest.originalReceipt.ticket.id, revision: latest.originalReceipt.ticket.revision, state: latest.originalReceipt.ticket.state } : null,
          execution: "read_only_no_dispatch" };
        read.check(); await navigator.clipboard.writeText(JSON.stringify(summary, null, 2)); read.check();
      })} />
      {result.originalReceipt && <p>{text("业务原收据", "Original business receipt")}：<code>{result.originalReceipt.operationId}</code> · {result.originalReceipt.ticket.state} · v{result.originalReceipt.ticket.revision}</p>}
    </section>}
    {detailVisible && eventRetryCursor !== undefined && <Alert type="warning" title={text("原事件当前不可读", "Original events are unavailable")}
      action={metadata && <ActionButton intent="review" label={text("重新读取原事件", "Read original events again")} disabled={busy}
        onAction={() => readEventPage(metadata, eventRetryCursor)} />}
      description={text("当前权限、历史任务政策或数据可能不支持事件读取；没有补授权限或重发动作。已核的原收据单独显示。", "Current access, historical task policy or data may not permit event reads. No permission was added and no action was retried. Verified original receipts remain separate.")} />}
    {events && ("events" in events ? <section aria-label={text("原任务事件", "Original task events")}>
      <ol>{events.events.map(event => <li key={event.cursor}>{new Date(event.occurredAt).toLocaleString(locale)} · <code>{event.type}</code> · {event.type === "task.transition" ? statusNames[event.data.to][en ? 1 : 0]
        : event.type === "step.changed" ? `${event.data.status} · ${event.data.reason}` : text("已记录原事件", "Original event recorded")}</li>)}</ol>
      {events.hasMore && metadata && metadata.taskId === events.taskId && <ActionButton intent="review" label={text("继续读取事件", "Read more events")}
        disabled={busy} onAction={() => readEventPage(metadata, events.nextCursor)} />}
    </section> : <Alert type="warning" title={events.reason === "unsupported_version"
      ? text("当前版本无法读取此原事件。", "This version cannot read these original events.")
      : text("原事件续读位置已失效。", "The original event continuation has expired.")}
      action={metadata && eventRead?.after !== "0" && events.reason === "cursor_expired" && <ActionButton intent="refresh"
        label={text("从原事件首页重读", "Read again from the first event page")} disabled={busy}
        onAction={() => readEventPage(metadata, "0")} />} />)}
  </div>;
}

export function TicketsAiOriginalUsage({ result }: { result: Result }) {
  const { locale } = useLocale(), en = locale === "en-US", text = (zh: string, english: string) => en ? english : zh;
  return <section className={styles.stack} aria-label={text("原任务成本与资源", "Original task cost and resources")}>
    <h3>{text("原任务成本与资源", "Original task cost and resources")}</h3>
    <p>{text("原任务", "Original task")} <code>{result.taskId}</code> · {statusNames[result.taskStatus][en ? 1 : 0]}</p>
    <p>{text("业务结果", "Business result")}：{result.business === "committed" ? text("原工单收据已确认", "Original ticket receipt confirmed") : text("尚未确认提交", "Commit not confirmed")}</p>
    {result.taskReconciliationRequired && <Alert type="warning" title={text("原任务仍需核对", "Original task requires reconciliation")}
      description={text("已保留原键及资源预留。取消、超时和缺回执不表示回滚或可重新执行。", "Keep the original key and reservations. Cancellation, timeout and missing receipts do not mean rollback or permission to execute again.")} />}
    {result.resources ? <ul>{result.resources.map(row => <li key={row.kind}>{({ steps: text("累计步骤", "Cumulative steps"), calls: text("模型调用额度", "Model call allowance"),
      active_ms: text("累计活动毫秒", "Cumulative active milliseconds"), output_bytes: text("累计输出字节", "Cumulative output bytes") })[row.kind]}：
      {row.consumed} / {row.maximum} · {text("仍预留", "Reserved")} {row.reserved}</li>)}</ul> : <p>{text("原累计资源未读到，不能按零计算。", "Original cumulative resources are unavailable; they are not zero.")}</p>}
    <p>{text("本工单工具不调用模型；没有平台模型扣费或 Token 收据。Task 活动时间与输出字节来自原累计账，不是模型金额或业务金额。", "This ticket tool does not call a model; there is no platform model charge or token receipt. Task time and bytes come from the original cumulative ledger, separately from model charges and business money.")}</p>
    <p>{text("业务金额：此工单动作不涉及金额。供应商账单不由页面估算。", "Business money: this ticket action has no monetary operation. The page does not estimate provider charges.")}</p>
  </section>;
}
