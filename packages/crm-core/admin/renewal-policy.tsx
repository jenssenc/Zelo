/** CRM 设置中的受控模板。只有组合宿主能提供此入口，模型和模板版本均由原服务读取。 */
import { useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { CorePage, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, UnsavedChangesGuard, useCoreRequest, useLocale,
  useOriginalTaskReadExpiry } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Checkbox, ConfirmAction, Form, FormSection, Input, QueryState, RecordFacts } from "@rental-os/platform-admin/ui";
import { CrmRenewalOperationsSchema, CrmRenewalPolicyChangeSchema, CrmRenewalPolicyReceiptSchema, CrmRenewalPolicySchema,
  CrmRenewalWatchPolicySchema, CrmRenewalWatchPolicyChangeSchema, type CrmRenewalWatchPolicy, type CrmRenewalWatchPolicyChange,
  type CrmRenewalPolicy, type CrmRenewalPolicyChange } from "@rental-os/crm-core/contracts";
import { taskTimeFromZone, taskWallTime } from "./task-schedule-time";

type Limits = NonNullable<CrmRenewalPolicy["limits"]>;
type Draft = Limits & { expiry: string };
// 早期策略未存补充标志。未启用补充时，服务器仍按原版本省略该字段。
function sameLimits(actual: Limits | null, expected: Limits) {
  if (!actual) return false;
  const { allowSupplements = false, ...limits } = expected;
  return (actual.allowSupplements ?? false) === allowSupplements
    && (Object.keys(limits) as (keyof typeof limits)[]).every(key => actual[key] === limits[key]);
}
const path = "/settings/renewal-policy";
const watchPath = path + "/watch";
const watchPeriods = [
  ["hourly", "每小时", "Hourly"], ["daily", "每天", "Daily"],
  ["weekly", "每周", "Weekly"], ["monthly", "每月", "Monthly"],
] as const;
const numeric = [
  ["wallMinutes", "交办总时限（分钟）", "Assignment duration (min)", 1440],
  ["queueSeconds", "排队上限（秒）", "Queue limit (s)", 3600],
  ["tenantConcurrency", "企业同时办理上限", "Tenant concurrency", 64],
  ["activeSeconds", "每个岗位运行上限（秒）", "Runtime per role (s)", 21600],
  ["contextBytes", "每次输入上限（字节）", "Input per call (bytes)", 1048576],
  ["outputTokens", "每次输出上限（tokens）", "Output per call (tokens)", 32768],
  ["outputBytes", "每个岗位成果上限（字节）", "Results per role (bytes)", 4194304],
] as const;

