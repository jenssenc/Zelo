/** 选装公共 Agent 工作台；同一租户会话与 Router，不创建 workspace、模型驱动或业务权限。 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { PlatformAgentPageProps } from "@rental-os/platform-admin/application";
import { canManagePublicResource } from "@rental-os/platform-admin/access/permissions";
import { useLocale } from "@rental-os/platform-admin/locale";
import { useAdminSession, type AdminRuntime } from "@rental-os/platform-admin/runtime";
import { PageHeading, resolveAdminBrandName } from "@rental-os/platform-admin/shell";
import { ActionButton, Alert, Button, Empty, Switch } from "@rental-os/platform-admin/ui";
import { AI_CONVERSATION_DRAFT_VERSION as version } from "@rental-os/platform-contracts/ai-original-result";
import { AI_TASK_TERMINAL_STATUSES_DRAFT } from "@rental-os/platform-contracts/ai-task";
import { AI_PUBLIC_TEXT_SCENE, AI_PUBLIC_WORK_CENTER_PERMISSION } from "@rental-os/platform-contracts/ai-work-center";
import { createAiAdminHost, type AiAdminHost } from "./host";
import { PublicWorkCenterSession, type WorkCenterFeedback } from "./work-center/session";
import { createPublicWorkCenterClient, record, records, text, type WorkCenterRecord as Row } from "./work-center/client";
import styles from "./work-center/WorkCenter.module.css";

const identity = (runtime: AdminRuntime) => JSON.stringify([runtime.getSession(), runtime.currentSessionEpoch()]);
const id = () => crypto.randomUUID();
const terminal = new Set<string>(AI_TASK_TERMINAL_STATUSES_DRAFT);
const labels: Record<string, [string, string]> = {
  queued: ["待执行", "Queued"], running: ["运行中", "Running"], succeeded: ["已完成", "Completed"], failed: ["失败", "Failed"],
  cancelled: ["已取消", "Cancelled"], partially_succeeded: ["部分完成", "Partially completed"], waiting_confirmation: ["待批准", "Awaiting approval"],
  cancel_requested: ["取消待核对", "Cancellation requested"],
  waiting_input: ["待补充", "Awaiting input"], waiting_external: ["等待外部结果", "Awaiting external result"], unknown: ["结果待核对", "Result unknown"],
};
const errors: Record<Exclude<WorkCenterFeedback, "idle">, [string, string]> = {
  unknown: ["原操作结果待核对。请读取原结果，不要重新提交。", "The original outcome is unknown. Read its result before any new submission."],
  unavailable: ["当前读取不可用。请核对公共 AI 数据、租户权益与当前配置。", "This read is unavailable. Check public AI data, tenant entitlement and current configuration."],
  denied: ["当前会话或权限已变化，请重新核对身份。", "Session or permissions changed. Check the current identity."],
  conflict: ["依据版本已变化，请刷新后重新核对。", "The basis changed. Refresh and review the current version."],
  invalid: ["请求不符合当前公共能力合同。", "The request does not match this public capability."],
  reference_unavailable: ["原操作定位无法保存或读取，已阻止新提交。", "The original reference cannot be retained or read. New submissions are blocked."],
};

function WorkCenter({ host, ...navigation }: PlatformAgentPageProps & { host: AiAdminHost }) {
  const auth = useAdminSession(), { locale } = useLocale(), en = locale === "en-US";
  const say = (zh: string, english: string) => en ? english : zh;
  const owner = identity(host.runtime), selected = navigation.conversationId;
  const allowed = auth.sessionVerified && !!auth.tenant?.tenantId && canManagePublicResource(auth.user, "tenant", AI_PUBLIC_WORK_CENTER_PERMISSION);
  const session = useMemo(() => {
    let storage: Storage | undefined;
    try { storage = window.sessionStorage; } catch { /* Failure is shown and blocks writes by the original reference helper. */ }
    return new PublicWorkCenterSession(host, () => identity(host.runtime) === owner && host.getSession().sessionVerified,
      storage, `zelo:public-work-center:${auth.tenant?.tenantId}:${auth.user?.id}`);
  }, [host, owner, selected]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const [policyEnabled, setPolicyEnabled] = useState(false);
  useEffect(() => {
    session.activate();
    if (allowed) void session.load(selected).catch(() => undefined);
    return () => session.dispose();
  }, [session, allowed, selected]);
  const brandName = resolveAdminBrandName(auth.tenant, auth.user);
  if (!allowed) return <><PageHeading brandName={brandName} title={say("Agent工作台", "Agent workspace")} />
    <Alert type="warning" title={say("当前没有工作中心访问权限", "Work-center access is not available")}
      description={say("需要租户参数管理权限与完整租户数据范围。普通业务仍按原权限使用。", "Tenant parameter permission and the full tenant data scope are required. Existing business access is unchanged.")} /></>;

  const blocked = state.busy || !!state.pending || state.feedback === "reference_unavailable";
  const conversation = state.conversation, turn = record(conversation?.currentTurn), taskRef = record(turn?.task), task = state.task;
  const versionCurrent = conversation?.newTurnAvailability === "current_version" && !!text(conversation.capabilityVersion);
  const currentTask = taskRef && task?.taskId === taskRef.taskId && task?.runId === taskRef.runId ? task : null;
  const policy = state.policy, published = policy?.enabled === true && Date.parse(text(policy.expiresAt)) > Date.now();
  const modelReady = state.model?.enabled && state.model.mode === "tenant_managed" && state.model.credentialState === "configured";
  const reference = { draftVersion: version, conversationId: selected };
  const status = (value: unknown) => { const row = labels[text(value)]; return row ? say(...row) : say("状态待核对", "State needs checking"); };
  const time = (value: unknown) => new Date(text(value)).toLocaleString(locale);
  const reload = () => session.load(selected);
  const write = async (action: Parameters<PublicWorkCenterSession["write"]>[0], command: Row) => {
    const target = await session.write(action, command);
    if (!session.isCurrent()) return;
    if (target && target !== selected) navigation.onConversationChange(target);
    else await reload();
  };
  return <><PageHeading brandName={brandName} title={say("Agent工作台", "Agent workspace")} />
    <div className={styles.stack} data-public-agent="work-center">
      {state.feedback !== "idle" && <Alert type="warning" showIcon title={say(...errors[state.feedback])} />}
      {state.pending && <ActionButton label={say("核对原操作", "Read original operation")} intent="refresh" variant="secondary" disabled={state.busy}
        successLabel={say("原结果已确认", "Original result confirmed")} onAction={async () => {
          const target = await session.recover();
          if (!session.isCurrent()) return;
          if (target && target !== selected) navigation.onConversationChange(target); else await reload();
        }} />}
      <div className={styles.toolbar}>
        <ActionButton label={say("新对话", "New conversation")} intent="create" disabled={blocked} onAction={() => write("create",
          { draftVersion: version, capabilityCode: AI_PUBLIC_TEXT_SCENE, operationKey: id() })} />
        <ActionButton label={say("刷新原记录", "Refresh records")} intent="refresh" variant="secondary" disabled={state.busy} onAction={reload} />
        <Button onClick={navigation.onSettings}>{say("AI 服务设置", "AI service settings")}</Button>
      </div>
      <p className={styles.help}>{say("公共能力：文本能力校验。会话与任务属于当前租户账号，打开或切换页面不会调用模型。业务工具由获权 Core 显式贡献。",
        "Public capability: text verification. Conversations and tasks belong to this tenant account. Opening or switching views does not call a model. Authorized Cores contribute business tools explicitly.")}</p>
      <div className={styles.workspace} aria-busy={state.busy}>
        <aside className={styles.history} aria-label={say("最近对话", "Recent conversations")}>
          <h2>{say("最近对话", "Recent conversations")}</h2>
          {state.conversations.length ? state.conversations.map(row => <Button key={text(row.conversationId)} type="text" block
            aria-current={row.conversationId === selected ? "page" : undefined} disabled={state.busy}
            onClick={() => navigation.onConversationChange(text(row.conversationId))}>
            {say("文本校验", "Text check")} · {time(row.createdAt)}</Button>) : <p className={styles.help}>{state.busy
              ? say("正在读取…", "Reading…") : state.feedback === "idle" ? say("还没有对话", "No conversations yet") : say("对话列表尚未取得", "Conversation list is unavailable")}</p>}
          {state.next && <ActionButton label={say("更早的对话", "Earlier conversations")} variant="secondary" disabled={state.busy}
            onAction={() => session.load(selected, state.next!)} />}
          <p className={styles.help}>{say("每页最多 20 条，不代表历史总量。", "Up to 20 per page; this is not the total history.")}</p>
        </aside>
        <section className={styles.conversation} aria-label={say("当前对话", "Current conversation")}>
          {!conversation ? <Empty description={say("选择已有对话，或创建一个新对话", "Select a conversation or create a new one")} /> : <>
            <div className={styles.toolbar}><h2>{say("文本能力校验", "Text verification")}</h2>
              <span className={styles.help}>{time(conversation.createdAt)}</span></div>
            {!versionCurrent && <Alert type="warning" title={say("请新建对话继续", "Create a new conversation to continue")}
              description={say("本对话没有当前可用的版本绑定。原请求和结果仍按原权限读取，新请求请在新对话中准备。",
                "This conversation has no currently available version binding. Existing requests and results remain subject to their original access rules; prepare new requests in a new conversation.")} />}
            {!published && <Alert type="info" title={say(state.policyRead ? "校验能力未发布或已过期" : "发布状态无法读取",
              state.policyRead ? "Verification is unpublished or expired" : "Publication is unavailable")}
              description={say("在下方明确发布本租户的校验政策后，才可准备请求。", "Publish the tenant verification policy below before preparing a request.")} />}
            {!modelReady && <Alert type="info" title={say("模型尚未就绪", "Model is not ready")}
              description={say(!state.modelRead ? "无法读取模型配置。请进入 AI 服务设置核对。" : state.model?.mode === "platform_managed"
                ? "当前公共校验只支持租户自带模型，请在 AI 服务设置中配置。" : "请在 AI 服务设置中启用租户自带模型，并配置有效凭据。",
                !state.modelRead ? "Model configuration could not be read. Open AI service settings." : state.model?.mode === "platform_managed"
                  ? "This public check currently supports a tenant-managed model. Configure it in AI service settings." : "Enable a tenant-managed model and configure its credential in AI service settings.")} />}
            {turn ? <div className={styles.turn}>
              <strong>{say("已准备：文本能力校验", "Prepared: text verification")}</strong>
              <p className={styles.help}>{say("输入由服务端登记能力固定；请求准备不表示模型已调用。", "The registered server capability fixes the input. Preparation does not mean a model was called.")}</p>
              {task ? <><p role="status">{status(task.status)}</p>
                <ActionButton label={say("读取本任务脱敏诊断", "Read redacted task diagnostics")} intent="review" variant="secondary" disabled={state.busy}
                  onAction={() => session.observeDiagnostics(task)} />
                {state.diagnostics && <section aria-label={say("本任务脱敏诊断", "Redacted task diagnostics")}>
                  <p className={styles.help}>{say("只显示当前任务的有限进程样本。采样默认停用；未采样、重启或过期不证明未执行。", "Only bounded process observations for this task are shown. Sampling is off by default; missing or expired samples and restarts do not prove no execution.")}</p>
                  {records(state.diagnostics.observations).length ? <ul>{records(state.diagnostics.observations).map((row, index) =>
                    <li key={`${text(row.correlationId)}:${index}`}><code>{text(row.correlationId)}</code> · {text(row.state)} · {text(row.error)} · {time(row.observedAt)}</li>)}</ul>
                    : <p>{say("当前没有本对象的采样。原任务结果仍从原记录核对。", "No sample is available for this object. Check the original task record for its result.")}</p>}
                </section>}
                {state.result ? <div className={styles.result}>
                  <h3>{say("原任务结果", "Original task result")}</h3>
                  <p>{say(record(state.result.diagnostic)?.check === "verified" ? "文本能力已真实核验" : record(state.result.diagnostic)?.check === "mismatch"
                    ? "模型响应未通过校验" : "未取得真实模型验证证明", record(state.result.diagnostic)?.check === "verified" ? "Text capability verified with a live model"
                      : record(state.result.diagnostic)?.check === "mismatch" ? "Model response did not match" : "No live model verification is attested")}</p>
                  <OriginalUsage result={state.result} />
                </div> : <p className={styles.help}>{say("尚未观察到原结果；不会自动重发。", "No original result has been observed; no automatic retry.")}</p>}
              </> : <p>{say("尚未创建任务", "No task created yet")}</p>}
            </div> : <p>{say("本对话尚未准备请求。", "This conversation has no prepared request.")}</p>}
            <div className={styles.toolbar}>
              {!turn && <ActionButton label={say("准备校验", "Prepare verification")} intent="create" disabled={blocked || !versionCurrent || !published || !modelReady || conversation.status !== "active"}
                successLabel={say("已准备，尚未调用模型", "Prepared; no model call")} onAction={() => write("admit", { ...reference,
                  expectedRevision: conversation.revision, admissionKey: id(), request: { sceneCode: AI_PUBLIC_TEXT_SCENE, input: { capability: "text" } } })} />}
              {turn && !taskRef && turn.creation === "available_for_review" && <ActionButton label={say("创建任务", "Create task")} intent="create" disabled={blocked}
                onAction={() => write("createTask", { ...reference, admissionKey: turn.admissionKey })} />}
              {currentTask?.status === "queued" && <ActionButton label={say("运行校验（调用模型）", "Run verification (calls model)")} intent="play" disabled={blocked || !published || !modelReady}
                successLabel={say("原任务状态已返回", "Original task state received")}
                onAction={() => write("start", { taskId: currentTask.taskId, runId: currentTask.runId, expectedRevision: currentTask.revision })} />}
              {taskRef && <ActionButton label={say("读取原任务结果", "Read original task result")} intent="refresh" variant="secondary" disabled={state.busy}
                onAction={() => session.observeTask(taskRef)} />}
              {turn && (!taskRef || currentTask && terminal.has(text(currentTask.status))) && <ActionButton label={say("结束本轮", "Close this turn")} variant="secondary" disabled={blocked}
                onAction={() => write("release", { ...reference, operationKey: id(), expectedRevision: conversation.revision })} />}
              {!turn && conversation.status === "active" && <ActionButton label={say("归档对话", "Archive conversation")} variant="secondary" disabled={blocked}
                onAction={async () => { await write("archive", { ...reference, operationKey: id(), expectedRevision: conversation.revision }); if (session.isCurrent()) navigation.onConversationChange(); }} />}
            </div>
            <p className={styles.help}>{say("运行前仍由服务端核验当前权益、模型授权、政策和累计额度。结果不明时只核对原任务。", "The server checks current entitlement, model authorization, policy and cumulative limits before execution. Unknown outcomes are checked by their original task.")}</p>
            {state.turns.length > 0 && <details><summary>{say("本对话的原任务记录", "Original tasks in this conversation")}</summary>
              <ul className={styles.turns}>{state.turns.map(row => <li key={text(row.turnId)}><span>{time(row.createdAt)}</span>
                {record(row.task) ? <ActionButton label={say("查看原结果", "Read original result")} variant="secondary" disabled={state.busy}
                  onAction={() => session.observeTask(record(row.task)!)} /> : <span>{say("未关联任务", "No associated task")}</span>}</li>)}</ul>
              <p className={styles.help}>{say("显示最近一页原记录，不从关联关系推断执行成功。", "Shows the latest page. Association does not imply successful execution.")}</p></details>}
          </>}
        </section>
      </div>
      <details className={styles.policy}><summary>{say("文本校验发布与限额", "Text verification publication and limits")}</summary>
        <p className={styles.help}>{say("模型配置和文本校验授权分别保存。当前公共摘要不报告能力授权状态；以下动作仅显式设置文本许可，不调用模型。",
          "Model configuration and text-verification allowance are saved separately. The public summary does not report this allowance. These actions set it explicitly without calling a model.")}</p>
        <div className={styles.toolbar}>{[true, false].map(allowText => <ActionButton key={String(allowText)} variant="secondary" intent="save"
          label={allowText ? say("允许文本校验", "Allow text verification") : say("撤回文本校验", "Revoke text verification")}
          disabled={blocked || !state.modelRead || state.model?.mode !== "tenant_managed"}
          onAction={() => write("allowText", { operationKey: id(), expectedRevision: state.model!.configRevision, allowText })} />)}</div>
        <p>{policy ? `${say("当前修订", "Current revision")} ${String(policy.revision)} · ${time(policy.expiresAt)}`
          : say(state.policyRead ? "尚未发布政策" : "政策无法读取", state.policyRead ? "No policy published" : "Policy is unavailable")}</p>
        <p className={styles.help}>{say("本次发布有效 1 小时；每任务最多 3 步、1 次模型调用、120 秒活动时间、单步 30 秒及 8192 字节输出。不授予租户权益或业务权限。",
          "This publication lasts 1 hour. Each task allows up to 3 steps, 1 model call, 120 seconds active time, 30 seconds per step and 8192 output bytes. It grants no entitlement or business access.")}</p>
        <label className={styles.toolbar}><Switch checked={policyEnabled} disabled={blocked} onChange={setPolicyEnabled} />{say("启用本次发布", "Enable this publication")}</label>
        <ActionButton label={say("保存校验政策", "Save verification policy")} intent="save" variant="secondary" disabled={blocked || !state.policyRead}
          onAction={() => write("savePolicy", { operationKey: id(), expectedRevision: policy?.revision ?? null, enabled: policyEnabled,
            expiresAt: new Date(Date.now() + 3600000).toISOString(), limits: { maxSteps: 3, maxCalls: 1, maxConcurrent: 1,
              maxTotalMs: 120000, maxStepMs: 30000, maxOutputBytes: 8192 } })} />
      </details>
    </div></>;
}

