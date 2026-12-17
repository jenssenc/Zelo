/** 公共后台外壳组合。业务路由、菜单和面包屑来自同一受控注册表，当前使用权来自服务端目录。 */
import { Breadcrumb } from "antd";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { matchRoutes, useLocation, useNavigate } from "react-router-dom";
import { coreBreadcrumbEntries, coreNavigationEntries, corePageText, type CoreRegisteredPage, type CoreScopeReference } from "@rental-os/core-contracts";
import { BusinessShell } from "./components/BusinessShell";
import { filterNavigationSections, NativeNavigation, type ShellNavigationSection } from "./components/animate-sidebar/NativeNavigation";
import { NativeAccountMenuView } from "./components/animate-sidebar/NativeAccountMenuView";
import { NativeContextSwitcher, type ShellContextGroup } from "./components/animate-sidebar/NativeContextSwitcher";
import { WorkspaceBreadcrumbCurrent } from "./components/workspace/WorkspaceHeader";
import { WorkspaceDocumentTitle } from "./components/workspace/WorkspaceDocumentTitle";
import { WorkspacePanel, WorkspacePanelToggle } from "./components/workspace/WorkspacePanel";
import { Empty } from "./components/ui/Empty";
import { AnimatedIcon, App, useFeedback } from "./components/ui";
import { RightOutlined } from "./components/ui/icons";
import { HeaderNotifications, type ShellNotifications } from "./features/notifications/HeaderNotifications";
import { RestProvider } from "./features/rest/RestProvider";
import { RestEntry } from "./features/rest/RestEntry";
import { useAdminRuntime, useAdminSession } from "./runtime";
import { useCoreSession } from "./core/useCoreSession";
import type { CoreRouteComponent } from "./core/CoreRoutes";
import { ADMIN_SHELL_METRICS } from "./app/designTokens";
import { useLocale } from "./app/locale";
import { useAdminBrandIcon } from "./app/BrandIconProvider";
import { HugeiconsIcon } from "@hugeicons/react";
import { CreditCardIcon, Settings01Icon } from "@hugeicons/core-free-icons";
import { WorkspaceClock } from "./components/WorkspaceClock";
import { SubscriptionExpiryFloatingCard, hasSubscriptionPermission } from "./features/subscription";
import { canManagePublicResource } from "./application-access";
import { publicAdminMenuPath } from "./application-navigation";
import { PlatformVersion } from "./PlatformVersion";
import { partitionCoreNavigation, readCoreNavigationPreference } from "./core/shell-navigation";
import { AgentResultWorkspace, AgentWorkspaceControls, AgentWorkspaceNavigationTarget, type AgentWorkspaceAttention } from "./features/workbench/AgentResultWorkspace";
import { agentCapabilityKey, agentCapabilityLabel, agentCapabilityPath } from "./features/workbench/agent-capabilities";
import { useAgentCapabilityDirectory } from "./features/workbench/useAgentCapabilities";
import { AgentDemoResults, useAgentMultimodalDemo } from "./features/workbench/AgentDemo";
import { AgentTaskNavigationProvider, AgentTaskReturn } from './core/AgentTaskNavigation';
import type { PlatformAgentTaskSource } from './features/workbench/agent-task-sources';
import type { PlatformAgentDraftContext, PlatformAgentDraftFields, PlatformAgentDraftHandoff, PlatformAgentRetainedTaskDraft } from './application-context';
import "./features/workbench/agent-workbench.css";

const shellMessages = {
  "功能导航": "Navigation", "业务 Core": "Business Core", "平台管理面": "Platform administration", "管理后台": "Admin console",
  "面包屑": "Breadcrumb", "收起面板": "Collapse panel", "展开面板": "Expand panel",
  "当前没有可用的业务工作区": "No business workspace is currently available",
  "Agent工作台": "Agent", "管理控制台": "Admin", "工作模式": "Workspace mode",
  "公共管理": "Shared administration", "业务协作": "Business collaboration",
  "业务管理": "Business management",
  "整个企业": "Tenant-wide", "切换空间失败": "Workspace switch failed"
};
const workspaceAttentionText: Record<AgentWorkspaceAttention, [string, string]> = {
  results: ["成果有更新", "Results updated"], plan: ["计划有更新", "Plan updated"],
  reviews: ["有待审阅的事项", "Review is needed"], activity: ["任务记录有更新", "Activity updated"],
};

const noMessages: ShellNotifications = { available: false, messages: [], loading: false, error: false, refresh: () => undefined, update: () => undefined };
const noPages: ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>> = new Map();
const agentLocatorId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u;

function agentDraftKey(capabilityId: string | null, conversationId: string | null, admissionKey: string | null, taskId: string | null) {
  return JSON.stringify([capabilityId, conversationId, admissionKey, taskId]);
}
type AgentDraftState = {
  drafts: Record<string, AgentDraft>;
  handoff?: { origin: AgentDraftOrigin; to: string };
};
type AgentDraft = { text: string; textRevision?: symbol; fields?: PlatformAgentDraftFields; presentation?: PlatformAgentDraftFields;
  capability?: { coreId: string; key: string; configuration: string }; retainedTaskDraft?: PlatformAgentRetainedTaskDraft };
type AgentDraftOrigin = { key: string; requestedDraftKey: string; taskDrafts: boolean };
const hasDraftContent = (entry: AgentDraft | undefined) => Boolean(entry?.text || entry?.fields);
function activeDraftKey(state: AgentDraftState, origin: AgentDraftOrigin) {
  const handoff = state.handoff;
  return handoff?.origin === origin ? handoff.to : origin.requestedDraftKey;
}