export function RenewalPolicySettings({ timeZone, close }: { timeZone: string; close(): void }) {
  const { request, queryKey } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<"verified" | "check">();
  const [watchDirty, setWatchDirty] = useState(false);
  const [watchFeedback, setWatchFeedback] = useState<"verified" | "check">();
  const pending = useRef(false);
  const query = useQuery({ queryKey: [...queryKey, "renewal-policy"], retry: false, gcTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmRenewalPolicySchema.parse(await request(path, { signal })) });
  const watch = useQuery({ queryKey: [...queryKey, "renewal-watch-policy"], retry: false, gcTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmRenewalWatchPolicySchema.parse(await request(watchPath, { signal })) });
  const reloadWatch = () => {
    setWatchDirty(false);
    setWatchFeedback(undefined);
    return watch.refetch();
  };
  async function changeWatch(command: CrmRenewalWatchPolicyChange) {
    if (document.hidden || pending.current || watch.isFetching || command.expectedRevision !== watch.data?.revision)
      throw Error("AI_SCOPE_CHANGED");
    pending.current = true;
    setBusy(true);
    setWatchFeedback(undefined);
    try {
      const receipt = CrmRenewalPolicyReceiptSchema.parse(await request(watchPath, { method: "post", data: command, retryAuthentication: false }));
      const { data, error } = await reloadWatch();
      if (error || !data || receipt.revision !== command.expectedRevision + 1 || data.revision !== receipt.revision
        || data.limits.schedule !== command.limits.schedule || data.limits.settlement !== command.limits.settlement
        || watchPeriods.some(([window]) => data.limits.periodCalls[window] !== command.limits.periodCalls[window]))
        throw Error("AI_RESULT_UNKNOWN");
      setWatchFeedback("verified");
    } catch (error) { setWatchFeedback("check"); throw error; }
    finally { pending.current = false; setBusy(false); }
  }
  const reload = async () => {
    setDirty(false);
    setFeedback(undefined);
    return query.refetch();
  };
  async function change(command: CrmRenewalPolicyChange) {
    if (document.hidden || pending.current || query.isFetching || command.expectedRevision !== query.data?.revision) throw Error("AI_SCOPE_CHANGED");
    pending.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = CrmRenewalPolicyReceiptSchema.parse(await request(path, { method: "post", data: command, retryAuthentication: false }));
      const { data, error } = await reload();
      if (error || !data || result.revision !== command.expectedRevision + 1 || data.revision !== result.revision
        || data.enabled !== (command.action === "enable") || command.action === "enable" && (!data.routeCurrent
          || data.route?.routeRef !== command.route.routeRef || data.route.routeRevision !== command.route.routeRevision
          || data.route.model !== command.route.model || data.expiresAt !== command.expiresAt
          || !sameLimits(data.limits, command.limits))) throw Error("AI_RESULT_UNKNOWN");
      setFeedback("verified");
    } catch (error) { setFeedback("check"); throw error; }
    finally { pending.current = false; setBusy(false); }
  }
  const discard = dirty || watchDirty ? text("放弃未保存的策略修改？", "Discard unsaved policy edits?") : undefined;
  const value = query.data;
  return <CorePage actions={[
    { id: "back", kind: "command", intent: "review", label: text("返回 CRM 设置", "Back to CRM settings"),
      disabled: busy, confirmation: discard, execute: async () => close() },
    { id: "refresh", kind: "command", intent: "review", label: text("重新核对", "Check current policy"),
      disabled: busy || query.isFetching || watch.isFetching, confirmation: discard,
      execute: async () => { await Promise.all([reload(), reloadWatch()]); } },
  ]}>
    <UnsavedChangesGuard busy={busy} dirty={dirty || watchDirty} />
    {feedback === "verified" && <Alert type="success" title={text("已核对保存后的企业策略", "Saved policy verified")} />}
    {feedback === "check" && <Alert type="warning" title={text("保存结果尚未核实，请先重新核对原策略。", "Check the original policy before saving again.")} />}
    <QueryState loading={query.isFetching} error={query.error} onRetry={reload}>
      {value && !query.isFetching && !query.error && <PolicyForm key={query.dataUpdatedAt} value={value} timeZone={timeZone}
        disabled={busy || feedback === "check"} change={change} markDirty={() => setDirty(true)} />}
    </QueryState>
    {watchFeedback === "verified" && <Alert type="success" title={text("已核对保存后的巡检限制", "Watch limits verified")} />}
    {watchFeedback === "check" && <Alert type="warning" title={text("巡检限制保存结果待核对，请重新读取。", "Reload to verify the saved watch limits.")} />}
    <QueryState loading={watch.isFetching} error={watch.error} onRetry={reloadWatch}>
      {watch.data && !watch.isFetching && !watch.error && <WatchPolicyForm key={watch.dataUpdatedAt} policy={watch.data}
        disabled={busy || watchFeedback === "check"} change={changeWatch} markDirty={() => setWatchDirty(true)} />}
    </QueryState>
  </CorePage>;
}

function usePolicyConfirmation<T extends object>(form: { getFieldsValue(): T; validateFields(): Promise<T> }) {
  const [reviewRevision, setReviewRevision] = useState(0);
  const reviewed = useRef<string | null>(null);
  const withdraw = () => {
    reviewed.current = null;
    setReviewRevision(previous => previous + 1);
  };
  useLayoutEffect(() => {
    document.addEventListener("visibilitychange", withdraw);
    return () => { reviewed.current = null; document.removeEventListener("visibilitychange", withdraw); };
  }, []);
  const onStateChange = (state: string) => {
    if (state === "confirming") reviewed.current = JSON.stringify(form.getFieldsValue());
    if (state === "idle") reviewed.current = null;
    if (state === "error") withdraw();
  };
  const confirmed = async () => {
    const snapshot = reviewed.current;
    const values = await form.validateFields();
    if (!snapshot || snapshot !== reviewed.current || snapshot !== JSON.stringify(values)
      || snapshot !== JSON.stringify(form.getFieldsValue())) throw Error("AI_SCOPE_CHANGED");
    reviewed.current = null;
    return values;
  };
  return { reviewRevision, confirmed, withdraw, onStateChange };
}

