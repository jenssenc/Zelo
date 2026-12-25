/** 部署准入、租户开通与成员分配共用原管理面；当前状态与原收据分别读取，核对引用按主体和对象保留。 */
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient, type QueryFilters } from "@tanstack/react-query";
import { Blocks, Box, Building2, ChevronDown, ChevronRight, ChevronUp, RefreshCw, Server, ShieldAlert, ShieldCheck, Truck, Users } from "lucide-react";
import { ChangeCoreDeploymentAdmissionSchema, ChangeMemberCoreAssignmentSchema, ChangeTenantCoreGrantSchema,
  type ChangeMemberCoreAssignment, type ChangeTenantCoreGrant, type CoreDeploymentAdmissionState,
  type CoreSessionContext, type MemberCoreAssignment, type TenantCoreGrant } from "@rental-os/core-contracts";
import { useAdminSession, useAdminRuntime } from "../runtime";
import { useLocale } from "../app/locale";
import { QueryState } from "../components/QueryState";
import { ActionButton, Alert, Button, ConfirmAction, DataTableStatus, Modal, RecordFacts, Result } from "../components/ui";
import { useCoreManagementApi, coreManagementRejectedBeforeCommit } from "./management-client";
import { UnsavedChangesGuard } from "../components/UnsavedChangesGuard";
import { canManagePublicResource } from "../application-access";
import { canReadOrganizations, PLATFORM_SETTINGS_ROUTES } from "../features/platform-settings/platformSettingsAccess";
import ui from "../components/platform/PlatformConsole.module.css";
import grantStyles from "../components/settings/MemberCoreGrants.module.css";

type CoreLabel = { id: string; name: string; version?: string };
type Target = { id: string; name: string; tenantCode?: string; account?: string; status?: "active" | "frozen" | "disabled" };
type Panel = { kind: "tenant"; tenant: Target; core: CoreLabel } | { kind: "member"; member: Target; core: CoreLabel; presentation?: "default" | "member-workbench" }
  | { kind: "deployment"; core: CoreLabel };
type Original = { kind: "tenant"; input: ChangeTenantCoreGrant } | { kind: "member"; input: ChangeMemberCoreAssignment }
  | { kind: "deployment"; input: ReturnType<typeof ChangeCoreDeploymentAdmissionSchema.parse> };
type Receipt = TenantCoreGrant | MemberCoreAssignment | CoreDeploymentAdmissionState;
type ManagementApi = ReturnType<typeof useCoreManagementApi>;
type Observation = Awaited<ReturnType<ManagementApi["tenantGrant" | "memberAssignment" | "admissionOperation"]>>;

function observedReceipt(observed: Observation | undefined): Receipt | undefined {
  if (observed?.status !== "recorded") return;
  if ("grant" in observed) return observed.grant;
  if ("assignment" in observed) return observed.assignment;
  return observed.admission;
}

function verifyReceipt(original: Original, receipt: Receipt, tenantId: string | undefined): void {
  if (receipt.operationId !== original.input.operationId || receipt.coreId !== original.input.coreId
    || receipt.revision !== original.input.expectedRevision + 1 || receipt.state !== original.input.state)
    throw new Error("原Core管理回执与提交不一致");
  if (original.kind === "deployment") {
    if ("tenantId" in receipt) throw new Error("原部署准入回执与提交不一致");
    return;
  }
  const expectedTenant = original.kind === "tenant" ? original.input.tenantId : tenantId;
  if (!("tenantId" in receipt) || receipt.tenantId !== expectedTenant
    || original.kind === "member" && (!("userId" in receipt) || receipt.userId !== original.input.userId))
    throw new Error("原Core管理回执与提交不一致");
}

function storedOperation(key: string, props: Panel): Original | undefined {
  const raw = window.sessionStorage.getItem(key);
  if (!raw) return;
  const input = JSON.parse(raw);
  const original: Original = props.kind === "tenant"
    ? { kind: "tenant", input: ChangeTenantCoreGrantSchema.parse(input) }
    : props.kind === "member" ? { kind: "member", input: ChangeMemberCoreAssignmentSchema.parse(input) }
      : { kind: "deployment", input: ChangeCoreDeploymentAdmissionSchema.parse(input) };
  if (original.input.coreId !== props.core.id || original.kind === "tenant" && props.kind === "tenant" && original.input.tenantId !== props.tenant.id
    || original.kind === "member" && props.kind === "member" && original.input.userId !== props.member.id)
    throw new Error("原Core管理核对编号与当前对象不一致");
  return original;
}