/** 可信宿主接回原 Agent/Copilot 呈现；插槽不改变菜单、路由或接口的授权集合。 */
export type PlatformShellLayout = Pick<ComponentProps<typeof BusinessShell>,
  "navigation" | "sidebarExtra" | "sidebarFooter" | "headerContext" | "headerClassName" | "headerPanelControl" | "contentClassName" | "wrapContent">;

export interface PlatformShellProps {
  children: ReactNode;
  brandName: string;
  brand: ReactNode;
  contextSwitcher?: ReactNode;
  /** 各 Core 独立的当前受权空间与原切换方法；不得复用其他 Core 的空间作为默认值。 */
  coreWorkspaces?: Readonly<Record<string, ShellContextGroup>>;
  publicSections: ShellNavigationSection[];
  pages?: ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>>;
  onSignOut: () => void | Promise<void>;
  notifications?: ShellNotifications;
  notificationDetails?: (id: string) => ReactNode;
  panel?: ReactNode;
  layout?: Partial<PlatformShellLayout>;
  /** 实际装配公共工作中心时提供工作台与业务管理入口。 */
  agentAvailable?: boolean;
  /** 共享 Agent 工作台已提供业务搜索与常用入口时，才隐藏重复的业务工作台菜单。 */
  workbenchIntegrated?: boolean;
  agentDemo?: boolean;
  /** Original task readers enable receipt-to-GUI return without cached URLs. */
  agentTaskSources?: readonly PlatformAgentTaskSource[];
  getCoreContainer?: (coreId: string, pageId: string) => CoreScopeReference['container'];
  /** 受控宿主仅调整已获权菜单的呈现与排序，业务访问仍由原路由/API核验。 */
  mapNavigation?: (sections: ShellNavigationSection[]) => ShellNavigationSection[];
}

export function PlatformShell(props: PlatformShellProps) {
  const session = useAdminSession(), runtime = useAdminRuntime();
  const identity = JSON.stringify([session.tenant?.tenantId, session.user?.id, runtime.currentSessionEpoch()]);
  return <RestProvider key={identity} browserSession={Boolean(session.user && session.tenant && !session.user.isSaasAdmin)} verified={session.sessionVerified}>
    <AgentTaskNavigationProvider sources={props.agentTaskSources ?? []} pages={props.pages ?? noPages} getContainer={props.getCoreContainer}>
      <ShellContents {...props} identity={identity} />
    </AgentTaskNavigationProvider>
  </RestProvider>;
}