function WatchPolicyForm({ policy, change, disabled, markDirty }: { policy: CrmRenewalWatchPolicy; disabled: boolean;
  change(command: CrmRenewalWatchPolicyChange): Promise<void>; markDirty(): void }) {
  const { locale } = useLocale(), [form] = Form.useForm<CrmRenewalWatchPolicy["limits"]>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const { confirmed, reviewRevision, withdraw, onStateChange } = usePolicyConfirmation(form);
  const submit = async () => {
    if (disabled) throw Error("AI_SCOPE_CHANGED");
    await change(CrmRenewalWatchPolicyChangeSchema.parse({ expectedRevision: policy.revision, limits: await confirmed() }));
  };
  return <Form form={form} layout="vertical" initialValues={policy.limits} onValuesChange={() => { withdraw(); markDirty(); }}>
    <FormSection title={text("持续委托 · 只读巡检", "Continuous mandates · Read-only checks")
      + (policy.revision ? " · v" + policy.revision : text(" · 模板上限", " · Template limits"))}
      description={text("每份委托只使用所选周期的上限。填 0 停用该周期，取消两项触发可停止全部新巡检。实际派发还需宿主启用和成员授权。",
        "Each mandate uses one period. Set its limit to zero to disable it, or clear both triggers to stop all new checks. Host activation and member access are required.")}>
      <div className="crm-uxd-form-grid">
        <Form.Item name="schedule" valuePropName="checked"><Checkbox disabled={disabled}>
          {text("周一至周五 09:00（北京时间）", "Mon–Fri at 09:00 (China time)")}</Checkbox></Form.Item>
        <Form.Item name="settlement" valuePropName="checked"><Checkbox disabled={disabled}>
          {text("关联订单结算后", "When a linked order settles")}</Checkbox></Form.Item>
        {watchPeriods.map(([period, zh, en]) => <Form.Item key={period} name={["periodCalls", period]}
          label={text(zh + "巡检次数上限", en + " check limit")}
          getValueFromEvent={(event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value)}
          rules={[{ required: true, type: "integer", min: 0, max: 200 }]}>
          <Input type="number" min={0} max={200} step={1} disabled={disabled} />
        </Form.Item>)}
      </div>
      <ConfirmAction key={reviewRevision} label={text("保存巡检限制", "Save watch limits")} disabled={disabled}
        onStateChange={onStateChange}
        prompt={text("对已有和新委托应用这些限制？已有用量继续计入本期。", "Apply to existing and new mandates? Usage this period still counts.")}
        onConfirm={submit} />
    </FormSection>
  </Form>;
}

