/** 受权自动化管理：草稿/不可变发布/原实例与通知分开。刷新只读，推进和恢复均为显式单次请求。 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Bell, Plus, Search } from "lucide-react";
import { PageHeading, QueryState, resolveAdminBrandName } from "../../shell";
import { ActionButton, Alert, Button, ConfirmAction, ContentTransition, DataTableStatus, DataTableText, EmptyScene, ListSection, Result, Table, Tabs } from "../../components/ui";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { AUTOMATION_PAGE_PATH, canManageAutomation, useAutomationApi, type Rule, type ExecutionRow } from "./client";
import { AutomationRuleForm } from "./RuleForm";
import { reasonLabels, useAutomationText } from "./labels";
import { ExecutionBadge, localTime, RuleList, RunView } from "./AutomationViews";
import type { AutomationExecutionSummary, AutomationWorkerResult } from "@rental-os/platform-contracts/automation";
import type { PlatformEventSummary } from "@rental-os/platform-contracts/events";
import { AUTOMATION_REQUEST_SCHEMAS, AutomationExecutionIdSchema, AutomationRuleIdSchema } from "@rental-os/core-contracts/automation/http";
import styles from "./Automation.module.css";

function useAutomationCommand() {
  const runtime = useAdminRuntime(), epoch = runtime.currentSessionEpoch(), text = useAutomationText();
  const pending = useRef<Promise<unknown> | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const lifetime = useRef(0), mounted = useRef(true), session = runtime.getSession();
  const subject = JSON.stringify([session.tenant?.tenantId, session.user?.tenantId, session.user?.id]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; lifetime.current += 1; }; }, []);
  const isCurrent = useCallback(() => {
    const value = runtime.getSession();
    return mounted.current && runtime.currentSessionEpoch() === epoch && value.sessionVerified && canManageAutomation(value.user)
      && JSON.stringify([value.tenant?.tenantId, value.user?.tenantId, value.user?.id]) === subject;
  }, [epoch, runtime, subject]);
  const run = <T,>(work: (assertCurrent: () => void) => Promise<T>, accept?: (result: T) => Promise<void> | void): Promise<unknown> => {
    if (!isCurrent()) return Promise.reject(new Error(text("会话已变化，请重新打开", "Session changed. Reopen this page.")));
    if (pending.current) return pending.current;
    const started = lifetime.current, active = () => isCurrent() && lifetime.current === started;
    const assertCurrent = () => { if (!active()) throw new Error("session_changed"); };
    setBusy(true); setError(undefined);
    const request = Promise.resolve().then(() => { assertCurrent(); return work(assertCurrent); })
      .then(async result => { assertCurrent(); await accept?.(result); return result; })
      .catch(error => { if (active()) setError(text("操作结果未确认，请刷新原记录核对。", "The outcome is unconfirmed. Refresh the original record.")); throw error; })
      .finally(() => { pending.current = null; if (active()) setBusy(false); });
    pending.current = request; return request;
  };
  return { run, busy, error, isCurrent };
}

const DesignPreview = import.meta.env.DEV && typeof window !== "undefined"
  && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
  ? lazy(() => import("./AutomationExamples")) : null;
const executionPath = (id: string) => `${AUTOMATION_PAGE_PATH}/executions/${encodeURIComponent(id)}`;
const rulePath = (id: string) => `${AUTOMATION_PAGE_PATH}/rules/${encodeURIComponent(id)}`;

function readReprocessOperation(key: string): string | null | undefined {
  try {
    const value = localStorage.getItem(key);
    if (value !== null) AUTOMATION_REQUEST_SCHEMAS.Reprocess.parse(JSON.parse(value));
    return value;
  } catch { return undefined; }
}
function Reprocess({ execution }: { execution: AutomationExecutionSummary }) {
  const api = useAutomationApi(), runtime = useAdminRuntime(), text = useAutomationText(), navigate = useNavigate();
  const command = useAutomationCommand(), [candidate, setCandidate] = useState<Rule>();
  const key = JSON.stringify(["automation-reprocess", runtime.getSession().user?.tenantId, runtime.getSession().user?.id, execution.id]);
  const [operation, setOperation] = useState(() => readReprocessOperation(key));
  const currentCandidate = useRef(candidate); currentCandidate.current = candidate;
  useEffect(() => {
    const refresh = () => { if (command.isCurrent()) setOperation(readReprocessOperation(key)); };
    const onStorage = (event: StorageEvent) => { if (event.key === key || event.key === null) refresh(); };
    window.addEventListener("storage", onStorage); refresh();
    return () => window.removeEventListener("storage", onStorage);
  }, [command.isCurrent, key]);
  const terminal = ["success", "failed", "denied", "cancelled", "skipped"].includes(execution.state);
  if (!execution.eventId || !terminal) return null;
  return <ListSection title={text("按新版本处理", "Process with a new version")}>
    <p className={styles.note}>{text("仅在原结果已明确且七天重放期内，明确创建新版本实例。历史实例保留。", "Create a new-version run only after the original outcome is known and within seven days. The original run remains.")}</p>
    {command.error && <Alert type="warning" title={command.error} />}
    {operation === undefined && <Alert type="warning" title={text("原请求记录不可读，暂不能创建新版本实例。", "The original request record is unreadable. Creating a new-version run is disabled.")} />}
    {!navigator.locks && <Alert type="warning" title={text("当前浏览器无法安全协调多个页面，暂不能创建新版本实例。", "This browser cannot safely coordinate multiple pages. Creating a new-version run is disabled.")} />}
    {operation != null && <Alert type="warning" title={text("请求定位已保留；只读原请求结果。", "The request reference is retained. Read its original result.")}
      description={<ActionButton variant="secondary" label={text("核对新版本请求", "Check original request")} disabled={command.busy}
        onAction={() => command.run(async () => {
          const prior = readReprocessOperation(key); setOperation(prior);
          if (prior == null) throw new Error("original_request_missing");
          const result = await api.reprocessResult(execution.id, AUTOMATION_REQUEST_SCHEMAS.Reprocess.parse(JSON.parse(prior)));
          if (result.state !== "recorded") throw new Error("original_result_unknown");
          return AutomationExecutionIdSchema.parse(result.id);
        }, id => { navigate(executionPath(id)); })} />} />}
    <ActionButton variant="secondary" label={text("读取当前发布版", "Read current publication")} disabled={command.busy}
      onAction={() => command.run(() => api.rule(execution.ruleId), value => { setCandidate(value); })} />
    {candidate && (candidate.enabled && candidate.publishedVersion! > execution.ruleVersion && candidate.publishedHash ? <div className={styles.actions}>
      <span>{candidate.name} · v{candidate.publishedVersion}</span>{operation === null && <ConfirmAction tone="neutral" disabled={command.busy || !navigator.locks}
        label={text("确认按新版本处理", "Confirm new-version run")} onConfirm={() => command.run(async assertCurrent => {
          if (!navigator.locks) throw new Error("original_request_lock_unavailable");
          return navigator.locks.request(key, { mode: "exclusive" }, async () => {
            assertCurrent();
            if (currentCandidate.current !== candidate) throw new Error("original_request_requires_review");
            const prior = readReprocessOperation(key); setOperation(prior);
            if (prior !== null) throw new Error("original_request_requires_read");
            const saved = AUTOMATION_REQUEST_SCHEMAS.Reprocess.parse({ requestId: crypto.randomUUID(),
              version: candidate.publishedVersion, definitionHash: candidate.publishedHash });
            const reference = JSON.stringify(saved);
            localStorage.setItem(key, reference); setOperation(reference);
            if (readReprocessOperation(key) !== reference) throw new Error("original_request_storage_unavailable");
            const result = await api.reprocess(execution.id, saved);
            // 成功后仍保留最小原请求定位，阻止另一已等待的页面为同次确认生成新键。
            // 后续版本从本次创建的实例继续；本地引用不代替服务端原结果与权限。
            return AutomationExecutionIdSchema.parse(result.id);
          });
        }, id => { navigate(executionPath(id)); })} />}</div>
      : <p>{text("当前没有可用的新发布版本。", "No eligible newer publication is available.")}</p>)}
  </ListSection>;
}

function ExecutionDetail({ id }: { id: string }) {
  const api = useAutomationApi(), runtime = useAdminRuntime(), text = useAutomationText(), navigate = useNavigate(), command = useAutomationCommand();
  const detail = useQuery({ queryKey: ["automation", runtime.currentSessionEpoch(), "execution", id], queryFn: ({ signal }) => api.execution(id, signal),
    meta: { liveRefresh: false }, refetchOnWindowFocus: false });
  const row = detail.isError ? undefined : detail.data;
  const refresh = () => detail.refetch({ throwOnError: true });
  const act = (action: "cancel" | "reconcile" | "resume") => command.run(() => api.executionAction(id, action), async () => { await refresh(); });
  return <div className={styles.stack}><div className={styles.runToolbar}><Button type="text" icon={<ArrowLeft size={16} />} onClick={() => navigate(`${AUTOMATION_PAGE_PATH}?view=executions`)}>{text("返回执行列表", "Back to runs")}</Button>
    <div className={styles.actions}>{row && <Button icon={<ArrowUpRight size={16} />} onClick={() => navigate(rulePath(row.ruleId))}>{text("查看当前规则", "View current rule")}</Button>}
    <ActionButton variant="secondary" label={text("刷新原记录", "Refresh original record")} onAction={refresh} />
    </div></div>
    {command.error && <Alert type="error" title={command.error} />}
    <QueryState loading={detail.isPending} error={detail.error} onRetry={refresh}>{row && <>
      <RunView row={row} checkAction={
        row.recovery === "read_original_result" && ["unknown", "manual", "cancel_requested"].includes(row.state) && <ActionButton icon={<Search size={16} />}
          label={text("安排原结果核对", "Schedule result check")} disabled={command.busy} onAction={() => act("reconcile")} />
      } footerActions={<>
        {row.recovery !== "read_original_result" && ["manual", "waiting_approval"].includes(row.state)
          && ["dependency_unavailable", "preparation_changed", "approval_required"].includes(row.reason) && <ConfirmAction tone="neutral"
            label={text("继续未派发实例", "Resume unsubmitted run")} disabled={command.busy} onConfirm={() => act("resume")} />}
        {!["success", "failed", "denied", "cancelled", "skipped", "cancel_requested"].includes(row.state) && <ConfirmAction
          label={text("请求取消", "Request cancellation")} disabled={command.busy} onConfirm={() => act("cancel")} />}
      </>} />
      <Reprocess execution={row} />
    </>}</QueryState></div>;
}

function RuleEditor({ id }: { id?: string }) {
  const api = useAutomationApi(), runtime = useAdminRuntime(), text = useAutomationText(), navigate = useNavigate(), cache = useQueryClient();
  const epoch = runtime.currentSessionEpoch(), command = useAutomationCommand();
  const [created, setCreated] = useState<Rule>();
  const catalog = useQuery({ queryKey: ["automation", epoch, "catalog"], queryFn: ({ signal }) => api.catalog(signal), meta: { liveRefresh: false } });
  const ruleKey = ["automation", epoch, "rule", id];
  const rule = useQuery({ queryKey: ruleKey, queryFn: ({ signal }) => api.rule(id!, signal), enabled: Boolean(id),
    staleTime: Infinity, refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const onSaved = async (result: Rule) => {
    cache.setQueryData(["automation", epoch, "rule", result.id], result);
    await cache.invalidateQueries({ queryKey: ["automation", epoch, "rules"] });
    if (!id) setCreated(result);
  };
  const current = id ? rule.data : created;
  const back = <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => navigate(AUTOMATION_PAGE_PATH)}>{text("返回规则列表", "Back to rules")}</Button>;
  const controls = <div className={styles.actions}>{back}
    {current?.enabled && <ConfirmAction label={text("停用规则", "Disable rule")} disabled={command.busy}
      onConfirm={() => command.run(() => api.disable(current), async () => {
        if (id) await rule.refetch({ throwOnError: true });
        else { setCreated(undefined); navigate(AUTOMATION_PAGE_PATH); }
        await cache.invalidateQueries({ queryKey: ["automation", epoch, "rules"] });
      })} />}</div>;
  const loading = catalog.isPending || Boolean(id && rule.isPending);
  return <div className={styles.stack}>
    {(loading || catalog.error || rule.error) && back}
    {command.error && <Alert type="error" title={command.error} />}
    <QueryState loading={loading} error={catalog.error ?? rule.error}
      onRetry={async () => { await catalog.refetch({ throwOnError: true }); if (id) await rule.refetch({ throwOnError: true }); }}>
      {catalog.data && (!id || rule.data) && <AutomationRuleForm key={`${current?.id ?? "new"}:${current?.revision ?? 0}`}
        navigation={catalog.error || rule.error ? null : controls} rule={current} catalog={catalog.data} onSaved={onSaved}
        onViewRuns={() => navigate(`${AUTOMATION_PAGE_PATH}?view=executions${current ? `&ruleId=${encodeURIComponent(current.id)}` : ""}`)} />}
    </QueryState></div>;
}

function Overview() {
  const api = useAutomationApi(), runtime = useAdminRuntime(), text = useAutomationText(), location = useLocation(), navigate = useNavigate();
  const epoch = runtime.currentSessionEpoch(), command = useAutomationCommand(), cache = useQueryClient();
  const params = new URLSearchParams(location.search);
  const requested = params.get("view"), view = ["rules", "executions", "events", "inbox"].includes(requested ?? "") ? requested! : "rules";
  const ruleId = view === "executions" ? AutomationRuleIdSchema.safeParse(params.get("ruleId")).data : undefined;
  const cursorKey = ruleId ? `executions:${ruleId}` : view;
  const [cursors, setCursors] = useState<Record<string, string[]>>({}), cursor = cursors[cursorKey]?.at(-1);
  const [advance, setAdvance] = useState<AutomationWorkerResult>();
  const state = useQuery({ queryKey: ["automation", epoch, "state"], queryFn: ({ signal }) => api.state(signal), meta: { liveRefresh: false } });
  const rules = useQuery({ queryKey: ["automation", epoch, "rules", cursor], enabled: view === "rules", queryFn: ({ signal }) => api.rules(cursor, signal) });
  const executions = useQuery({ queryKey: ["automation", epoch, "executions", cursor, ruleId], enabled: view === "executions", queryFn: ({ signal }) => api.executions(cursor, ruleId, signal) });
  const events = useQuery({ queryKey: ["automation", epoch, "events", cursor], enabled: view === "events", queryFn: ({ signal }) => api.events(cursor, signal) });
  const inbox = useQuery({ queryKey: ["automation", epoch, "inbox", cursor], enabled: view === "inbox", queryFn: ({ signal }) => api.inbox(cursor, signal) });
  const selected = view === "rules" ? rules : view === "executions" ? executions : view === "events" ? events : inbox;
  const refresh = async () => { await cache.invalidateQueries({ queryKey: ["automation", epoch] }, { throwOnError: true }); };
  const pager = <div className={styles.actions}><Button disabled={!cursor} onClick={() => setCursors(value => ({ ...value, [cursorKey]: value[cursorKey]?.slice(0, -1) ?? [] }))}>{text("上一页", "Previous")}</Button>
    <Button disabled={!selected.data?.nextCursor || selected.isFetching} onClick={() => setCursors(value => ({ ...value, [cursorKey]: [...(value[cursorKey] ?? []), selected.data!.nextCursor!] }))}>{text("下一页", "Next")}</Button></div>;
  return <div className={styles.stack}>
    <div className={`${styles.overviewBar} page-toolbar-view`}>
    <Tabs className="uxd-section-tabs" activeKey={view} onChange={key => navigate(`${AUTOMATION_PAGE_PATH}?view=${key}`)} items={[
      { key: "rules", label: text("规则", "Rules") }, { key: "executions", label: text("执行记录", "Runs") },
      { key: "events", label: text("来源事件", "Events") }, { key: "inbox", label: text("我的通知", "My notifications") }
    ]} />
    <QueryState loading={state.isPending} error={state.error} onRetry={() => state.refetch()}>{state.data && <div className={styles.actions}>
      <DataTableStatus variant="soft" tone={state.data.worker === "running" && !state.data.paused ? "success" : state.data.paused ? "warning" : "neutral"}>
        {state.data.worker === "disabled" ? text("后台调度未启用", "Scheduler disabled")
          : state.data.worker === "running" ? text("后台调度运行中", "Scheduler running") : text("后台调度已停止", "Scheduler stopped")}
        {state.data.paused ? ` · ${text("已暂停派发", "Paused")}` : ""}
      </DataTableStatus>
      <div className={styles.actions}>
        <ConfirmAction tone="neutral" label={text("推进一轮", "Advance one cycle")} disabled={command.busy || state.data.paused}
          onConfirm={() => command.run(api.advance, async result => { setAdvance(result); await refresh(); })} />
        <ConfirmAction tone="neutral" label={state.data.paused ? text("恢复派发", "Resume dispatch") : text("暂停派发", "Pause dispatch")}
          disabled={command.busy} onConfirm={() => command.run(() => api.pause(!state.data!.paused), refresh)} />
      </div></div>}</QueryState>
    </div>
    {command.error && <Alert type="error" title={command.error} />}
    {advance && <p className={styles.note}>{text("本轮已领取", "Claimed this cycle")} {advance.claimed} · {text("原结果核对", "Result checks")} {advance.reconciled}
      · {text("已确认成功", "Confirmed success")} {advance.succeeded} · {text("待后续处理", "Deferred")} {advance.deferred}</p>}
    <ContentTransition value={cursorKey}>
    <QueryState loading={selected.isPending} error={selected.error} onRetry={() => selected.refetch()}>
      {view === "rules" && <RuleList rows={rules.data?.rows ?? []} partial={Boolean(cursor || rules.data?.nextCursor)}
        refresh={refresh} refreshing={rules.isFetching}
        create={<Button type="primary" icon={<Plus size={16}/>} onClick={() => navigate(`${AUTOMATION_PAGE_PATH}/new`)}>{text("新建规则", "New rule")}</Button>}
        actions={row => <>
          <Button type="link" onClick={() => navigate(rulePath(row.id))}>{text("查看与编辑", "View and edit")}</Button>
          {row.enabled && <ConfirmAction tone="neutral" label={text("停用", "Disable")} disabled={command.busy}
            onConfirm={() => command.run(() => api.disable(row), refresh)} />}
        </>} />}
      {view === "executions" && <>
        <div className={styles.sectionHead}>
          <h2>{ruleId ? text("本规则的执行记录", "Runs for this rule") : text("执行记录", "Runs")}</h2>
          <small>{text("本地时间", "Local time")}</small>
          {ruleId && <>
            <Button type="link" onClick={() => navigate(rulePath(ruleId))}>{text("返回规则", "Back to rule")}</Button>
            <Button type="link" onClick={() => navigate(`${AUTOMATION_PAGE_PATH}?view=executions`)}>{text("全部执行记录", "All runs")}</Button>
          </>}
        </div>
        <Table<ExecutionRow> rowKey="id" dataSource={executions.data?.rows ?? []} pagination={false} onRefresh={refresh} refreshing={executions.isFetching} sorting={false}
          locale={{ emptyText: <EmptyScene scene="empty" title={text("暂无执行记录", "No runs")} description={text("规则触发并登记后，执行实例与原结果状态会显示在此。", "Triggered automation runs and outcomes will appear here.")} /> }}
          columns={[
          { title: text("规则 / 执行编号", "Rule / run ID"), render: (_, row) => <DataTableText primary={row.ruleId} secondary={row.id} /> },
          { title: text("版本", "Version"), render: (_, row) => `v${row.ruleVersion}` },
          { title: text("登记时间", "Created"), dataIndex: "createdAt", render: localTime },
          { title: text("状态", "Status"), render: (_, row) => <ExecutionBadge state={row.state} /> },
          { title: text("原因", "Reason"), render: (_, row) => text(...reasonLabels[row.reason]) },
          { title: text("尝试", "Attempts"), render: (_, row) => `${row.attempt} / ${row.maxAttempts}` },
          { title: text("操作", "Action"), render: (_, row) => <Button type="link" onClick={() => navigate(executionPath(row.id))}>{text("查看详情", "View details")}</Button> }]} />
      </>}
      {view === "events" && <>
        <div className={styles.sectionHead}><h2>{text("来源事件", "Events")}</h2><small>{text("按当前租户获权范围列出", "Listed within authorized tenant scope")}</small></div>
        <Table<PlatformEventSummary> rowKey="id" dataSource={events.data?.rows ?? []} pagination={false} onRefresh={refresh} refreshing={events.isFetching} sorting={false}
          locale={{ emptyText: <EmptyScene scene="empty" title={text("暂无来源事件", "No source events")} description={text("业务与平台事件登记后将展示在此列表。", "Recorded business and platform events will appear here.")} /> }}
          columns={[
          { title: text("事件", "Event"), render: (_, row) => <DataTableText primary={`${row.type} v${row.version}`} secondary={row.sourceKind === "platform" ? `Platform / ${row.source}` : row.coreId} /> },
          { title: text("对象与版本", "Object and version"), render: (_, row) => `${row.objectType} · ${row.objectId} · v${row.objectVersion}` },
          { title: text("状态", "State"), render: (_, row) => <DataTableStatus variant="soft" tone={row.state === "recorded" ? "success" : row.state === "late" ? "warning" : "error"}>
            {({ recorded: text("已登记", "Recorded"), late: text("迟到", "Late"), sequence_gap: text("序号缺失", "Sequence gap"), unsupported_version: text("版本不兼容", "Unsupported version") })[row.state]}
          </DataTableStatus> },
          { title: text("发生时间", "Occurred"), dataIndex: "occurredAt", render: localTime },
          { title: text("关联标识", "Correlation"), render: (_, row) => <p className={styles.value}>{row.id}<br />{row.rootEventId}</p> }]} />
      </>}
      {view === "inbox" && <>
        <div className={styles.sectionHead}><h2>{text("我的通知", "My notifications")}</h2><small>{text("仅本人可见", "Visible only to you")}</small></div>
        <Table rowKey="id" dataSource={inbox.data?.rows ?? []} pagination={false} onRefresh={refresh} refreshing={inbox.isFetching} sorting={false}
          locale={{ emptyText: <EmptyScene scene="empty" title={text("暂无自动化通知", "No notifications")} description={text("由您委托执行的规则发送通知时，将显示在此处。", "Notifications sent by rules you delegated will appear here.")} /> }}
          columns={[
          { title: text("标题", "Title"), dataIndex: "title", render: (value: string, _, index: number) => <span className={styles.inboxTitle}>
            <span className="uxd-symbol" data-tone={index === 0 ? "violet" : "neutral"}><Bell size={16} aria-hidden /></span>
            <strong>{value}</strong>
          </span> },
          { title: text("内容", "Message"), render: (_, row) => <p className={styles.value}>{row.text}</p> },
          { title: text("送达时间", "Delivered"), dataIndex: "sentAt", render: localTime },
          { title: text("操作", "Action"), render: (_, row) => <Button type="link" onClick={() => navigate(executionPath(row.executionId))}>{text("查看来源", "View source")}</Button> }]} />
      </>}
      {(cursor || selected.data?.nextCursor) && pager}
    </QueryState></ContentTransition></div>;
}

export function AutomationPage() {
  const { user, tenant, sessionVerified } = useAdminSession(), runtime = useAdminRuntime(), text = useAutomationText(), { pathname, search } = useLocation();
  if (!sessionVerified || !canManageAutomation(user)) return <Result status="403" title={text("需要租户自动化管理权限", "Tenant automation permission required")} />;
  // A deliberate, local design review never mounts live queries or mutation controls.
  const example = new URLSearchParams(search).get("preview");
  if (DesignPreview && pathname === AUTOMATION_PAGE_PATH && (example === "rules" || example === "run")) {
    return <div className={styles.stack} key={runtime.currentSessionEpoch()}>
      <PageHeading brandName={resolveAdminBrandName(tenant, user)} title={example === "run" ? text("执行详情 · 只读示例", "Run details · Example") : text("自动化 · 只读示例", "Automation · Example")} />
      <Suspense fallback={<span>{text("正在加载示例", "Loading example")}</span>}><DesignPreview example={example} /></Suspense>
    </div>;
  }
  const rule = pathname.match(/^\/settings\/automation\/rules\/(rule_[a-f0-9-]{36})$/u);
  const execution = pathname.match(/^\/settings\/automation\/executions\/(auto_[a-f0-9-]{36})$/u);
  const page = rule ? <RuleEditor key={rule[1]} id={rule[1]} /> : execution ? <ExecutionDetail key={execution[1]} id={execution[1]} />
    : pathname === `${AUTOMATION_PAGE_PATH}/new` ? <RuleEditor /> : pathname === AUTOMATION_PAGE_PATH ? <Overview /> : <Result status="404" title="404" />;
  return <div className={styles.stack} key={runtime.currentSessionEpoch()}><PageHeading brandName={resolveAdminBrandName(tenant, user)} title={execution ? text("执行详情", "Execution details") : text("自动化", "Automation")} />{page}</div>;
}