function OriginalUsage({ result }: { result: Row }) {
  const { locale } = useLocale(), say = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const usage = record(result.usage), settled = record(usage?.settled);
  return <section aria-label={say('原模型用量与任务资源', 'Original model usage and task resources')}>
    <p className={styles.help}>{say('任务活动时间与输出字节', 'Task active time and output bytes')}: {text(result.activeMs)} ms · {text(result.outputBytes)} bytes</p>
    {usage ? <>
      <p>{say('原模型用量', 'Original model usage')}: {say('输入', 'Input')} {text(usage.inputTokens)} tokens · {say('输出', 'Output')} {text(usage.outputTokens)} tokens</p>
      <p>{say('原账已结算', 'Original settled quantity')}: {settled?.unit === 'money'
        ? `${text(settled.amount)} ${text(settled.currency)}` : `${String(settled?.value)} ${text(settled?.unit)}`}
        {' · '}{say(usage.evidence === 'live' ? '真实响应证据' : '受控响应证据', usage.evidence === 'live' ? 'Live response evidence' : 'Controlled response evidence')}</p>
      <p className={styles.help}>{say('预留不是已扣费用。供应商账单未取得，任务资源与业务金额独立。',
        'A reservation is not a charge. Provider invoices are unavailable; task resources and business money are separate.')}</p>
    </> : <p className={styles.help}>{say('尚无受权、可核对的原模型用量，不能按零计算。', 'No authorized original model usage is available; do not treat it as zero.')}</p>}
  </section>;
}