/** 单独读取短时统计。编辑策略和停新时无需等待诊断成功。 */
function RenewalOperations({ timeZone }: { timeZone: string }) {
  const { request } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [view, setView] = useState<{ data: ReturnType<typeof CrmRenewalOperationsSchema.parse>; until: number }>();
  const [failed, setFailed] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);
  useOriginalTaskReadExpiry(view?.until ?? Infinity, () => setView(undefined));
  useLayoutEffect(() => {
    const hide = () => {
      if (document.hidden) {
        active.current?.abort();
        setView(undefined);
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); active.current?.abort(); };
  }, [request]);
  const inspect = async () => {
    active.current?.abort();
    const controller = new AbortController(), until = performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
    active.current = controller;
    setView(undefined);
    setFailed(false);
    try {
      const data = CrmRenewalOperationsSchema.parse(await request(path + "/operations", { signal: controller.signal }));
      if (controller.signal.aborted || until <= performance.now() || document.hidden) throw Error("AI_SCOPE_CHANGED");
      setView({ data, until });
    } catch (error) {
      if (!controller.signal.aborted) setFailed(true);
      throw error;
    }
  };
  const data = view && view.until > performance.now() ? view.data : undefined;
  const state = { not_installed: text("未装配巡检", "Not installed"), disabled: text("巡检开关已关闭", "Disabled"),
    starting: text("尚未读到委托源", "Awaiting first scan"), observed: text("已读取委托源", "Source read"),
    unavailable: text("委托源暂不可读", "Source unavailable"), stopped: text("已停止巡检", "Stopped") };
  const at = (value: string) => new Date(value).toLocaleString(locale, { timeZone });
  return <FormSection title={text("企业运行情况", "Tenant activity")}>
    <ActionButton variant="secondary" onAction={inspect} label={text("核对原任务与巡检", "Check tasks and monitoring")} />
    {failed && <Alert type="warning" title={text("暂时无法核对，请检查当前管理权限和数据服务。", "Check access and data availability.")} />}
    {data && <>
      <RecordFacts items={[
        { key: "at", label: text("核对时间", "Checked"), value: at(data.checkedAt) + " · " + timeZone },
        { key: "live", label: text("交办任务", "Assignments"), value: text(
          `共 ${data.total} · 排队 ${data.queued} · 运行 ${data.running}`, `Total ${data.total} · Queued ${data.queued} · Running ${data.running}`) },
        { key: "wait", label: text("等待处理", "Waiting"), value: text(
          `待补充 ${data.awaitingInput} · 待确认 ${data.awaitingConfirmation} · 等待外部 ${data.awaitingExternal} · 停止中 ${data.stopping}`,
          `Input ${data.awaitingInput} · Confirmation ${data.awaitingConfirmation} · External ${data.awaitingExternal} · Stopping ${data.stopping}`) },
        { key: "end", label: text("任务终态", "Final status"), value: text(
          `成功 ${data.succeeded} · 部分成功 ${data.partial} · 失败 ${data.failed} · 已取消 ${data.cancelled}`,
          `Succeeded ${data.succeeded} · Partial ${data.partial} · Failed ${data.failed} · Cancelled ${data.cancelled}`) },
        { key: "roles", label: text("失败的专业子任务", "Failed specialist tasks"), value: String(data.failedSpecialists) },
        { key: "gateway", label: text("模型预算记录", "Model budget records"), value: text(
          `预占 ${data.gatewayHeld} · 待核 ${data.gatewayPending}`, `Held ${data.gatewayHeld} · Unverified ${data.gatewayPending}`) },
        { key: "resources", label: text("任务资源记录", "Resource entries"), value: text(
          `预占 ${data.resourceHeld} · 待核 ${data.resourcePending}`, `Held ${data.resourceHeld} · Unverified ${data.resourcePending}`) },
        { key: "watch", label: text("本机巡检", "Local monitor"), value: state[data.watch.state] },
        ...(data.watch.lastScanAt ? [{ key: "scan", label: text("上次读取委托源", "Last source read"), value: at(data.watch.lastScanAt) }] : []),
      ]} />
      {(data.gatewayPending + data.resourcePending > 0) && <Alert type="warning"
        title={text("有待核记录，请由原成员在任务内核对结果。", "Ask the original assignee to check outstanding records in their task.")} />}
    </>}
  </FormSection>;
}