export function CoreTenantGrantPanel({ tenant, core }: { tenant: Target; core: CoreLabel }) {
  return <CoreAccessPanel kind="tenant" tenant={tenant} core={core} />;
}
export function CoreMemberAssignmentPanel({ member, core, presentation = "default" }: { member: Target; core: CoreLabel; presentation?: "default" | "member-workbench" }) {
  return <CoreAccessPanel kind="member" member={member} core={core} presentation={presentation} />;
}
export function CoreDeploymentAdmissionPanel({ core }: { core: CoreLabel }) {
  return <CoreAccessPanel kind="deployment" core={core} />;
}

function CoreBusinessSymbol({ coreId }: { coreId: string }) {
  if (/multimodal|freight|logistics/i.test(coreId)) return <span className="uxd-symbol" aria-hidden="true"><Truck size={18} /></span>;
  if (/rental/i.test(coreId)) return <span className="uxd-symbol" data-tone="jade" aria-hidden="true"><Box size={18} /></span>;
  if (/crm/i.test(coreId)) return <span className="uxd-symbol" data-tone="violet" aria-hidden="true"><Users size={18} /></span>;
  return <span className="uxd-symbol" aria-hidden="true"><Blocks size={18} /></span>;
}

function CoreAccessPanel(props: Panel) {
  const { currentSessionEpoch } = useAdminRuntime();
  const { user, tenant } = useAdminSession();
  const target = props.kind === "tenant" ? props.tenant : props.kind === "member" ? props.member : props.core;
  const key = JSON.stringify([currentSessionEpoch(), user?.id, tenant?.tenantId, props.kind, target.id, props.core.id]);
  return <CoreAccessEditor key={key} {...props} />;
}