function publicWorkCenterHost(runtime: AdminRuntime) {
  return createAiAdminHost({ runtime, getSession: () => {
    const state = runtime.getSession();
    return { ...state, authenticated: state.sessionVerified && Boolean(state.user),
      hasPermission: permission => canManagePublicResource(state.user, "tenant", permission) };
  } });
}

/** Login navigation observes original records or current preparation settings.
 * Both branches reuse the verified session; neither starts a task or authorizes execution. */
export function createPublicAiWorkCenterLanding(runtime: AdminRuntime) {
  const client = createPublicWorkCenterClient(publicWorkCenterHost(runtime));
  return Object.freeze({
    async history(signal: AbortSignal) {
      const page = await client.consume("list", { draftVersion: version, status: "active", limit: 1, capabilityCode: AI_PUBLIC_TEXT_SCENE }, signal);
      const items = records(page.items);
      if (items.length > 1 || items.some(row => row.status !== "active" || row.capabilityCode !== AI_PUBLIC_TEXT_SCENE))
        throw Error("AI_INVALID_RESPONSE");
      return items.length === 1;
    },
    async preparation(signal: AbortSignal) {
      const observed = await client.consume("preparation", {}, signal);
      return observed.state === "available";
    },
  });
}

export function createPublicAiWorkCenterPage(runtime: AdminRuntime) {
  const host = publicWorkCenterHost(runtime);
  return function PublicAiWorkCenterPage(props: PlatformAgentPageProps) { return <WorkCenter {...props} host={host} />; };
}