function PolicyForm({ value, timeZone, disabled, change, markDirty }: { value: CrmRenewalPolicy; timeZone: string;
  disabled: boolean; change(command: CrmRenewalPolicyChange): Promise<void>; markDirty(): void }) {
  const { locale } = useLocale(), [form] = Form.useForm<Draft>();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const { route, revision, enabled, limits, expiresAt } = value;
  const { confirmed, reviewRevision, withdraw, onStateChange } = usePolicyConfirmation(form);
  const expired = !!expiresAt && Date.parse(expiresAt) <= Date.parse(value.currentTime);
  const state = !enabled ? text("已关闭", "Disabled") : expired ? text("已到期", "Expired")
    : !value.routeCurrent ? text("模型待核对", "Review model") : text("已启用", "Enabled");
  const submit = async () => {
    if (disabled) throw Error("AI_SCOPE_CHANGED");
    const { expiry, ...limits } = await confirmed();
    const date = taskTimeFromZone(expiry, timeZone, expiresAt ?? undefined);
    await change(CrmRenewalPolicyChangeSchema.parse({ action: "enable", expectedRevision: revision, expiresAt: date, route, limits }));
  };
  return <div className="crm-uxd-stack">
    <FormSection title={text("销售助手 · 续租协作", "Sales assistant · Renewal policy")}>
      <RecordFacts items={[
        { key: "state", label: text("企业策略", "Policy"), value: state + (revision ? " · v" + revision : "") },
        { key: "route", label: text("已验证的企业模型", "Verified tenant model"), value: route
          ? route.model + " · v" + route.routeRevision : text("请先在模型设置中完成文本验证", "Verify text generation in model settings") },
        { key: "expiry", label: text("有效期至", "Effective until"), value: expiresAt ? new Date(expiresAt).toLocaleString(locale, { timeZone }) + " · " + timeZone : "—" },
        { key: "scope", label: text("可读范围", "Sources"), value: text("成员有权查看的客户与已关联租赁订单", "Authorized customers and linked rental orders") },
        { key: "knowledge", label: text("政策知识", "Policy knowledge"), value: text("按成员当前经营空间 ACL 显式引用已发布片段（最多 6 份）", "Explicitly selected published workspace excerpts (up to 6)") },
        { key: "approval", label: text("创建本人待办", "Create personal follow-up"), value: text("每条须人工批准", "Approval required for each task") },
      ]} />
      {enabled && <ConfirmAction key={reviewRevision} tone="danger" disabled={disabled} label={text("关闭协作", "Disable policy")}
        prompt={text("停止新交办和后续派发？已有任务的原结果仍可核对。", "Stop assignments and dispatches while retaining original results?")}
        onConfirm={() => change({ action: "disable", expectedRevision: revision })} />}
    </FormSection>
    <RenewalOperations timeZone={timeZone} />
    {revision > 0 && !limits ? <Alert type="info" title={text("当前策略使用独立岗位额度，请在原配置入口维护。", "Manage these individual role limits in their original editor.")} />
      : route && <Form form={form} layout="vertical" onValuesChange={() => {
          withdraw();
          markDirty();
        }} initialValues={{
        customerAnalysis: false, rentalAnalysis: false, policyKnowledge: false, allowSupplements: false,
        ...limits, expiry: expiresAt ? taskWallTime(expiresAt, timeZone) : undefined }}>
        <FormSection title={text("岗位与预算", "Roles and limits")} description={text("每岗默认一次模型调用。允许补充后，每个专业岗位多预留一次调用，两次平分该岗的时长与成果字节上限。",
          "Each role gets one call. Enabling a second check reserves one extra call per specialist and splits that role’s runtime and output allowance equally.")}>
          <div className="crm-uxd-form-grid">
            <Form.Item name="customerAnalysis" valuePropName="checked"><Checkbox disabled={disabled}>{text("客户分析", "Customer analysis")}</Checkbox></Form.Item>
            <Form.Item name="rentalAnalysis" valuePropName="checked"><Checkbox disabled={disabled}>{text("租赁分析", "Rental analysis")}</Checkbox></Form.Item>
            <Form.Item name="policyKnowledge" valuePropName="checked"><Checkbox disabled={disabled}>{text("政策知识", "Policy research")}</Checkbox></Form.Item>
            <Form.Item name="allowSupplements" valuePropName="checked" dependencies={["customerAnalysis", "rentalAnalysis", "policyKnowledge", "outputBytes"]}
              rules={[{ validator: async (_, enabled: boolean) => {
                if (!enabled) return;
                if (!form.getFieldValue("customerAnalysis") && !form.getFieldValue("rentalAnalysis") && !form.getFieldValue("policyKnowledge"))
                  throw Error(text("请先选择专业岗位", "Select at least one specialist"));
                if (form.getFieldValue("outputBytes") < 2) throw Error(text("两次分析至少需要 2 字节的额度", "Allow at least 2 bytes for two checks"));
              } }]}><Checkbox disabled={disabled}>{text("允许本人要求各专业岗位补充一次", "Allow one manual second check per specialist")}</Checkbox></Form.Item>
            <Form.Item name="expiry" label={text("策略到期时间", "Policy expiry") + " · " + timeZone} rules={[{ required: true }, { validator: async (_, local?: string) => {
              if (!local) return;
              try { if (taskTimeFromZone(local, timeZone, expiresAt ?? undefined) > value.currentTime) return; } catch {}
              throw Error(text("请选择有效的未来时间", "Choose a valid future time"));
            } }]}><Input type="datetime-local" step="0.001" disabled={disabled} /></Form.Item>
            {numeric.map(([name, zh, en, max]) => <Form.Item key={name} name={name} label={text(zh, en)}
              dependencies={name === "queueSeconds" ? ["wallMinutes"] : []}
              getValueFromEvent={(event: ChangeEvent<HTMLInputElement>) => event.target.value === "" ? undefined : Number(event.target.value)}
              rules={[{ required: true, type: "integer", min: 1, max }, { validator: async (_, seconds: number) => {
                if (name === "queueSeconds" && seconds > form.getFieldValue("wallMinutes") * 60)
                  throw Error(text("排队时间不能超过交办时限", "Queue time exceeds the assignment duration"));
              } }]}><Input disabled={disabled} type="number" min={1} max={max} step={1} /></Form.Item>)}
          </div>
          <ConfirmAction key={reviewRevision} label={text("核对并启用", "Review and enable")} disabled={disabled}
            onStateChange={onStateChange}
            prompt={text("启用此版本？旧版本任务将停止新派发，请核对在途结果。", "Enable this version? Earlier versions will stop dispatching new work.")}
            onConfirm={submit} />
        </FormSection>
      </Form>}
  </div>;
}