function ShellContents({ children, brandName, brand, publicSections, pages = noPages, onSignOut,
  notifications = noMessages, notificationDetails, panel, contextSwitcher, coreWorkspaces, mapNavigation, layout, identity, agentAvailable, workbenchIntegrated, agentDemo }: PlatformShellProps & { identity: string }) {
  const { t: translate, locale } = useLocale(), session = useAdminSession(), cores = useCoreSession();
  const runtime = useAdminRuntime(), { toast } = useFeedback();
  const { modal } = App.useApp();
  const t = (value: string) => locale === "en-US" ? shellMessages[value as keyof typeof shellMessages] ?? translate(value) : value;
  const location = useLocation(), navigate = useNavigate();
  const epoch = runtime.currentSessionEpoch(), sessionSignal = runtime.currentSessionSignal();
  const agent = agentAvailable && !session.user?.isSaasAdmin && location.pathname === "/agent";
  const search = new URLSearchParams(location.search);
  const capabilityId = search.get("capability"), conversationId = search.get("conversation");
  const admissionKey = search.get("admission"), taskId = search.get("task");
  const capabilitySource = useAgentCapabilityDirectory();
  const presets = capabilitySource.data;
  const preset = presets.find(item => agentCapabilityKey(item) === capabilityId);
  const draftCapability = preset?.configuration && capabilityId
    ? { coreId: preset.coreId, key: capabilityId, configuration: JSON.stringify(preset.configuration) } : undefined;
  // URL 定位仅用于内存草稿分区。原对话和任务仍经各自读口复权。
  const requestedDraftKey = agentDraftKey(capabilityId, conversationId, admissionKey, taskId);
  const demo = Boolean(agent && agentDemo && search.get("demo") === "multimodal" && !conversationId);
  const brandIcon = useAdminBrandIcon();
  const [panelOpen, setPanelOpen] = useState(false);
  const [agentPanelOpen, setAgentPanelOpen] = useState(false);
  const [agentContentTarget, setAgentContentTarget] = useState<HTMLDivElement | null>(null);
  const [agentContentOwner, setAgentContentOwner] = useState<string | null>(null);
  const [agentAttention, setAgentAttention] = useState<{ owner: string; scope: string; view: AgentWorkspaceAttention } | null>(null);
  const attentionScope = agent && !demo && session.sessionVerified
    ? JSON.stringify([identity, location.key, requestedDraftKey, draftCapability]) : null;
  const currentAttentionScope = useRef(attentionScope); currentAttentionScope.current = attentionScope;
  const [agentNavigation, setAgentNavigation] = useState<{ target: HTMLDivElement | null; query: string }>({ target: null, query: '' });
  const [agentNavigationMatches, setAgentNavigationMatches] = useState(false);
  const currentAgentNavigate = useRef<((path: string) => void) | undefined>(undefined);
  const setAgentNavigationTarget = useCallback((target: HTMLDivElement | null, query: string, navigate?: (path: string) => void) => {
    currentAgentNavigate.current = navigate;
    setAgentNavigation(previous => previous.target === target && previous.query === query ? previous : { target, query });
  }, []);
  const navigateFromAgentSidebar = useCallback((path: string) => currentAgentNavigate.current?.(path), []);
  const currentContentOwner = useRef<string | null>(null);
  const registerAgentContent = useCallback((owner: string) => {
    if (currentContentOwner.current && currentContentOwner.current !== owner) throw new Error('成果工作区只能绑定同一原任务页面');
    currentContentOwner.current = owner; setAgentContentOwner(owner);
    return () => {
      if (currentContentOwner.current !== owner) return;
      currentContentOwner.current = null; setAgentContentOwner(null);
      setAgentAttention(previous => previous?.owner === owner ? null : previous);
    };
  }, []);
  const reportAgentAttention = useCallback((owner: string, view: AgentWorkspaceAttention | null) => {
    if (!attentionScope || currentAttentionScope.current !== attentionScope || currentContentOwner.current !== owner) return;
    setAgentAttention(previous => {
      if (!view) return previous?.owner === owner && previous.scope === attentionScope ? null : previous;
      if (previous?.owner === owner && previous.scope === attentionScope && previous.view === view) return previous;
      return { owner, scope: attentionScope, view };
    });
  }, [attentionScope]);
  // 当前身份代次内的未发送输入随 GUI 往返保留；不写本机持久缓存，不当成服务端任务。
  const [draftState, setDraftState] = useState<AgentDraftState>({ drafts: {} });
  const taskDrafts = Boolean(agent && !demo);
  const draftStore = useRef(draftState), draftRoute = useRef<AgentDraftOrigin>({ key: location.key, requestedDraftKey, taskDrafts });
  const guardedDraftCapabilities = useRef(new Map<string, string>());
  const discardGuard = useRef<{ origin: AgentDraftOrigin; check(): boolean } | null>(null);
  if (draftRoute.current.key !== location.key || draftRoute.current.requestedDraftKey !== requestedDraftKey || draftRoute.current.taskDrafts !== taskDrafts)
    draftRoute.current = { key: location.key, requestedDraftKey, taskDrafts };
  const draftOrigin = draftRoute.current;
  const draftKey = activeDraftKey(draftState, draftOrigin);
  const matchingDraft = (entry: AgentDraft | undefined) => entry?.capability && (entry.capability.key !== draftCapability?.key
    || entry.capability.configuration !== draftCapability?.configuration)
    ? undefined : entry;
  const agentDraft = agent && session.sessionVerified ? matchingDraft(draftState.drafts[draftKey])?.text ?? "" : "";
  const currentDraftKey = () => activeDraftKey(draftStore.current, draftOrigin);
  const updateDraftState = (next: AgentDraftState) => {
    draftStore.current = next;
    setDraftState(next);
  };
  const sameDraftSession = () => {
    const current = runtime.getSession();
    return session.sessionVerified && current.sessionVerified && !sessionSignal.aborted
      && runtime.currentSessionEpoch() === epoch && current.tenant?.tenantId === session.tenant?.tenantId
      && current.user?.id === session.user?.id;
  };
  const canUpdateDraft = () => agent && sameDraftSession() && draftRoute.current === draftOrigin;
  const editDraft = (change: (entry: AgentDraft | undefined) => AgentDraft | undefined) => {
    if (!canUpdateDraft()) return;
    const current = draftStore.current, key = currentDraftKey();
    const previous = current.drafts[key], next = change(matchingDraft(previous));
    if (next === previous) return;
    const drafts = { ...current.drafts };
    if (next && (hasDraftContent(next) || next.presentation)) drafts[key] = next;
    else delete drafts[key];
    updateDraftState({ ...current, drafts });
  };
  const setAgentDraft = (text: string) => editDraft(entry => ({ ...entry, text, textRevision: text ? Symbol() : undefined, capability: draftCapability }));
  const fieldsCurrent = () => canUpdateDraft() && !demo && Boolean(draftCapability && preset && capabilitySource.isCurrent(preset));
  const draftFields = (kind: "fields" | "presentation"): NonNullable<PlatformAgentDraftContext["presentation"]> => ({
    read: () => fieldsCurrent() ? matchingDraft(draftStore.current.drafts[currentDraftKey()])?.[kind] : undefined,
    update: change => {
      if (!fieldsCurrent()) return;
      editDraft(entry => {
        const fields = change(entry?.[kind]);
        return fields === entry?.[kind] ? entry : { ...entry, text: entry?.text ?? "", [kind]: fields, capability: draftCapability };
      });
    },
  });
  const contextDraft: PlatformAgentDraftContext = {
    ...draftFields("fields"),
    presentation: draftFields("presentation"),
    registerDiscardGuard: check => {
      if (!fieldsCurrent() || !draftCapability) return;
      const guard = { origin: draftOrigin, check };
      guardedDraftCapabilities.current.set(draftCapability.key, draftCapability.configuration);
      discardGuard.current = guard;
      return () => { if (discardGuard.current === guard) discardGuard.current = null; };
    },
    retainedTaskDrafts: () => {
      if (!fieldsCurrent() || !conversationId || currentDraftKey() !== requestedDraftKey) return [];
      return Object.entries(draftStore.current.drafts).flatMap(([key, draft]) => {
        const source = matchingDraft(draft)?.retainedTaskDraft;
        return key !== requestedDraftKey && source?.conversationId === conversationId && hasDraftContent(draft) ? [source] : [];
      });
    },
    discardRetainedTaskDraft: source => {
      if (!sameDraftSession() || !draftCapability || source.conversationId !== conversationId) return;
      const key = agentDraftKey(capabilityId, source.conversationId, source.admissionKey, source.admissionOnly ? null : source.taskId);
      const current = draftStore.current;
      // A late refusal may arrive after navigation. Only the exact retained
      // entry handed to this conversation may be withdrawn.
      if (matchingDraft(current.drafts[key])?.retainedTaskDraft !== source) return;
      const drafts = { ...current.drafts };
      delete drafts[key];
      updateDraftState({ ...current, drafts });
    },
    captureSubmittedText: text => {
      if (!fieldsCurrent() || !preset) return;
      const before = draftStore.current, submittedKey = currentDraftKey(), submitted = matchingDraft(before.drafts[submittedKey]);
      if (!submitted?.text || submitted.text !== text) return;
      const revision = submitted.textRevision ?? Symbol();
      if (!submitted.textRevision) updateDraftState({ ...before, drafts: { ...before.drafts, [submittedKey]: { ...submitted, textRevision: revision } } });
      return expectedFields => {
        if (!sameDraftSession() || !capabilitySource.isCurrent(preset)) return;
        const current = draftStore.current;
        // The revision follows the submitted text through a receipt handoff.
        // Resolve that entry even when the user is editing another draft.
        const key = Object.keys(current.drafts).find(candidate => current.drafts[candidate].textRevision === revision);
        const entry = key === undefined ? undefined : matchingDraft(current.drafts[key]);
        if (key === undefined || !entry || entry.fields !== expectedFields) return;
        const drafts = { ...current.drafts };
        if (entry.presentation) drafts[key] = { ...entry, text: "", textRevision: undefined, fields: undefined };
        else delete drafts[key];
        updateDraftState({ ...current, drafts });
      };
    },
    discard: () => editDraft(() => undefined),
  };
  useEffect(() => {
    const clear = () => { if (Object.keys(draftStore.current.drafts).length || draftStore.current.handoff) updateDraftState({ drafts: {} }); };
    if (!session.sessionVerified || sessionSignal.aborted) clear();
    sessionSignal.addEventListener("abort", clear);
    return () => sessionSignal.removeEventListener("abort", clear);
  }, [session.sessionVerified, sessionSignal]);
  useEffect(() => {
    const current = draftStore.current;
    if (!Object.keys(current.drafts).length) return;
    const drafts = Object.fromEntries(Object.entries(current.drafts).filter(([, { capability }]) => {
      if (!capability) return true;
      const { state } = capabilitySource.availability(capability.coreId);
      if (state !== "configured" && state !== "empty" && state !== "denied" && state !== "unavailable") return true;
      return presets.some(item => agentCapabilityKey(item) === capability.key && JSON.stringify(item.configuration) === capability.configuration);
    }));
    if (Object.keys(drafts).length !== Object.keys(current.drafts).length) updateDraftState({ ...current, drafts });
  }, [capabilitySource, presets]);
  const beginDraftHandoff = (): PlatformAgentDraftHandoff | undefined => {
    if (!canUpdateDraft() || demo || !preset
      || currentDraftKey() !== requestedDraftKey || !capabilitySource.isCurrent(preset)) return;
    let adopted = false;
    return target => {
      const task = "taskId" in target ? target : undefined;
      const closed = "closedTask" in target ? target.closedTask : undefined;
      if (adopted || !canUpdateDraft() || currentDraftKey() !== requestedDraftKey || !capabilitySource.isCurrent(preset)
        || !agentLocatorId.test(target.conversationId) || conversationId !== null && conversationId !== target.conversationId
        || task && (!agentLocatorId.test(task.admissionKey) || task.admissionKey.length > 128 || !agentLocatorId.test(task.taskId))
        || (admissionKey !== null || taskId !== null) !== Boolean(closed)
        || closed && (task || !conversationId || !admissionKey || closed.admissionKey !== admissionKey
          || !agentLocatorId.test(closed.taskId) || taskId !== null && closed.taskId !== taskId)) return false;
      const to = agentDraftKey(capabilityId, target.conversationId, task?.admissionKey ?? null, task?.taskId ?? null);
      const current = draftStore.current;
      const from = matchingDraft(current.drafts[requestedDraftKey]);
      const destination = to !== requestedDraftKey ? matchingDraft(current.drafts[to]) : undefined;
      const retainedTaskDraft = closed && (from?.retainedTaskDraft?.taskId === closed.taskId ? from.retainedTaskDraft :
        Object.freeze({ conversationId: target.conversationId, admissionKey: closed.admissionKey, taskId: closed.taskId, admissionOnly: taskId === null }));
      if (hasDraftContent(destination)) {
        if (from && hasDraftContent(from) && retainedTaskDraft && from.retainedTaskDraft !== retainedTaskDraft) {
          updateDraftState({ ...current, drafts: { ...current.drafts, [requestedDraftKey]: { ...from, retainedTaskDraft } } });
        }
        return false;
      }
      const partition = from?.fields && closed?.partitionFields?.(from.fields);
      if (partition && (draftStore.current !== current || !canUpdateDraft() || !capabilitySource.isCurrent(preset))) return false;
      adopted = true;
      if (to === requestedDraftKey) return true;
      const drafts = { ...current.drafts };
      const next = from && (partition ? { ...from, fields: partition.move } : from);
      if (next && (hasDraftContent(next) || next.presentation)) drafts[to] = {
        ...next, presentation: destination?.presentation ?? next.presentation, retainedTaskDraft: undefined,
      };
      if (from && partition?.retain) drafts[requestedDraftKey] = { text: "", fields: partition.retain, capability: from.capability, retainedTaskDraft };
      else delete drafts[requestedDraftKey];
      // Keep editing the migrated draft while the acknowledged route is being updated.
      updateDraftState({ drafts, handoff: { origin: draftOrigin, to } });
      return true;
    };
  };
  const hasDraft = Object.values(draftState.drafts).some(hasDraftContent);
  const [newTaskPending, setNewTaskPending] = useState(false);
  const ensureDemoPanelOpen = useCallback(() => {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 960px)").matches) {
      setAgentPanelOpen(true);
    }
  }, []);
  const closeAgentPanel = useCallback(() => setAgentPanelOpen(false), []);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  const demoController = useAgentMultimodalDemo({ active: demo, locale, onEnsurePanelOpen: ensureDemoPanelOpen, onResetPanelClose: closeAgentPanel });
  let attention = agentAttention && agentAttention.scope === attentionScope && agentAttention.owner === agentContentOwner
    ? agentAttention.view : undefined;
  if (demo && session.sessionVerified) {
    if (demoController.phase === "awaiting_approval" && (!agentPanelOpen || demoController.activeTab !== "approvals")) attention = "reviews";
    else if (demoController.phase === "verified" && !agentPanelOpen) attention = "results";
  }
  useLayoutEffect(() => {
    if (!demo) setAgentPanelOpen(false);
  }, [demo]);
  useEffect(() => {
    if (!hasDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDraft]);
  // 收展属于公共外壳；缺业务插槽只显示空态，不因此开放 Agent 或业务操作。
  const workspacePanel = panel ?? (agent ? demo ? <AgentDemoResults controller={demoController} />
    : <AgentResultWorkspace contentRef={setAgentContentTarget} hasContent={Boolean(agentContentOwner)} />
    : <Empty description={t("当前没有可用的业务工作区")} />);
  const presetRoutes = presets.map(item => {
    const coreName = cores.data?.cores.find(entry => entry.core.id === item.coreId)?.core.name ?? item.coreId;
    return { path: agentCapabilityPath(item), label: agentCapabilityLabel(item, presets, locale, coreName),
      icon: <AnimatedIcon name="ai" /> };
  });
  const agentSections: ShellNavigationSection[] = agentAvailable ? [{ key: "agent", label: "Agent", routes: [
    { path: "/agent?view=new", label: locale === "en-US" ? "New task" : "新任务", icon: <AnimatedIcon name="ai" /> },
    { path: "/agent", label: locale === "en-US" ? "Workbench" : "工作台", icon: <AnimatedIcon name="dashboard" /> },
    { path: "/agent?view=tasks", label: locale === "en-US" ? "My tasks" : "我的任务", icon: <AnimatedIcon name="orders" /> },
    { path: "/agent?view=attention", label: locale === "en-US" ? "Needs attention" : "待我处理", icon: <AnimatedIcon name="review" /> },
    { path: "/agent?view=recent", label: locale === "en-US" ? "Recent tasks" : "最近任务", icon: <AnimatedIcon name="schedule" /> },
    ...presetRoutes,
    ...(agentDemo ? [{ path: "/agent?demo=multimodal",
      label: locale === "en-US" ? "Multimodal plan · Demo" : "多式联运方案 · 演示", icon: <AnimatedIcon name="file" /> }] : []),
  ] }] : [];
  const navigateAgent = async (path: string, onNavigate: (path: string) => void) => {
    if (newTaskPending || !session.sessionVerified || runtime.currentSessionEpoch() !== epoch) return;
    if (path.startsWith("/agent?view=new&capability=")) {
      const requested = new URL(path, window.location.origin), key = requested.searchParams.get('capability');
      const targetCapability = presets.find(item => agentCapabilityKey(item) === key);
      if (!targetCapability || !capabilitySource.isCurrent(targetCapability)) return;
      const conversation = requested.searchParams.get('conversation');
      if (conversation && !agentLocatorId.test(conversation)) return;
    }
    const draftToClear = currentDraftKey();
    const before = matchingDraft(draftStore.current.drafts[draftToClear]);
    if (path === "/agent?view=new" && agent && hasDraftContent(before)) {
      const mayDiscard = () => {
        const guard = discardGuard.current;
        if (guard?.origin === draftOrigin) {
          try { return guard.check(); } catch { return false; }
        }
        return !draftCapability || guardedDraftCapabilities.current.get(draftCapability.key) !== draftCapability.configuration;
      };
      const explainBlockedDraft = () => toast({ type: "warning", title: locale === "en-US"
        ? "Check the current draft and its original operations before clearing it." : "请先核对当前草稿及其原操作，再清空并新建。" });
      if (!mayDiscard()) { explainBlockedDraft(); return; }
      setNewTaskPending(true);
      try {
        const discard = await modal.confirm({ title: locale === "en-US" ? "Start a new task?" : "开始新任务？",
          content: locale === "en-US" ? "Continue editing or clear the unsent text, conditions, and draft files for this task." : "可以继续编辑，也可以清空当前任务未发送的文字、条件和草稿附件后重新开始。",
          okText: locale === "en-US" ? "Clear and start" : "清空并新建", cancelText: locale === "en-US" ? "Continue editing" : "继续编辑" });
        if (!discard || !canUpdateDraft() || currentDraftKey() !== draftToClear || draftStore.current.drafts[draftToClear] !== before) return;
        if (!mayDiscard()) { explainBlockedDraft(); return; }
        contextDraft.discard();
      } finally { setNewTaskPending(false); }
    } else if (path === "/agent?view=new" && agent && !conversationId && !admissionKey && !taskId && before?.presentation) {
      contextDraft.discard();
    }
    onNavigate(path);
  };
  const entries = useMemo(() => cores.data ? coreNavigationEntries(pages, cores.data, locale) : [], [cores.data, pages, locale]);
  const permittedCoreIds = [...new Set(entries.map(entry => entry.coreId))];
  const matched = matchRoutes([...pages.values()].map(page => ({ path: page.path, handle: page })), location.pathname)?.at(-1);
  const registered = matched?.route.handle;
  const preferenceKey = JSON.stringify(["platform-core-navigation", session.tenant?.tenantId, session.user?.id]);
  const [preference, setPreference] = useState(() => {
    try { return readCoreNavigationPreference(window.sessionStorage, preferenceKey); }
    catch { return { paths: {} }; }
  });
  const selectedCoreId = registered
    ? cores.canAccess(registered.coreId, registered.definition.permissions) ? registered.coreId : undefined
    : permittedCoreIds.includes(preference.coreId ?? "") ? preference.coreId : permittedCoreIds[0];
  const selectedCore = cores.data?.cores.find(entry => entry.core.id === selectedCoreId)?.core;
  const selectedWorkspace = selectedCoreId ? coreWorkspaces?.[selectedCoreId] : undefined;
  const corePicker = !session.user?.isSaasAdmin && (coreWorkspaces !== undefined || new Set([...pages.values()].map(page => page.coreId)).size > 1);
  useEffect(() => {
    if (!registered || !selectedCoreId) return;
    const menu = entries.filter(entry => entry.coreId === selectedCoreId &&
      (location.pathname === entry.path || location.pathname.startsWith(entry.path + "/")))
      .sort((a, b) => b.path.length - a.path.length)[0];
    setPreference(previous => {
      const paths = { ...previous.paths, ...(menu ? { [selectedCoreId]: menu.path } : {}) };
      if (previous.coreId === selectedCoreId && (!menu || previous.paths[selectedCoreId] === menu.path)) return previous;
      const next = { coreId: selectedCoreId, paths };
      try { window.sessionStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* 偏好不可写不影响原授权导航。 */ }
      return next;
    });
  }, [entries, registered, selectedCoreId, location.pathname, preferenceKey]);
  const sections = useMemo(() => {
    const groups = new Map<string, ShellNavigationSection>(publicSections.map(section => [section.key,
      { ...section, routes: [...section.routes] }]));
    for (const entry of entries.filter(entry => entry.coreId === selectedCoreId)) {
      const label = entry.group ?? entry.coreName;
      const shared = publicSections.find(section => translate(section.label) === label || section.label === label);
      const key = shared?.key ?? JSON.stringify([entry.coreId, entry.group]);
      const group = groups.get(key) ?? { key, label, routes: [] };
      group.routes.push({ path: entry.path, label: entry.label });
      groups.set(key, group);
    }
    const result = [...groups.values()];
    return mapNavigation ? mapNavigation(result) : result;
  }, [publicSections, entries, selectedCoreId, translate, mapNavigation]);
  const navigation = partitionCoreNavigation(sections, new Map(entries.map(entry => [entry.path, entry.coreId])), selectedCoreId,
    new Set(publicSections.flatMap(section => section.routes.map(route => route.path))),
    new Set(publicSections.filter(section => section.key === "collaboration" || section.key === "automation")
      .flatMap(section => section.routes.map(route => route.path))));
  // 行业适配可以重排业务组，公共功能的名称与图标仍由公共贡献维护。
  const publicGroups = new Map(publicSections.map(section => [section.key, section]));
  const publicPresentation = (section: ShellNavigationSection) => {
    const original = publicGroups.get(section.key);
    return original ? { ...section, label: original.label, displayLabel: original.displayLabel, icon: original.icon } : section;
  };
  // Core与公共菜单统一放入“业务管理”，保留原折叠组；键带归属，避免同名组共享展开状态。
  const businessSections = [
    ...navigation.business.map(section => ({ ...section, key: `core:${selectedCoreId}:${section.key}`,
      icon: section.icon ?? (section.key === "overview" ? <AnimatedIcon name="dashboard" /> : undefined) })),
    ...[...navigation.collaboration, ...navigation.public].map(publicPresentation).map(section => ({ ...section, key: `public:${section.key}`,
      icon: section.icon ?? (section.key === "overview" ? <AnimatedIcon name="dashboard" /> : undefined) })),
  ].map(section => ({ ...section, routes: section.routes.filter(route =>
    route.path !== "/settings/appearance" && !(agentAvailable && (route.path === "/" || workbenchIntegrated && route.path === "/work"))) }))
    .filter(section => section.routes.length);
  const publicPathname = publicAdminMenuPath(location.pathname);
  const publicRoute = publicSections.flatMap(section => section.routes)
    .filter(route => route.path === publicPathname || publicPathname.startsWith(`${route.path}/`))
    .sort((left, right) => right.path.length - left.path.length)[0];
  const breadcrumbs = registered && cores.data ? coreBreadcrumbEntries(pages, registered,
    Object.fromEntries(Object.entries(matched?.params ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string")), cores.data, locale) : [];
  // 菜单沿 Router 已匹配的路径定位，编码后的 Core 和静态页片段也对应同一登记项。
  const currentPathname = matched?.pathname ?? publicPathname;
  const current = sections.flatMap(section => section.routes).filter(route => currentPathname === route.path || currentPathname.startsWith(`${route.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];
  const currentSection = publicSections.find(section => section.routes.some(route => route.path === current?.path))
    ?? sections.find(section => section.routes.some(route => route.path === current?.path));
  const sectionLabel = currentSection && t(currentSection.displayLabel ?? currentSection.label);
  const sectionCrumb = sectionLabel && (!publicRoute || sectionLabel !== t(publicRoute.displayLabel ?? publicRoute.label))
    ? [{ key: "section", title: <span className="breadcrumb-section">{sectionLabel}</span> }] : [];
  const personalPages: Record<string, string> = {
    "/settings/profile": t("个人中心"),
    "/settings/security": locale === "en-US" ? "Account security" : "账号安全",
    "/settings/enterprise-login": locale === "en-US" ? "Sign-in methods" : "登录方式",
    "/settings/appearance": t("外观与音效"),
    "/settings/tenant-appearance": t("外观与音效"),
  };
  const personalPage = personalPages[location.pathname];
  const agentView = search.get("view");
  const agentSubLabel = demo
    ? (locale === "en-US" ? "Multimodal plan · Demo" : "多式联运方案 · 演示")
    : preset
      ? corePageText(preset.title, locale)
      : agentView === "new" ? (locale === "en-US" ? "New task" : "新任务")
      : agentView === "tasks" ? (locale === "en-US" ? "My tasks" : "我的任务")
      : agentView === "attention" ? (locale === "en-US" ? "Needs attention" : "待我处理")
      : agentView === "recent" ? (locale === "en-US" ? "Recent tasks" : "最近任务")
      : undefined;
  const items = breadcrumbs.length ? [...sectionCrumb, ...breadcrumbs.map((crumb, index) => ({ key: crumb.key, title: crumb.path
    ? <button type="button" className="breadcrumb-link" onClick={() => navigate(crumb.path!)}>{crumb.label}</button>
    : index === breadcrumbs.length - 1 ? <WorkspaceBreadcrumbCurrent>{crumb.label}</WorkspaceBreadcrumbCurrent> : crumb.label }))]
    : agent
      ? agentSubLabel
        ? [
            { key: "agent-root", title: <button type="button" className="breadcrumb-link" onClick={() => navigate("/agent")}>{t("Agent工作台")}</button> },
            { key: "current", title: <WorkspaceBreadcrumbCurrent>{agentSubLabel}</WorkspaceBreadcrumbCurrent> },
          ]
        : [{ key: "current", title: <WorkspaceBreadcrumbCurrent>{t("Agent工作台")}</WorkspaceBreadcrumbCurrent> }]
      : personalPage
        ? [...(location.pathname === "/settings/profile" ? [] : [{ key: "profile", title: <button type="button" className="breadcrumb-link"
            onClick={() => navigate("/settings/profile")}>{t("个人中心")}</button> }]),
          { key: "current", title: <WorkspaceBreadcrumbCurrent>{personalPage}</WorkspaceBreadcrumbCurrent> }]
        : [...sectionCrumb, { key: "current", title: <WorkspaceBreadcrumbCurrent>{t(publicRoute?.displayLabel ?? publicRoute?.label ?? "工作台")}</WorkspaceBreadcrumbCurrent> }];
  const saas = session.user?.isSaasAdmin === true;
  const canPlatformSettings = canManagePublicResource(session.user, "saas", "system:params:manage");
  const billingPermission = saas ? "system:tenant:subscription:manage" : "rental-os:subscription:view";
  const coreSwitch = (coreId: string) => {
    const available = entries.filter(entry => entry.coreId === coreId &&
      cores.canAccess(coreId, pages.get(entry.key)?.definition.permissions ?? []));
    if (!available.length) return;
    setPreference(previous => {
      if (previous.coreId === coreId) return previous;
      const next = { coreId, paths: previous.paths };
      try { window.sessionStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* 偏好不可写不影响原授权导航。 */ }
      return next;
    });
    if (!agent) {
      const target = available.find(entry => entry.path === preference.paths[coreId]) ?? available[0];
      if (target) navigate(target.path);
    }
  };
  const workspaceSwitch = selectedWorkspace && selectedCoreId ? { ...selectedWorkspace, onChange: async (id: string) => {
    const before = runtime.getSession();
    if (!before.sessionVerified || !cores.canAccess(selectedCoreId, [])
      || !selectedWorkspace.options.some(option => option.id === id)) throw new Error("空间选择已失效");
    // 原空间命令负责会话与页面寿命。它可能重建整个 Shell，公共壳不在成功后补旧导航。
    await selectedWorkspace.onChange(id);
  } } : undefined;
  const demoStage = demoController.phase === "verified" ? 2 : demoController.phase === "awaiting_approval" ? 1 : 0;
  const agentFlatSelectedKey = agent
    ? (search.get('conversation') ? '' : preset ? agentCapabilityPath(preset) : demo ? "/agent?demo=multimodal" : agentView ? `/agent?view=${agentView}` : "/agent")
    : "";
  const nonAgentSelectedKey = !agent ? (current?.path ?? publicPathname) : "";
  const documentTitle = agent ? agentSubLabel ?? t("工作台")
    : personalPage ?? (registered ? corePageText(registered.definition.title, locale)
      : t(publicRoute?.displayLabel ?? publicRoute?.label ?? (saas ? "平台管理面" : "工作台")));
  // Only the matched business route supplies a Core suffix. The remembered Core
  // does not make a platform page or the shared Agent belong to that Core.
  const documentContext = agent ? "Agent" : registered ? selectedCore?.name : undefined;
  return <WorkspaceDocumentTitle scopeKey={JSON.stringify([identity, location.pathname, location.search, selectedWorkspace?.value])}
    title={documentTitle} brandName={brandName} context={documentContext}>
    <AgentWorkspaceControls.Provider value={{ open: agentPanelOpen, toggle: () => setAgentPanelOpen(value => !value),
    draft: agentDraft, setDraft: setAgentDraft, contextDraft, beginDraftHandoff, demoStage, demoController,
    contentTarget: agentContentTarget, registerContent: registerAgentContent, reportAttention: reportAgentAttention, ensureOpen: ensureDemoPanelOpen,
    navigationTarget: agentNavigation.target, navigationQuery: agentNavigation.query, navigateFromSidebar: navigateFromAgentSidebar,
    reportNavigationMatches: setAgentNavigationMatches }}>
    <BusinessShell fullWidth={!saas} referenceSidebar identity={identity}
      selectedKey={agent ? (location.pathname + location.search) : (current?.path ?? location.pathname)}
    brand={corePicker ? <NativeContextSwitcher title={session.tenant?.tenantName || brandName}
      subtitle={[selectedCore?.name, selectedWorkspace?.options.find(option => option.id === selectedWorkspace.value)?.name
        ?? (selectedCore?.scope.kind === "tenant" ? t("整个企业") : undefined)].filter(Boolean).join(" · ") || t("管理后台")}
      brand={brand} brandUnframed={brandIcon.isPlatformMark} compact label={t("业务 Core")} value={selectedCoreId ?? ""}
      options={permittedCoreIds.map(id => ({ id, name: cores.data!.cores.find(entry => entry.core.id === id)!.core.name }))}
      onChange={coreSwitch} secondary={workspaceSwitch} onError={() => toast({ type: "error", title: t("切换空间失败") })} />
      : contextSwitcher ?? <NativeContextSwitcher title={saas ? brandName : session.tenant?.tenantName || brandName}
      fullTitle={saas ? brandName : session.tenant?.tenantName || brandName} subtitle={t(saas ? "平台管理面" : agent ? "Agent工作台" : "管理后台")}
      brand={brand} brandUnframed={brandIcon.isPlatformMark} compact options={[]} value="" label={t("业务 Core")} onChange={() => undefined} />}
    account={<><PlatformVersion core={selectedCore} /><NativeAccountMenuView name={session.user?.displayName ?? ""} account={session.user?.account ?? ""}
      compact
      billingAction={hasSubscriptionPermission(session.user, billingPermission) ? {
        label: t("版本订阅"), icon: <HugeiconsIcon icon={CreditCardIcon} strokeWidth={2} />,
        onSelect: () => navigate(saas ? "/platform/subscriptions" : "/settings/subscription")
      } : undefined}
      actions={[
        { label: t("个人中心"), icon: <AnimatedIcon name="users" />, onSelect: () => navigate("/settings/profile") },
        { label: t("外观与音效"), icon: <HugeiconsIcon icon={Settings01Icon} strokeWidth={2} />,
          onSelect: () => navigate("/settings/appearance") },
        ...(canPlatformSettings ? [{ label: t("平台参数"), icon: <HugeiconsIcon icon={Settings01Icon} strokeWidth={2} />,
          onSelect: () => navigate("/platform/system") }] : []),
      ]}
      onSignOut={onSignOut} /></>}
    navigation={layout?.navigation ?? (!saas ? ({ query, onNavigate }) => <>
      {agentAvailable && <NativeNavigation flat showEmpty={false} query={query} onNavigate={path => void navigateAgent(path, onNavigate)}
        selectedKey={agentFlatSelectedKey} sections={agentSections} />}
      {agent && <AgentWorkspaceNavigationTarget query={query} onNavigate={path => void navigateAgent(path, onNavigate)} onTarget={setAgentNavigationTarget} />}
      <nav aria-label={t("业务管理")}><NativeNavigation sections={businessSections}
        showEmpty={!agentNavigationMatches && !filterNavigationSections(agentSections, query, translate).length}
        selectedKey={nonAgentSelectedKey} query={query} onNavigate={onNavigate} /></nav>
    </> : ({ query, onNavigate }) => <>
      <NativeNavigation sections={navigation.business} groupLabel={selectedCore?.name ?? t("业务 Core")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
      <NativeNavigation sections={navigation.collaboration} groupLabel={t("业务协作")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
      <NativeNavigation sections={navigation.public} groupLabel={t("公共管理")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
    </>)}
    sidebarExtra={layout?.sidebarExtra}
    sidebarFooter={layout?.sidebarFooter}
    headerClassName={layout?.headerClassName}
    contentClassName={layout?.contentClassName}
    headerTitleTarget={false} headerContext={layout?.headerContext ?? <Breadcrumb aria-label={t("面包屑")}
      separator={<RightOutlined size={13} className="workspace-breadcrumb-separator" />} items={items} />}
    headerUtilities={<><AgentTaskReturn workbenchPath={agentAvailable && workbenchIntegrated ? "/agent" : "/work"} />
      <RestEntry /><HeaderNotifications inbox={notifications} renderDetails={notificationDetails} /></>}
    headerTime={<WorkspaceClock />}
    headerPanelControl={layout?.headerPanelControl ?? <WorkspacePanelToggle open={agent ? agentPanelOpen : panelOpen}
      onChange={agent ? setAgentPanelOpen : setPanelOpen} controls={agent ? "agent-result-workspace" : "platform-workspace-panel"}
      attention={agent && attention ? workspaceAttentionText[attention][locale === "en-US" ? 1 : 0] : undefined}
      label={agent ? locale === "en-US" ? "Results workspace" : "成果工作区" : t(panelOpen ? "收起面板" : "展开面板")} />}
    wrapContent={layout?.wrapContent ?? (column => <WorkspacePanel id={agent ? "agent-result-workspace" : "platform-workspace-panel"}
      label={agent ? locale === "en-US" ? "Results workspace" : "成果工作区" : t("业务 Core")} open={agent ? agentPanelOpen : panelOpen}
      defaultWidth={agent ? ADMIN_SHELL_METRICS.agentWorkspaceDefaultWidth : ADMIN_SHELL_METRICS.workspacePanelDefaultWidth}
      minWidth={agent ? 340 : ADMIN_SHELL_METRICS.workspacePanelMinWidth}
      maxWidth={ADMIN_SHELL_METRICS.workspacePanelMaxWidth}
      storageKey={agent ? "zelo:shell:agent-panel-width" : "zelo:shell:workspace-panel-width"}
      onClose={agent ? closeAgentPanel : closePanel} panel={workspacePanel}><div className="workspace-main-panel">{column}</div></WorkspacePanel>)}
    overlay={<SubscriptionExpiryFloatingCard />}>
    {children}
  </BusinessShell></AgentWorkspaceControls.Provider></WorkspaceDocumentTitle>;
}