function CoreAccessEditor(props: Panel) {
  const { currentSessionEpoch } = useAdminRuntime(), coreManagementApi = useCoreManagementApi();
  const { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const { user, tenant, sessionVerified } = useAdminSession();
  const client = useQueryClient();
  const epoch = useRef(currentSessionEpoch()).current;
  const target: Target = props.kind === "tenant" ? props.tenant : props.kind === "member" ? props.member : props.core;
  const canManage = sessionVerified && canManagePublicResource(user, props.kind === "member" ? "tenant" : "saas",
    props.kind === "member" ? "system:user:manage" : "system:tenant:manage");
  const targetActive = useRef(true);
  targetActive.current = target.status === undefined || target.status === "active";
  const live = useRef(canManage); live.current = canManage;
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  const query = useQuery({
    queryKey: ["platform-core-access", currentSessionEpoch(), tenant?.tenantId, user?.id, props.kind, target.id, props.core.id],
    queryFn: async ({ signal }) => {
      if (props.kind === "tenant") return coreManagementApi.tenantGrant({ tenantId: props.tenant.id, coreId: props.core.id }, signal);
      if (props.kind === "member") return coreManagementApi.memberAssignment({ userId: props.member.id, coreId: props.core.id }, signal);
      const admission = await coreManagementApi.admission({ coreId: props.core.id }, signal);
      if (admission.coreId !== props.core.id) throw new Error("部署准入响应与当前Core不一致");
      return admission.state === "unknown" ? { status: "unavailable" as const, reason: admission.reason }
        : { status: "recorded" as const, admission };
    },
    enabled: canManage, meta: { liveRefresh: false }
  });
  const journalKey = JSON.stringify(["core-management-operation", tenant?.tenantId, user?.id, props.kind, target.id, props.core.id]);
  // 缓存只定位原操作；刷新或重新进入仍先读服务端收据，绝不据此重发或授权。
  const [original, setOriginalState] = useState(() => storedOperation(journalKey, props));
  const originalRef = useRef(original);
  const setOriginal = (value: Original | undefined) => { originalRef.current = value; setOriginalState(value); };
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState<"rejected" | "unknown" | "unavailable">();
  const [receipt, setReceipt] = useState<string>();
  const [refreshFailure, setRefreshFailure] = useState(false);
  const [blockersExpanded, setBlockersExpanded] = useState(false);
  const [grantReview, setGrantReview] = useState<{ revision: number; version?: string }>();
  const removal = useQuery({
    queryKey: ["platform-core-removal", epoch, tenant?.tenantId, user?.id, props.core.id, JSON.stringify(query.data)],
    queryFn: async ({ signal }) => {
      const observation = await coreManagementApi.assessRemoval({ coreId: props.core.id }, signal);
      if (observation.coreId !== props.core.id) throw new Error("移除预检响应与当前Core不一致");
      return observation;
    },
    enabled: canManage && props.kind === "deployment" && Boolean(query.data) && !query.error && !busy && !original && !refreshFailure,
    meta: { liveRefresh: false }
  });
  const needsRefresh = useRef(false), needsDirectory = useRef(false);
  const inFlight = useRef<{ action: string; promise: Promise<void> } | null>(null);
  const controller = () => {
    if (!live.current || currentSessionEpoch() !== epoch || !lifetime.current || lifetime.current.signal.aborted)
      throw new DOMException("原Core管理页面已失效", "AbortError");
    return lifetime.current;
  };
  const readDirectory = async () => {
    controller();
    const affected: QueryFilters = { predicate: cached => {
      const key = cached.queryKey;
      return key[0] === "core" && key[1] === props.core.id
        || ["platform-core-scope", "platform-core-binding"].includes(String(key[0]))
          && key[1] === epoch && key[2] === tenant?.tenantId && key[3] === user?.id && key[4] === props.core.id;
    } };
    const directory = { queryKey: ["platform-core-session", epoch, tenant?.tenantId, user?.id], exact: true };
    // 目录没有缓存时invalidate会复用变更前的请求；先中止，禁止其旧授权回填。
    await client.cancelQueries(directory);
    controller();
    // 只撤去目标Core的旧准入，不从变更收据补权限；其余Core保留到真实目录重读。
    client.setQueryData<CoreSessionContext>(directory.queryKey, context => context && { ...context,
      cores: props.kind === "deployment" ? context.cores.map(entry => entry.core.id === props.core.id
        ? { ...entry, admission: { coreId: entry.core.id, state: "unknown" as const, reason: "部署准入正在重新核对" } } : entry)
        : context.cores.filter(entry => entry.core.id !== props.core.id),
      assignable: props.kind === "tenant" ? context.assignable.filter(core => core.id !== props.core.id) : context.assignable });
    client.removeQueries(affected);
    await client.invalidateQueries(directory, { throwOnError: true });
    controller(); needsDirectory.current = false;
  };
  const readCurrent = async () => {
    const boundary = controller();
    needsRefresh.current = true;
    const reads = [query.refetch().then(result => { if (result.isError) throw result.error; })];
    if (needsDirectory.current) reads.push(readDirectory());
    const outcomes = await Promise.allSettled(reads);
    if (boundary.signal.aborted || currentSessionEpoch() !== epoch || !live.current) return false;
    const refreshed = outcomes.every(result => result.status === "fulfilled");
    needsRefresh.current = !refreshed; setRefreshFailure(!refreshed);
    return refreshed;
  };
  const run = (action: string, work: (signal: AbortSignal) => Promise<void>) => {
    if (inFlight.current) return inFlight.current.action === action ? inFlight.current.promise
      : Promise.reject(new Error(text("请等待当前操作完成", "Wait for the current operation to finish")));
    const boundary = controller();
    setBusy(true);
    const pending = work(boundary.signal).finally(() => {
      if (inFlight.current?.promise === pending) inFlight.current = null;
      if (!boundary.signal.aborted) setBusy(false);
    });
    inFlight.current = { action, promise: pending };
    return pending;
  };
  const retryRead = () => run("read", async () => {
    if (!await readCurrent()) throw new Error(text("最新状态尚不可用，请稍后重新读取", "The latest state is unavailable. Read it again later."));
  });
  const recorded = async (command: Original) => {
    controller(); window.sessionStorage.removeItem(journalKey); setOriginal(undefined); setFailure(undefined); setReceipt(command.input.operationId);
    needsDirectory.current = props.kind === "deployment" || (props.kind === "tenant" ? props.tenant.id === tenant?.tenantId : props.member.id === user?.id);
    // 收据已经确认；随后读取失败单独呈现，不把原变更重新判为unknown或重发。
    await readCurrent();
  };
  const change = (enabling: boolean) => run(enabling ? "enable" : "disable", async signal => {
    if (enabling && !targetActive.current) throw new Error(text("请先恢复租户或成员账号", "Restore the tenant or member account first"));
    if (originalRef.current || needsRefresh.current || !query.data || query.error || query.isFetching) throw new Error(text("请先读取当前状态", "Read the current state first"));
    const fact = observedReceipt(query.data);
    let command: Original;
    if (props.kind === "tenant") command = { kind: "tenant", input: { tenantId: props.tenant.id, coreId: props.core.id,
      state: enabling ? "enabled" : "disabled", expectedRevision: fact?.revision ?? 0, operationId: crypto.randomUUID() } };
    else if (props.kind === "member") command = { kind: "member", input: { userId: props.member.id, coreId: props.core.id,
      state: enabling ? "assigned" : "revoked", expectedRevision: fact?.revision ?? 0, operationId: crypto.randomUUID() } };
    else command = { kind: "deployment", input: ChangeCoreDeploymentAdmissionSchema.parse({ coreId: props.core.id,
      state: enabling ? "accepting" : "stopped", expectedRevision: fact?.revision ?? 0, operationId: crypto.randomUUID() }) };
    // 发送前保存唯一原键；本机无法保存核对引用时不发送变更。
    window.sessionStorage.setItem(journalKey, JSON.stringify(command.input));
    setOriginal(command); setFailure(undefined); setReceipt(undefined);
    try {
      const result = command.kind === "tenant" ? await coreManagementApi.changeTenantGrant(command.input, signal)
        : command.kind === "member" ? await coreManagementApi.changeMemberAssignment(command.input, signal)
          : await coreManagementApi.changeAdmission(command.input, signal);
      verifyReceipt(command, result, tenant?.tenantId);
      controller();
    } catch (error) {
      if (!signal.aborted && live.current) {
        if (coreManagementRejectedBeforeCommit(error)) {
          window.sessionStorage.removeItem(journalKey);
          setOriginal(undefined);
          setFailure("rejected");
          await readCurrent();
        } else setFailure("unknown");
      }
      throw error;
    }
    await recorded(command);
  });
  const reconcile = () => run("original", async signal => {
    const pending = originalRef.current;
    if (!pending) throw new Error(text("没有待核对操作", "No operation is awaiting confirmation"));
    const observed = pending.kind === "tenant"
      ? await coreManagementApi.tenantGrantOperation({ tenantId: pending.input.tenantId, coreId: pending.input.coreId,
        operationId: pending.input.operationId }, signal)
      : pending.kind === "member" ? await coreManagementApi.memberAssignmentOperation({ userId: pending.input.userId, coreId: pending.input.coreId,
        operationId: pending.input.operationId }, signal)
        : await coreManagementApi.admissionOperation({ coreId: pending.input.coreId, operationId: pending.input.operationId }, signal);
    controller();
    if (observed.status === "unavailable") {
      setFailure("unavailable");
      throw new Error(text("原结果尚不可用", "The original result is unavailable"));
    }
    const result = observedReceipt(observed);
    if (!result) throw new Error(text("原收据缺少操作结果", "The original receipt has no operation result"));
    verifyReceipt(pending, result, tenant?.tenantId);
    await recorded(pending);
  });
  if (!canManage) return <Result status="403" title={text("无权管理此 Core", "Core management is unavailable")} />;
  const fact = observedReceipt(query.data);
  const enabled = fact?.state === "enabled" || fact?.state === "assigned" || fact?.state === "accepting";
  const state = props.kind === "deployment"
    ? text(enabled ? "接受新业务" : fact ? "已停新" : "准入未核定", enabled ? "Accepting new business" : fact ? "New business paused" : "Admission unconfirmed")
    : props.kind === "tenant"
    ? text(enabled ? "已开通" : fact ? "已停用" : "尚未开通", enabled ? "Enabled" : fact ? "Disabled" : "Not enabled")
    : text(enabled ? "已分配" : fact ? "已撤回" : "尚未分配", enabled ? "Assigned" : fact ? "Revoked" : "Not assigned");
  const disabled = busy || Boolean(original) || refreshFailure || query.isFetching || Boolean(query.error);
  const reviewChanged = Boolean(grantReview && (grantReview.revision !== (fact?.revision ?? 0)
    || grantReview.version !== props.core.version || enabled || !targetActive.current));
  const failureMessage = failure === "rejected"
    ? text("本次操作被拒绝，请核对当前状态和管理权限。", "The change was rejected. Check the current state and your management access.")
    : failure === "unavailable"
      ? text("尚未读到原操作收据，请保留核对编号并稍后再次核对。", "The original receipt is unavailable. Keep the reference and read it again later.")
      : failure === "unknown" ? text("未能确认本次操作结果，请核对原操作。", "The result is unconfirmed. Read the original operation.") : undefined;
  const formatCheckedAt = (value?: string) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(locale, { hour12: false }) : (value ?? "—");
  const titleText = props.kind === "deployment"
    ? text(`${props.core.name} · 部署准入`, `${props.core.name} · Deployment admission`)
    : `${props.core.name} · ${target.name}`;
  const subtitleText = props.kind === "deployment"
    ? text("控制整个部署实例是否接受该 Core 的新业务准入，并核对移除前置依赖。", "Controls new-business admission for this Core across the deployment and checks removal blockers.")
    : props.kind === "tenant"
      ? text("管理该租户对此业务 Core 的正式开通与停用授权，停用不会清除历史数据。", "Manage official Core enablement for this tenant. Disabling preserves historical data.")
      : text("管理该成员对此业务 Core 的访问分配关系。", "Manage Core access assignment for this member.");
  const targetStatusText = target.status === "frozen"
    ? text("已冻结", "Frozen") : target.status === "disabled" ? text("已停用", "Disabled") : text("正常", "Active");
  const primaryAction = !query.isPending && !query.error ? (
    props.kind === "deployment" ? <>
      {enabled || !fact ? <ConfirmAction label={text(fact ? "暂停新业务" : "登记停新", fact ? "Pause new business" : "Register paused admission")}
        prompt={text(`暂停${props.core.name}的新业务准入，保留原数据、配置、绑定及获权善后。`,
          `Pause new business admission for ${props.core.name}. Existing data, configuration, bindings and authorized recovery are retained.`)}
        tone="danger" disabled={disabled} onConfirm={() => change(false)} /> : null}
      {!enabled && <ActionButton label={text(fact ? "恢复新业务" : "登记开放准入", fact ? "Resume new business" : "Register open admission")}
        intent="confirm" disabled={disabled} onAction={() => change(true)} />}
    </> : enabled
      ? <ConfirmAction label={text(props.kind === "tenant" ? "停用 Core" : "撤回分配", props.kind === "tenant" ? "Disable Core" : "Revoke assignment")}
        prompt={text(props.kind === "tenant" ? "停用后保留数据和配置，关闭该租户的普通业务使用。" : "撤回后该成员不能继续使用此 Core，原数据保留。",
          props.kind === "tenant" ? "Data and configuration are retained. Ordinary use by this tenant will close." : "This member will lose Core access. Existing data is retained.")}
        tone="danger" disabled={disabled} onConfirm={() => change(false)} />
      : props.kind === "tenant"
      ? <Button type="primary" disabled={disabled || !targetActive.current}
          onClick={() => setGrantReview({ revision: fact?.revision ?? 0, version: props.core.version })}>
          {text("开通 Core", "Enable Core")}
        </Button>
      : <ActionButton label={text("分配 Core", "Assign Core")}
        intent="confirm" disabled={disabled || !targetActive.current} onAction={() => change(true)} />
  ) : null;
  const visibleBlockers = removal.data
    ? (blockersExpanded ? removal.data.blockers : removal.data.blockers.slice(0, 5)) : [];
  const hiddenBlockerCount = removal.data ? Math.max(0, removal.data.blockers.length - visibleBlockers.length) : 0;

  if (props.kind === "member" && props.presentation === "member-workbench") {
    const canViewOrg = canReadOrganizations(user);
    return <section className={grantStyles.grantPanel} aria-label={text("分配详情", "Assignment details")}>
      <UnsavedChangesGuard busy={busy} dirty={Boolean(original)} />
      <div className={grantStyles.grantHead}>
        <h3>{text("分配详情", "Assignment details")}</h3>
        <Button type="text" size="small" icon={<RefreshCw size={14} />} disabled={busy || query.isFetching}
          onClick={() => { void retryRead().catch(() => undefined); }}>
          {text("刷新", "Refresh")}
        </Button>
      </div>
      <QueryState loading={query.isPending} error={query.error} onRetry={retryRead}>
        <div className={grantStyles.relationBar}>
          <div className={grantStyles.relationMember}>
            <span className={grantStyles.relationAvatar} aria-hidden="true">{target.name.slice(0, 1)}</span>
            <div>
              <strong>{target.name}</strong>
              {target.account && <span>{target.account}</span>}
            </div>
          </div>
          <div className={grantStyles.relationBridge}>
            <span className={grantStyles.relationLine} aria-hidden="true" />
            <DataTableStatus tone={enabled ? "success" : "neutral"}>{state}</DataTableStatus>
            <span className={grantStyles.relationLine} aria-hidden="true" />
          </div>
          <div className={grantStyles.relationCore}>
            <CoreBusinessSymbol coreId={props.core.id} />
            <strong>{props.core.name}</strong>
          </div>
        </div>

        <div className={grantStyles.factsCard}>
          <div className={grantStyles.factCol}>
            <span>{text("成员状态", "Member status")}</span>
            <strong>{targetStatusText}</strong>
          </div>
          <div className={grantStyles.factCol}>
            <span>{text("当前分配", "Current assignment")}</span>
            <strong>{state}</strong>
          </div>
          <div className={grantStyles.factCol}>
            <span>{text("当前修订", "Current revision")}</span>
            <strong>{fact ? `v${fact.revision}` : "—"}</strong>
          </div>
        </div>

        <div className={grantStyles.policyBox}>
          <ShieldCheck size={16} aria-hidden="true" />
          <div>
            <strong>{text("成员仍需相应的角色权限与业务空间，才能查看或办理业务。", "Members still need matching role permissions and workspaces to view or handle business records.")}</strong>
            <p>{enabled
              ? text(`撤回后，${target.name}将不能再进入${props.core.name}，原业务记录会保留。`, `After revocation, ${target.name} can no longer enter ${props.core.name}. Historical records are preserved.`)
              : text(`分配后，${target.name}可在其获权角色与空间内进入${props.core.name}。`, `After assignment, ${target.name} can enter ${props.core.name} within authorized roles and workspaces.`)}</p>
          </div>
        </div>

        {!targetActive.current && <Alert type="warning" title={text("成员账号已停用", "The member account is disabled")}
          description={text("原 Core 分配记录保留，恢复账号后按当前分配与权限使用。", "Core assignment records are retained. Restore the account to use its current assignments and permissions.")} />}
        {refreshFailure && <Alert type="warning" title={receipt
          ? text("操作已记录，最新状态尚未读到", "The operation is recorded. The latest state is unavailable.")
          : text("最新状态尚未读到", "The latest state is unavailable.")}
          action={<ActionButton label={text("重新读取", "Read again")} intent="refresh" pending={busy} onAction={retryRead} />} />}
        {failureMessage && !original && <Alert type="error" title={failureMessage} />}
        {original && <div className={ui.boundaryCard}>
          <div className={ui.boundaryBody} style={{ width: "100%", gap: 8 }}>
            <Alert type="warning" title={failureMessage ?? text("本次操作等待核对", "This operation needs confirmation")}
              description={text("请先核对原操作。重新进入本页会保留核对编号。", "Read the original operation first. The reference is retained when you reopen this view.")} />
            <div className={ui.panelActions} style={{ justifyContent: "space-between", width: "100%" }}>
              <span className={ui.monoCode}>{text("核对编号", "Reference")}：{original.input.operationId}</span>
              <ActionButton label={text("核对原操作", "Read original operation")} intent="review" pending={busy} onAction={reconcile} />
            </div>
          </div>
        </div>}
        {receipt && <p className={ui.panelSubtitle}>{text("原操作已提交，请以当前状态的最新读取为准。", "The original operation is recorded. Use the latest current-state read.")}</p>}

        <div className={grantStyles.grantFooter}>
          {canViewOrg ? <Link to={PLATFORM_SETTINGS_ROUTES.organizations.path} className={grantStyles.orgLink}>
            {text("查看所属组织", "View organizations")}<ChevronRight size={14} aria-hidden="true" />
          </Link> : <span />}
          {primaryAction}
        </div>
      </QueryState>
    </section>;
  }

  return <section className={ui.panelCard} aria-label={titleText}>
    <UnsavedChangesGuard busy={busy} dirty={Boolean(original)} />
    {props.kind === "tenant" && <Modal open={Boolean(grantReview)} width={536} destroyOnHidden
      title={text(`为${target.name}开通 ${props.core.name}？`, `Enable ${props.core.name} for ${target.name}?`)}
      onCancel={() => { if (!busy) setGrantReview(undefined); }} closable={!busy} keyboard={!busy} maskClosable={!busy}
      footer={<>
        <Button disabled={busy} onClick={() => setGrantReview(undefined)}>{text("取消", "Cancel")}</Button>
        <ActionButton label={text("确认开通", "Confirm access")} intent="confirm" pending={busy}
          disabled={disabled || !grantReview || reviewChanged}
          onAction={async () => {
            // Only the reviewed revision may enter the existing write and receipt flow.
            if (!grantReview || disabled || reviewChanged) throw new Error("core_grant_review_expired");
            try { await change(true); } finally { setGrantReview(undefined); }
          }} />
      </>}>
      <RecordFacts items={[
        { key: "tenant", label: text("目标企业", "Tenant"), value: `${target.name} · ${target.tenantCode ?? target.id}` },
        { key: "core", label: text("业务 Core", "Business Core"), value: `${props.core.name} · ${grantReview?.version ?? "—"}` }
      ]} />
      <p className={ui.panelSubtitle}>{text("开通后，企业管理员可以为成员分配访问权限。", "After activation, tenant administrators can assign access to members.")}</p>
      {(reviewChanged || query.error) && <Alert type="warning" showIcon title={text("授权状态已变化，请关闭窗口并重新核对。", "Access changed. Close and review the latest state.")} />}
    </Modal>}
    <div className={ui.panelHeader}>
      <div className={ui.panelTitleBlock}>
        <div className={ui.panelTitleGroup}>
          {props.kind === "deployment" ? <Server size={15} aria-hidden="true" /> : props.kind === "tenant" ? <Building2 size={15} aria-hidden="true" /> : null}
          <h3 className={ui.panelTitle}>{titleText}</h3>
          {!query.isPending && !query.error && <DataTableStatus variant="soft" tone={enabled ? "success" : "neutral"}>{state}</DataTableStatus>}
          {fact && <span className={ui.panelCount}>{text(`修订 v${fact.revision}`, `Rev v${fact.revision}`)}</span>}
        </div>
        <p className={ui.panelSubtitle}>{subtitleText}</p>
      </div>
      {primaryAction && <div className={ui.panelActions}>{primaryAction}</div>}
    </div>

    <QueryState loading={query.isPending} error={query.error} onRetry={retryRead}>
      <div className={`${ui.factsStrip} ${ui.factsStripThree}`}>
        <div className={ui.factCell}>
          <span className={ui.factLabel}>{props.kind === "deployment" ? text("目标 Core", "Business Core") : props.kind === "tenant" ? text("目标租户", "Tenant") : text("目标成员", "Member")}</span>
          <span className={ui.factValue}>{props.kind === "deployment" ? props.core.name : target.name}</span>
          <span className={ui.factSub}>{props.kind === "deployment" ? props.core.id : `${text("状态", "Status")}：${targetStatusText}`}</span>
        </div>
        <div className={ui.factCell}>
          <span className={ui.factLabel}>{props.kind === "deployment" ? text("部署准入状态", "Admission state") : text("当前授权状态", "Access state")}</span>
          <span className={ui.factValue}><DataTableStatus variant="soft" tone={enabled ? "success" : "neutral"}>{state}</DataTableStatus></span>
          <span className={ui.factSub}>{props.kind === "deployment" ? text("作用于当前部署实例", "Deployment-wide") : props.core.name}</span>
        </div>
        <div className={ui.factCell}>
          <span className={ui.factLabel}>{text("当前修订", "Current revision")}</span>
          <span className={ui.factValue}>{fact ? `v${fact.revision}` : "—"}</span>
          <span className={ui.factSub}>{fact ? text("受 CAS 并发修订保护", "CAS protected") : text("尚未登记操作修订", "No recorded revision")}</span>
        </div>
      </div>

      <div className={ui.panelBody}>
        {!targetActive.current && <Alert type="warning" title={props.kind === "tenant"
          ? text(target.status === "frozen" ? "租户已冻结" : "租户已停用", target.status === "frozen" ? "The tenant is frozen" : "The tenant is disabled")
          : text("成员账号已停用", "The member account is disabled")}
          description={props.kind === "tenant"
            ? text("原 Core 授权记录保留，恢复租户后按当前权限使用。", "Core access records are retained. Restore the tenant to use its current access.")
            : text("原 Core 分配记录保留，恢复账号后按当前分配与权限使用。", "Core assignment records are retained. Restore the account to use its current assignments and permissions.")} />}
        {props.kind === "deployment" && !fact && query.data && "reason" in query.data && <Alert type="warning" title={query.data.reason} />}

        {/* 部署移除依赖预检（结构化可折叠列表） */}
        {props.kind === "deployment" && query.data && !query.error && !busy && !original && !refreshFailure && <QueryState loading={removal.isPending} error={removal.error}
          onRetry={removal.refetch}>
          <div className={ui.preflightBox}>
            <div className={ui.preflightHead}>
              <div className={ui.panelTitleGroup}>
                {removal.data?.status === "blocked"
                  ? <ShieldAlert size={15} aria-hidden="true" />
                  : <ShieldCheck size={15} aria-hidden="true" />}
                <span className={ui.panelTitle}>{text("移除依赖预检", "Removal preflight")}</span>
                {removal.data && <DataTableStatus tone={removal.data.status === "blocked" ? "warning" : "success"}>
                  {removal.data.status === "blocked"
                    ? text(`存在 ${removal.data.blockers.length} 项阻断依赖`, `${removal.data.blockers.length} blockers`)
                    : text("未发现移除阻碍", "No blockers found")}
                </DataTableStatus>}
              </div>
              <ActionButton label={text("重新核对移除依赖", "Read removal dependencies again")} variant="secondary" intent="review" pending={removal.isFetching}
                onAction={async () => { const result = await removal.refetch(); controller(); if (result.isError) throw result.error; }} />
            </div>
            {removal.data && removal.data.blockers.length > 0 && <ul className={ui.preflightList}>
              {visibleBlockers.map((blocker, index) => <li key={`${blocker.kind}:${blocker.code}:${index}`} className={ui.preflightItem}>
                <span className={ui.preflightDot} aria-hidden="true" />
                <span>{blocker.message}{blocker.operation && <> <code className={ui.monoCode}>{blocker.operation.operationId}</code></>}</span>
              </li>)}
            </ul>}
            <div className={ui.preflightFoot}>
              <span>{text("最近核对时间", "Checked at")}：{formatCheckedAt(removal.data?.checkedAt)}</span>
              {removal.data && removal.data.blockers.length > 5 && <Button type="text" size="small"
                onClick={() => setBlockersExpanded(value => !value)}>
                {blockersExpanded
                  ? <><ChevronUp size={14} aria-hidden="true" />{text("收起依赖列表", "Show fewer")}</>
                  : <><ChevronDown size={14} aria-hidden="true" />{text(`展开全部 ${removal.data.blockers.length} 项（另有 ${hiddenBlockerCount} 项）`, `Show all ${removal.data.blockers.length} blockers`)}</>}
              </Button>}
            </div>
          </div>
        </QueryState>}

        {refreshFailure && <Alert type="warning" title={receipt
          ? text("操作已记录，最新状态尚未读到", "The operation is recorded. The latest state is unavailable.")
          : text("最新状态尚未读到", "The latest state is unavailable.")}
          action={<ActionButton label={text("重新读取", "Read again")} intent="refresh" pending={busy} onAction={retryRead} />} />}
        {failureMessage && !original && <Alert type="error" title={failureMessage} />}
        {original && <div className={ui.boundaryCard}>
          <div className={ui.boundaryBody} style={{ width: "100%", gap: 8 }}>
            <Alert type="warning" title={failureMessage ?? text("本次操作等待核对", "This operation needs confirmation")}
              description={text("请先核对原操作。重新进入本页会保留核对编号。", "Read the original operation first. The reference is retained when you reopen this view.")} />
            <div className={ui.panelActions} style={{ justifyContent: "space-between", width: "100%" }}>
              <span className={ui.monoCode}>{text("核对编号", "Reference")}：{original.input.operationId}</span>
              <ActionButton label={text("核对原操作", "Read original operation")} intent="review" pending={busy} onAction={reconcile} />
            </div>
          </div>
        </div>}
        {receipt && <p className={ui.panelSubtitle}>{text("原操作已提交，请以当前状态的最新读取为准。", "The original operation is recorded. Use the latest current-state read.")}</p>}
      </div>
    </QueryState>
  </section>;
}
