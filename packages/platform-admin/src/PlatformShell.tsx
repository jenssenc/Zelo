/** 公共后台外壳组合。业务路由、菜单和面包屑来自同一受控注册表，当前使用权来自服务端目录。 */
import { ArrowLeftRight, Bell, House, LogOut, RefreshCw, ShieldCheck, WifiOff } from "lucide-react";
import { AssistantMark, AssistantSpark } from "./components/AssistantMark";
import { WorkspaceGoalContext, workspaceScope } from "./features/workbench/WorkspaceGoals";
import { Breadcrumb } from "antd";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { PlatformApplicationContext, type PlatformAgentDraftTarget } from "./application-context";
import { matchRoutes, useLocation, useNavigate } from "react-router-dom";
import { coreBreadcrumbEntries, coreNavigationEntries, corePageKey, corePageText, type CoreRegisteredPage, type CoreScopeReference } from "@rental-os/core-contracts";
import { BusinessShell } from "./components/BusinessShell";
import { inspectSessionDrafts } from "./components/UnsavedChangesGuard";
import { filterNavigationSections, NativeNavigation, type ShellNavigationSection } from "./components/animate-sidebar/NativeNavigation";
import { NativeAccountMenuView } from "./components/animate-sidebar/NativeAccountMenuView";
import { NativeContextSwitcher, type ShellContextGroup } from "./components/animate-sidebar/NativeContextSwitcher";
import { BusinessSpaceSwitcher, type BusinessChoice } from "./components/animate-sidebar/BusinessSpaceSwitcher";
import { WorkspaceBreadcrumbCurrent } from "./components/workspace/WorkspaceHeader";
import { WorkspaceDocumentTitle } from "./components/workspace/WorkspaceDocumentTitle";
import { WorkspacePanel, WorkspacePanelToggle } from "./components/workspace/WorkspacePanel";
import { Empty } from "./components/ui/Empty";
import { AnimatedIcon, App, Button, Result, useFeedback } from "./components/ui";
import { RightOutlined } from "./components/ui/icons";
import { HeaderNotifications, type ShellNotifications } from "./features/notifications/HeaderNotifications";
import { RestProvider } from "./features/rest/RestProvider";
import { WorkspaceUtilities } from "./components/workspace/WorkspaceUtilities";
import { isTransientRefreshError, useAdminRuntime, useAdminSession } from "./runtime";
import { useCoreSession } from "./core/useCoreSession";
import type { CoreRouteComponent } from "./core/CoreRoutes";
import { ADMIN_SHELL_METRICS } from "./app/designTokens";
import { ADMIN_BRAND_NAME } from "./app/branding";
import { useLocale } from "./app/locale";
import { useAdminBrandIcon } from "./app/BrandIconProvider";
import { AppearanceSwitcher } from "./components/AppearanceSwitcher";
import { HugeiconsIcon } from "@hugeicons/react";
import { AiBrain01Icon, Briefcase01Icon, CreditCardIcon, GridViewIcon, Settings01Icon } from "@hugeicons/core-free-icons";
import { WorkspaceClock } from "./components/WorkspaceClock";
import { SubscriptionExpiryFloatingCard } from "./features/subscription/SubscriptionExpiryFloatingCard";
import { hasSubscriptionPermission } from "./features/subscription/subscription-access";
import { canManagePublicResource } from "./application-access";
import { PLATFORM_AI_SETTINGS_PATH, publicAdminMenuPath, TENANT_AI_SETTINGS_PATH } from "./application-navigation";
import { PlatformVersion } from "./PlatformVersion";
import { matchNavigationPath, partitionCoreNavigation, readCoreNavigationPreference } from "./core/shell-navigation";
import { type MandateNote, type RolePreferences, AgentResultWorkspace, AgentWorkspaceControls, AgentWorkspaceNavigationTarget, type AgentWorkspaceAttention } from "./features/workbench/AgentResultWorkspace";
import { agentCapabilityKey, agentCapabilityPath, assistantProfiles, assistantPath, manualPageKey, validateAssistantDefinitions, type AssistantDefinition } from "./features/workbench/agent-capabilities";
import { BusinessAgentPanel, BusinessAgentProvider, useBusinessAgent } from "./core/BusinessAgent";
import { AUTOMATION_PAGE_PATH, canManageAutomation } from "./features/automation/client";
import { useAgentCapabilityDirectory } from "./features/workbench/useAgentCapabilities";
import { AgentDemoResults, useAgentMultimodalDemo } from "./features/workbench/AgentDemo";
import { AgentTaskNavigationProvider, AgentTaskReturn } from './core/AgentTaskNavigation';
import { agentTaskContainerKeyForCore, type PlatformAgentTaskSource } from './features/workbench/agent-task-sources';
import type { PlatformAgentDraftContext, PlatformAgentDraftFields, PlatformAgentDraftHandoff } from './application-context';
import "./features/workbench/agent-workbench.css";

const workspaceAttentionText: Record<AgentWorkspaceAttention, [string, string]> = {
  results: ["成果已更新", "Results updated"],
  plan: ["计划已更新", "Plan updated"],
  reviews: ["有待确认或审批项", "Review or approval pending"],
  activity: ["执行记录已更新", "Activity updated"],
};

const shellMessages = {
  "常用": "General", "平台管理": "Administration", "自动化规则": "Automation rules",
  "功能导航": "Navigation", "业务 Core": "Business Core", "平台管理面": "Platform administration", "管理后台": "Admin console",
  "面包屑": "Breadcrumb", "收起面板": "Collapse panel", "展开面板": "Expand panel",
  "当前没有可用的业务工作区": "No business workspace is currently available",
  "AI 与助手": "AI & assistants", "岗位助手与技能": "Roles & skills",
  "Agent工作台": "Agent", "管理控制台": "Admin", "工作模式": "Workspace mode",
  "公共管理": "Shared administration", "业务协作": "Business collaboration", "自动化": "Automation",
  "业务管理": "Business management", "业务空间": "Business spaces", "消息中心": "Inbox", "首页": "Home",
  "整个企业": "Tenant-wide", "切换空间失败": "Workspace switch failed"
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
  inlineOwner?: symbol;
  note?: MandateNote;
  roleSkills?: readonly { coreId: string; key: string; version: string }[];
  capability?: { coreId: string; key: string; configuration: string } };
const hasDraftContent = (entry: AgentDraft) => Boolean(entry.text || entry.fields || entry.note);
type AgentDraftOrigin = { key: string; requestedDraftKey: string; taskDrafts: boolean };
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
  assistantDefinitions?: readonly AssistantDefinition[];
  /** Presentation only. Availability always comes from the current directory. */
  businessPresentation?: Readonly<Record<string, { name?: string; icon?: ReactNode; groupLabel?: string;
    groupIcon?: ReactNode; groupIcons?: Readonly<Record<string, ReactNode>> }>>;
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
  notifications = noMessages, notificationDetails, panel, contextSwitcher, coreWorkspaces, businessPresentation, assistantDefinitions, mapNavigation, layout, identity, agentAvailable, workbenchIntegrated, agentDemo }: PlatformShellProps & { identity: string }) {
  const { t: translate, locale } = useLocale(), session = useAdminSession(), cores = useCoreSession();
  const runtime = useAdminRuntime(), { toast } = useFeedback();
  const { modal } = App.useApp();
  const t = (value: string) => locale === "en-US" ? shellMessages[value as keyof typeof shellMessages] ?? translate(value) : value;
  const location = useLocation(), navigate = useNavigate();
  const epoch = runtime.currentSessionEpoch(), sessionSignal = runtime.currentSessionSignal();
  const agent = agentAvailable && !session.user?.isSaasAdmin && location.pathname === "/agent";
  const application = useContext(PlatformApplicationContext), Chat = application?.agentWorkspaceChat;
  const [sideChat, setSideChat] = useState<{ route: string; id: string; version: string; owner: symbol; prefix: string;
    current(): boolean; target?: PlatformAgentDraftTarget }>();
  const route = JSON.stringify([location.key, location.pathname, location.search, location.hash]);
  const inline = !agent && sideChat?.route === route && sideChat.current() ? sideChat : undefined;
  useEffect(() => { if (sideChat && !inline) setSideChat(undefined); }, [inline, sideChat]);
  const search = new URLSearchParams(location.search);
  const capabilityId = agent ? search.get("capability") : inline?.id ?? null;
  const conversationId = agent ? search.get("conversation") : inline?.target?.conversationId ?? null;
  const inlineTask = inline?.target && "taskId" in inline.target ? inline.target : undefined;
  const admissionKey = agent ? search.get("admission") : inlineTask?.admissionKey ?? null;
  const taskId = agent ? search.get("task") : inlineTask?.taskId ?? null;
  const capabilitySource = useAgentCapabilityDirectory();
  const presets = capabilitySource.data;
  const preset = presets.find(item => agentCapabilityKey(item) === capabilityId);
  const english = locale === "en-US";
  const definitions = useMemo(() => {
    if (!workbenchIntegrated) return [];
    const items = assistantDefinitions ?? [];
    validateAssistantDefinitions(items, pages);
    return items;
  }, [assistantDefinitions, pages, workbenchIntegrated]);
  const assistants = workbenchIntegrated ? assistantProfiles(definitions, presets,
    id => businessPresentation?.[id]?.name ?? cores.data?.cores.find(entry => entry.core.id === id)?.core.name, english) : [];
  const activeRole = preset ? assistants.find(role => role.skills.includes(preset)) :
    assistants.find(role => role.id === search.get("role") && ["assistant", "skills"].includes(search.get("view") ?? ""));
  const memberScope = JSON.stringify(["zelo-assistant-preferences-v1", session.tenant?.tenantId, session.user?.id]);
  const [personal, setPersonal] = useState(() => {
    type Settings = { pins?: string[]; hidden: string[]; roles: Map<string, RolePreferences> };
    const value: Settings = { hidden: [], roles: new Map() };
    if (!workbenchIntegrated || !session.sessionVerified || !session.user?.id || !session.tenant?.tenantId || session.user.isSaasAdmin) return value;
    try {
      const raw = window.localStorage.getItem(memberScope);
      if (!raw || raw.length > 32768) return value;
      const parsed = JSON.parse(raw);
      const entries = (list: unknown) => Array.isArray(list)
        ? [...new Set(list.filter((id): id is string => typeof id === "string" && id.length <= 256))].slice(0, 64) : [];
      if (Array.isArray(parsed.pins)) value.pins = entries(parsed.pins).slice(0, 5);
      value.hidden = entries(parsed.hidden);
      if (Array.isArray(parsed.roles)) for (const pair of parsed.roles.slice(0, 32)) {
        if (!Array.isArray(pair) || typeof pair[0] !== "string" || !pair[1]) continue;
        const { format, tone, skill } = pair[1];
        value.roles.set(pair[0], {
          format: ["table", "brief", "steps"].includes(format) ? format : undefined,
          tone: ["plain", "formal"].includes(tone) ? tone : undefined,
          skill: typeof skill === "string" && skill.length <= 256 ? skill : undefined,
        });
      }
    } catch { /* Optional browser preferences cannot block work. */ }
    return value;
  });
  const personalPins = personal.pins;
  const remember = (value: typeof personal) => {
    if (!sameDraftSession() || !session.user?.id || !session.tenant?.tenantId || session.user.isSaasAdmin) return;
    setPersonal(value);
    try { window.localStorage.setItem(memberScope, JSON.stringify({ ...value, roles: [...value.roles] })); }
    catch { toast({ type: "warning", title: english ? "Changes will last for this session only." : "浏览器无法保存偏好，本次登录内仍然有效。" }); }
  };
  const pinnedAssistants = personalPins ?? assistants.slice(0, 3).map(role => role.id);
  const pins = pinnedAssistants.flatMap(id => assistants.filter(role => role.id === id));
  const { draftBasis } = capabilitySource;
  const roleSkill = (item: typeof presets[number]) => ({ coreId: item.coreId, key: agentCapabilityKey(item), version: draftBasis(item) });
  const draftCapability = preset && capabilityId
    ? { coreId: preset.coreId, key: capabilityId, configuration: draftBasis(preset) } : undefined;
  // URL 定位仅用于内存草稿分区。原对话和任务仍经各自读口复权。
  const roleKey = (role: typeof assistants[number]) => JSON.stringify(["role-goal", role.id,
    role.skills.map(item => JSON.stringify([agentCapabilityKey(item), draftBasis(item)])).sort()]);
  const requestedDraftKey = !capabilityId && activeRole && search.get("view") === "assistant"
    ? roleKey(activeRole)
    : agent && workbenchIntegrated && !search.has("view") && !search.has("demo") && !capabilityId && !conversationId && !admissionKey && !taskId
    ? JSON.stringify(["assistant-home-goal"])
    : agentDraftKey(capabilityId, conversationId, admissionKey, taskId);
  const demo = Boolean(agent && agentDemo && search.get("demo") === "multimodal" && !conversationId);
  const brandIcon = useAdminBrandIcon();
  const [panelOpen, setPanelOpen] = useState(false);
  const [agentPanelOpen, setAgentPanelOpen] = useState(false);
  const [agentContentTarget, setAgentContentTarget] = useState<HTMLDivElement | null>(null);
  const [agentContentOwner, setAgentContentOwner] = useState<string | null>(null);
  const [agentAttention, setAgentAttention] = useState<{ owner: string; scope: string; view: AgentWorkspaceAttention } | null>(null);
  const attentionScope = agent && !demo ? JSON.stringify([identity, capabilityId, conversationId, admissionKey, taskId]) : null;
  const currentAttentionScope = useRef<string | null>(attentionScope);
  currentAttentionScope.current = attentionScope;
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
  const taskDrafts = Boolean((agent || inline) && !demo);
  const draftStore = useRef(draftState), draftRoute = useRef<AgentDraftOrigin>({ key: location.key, requestedDraftKey, taskDrafts });
  if (draftRoute.current.key !== location.key || draftRoute.current.requestedDraftKey !== requestedDraftKey || draftRoute.current.taskDrafts !== taskDrafts)
    draftRoute.current = { key: location.key, requestedDraftKey, taskDrafts };
  const draftOrigin = draftRoute.current;
  const draftKey = activeDraftKey(draftState, draftOrigin);
  const matchingDraft = (entry: AgentDraft | undefined) => entry?.capability && (entry.capability.key !== draftCapability?.key
    || entry.capability.configuration !== draftCapability?.configuration)
    ? undefined : entry;
  // Only the live side chat owns the display label. The shared unsent draft
  // retains the person's question if the row is retired or the page is left.
  const draftText = (entry?: AgentDraft) => entry && inline && entry.inlineOwner === inline.owner
    ? inline.prefix + entry.text : entry?.text ?? "";
  const agentDraft = (agent || inline) && session.sessionVerified ? draftText(matchingDraft(draftState.drafts[draftKey])) : "";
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
  const canUpdateDraft = () => Boolean(agent || inline?.current()) && sameDraftSession() && draftRoute.current === draftOrigin
    && (!capabilityId || !!preset && capabilitySource.isCurrent(preset));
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
  const setAgentDraft = (text: string) => {
    const roleSkills = activeRole && !capabilityId && search.get("view") === "assistant" ? activeRole.skills : undefined;
    if (roleSkills?.some(item => !capabilitySource.isCurrent(item))) return;
    editDraft(entry => {
      const source = inline && entry?.inlineOwner === inline.owner && text.startsWith(inline.prefix) ? inline : undefined;
      return { ...entry, text: source ? text.slice(source.prefix.length) : text, inlineOwner: source?.owner,
        textRevision: text ? Symbol() : undefined, capability: draftCapability, roleSkills: roleSkills?.map(roleSkill) };
    });
  };
  // Keep the planner outside the role goal. Moving a goal into a chat must
  // neither discard a partially filled plan nor copy its private fields.
  const noteKey = JSON.stringify(["role-mandate", requestedDraftKey]);
  const roleCurrent = (role: typeof assistants[number]) => sameDraftSession() && assistants.includes(role)
    && role.skills.length > 0 && role.skills.every(item => capabilitySource.isCurrent(item));
  const stageAssistant = (role: typeof assistants[number]) => {
    if (!canUpdateDraft() || !roleCurrent(role) || requestedDraftKey !== JSON.stringify(["assistant-home-goal"])
      || currentDraftKey() !== requestedDraftKey) return false;
    const previous = draftStore.current, source = previous.drafts[requestedDraftKey];
    if (!source?.text.trim()) return true;
    const target = roleKey(role);
    if (source !== draftState.drafts[requestedDraftKey] || previous.drafts[target]) return false;
    const drafts = { ...previous.drafts };
    drafts[target] = { text: source.text, textRevision: Symbol(), roleSkills: role.skills.map(roleSkill) };
    delete drafts[requestedDraftKey];
    updateDraftState({ ...previous, drafts });
    return true;
  };
  const noteCurrent = () => canUpdateDraft() && currentDraftKey() === requestedDraftKey
    && activeRole?.skills.every(item => capabilitySource.isCurrent(item))
    && draftStore.current.drafts[noteKey] === draftState.drafts[noteKey];
  const mandateNote = activeRole && session.sessionVerified && agent && !capabilityId && !conversationId && !taskId
    && !admissionKey && !demo && search.get("view") === "assistant" && activeRole.skills.every(item => capabilitySource.isCurrent(item))
    ? {
      value: draftState.drafts[noteKey]?.note,
      edit(note?: MandateNote) {
        if (!noteCurrent()) return;
        const current = draftStore.current, drafts = { ...current.drafts };
        if (note) drafts[noteKey] = { text: "", note, roleSkills: activeRole.skills.map(roleSkill) };
        else delete drafts[noteKey];
        updateDraftState({ ...current, drafts });
      },
      copyToGoal(text: string) {
        if (!noteCurrent() || !text.trim() || text.length > 4000 || draftStore.current.drafts[requestedDraftKey]?.text) return false;
        setAgentDraft(text);
        return draftStore.current.drafts[requestedDraftKey]?.text === text;
      }
    } : undefined;
  const stageGoal = (item: typeof presets[number]) => {
    if (!canUpdateDraft() || !activeRole?.skills.includes(item) || !capabilitySource.isCurrent(item)
      || capabilityId || conversationId || taskId || admissionKey || demo || search.get("view") !== "assistant") return false;
    const key = currentDraftKey(), previous = draftStore.current, source = previous.drafts[key];
    if (!source?.text.trim()) return true;
    const target = agentDraftKey(agentCapabilityKey(item), null, null, null);
    const existing = previous.drafts[target];
    if (existing && hasDraftContent(existing) && (item.conversationScene || !item.configuration || existing.text
      || existing.note || existing.capability?.configuration !== draftBasis(item))) return false;
    // Only unsent text moves. A changed template, existing attachment or
    // previous submission cannot be overwritten by a new instruction.
    const drafts = { ...previous.drafts };
    drafts[target] = { ...previous.drafts[target], text: source.text, textRevision: Symbol(), capability:
      { coreId: item.coreId, key: agentCapabilityKey(item), configuration: draftBasis(item) } };
    delete drafts[key];
    updateDraftState({ ...previous, drafts });
    return true;
  };
  const fieldsCurrent = () => canUpdateDraft() && !demo && Boolean(draftCapability && preset?.configuration && capabilitySource.isCurrent(preset));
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
    captureSubmittedText: text => {
      if (!fieldsCurrent() || !preset) return;
      const before = draftStore.current, submittedKey = currentDraftKey(), submitted = matchingDraft(before.drafts[submittedKey]);
      if (!submitted?.text || draftText(submitted) !== text) return;
      const revision = submitted.textRevision ?? Symbol();
      if (!submitted.textRevision) updateDraftState({ ...before, drafts: { ...before.drafts, [submittedKey]: { ...submitted, textRevision: revision } } });
      return expectedFields => {
        const origin = draftRoute.current;
        if (!origin.taskDrafts || !sameDraftSession() || !capabilitySource.isCurrent(preset)) return;
        const current = draftStore.current, key = activeDraftKey(current, origin), entry = matchingDraft(current.drafts[key]);
        // Original receipt handoff preserves this revision. Equal text in a
        // later edit or a different conversation is not the submitted draft.
        if (entry?.textRevision !== revision || entry.fields !== expectedFields) return;
        const drafts = { ...current.drafts };
        if (entry.presentation) drafts[key] = { ...entry, text: "", textRevision: undefined, inlineOwner: undefined, fields: undefined };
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
    const drafts = Object.fromEntries(Object.entries(current.drafts).filter(([, { capability, roleSkills }]) => {
      // Retain input across a transient reload only. A definitive loss of a
      // role skill or a different template retires its unsent role goal.
      if (roleSkills?.some(ref => {
        const { state } = capabilitySource.availability(ref.coreId, ref.key);
        return !["failed", "loading"].includes(state) && !presets.some(item =>
          agentCapabilityKey(item) === ref.key && draftBasis(item) === ref.version);
      })) return false;
      if (!capability) return true;
      const { state } = capabilitySource.availability(capability.coreId, capability.key);
      if (state !== "preview" && state !== "configured" && state !== "empty" && state !== "denied" && state !== "unavailable") return true;
      return presets.some(item => agentCapabilityKey(item) === capability.key && draftBasis(item) === capability.configuration);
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
      if (to !== requestedDraftKey && matchingDraft(current.drafts[to])) return false;
      adopted = true;
      if (to === requestedDraftKey) return true;
      const drafts = { ...current.drafts };
      const from = matchingDraft(drafts[requestedDraftKey]);
      if (from) drafts[to] = from;
      delete drafts[requestedDraftKey];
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
  useEffect(() => {
    if (!demo) setAgentPanelOpen(false);
  }, [demo]);
  useEffect(() => {
    if (!hasDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDraft]);
  // Move only the already registered tenant route. Hosts without Agent keep their original group.
  const automation = agentAvailable && !workbenchIntegrated && canManageAutomation(session.user)
    ? publicSections.find(section => section.key === "automation")?.routes.find(route => route.path === AUTOMATION_PAGE_PATH)
    : undefined;
  const newChatLabel = locale === "en-US" ? "New chat" : "新对话";
  // Personal shortcuts belong to this verified shell. Hidden cards never
  // influence the capability directory, deep links, task history or execution.
  const hiddenSkills = new Set(personal.hidden);
  const assistantsLabel = english ? "My assistants" : "我的助手";
  const directoryLabel = english ? "All assistants" : "全部助手";
  const workLabel = english ? "My work" : "我的工作";
  // Badges summarize only the live, authorized decision rows already read
  // on this page. Never request extra work or infer decisions from messages.
  type Decisions = readonly { role: string; key: string }[];
  const [decisions, setDecisions] = useState<ReadonlyMap<string, Decisions>>(new Map());
  const reportDecisions = useCallback((reader: string, rows?: Decisions) => {
    setDecisions(previous => {
      if (!rows?.length && !previous.has(reader)) return previous;
      const next = new Map(previous);
      if (rows?.length) next.set(reader, rows); else next.delete(reader);
      return next;
    });
  }, []);
  const decisionBadge = (id: string) => {
    const count = new Set([...decisions.values()].flat().filter(item => item.role === id).map(item => item.key)).size;
    return count ? { badge: String(count), badgeTone: "orange" as const, badgeLabel: english ? count + " decisions on this page" : "当前页有 " + count + " 项待决定" } : {};
  };
  const totalDecisions = new Set([...decisions.values()].flat().map(item => item.key)).size;
  const workRoutes = [
    { path: "/agent?view=tasks", label: english ? "My tasks" : "我的任务", icon: <AnimatedIcon name="orders" />,
      ...(totalDecisions > 0 ? { badge: totalDecisions > 99 ? "99+" : String(totalDecisions), badgeTone: "orange" as const,
        badgeLabel: english ? totalDecisions + " decisions on this page" : "当前页有 " + totalDecisions + " 项待决定" } : {}) },
    { path: "/agent?view=deliveries", label: english ? "Deliverables" : "工作成果", icon: <AnimatedIcon name="folder" /> },
    { path: "/agent?view=mandates", label: english ? "Standing instructions" : "持续委托", icon: <AnimatedIcon name="refresh" /> },
  ];
  const agentSections: ShellNavigationSection[] = !agentAvailable ? [] : workbenchIntegrated ? [{
    key: "assistants", label: assistantsLabel, routes: [
      ...pins.map(role => ({ path: assistantPath(role.id), label: role.name, ...decisionBadge(role.id),
        icon: <AssistantMark icon={role.icon} /> })),
      { path: "/agent?view=new", label: directoryLabel, icon: <AnimatedIcon name="dashboard" /> },
    ],
  }] : [{ key: "agent", label: "Agent", routes: [
    { path: "/agent?view=new", label: newChatLabel, icon: <AnimatedIcon name="ai" /> },
    { path: "/agent?view=attention", label: english ? "Needs attention" : "待我处理", icon: <AnimatedIcon name="review" /> },
    workRoutes[0],
    { path: "/agent?view=recent", label: english ? "Recent tasks" : "最近任务", icon: <AnimatedIcon name="schedule" /> },
    ...(automation ? [{ ...automation, label: t(automation.label), displayLabel: t("自动化规则"), icon: <AnimatedIcon name="automation" /> }] : []),
  ] }];
  const navigateAgent = async (path: string, onNavigate: (path: string) => void) => {
    if (newTaskPending || !session.sessionVerified || runtime.currentSessionEpoch() !== epoch) return;
    if (path === AUTOMATION_PAGE_PATH && (!automation || !canManageAutomation(runtime.getSession().user))) return;
    if (path.startsWith("/agent?view=new&capability=")) {
      const requested = new URL(path, window.location.origin), key = requested.searchParams.get('capability');
      const targetCapability = presets.find(item => agentCapabilityKey(item) === key);
      if (!targetCapability || !capabilitySource.isCurrent(targetCapability)) return;
      const conversation = requested.searchParams.get('conversation');
      if (conversation && !agentLocatorId.test(conversation)) return;
    }
    const before = matchingDraft(draftStore.current.drafts[draftKey]);
    if (!workbenchIntegrated && path === "/agent?view=new" && agent && before && hasDraftContent(before)) {
      setNewTaskPending(true);
      try {
        const discard = await modal.confirm({ title: locale === "en-US" ? "Start a new chat?" : "开始新对话？",
          content: locale === "en-US" ? "You have unsent input. Keep editing it or clear it to start again." : "你有尚未发送的输入，可以继续编辑，也可以清空后重新开始。",
          okText: locale === "en-US" ? "Clear and start" : "清空并新建", cancelText: locale === "en-US" ? "Continue editing" : "继续编辑" });
        if (!discard || !canUpdateDraft() || currentDraftKey() !== draftKey || draftStore.current.drafts[draftKey] !== before) return;
        contextDraft.discard();
      } finally { setNewTaskPending(false); }
    } else if (!workbenchIntegrated && path === "/agent?view=new" && agent && !conversationId && !admissionKey && !taskId && before?.presentation) {
      contextDraft.discard();
    }
    onNavigate(path);
  };
  const entries = useMemo(() => cores.data ? coreNavigationEntries(pages, cores.data, locale) : [], [cores.data, pages, locale]);
  const permittedCoreIds = useMemo(() => [...new Set(entries.map(entry => entry.coreId))], [entries]);
  // Draft changes and unread counts do not change the Router's page match.
  const coreRoutes = useMemo(() => [...pages.values()].map(page => ({ path: page.path, handle: page })), [pages]);
  const matched = useMemo(() => matchRoutes(coreRoutes, location.pathname)?.at(-1), [coreRoutes, location.pathname]);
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
  const multipleCores = useMemo(() => new Set([...pages.values()].map(page => page.coreId)).size > 1, [pages]);
  const corePicker = !session.user?.isSaasAdmin && (coreWorkspaces !== undefined || multipleCores);
  const sidebarPicker = corePicker && !layout?.navigation;
  const businessChoices: BusinessChoice[] = corePicker ? permittedCoreIds.flatMap(id => {
    const core = cores.data?.cores.find(item => item.core.id === id)?.core;
    if (!core || !cores.canAccess(id, [])) return [];
    const display = businessPresentation?.[id];
    return [{ id, name: display?.name ?? core.name, icon: display?.icon ?? <AnimatedIcon name="layers" />,
      workspaces: coreWorkspaces?.[id], tenantWide: core.scope.kind === "tenant" }];
  }) : [];
  const latestBusinesses = useRef(businessChoices);
  latestBusinesses.current = businessChoices;
  const goalShelf = useContext(WorkspaceGoalContext);
  const goalGrant = (coreId: string) => {
    const grant = cores.data?.cores.find(entry => entry.core.id === coreId);
    if (!grant || !cores.isCurrent(coreId) || !cores.canAccess(coreId, []) || !sameDraftSession()) return;
    const user = session.user;
    if (!user) return;
    return JSON.stringify([user.tenantMembership, user.roleIds, user.organizationId, user.scope,
      user.locationScope, user.dataScope, user.permissions, user.isPlatformAdmin, grant]);
  };
  useEffect(() => {
    if (!goalShelf?.saved.length || !sameDraftSession() || !cores.data || !cores.isCurrent()) return;
    for (const entry of goalShelf.saved) {
      const group = coreWorkspaces?.[entry.coreId];
      if (!group?.options.some(item => item.id === entry.workspace) || !cores.canAccess(entry.coreId, [])) {
        goalShelf.retire(entry); continue;
      }
      if (group.value !== entry.workspace || entry.scope !== workspaceScope(coreWorkspaces)) continue;
      if (entry.grant !== goalGrant(entry.coreId)) { goalShelf.retire(entry); continue; }
      const current = draftStore.current, drafts = { ...current.drafts };
      if (entry.goals.some(goal => goal.roleSkills?.some(skill => {
        const status = capabilitySource.availability(skill.coreId, skill.key).state;
        return status === "loading" || status === "failed" || status === "inactive";
      }))) continue;
      for (const goal of entry.goals) {
        if (drafts[goal.key] || goal.roleSkills && !assistants.some(role => roleKey(role) === goal.key && roleCurrent(role))) continue;
        drafts[goal.key] = { text: goal.text, roleSkills: goal.roleSkills, textRevision: Symbol() };
      }
      goalShelf.retire(entry);
      updateDraftState({ ...current, drafts });
    }
  });
  const composerBusiness = agent && preset && !demo && !conversationId && !taskId && !admissionKey
    && capabilitySource.isCurrent(preset) ? businessChoices.find(item => item.id === preset.coreId) : undefined;
  const composerWorkspace = composerBusiness?.workspaces?.options.find(option => option.id === composerBusiness.workspaces?.value);
  const inboxEntries = useMemo(() => entries.filter(entry => pages.get(entry.key)?.definition.workEntry?.kind === "notifications"), [entries, pages]);
  const notificationEntry = notifications.center && inboxEntries.find(entry => entry.coreId === notifications.center?.coreId
    && pages.get(entry.key)?.definition.id === notifications.center?.pageId);
  const inboxEntry = notificationEntry || inboxEntries.find(entry => entry.coreId === selectedCoreId) || inboxEntries[0];
  const inboxPath = inboxEntry?.path ?? "/work?view=entries";
  const platformInbox = !!application?.automationPage && canManageAutomation(session.user);
  const inboxFallback = location.pathname === "/work" && search.get("view") === "entries" && !inboxEntry && platformInbox;
  const workbenchPath = agentAvailable ? "/agent" : "/work";
  const unread = notificationEntry && !notifications.error && notifications.available !== false
    ? new Set(notifications.messages.filter(item => item.folder === "Inbox" && !item.read && !item.demo).map(item => item.id)).size : 0;
  const primarySections: ShellNavigationSection[] = [{ key: "tenant-start", label: t("常用"), routes: [
    { path: workbenchPath, label: t("首页"), icon: <AnimatedIcon name="house" /> },
    ...(inboxEntry || platformInbox ? [{ path: inboxPath, label: t("消息中心"), icon: <Bell size={18} strokeWidth={1.65} />,
      ...(unread > 0 ? { badge: unread > 99 ? "99+" : String(unread), badgeTone: "accent" as const, badgeLabel: locale === "en-US" ? `${unread} unread` : `${unread} 条未读` } : {}) }] : []),
  ] }];
  const selectedEntries = useMemo(() => entries.filter(entry => entry.coreId === selectedCoreId), [entries, selectedCoreId]);
  useEffect(() => {
    if (!registered || !selectedCoreId) return;
    const menu = matchNavigationPath(selectedEntries, location.pathname);
    setPreference(previous => {
      const paths = { ...previous.paths, ...(menu ? { [selectedCoreId]: menu.path } : {}) };
      if (previous.coreId === selectedCoreId && (!menu || previous.paths[selectedCoreId] === menu.path)) return previous;
      const next = { coreId: selectedCoreId, paths };
      try { window.sessionStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* 偏好不可写不影响原授权导航。 */ }
      return next;
    });
  }, [selectedEntries, registered, selectedCoreId, location.pathname, preferenceKey]);
  const sections = useMemo(() => {
    const groups = new Map<string, ShellNavigationSection>(publicSections.map(section => [section.key,
      { ...section, routes: [...section.routes] }]));
    for (const entry of selectedEntries) {
      const label = entry.group ?? entry.coreName;
      const shared = publicSections.find(section => translate(section.label) === label || section.label === label);
      const key = shared?.key ?? JSON.stringify([entry.coreId, entry.group]);
      const group = groups.get(key) ?? { key, label, routes: [] };
      group.routes.push({ path: entry.path, label: entry.label });
      groups.set(key, group);
    }
    const result = [...groups.values()];
    return mapNavigation ? mapNavigation(result) : result;
  }, [publicSections, selectedEntries, translate, mapNavigation]);
  const navigation = useMemo(() => partitionCoreNavigation(sections, new Map(entries.map(entry => [entry.path, entry.coreId])), selectedCoreId,
    new Set(publicSections.flatMap(section => section.routes.map(route => route.path))),
    new Set(publicSections.filter(section => section.key === "collaboration" || !workbenchIntegrated && section.key === "automation")
      .flatMap(section => section.routes.map(route => route.path)))), [sections, entries, selectedCoreId, publicSections, workbenchIntegrated]);
  // Older hosts register the settings URL as a scoped page alias. Keep the
  // original page and its guard, including when another business is selected.
  const settingsAlias = !application?.tenantAiPage && !session.user?.isSaasAdmin
    ? application?.coreRouteAliases?.find(alias => alias.path === TENANT_AI_SETTINGS_PATH) : undefined;
  const settingsPage = settingsAlias && pages.get(corePageKey(settingsAlias.coreId, settingsAlias.pageId));
  const scopedSettings = (() => {
    if (!settingsPage || !entries.some(entry => entry.key === settingsPage.key && entry.path === settingsPage.path)
      || !cores.isCurrent(settingsPage.coreId) || !cores.canAccess(settingsPage.coreId, settingsPage.definition.permissions)) return;
    try {
      const scope = cores.data?.cores.find(entry => entry.core.id === settingsPage.coreId)?.core.scope;
      const container = application?.getCoreContainer?.(settingsPage.coreId, settingsPage.definition.id);
      if (agentTaskContainerKeyForCore(scope, container) !== null) return settingsPage.path;
    } catch { return; }
  })();
  const modelSection = session.user?.isSaasAdmin ? publicSections.find(section => section.key === "model-settings"
    && section.routes.some(route => route.path === PLATFORM_AI_SETTINGS_PATH)) : undefined;
  const otherPublicSections = navigation.public.filter(section => section.key !== "model-settings");
  // A scoped settings alias belongs next to the tenant's skills, even with no skill-management grant.
  const scopedGroup: ShellNavigationSection | undefined = scopedSettings ? { key: "agent-administration", label: "AI 与助手", icon: <AnimatedIcon name="ai" />,
    routes: [{ path: scopedSettings, label: "供应商与模型", icon: <AnimatedIcon name="ai" /> }] } : undefined;
  if (scopedGroup) {
    const index = otherPublicSections.findIndex(section => section.key === scopedGroup.key);
    if (index < 0) otherPublicSections.push(scopedGroup);
    else {
      const group = otherPublicSections[index];
      otherPublicSections[index] = { ...group, routes: [...group.routes, ...scopedGroup.routes] };
    }
  }
  // 行业适配可以重排业务组，公共功能的名称与图标仍由公共贡献维护。
  const publicGroups = new Map(publicSections.map(section => [section.key, section]));
  const publicPresentation = (section: ShellNavigationSection) => {
    const original = publicGroups.get(section.key);
    return original ? { ...section, label: original.label, displayLabel: t(original.displayLabel ?? original.label), icon: original.icon } : section;
  };
  // Keep day-to-day collaboration with business pages. Administration uses the
  // original public registrations even when a Core has a similarly named group.
  const remainingGroups = (sections: ShellNavigationSection[], prefix: string) =>
    sections.map(section => ({ ...section, key: `${prefix}:${section.key}`,
      icon: section.icon ?? (section.key === "overview" ? <AnimatedIcon name="dashboard" /> : undefined),
      routes: section.routes.filter(route => (prefix === "public" || route.path !== settingsPage?.path)
        && route.path !== "/settings/appearance" && route.path !== inboxEntry?.path
        && route.path !== workbenchPath && route.path !== automation?.path
        && !(agentAvailable && (route.path === "/" || workbenchIntegrated && route.path === "/work"))) }))
      .filter(section => section.routes.length);
  const selectedPresentation = selectedCoreId ? businessPresentation?.[selectedCoreId] : undefined;
  const businessSections = [
    ...remainingGroups(navigation.business, `core:${selectedCoreId}`).map(section =>
      selectedPresentation?.groupLabel && navigation.business.length === 1 ? { ...section,
        displayLabel: selectedPresentation.groupLabel, icon: selectedPresentation.groupIcon ?? section.icon }
        : { ...section, icon: selectedPresentation?.groupIcons?.[section.label] ?? section.icon }),
    ...remainingGroups(navigation.collaboration.map(publicPresentation), "public").map(section =>
      section.key === "public:collaboration" ? { ...section, icon: <AnimatedIcon name="users" /> } : section),
  ];
  const runListPath = `${AUTOMATION_PAGE_PATH}?view=executions`;
  const runListLabel = english ? "Runs" : "执行记录";
  // The second entry is a view of the authorized management page, never an independent grant.
  const adminSections = remainingGroups(otherPublicSections.map(publicPresentation), "public").map(section =>
    section.key === "public:automation" && section.routes.some(route => route.path === AUTOMATION_PAGE_PATH)
      ? { ...section, routes: [...section.routes.map(route => route.path === AUTOMATION_PAGE_PATH
          ? { ...route, displayLabel: t("自动化规则") } : route), { path: runListPath, label: runListLabel }] }
      : section);
  const publicPathname = publicAdminMenuPath(location.pathname);
  const publicRoute = useMemo(() => matchNavigationPath(publicSections.flatMap(section => section.routes), publicPathname),
    [publicSections, publicPathname]);
  const breadcrumbs = useMemo(() => registered && cores.data ? coreBreadcrumbEntries(pages, registered,
    Object.fromEntries(Object.entries(matched?.params ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string")), cores.data, locale) : [],
    [registered, matched, pages, cores.data, locale]);
  // 菜单沿 Router 已匹配的路径定位，编码后的 Core 和静态页片段也对应同一登记项。
  const currentPathname = matched?.pathname ?? publicPathname;
  const menuRoutes = useMemo(() => sections.flatMap(section => section.routes), [sections]);
  // Core details often have a shared URL prefix; use their registered parent to select the business menu.
  const menuByKey = useMemo(() => new Map(entries.map(entry => [entry.key, entry.path])), [entries]);
  const ancestor = breadcrumbs.slice().reverse().find(crumb => menuByKey.has(crumb.key));
  const ancestorPath = ancestor && menuByKey.get(ancestor.key);
  const current = useMemo(() => (ancestorPath ? menuRoutes.find(route => route.path === ancestorPath) : undefined)
    ?? matchNavigationPath(menuRoutes, currentPathname), [ancestorPath, menuRoutes, currentPathname]);
  const onScopedSettings = !!scopedSettings && scopedSettings === current?.path;
  const currentSection = (onScopedSettings ? scopedGroup : undefined)
    ?? publicSections.find(section => section.routes.some(route => route.path === current?.path))
    ?? sections.find(section => section.routes.some(route => route.path === current?.path));
  const automationRoot = publicRoute?.path === AUTOMATION_PAGE_PATH && location.pathname === AUTOMATION_PAGE_PATH;
  const runDetail = publicRoute?.path === AUTOMATION_PAGE_PATH && location.pathname.startsWith(`${AUTOMATION_PAGE_PATH}/executions/`);
  const runList = automationRoot && search.get("view") === "executions";
  const sectionLabel = automationRoot && workbenchIntegrated ? t("平台管理") : currentSection && t(currentSection.displayLabel ?? currentSection.label);
  const sectionIcon = currentSection?.key === "account-access" || currentSection?.key === "automation"
    || currentSection?.key === "agent-administration" || currentSection?.key === "tenant-tools" ? currentSection.icon : null;
  const sectionCrumb = sectionLabel && (!publicRoute || sectionLabel !== t(publicRoute.displayLabel ?? publicRoute.label))
    ? [{ key: "section", title: <span className="breadcrumb-section">{sectionIcon}{sectionLabel}</span> }] : [];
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
      : agentView === "new" ? workbenchIntegrated ? directoryLabel : newChatLabel
      : agentView === "assistant" ? activeRole?.name ?? directoryLabel
      : agentView === "skills" && workbenchIntegrated ? (locale === "en-US" ? "Skills" : "技能")
      : workbenchIntegrated && ["tasks", "attention", "recent"].includes(agentView ?? "") ? workRoutes[0].label
      : workbenchIntegrated && agentView === "deliveries" ? workRoutes[1].label
      : workbenchIntegrated && agentView === "mandates" ? workRoutes[2].label
      : agentView === "tasks" ? (locale === "en-US" ? "My tasks" : "我的任务")
      : agentView === "attention" ? (locale === "en-US" ? "Needs attention" : "待我处理")
      : agentView === "recent" ? (locale === "en-US" ? "Recent tasks" : "最近任务")
      : undefined;
  // The current page's registered Core owns the breadcrumb, even while a switch is pending.
  const businessCrumb = registered && breadcrumbs.length && cores.isCurrent(registered.coreId)
    ? businessPresentation?.[registered.coreId] : undefined;
  const items = inboxEntry && registered?.key === inboxEntry.key && location.pathname === inboxEntry.path ? [
    { key: "home", title: <button type="button" className="breadcrumb-link breadcrumb-section" onClick={() => navigate(workbenchPath)}><Bell size={16} aria-hidden />{t("首页")}</button> },
    { key: "inbox", title: <WorkspaceBreadcrumbCurrent>{t("消息中心")}</WorkspaceBreadcrumbCurrent> },
  ] : runDetail ? [
    { key: "automation", title: <button type="button" className="breadcrumb-link breadcrumb-section" onClick={() => navigate(AUTOMATION_PAGE_PATH)}>{sectionIcon}{t("自动化")}</button> },
    { key: "runs", title: <button type="button" className="breadcrumb-link" onClick={() => navigate(runListPath)}>{runListLabel}</button> },
    { key: "current", title: <WorkspaceBreadcrumbCurrent>{english ? "Run details" : "执行详情"}</WorkspaceBreadcrumbCurrent> },
  ] : onScopedSettings ? [...sectionCrumb, { key: "current", title: <WorkspaceBreadcrumbCurrent>{t("供应商与模型")}</WorkspaceBreadcrumbCurrent> }]
    : breadcrumbs.length ? [
    ...(businessCrumb?.name && businessCrumb.name !== sectionLabel && businessCrumb.name !== breadcrumbs[0].label
      ? [{ key: "active-business", title: <span className="breadcrumb-section">{businessCrumb.icon}{businessCrumb.name}</span> }] : []),
    ...sectionCrumb, ...breadcrumbs.map((crumb, index) => ({ key: crumb.key, title: crumb.path
    ? <button type="button" className="breadcrumb-link" onClick={() => navigate(crumb.path!)}>{crumb.label}</button>
    : index === breadcrumbs.length - 1 ? <WorkspaceBreadcrumbCurrent>{crumb.label}</WorkspaceBreadcrumbCurrent> : crumb.label }))]
    : agent
      ? agentSubLabel
        ? [
            { key: "agent-root", title: <button type="button" className="breadcrumb-link" onClick={() => navigate("/agent")}>{t("首页")}</button> },
            ...(activeRole && agentView !== "assistant" ? [{ key: "assistant", title: <button type="button" className="breadcrumb-link"
              onClick={() => navigate(assistantPath(activeRole.id))}>{activeRole.name}</button> }] : []),
            { key: "current", title: <WorkspaceBreadcrumbCurrent>{agentSubLabel}</WorkspaceBreadcrumbCurrent> },
          ]
        : [{ key: "current", title: <WorkspaceBreadcrumbCurrent>{t("首页")}</WorkspaceBreadcrumbCurrent> }]
      : personalPage
        ? [...(location.pathname === "/settings/profile" ? [] : [{ key: "profile", title: <button type="button" className="breadcrumb-link"
            onClick={() => navigate("/settings/profile")}>{t("个人中心")}</button> }]),
          { key: "current", title: <WorkspaceBreadcrumbCurrent>{personalPage}</WorkspaceBreadcrumbCurrent> }]
        : [...(inboxFallback ? [] : sectionCrumb), { key: "current", title: <WorkspaceBreadcrumbCurrent>{inboxFallback ? t("消息中心") : t(publicRoute?.displayLabel ?? publicRoute?.label ?? "工作台")}</WorkspaceBreadcrumbCurrent> }];
  const saas = session.user?.isSaasAdmin === true;
  const canPlatformSettings = canManagePublicResource(session.user, "saas", "system:params:manage");
  const billingPermission = saas ? "system:tenant:subscription:manage" : "rental-os:subscription:view";
  const coreSwitch = (coreId: string) => {
    const available = entries.filter(entry => entry.coreId === coreId &&
      cores.canAccess(coreId, pages.get(entry.key)?.definition.permissions ?? []));
    if (!available.length) return;
    if (!agent) {
      // 导航可能被未保存表单拦下。只有路由真正切换后，才由 registered 更新菜单偏好。
      const target = available.find(entry => entry.path === preference.paths[coreId]) ?? available[0];
      if (target) navigate(target.path);
      return;
    }
    setPreference(previous => {
      if (previous.coreId === coreId) return previous;
      const next = { coreId, paths: previous.paths };
      try { window.sessionStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* 偏好不可写不影响原授权导航。 */ }
      return next;
    });
  };
  const switchingSpace = useRef(false);
  const [spacePhase, setSpacePhase] = useState<"switching" | "unknown" | "checking">();
  async function checkWorkspace() {
    if (spacePhase !== "unknown" || switchingSpace.current || !sameDraftSession()) return;
    if (!application?.session) { window.location.reload(); return; }
    const old = application.session.getSnapshot();
    switchingSpace.current = true;
    setSpacePhase("checking");
    try {
      await application.session.bootstrap();
      const verified = application.session.getSnapshot();
      if (!sameDraftSession()) return;
      if (old === verified || !verified.sessionVerified || verified.verificationError) {
        setSpacePhase("unknown"); return;
      }
      // 只有当前会话的真实回读才能重开业务。丢弃切换前的范围、查询与回调。
      application.session.invalidateBusinessScope();
    } catch { if (sameDraftSession()) setSpacePhase("unknown"); }
    finally { switchingSpace.current = false; }
  }
  const chooseBusiness = async (id: string, space?: string) => {
    const current = () => {
      if (!sameDraftSession() || draftRoute.current !== draftOrigin || !cores.isCurrent(id) || !cores.canAccess(id, [])) return;
      return latestBusinesses.current.find(item => item.id === id);
    };
    const target = current();
    if (!target || newTaskPending || spacePhase || switchingSpace.current) return false;
    const group = target.workspaces;
    if (space && !group?.options.some(option => option.id === space)) return false;
    if (!space || group?.value === space) {
      coreSwitch(id);
      return true;
    }
    if (!group) return false;
    const forms = inspectSessionDrafts();
    if (!forms.ready) {
      toast({ type: "warning", title: english ? "Finish the current operation before switching workspaces." : "请等待当前操作完成再切换空间。" });
      return false;
    }
    const before = draftStore.current;
    const grant = goalGrant(id);
    const originScope = workspaceScope(coreWorkspaces);
    const destination = workspaceScope(coreWorkspaces, { coreId: id, target: space });
    const retain = goalShelf && grant && originScope && destination;
    const goals = Object.entries(before.drafts).flatMap(([key, entry]) => {
      if (!retain || !entry.text || entry.text.length > 4000 || entry.inlineOwner || entry.capability || entry.fields
        || entry.note || entry.presentation || (key !== JSON.stringify(["assistant-home-goal"]) &&
          !assistants.some(role => roleKey(role) === key && roleCurrent(role)))) return [];
      return [{ key, text: entry.text, roleSkills: entry.roleSkills }];
    });
    const chatDrafts = Object.values(before.drafts).filter(hasDraftContent).length > goals.length;
    const name = group.options.find(option => option.id === space)?.name;
    const from = group.options.find(option => option.id === group.value)?.name;
    const discarding = chatDrafts || forms.dirty;
    setNewTaskPending(true);
    try {
      const dialog = modal.confirm({
        width: 548,
        title: <span className="workspace-confirm-title"><span className="uxd-symbol" aria-hidden="true"><ArrowLeftRight size={18}/></span>
          {english ? `Switch to ${name}?` : `切换到${name}？`}</span>,
        content: <div className="workspace-confirm">
          <p>{english ? "Available work and permissions may change." : "目标空间的可用业务和权限可能不同。"}</p>
          <dl>
            <div><dt>{english ? "Business" : "业务"}</dt><dd>{target.name}</dd></div>
            {from && <div><dt>{english ? "Current workspace" : "当前空间"}</dt><dd>{from}</dd></div>}
            <div><dt>{english ? "Destination" : "目标空间"}</dt><dd>{name}</dd></div>
          </dl>
          {goals.length > 0 && <p>{english ? "Unsent goals stay in this tab. Return to this workspace before signing out or refreshing to resume them."
            : "未发送的目标保留在本页，返回原空间可以继续编辑。刷新或退出登录后清除。"}</p>}
          {forms.dirty && <p role="alert">{english ? "Unsaved edits will be discarded." : "尚未保存的表单内容将被放弃。"}</p>}
          {chatDrafts && <p role="alert">{english ? "Unsent messages will be discarded. Saved tasks stay in the original workspace."
            : "未发送的对话草稿将被清空，已保存的任务仍属于原空间。"}</p>}
        </div>,
        okText: discarding ? goals.length ? english ? "Keep goals, discard other edits and switch" : "保留目标，放弃其余修改并切换"
          : english ? "Discard and switch" : "放弃草稿并切换"
          : goals.length ? english ? "Keep and continue" : "保留并继续" : english ? "Confirm switch" : "确认切换",
        cancelText: discarding ? english ? "Keep editing" : "继续编辑" : english ? "Cancel" : "取消" });
      const dismiss = () => dialog.destroy();
      sessionSignal.addEventListener("abort", dismiss, { once: true });
      try {
        if (!await dialog || before !== draftStore.current) return false;
      } finally { sessionSignal.removeEventListener("abort", dismiss); }
    } finally { setNewTaskPending(false); }
    const confirmed = current(), authorized = confirmed?.workspaces;
    if (!confirmed || !authorized || confirmed.name !== target.name || authorized.value !== group.value
      || authorized.options.find(option => option.id === group.value)?.name !== from
      || !authorized.options.some(option => option.id === space && option.name === name)
      || !forms.current() || switchingSpace.current || grant !== goalGrant(id)
      || goals.some(goal => goal.roleSkills && !assistants.some(role => roleKey(role) === goal.key && roleCurrent(role)))) return false;
    // The host remounts the shell with a new epoch before the promise resolves.
    // Stage only the menu preference. Never write an identity or workspace ID.
    const stored = JSON.stringify({ coreId: id, paths: preference.paths });
    let staged = false, prior: string | null = null;
    if (agent) try {
      prior = window.sessionStorage.getItem(preferenceKey);
      window.sessionStorage.setItem(preferenceKey, stored);
      staged = true;
    } catch { /* Storage is optional. */ }
    switchingSpace.current = true; setSpacePhase("switching");
    try {
      if (retain && grant && goalShelf && originScope && destination) await goalShelf.switchTo(
        { coreId: id, workspace: group.value, scope: originScope, grant, goals }, destination,
        () => authorized.onChange(space));
      else await authorized.onChange(space);
    }
    catch (error) {
      if (staged && sameDraftSession()) try {
        if (window.sessionStorage.getItem(preferenceKey) === stored) {
          if (prior === null) window.sessionStorage.removeItem(preferenceKey);
          else window.sessionStorage.setItem(preferenceKey, prior);
        }
      } catch { /* Keep the original rejection. */ }
      if (sameDraftSession()) setSpacePhase("unknown");
      return false;
    } finally { switchingSpace.current = false; }
    // 宿主通常已推进 epoch。若只返回应答而未替换会话，仍须先核对实际身份。
    if (sameDraftSession()) { setSpacePhase("unknown"); return false; }
    return true;
  };
  const workspaceSwitch = selectedWorkspace && selectedCoreId ? { ...selectedWorkspace, onChange: async (id: string) => {
    await chooseBusiness(selectedCoreId, id);
  } } : undefined;
  const demoStage = demoController.phase === "verified" ? 2 : demoController.phase === "awaiting_approval" ? 1 : 0;
  const nonAgentSelectedKey = agent ? "" : (runList || runDetail) && adminSections.some(section => section.routes.some(route => route.path === runListPath))
    ? runListPath : current?.path ?? publicPathname;
  const agentFlatSelectedKey = agent
    ? activeRole && pins.includes(activeRole) ? assistantPath(activeRole.id)
      : activeRole || preset || demo || agentView === "skills" || agentView === "assistant" ? "/agent?view=new"
      : conversationId ? "" : workbenchIntegrated && (agentView === "recent" || agentView === "attention")
      ? "/agent?view=tasks" : agentView ? `/agent?view=${agentView}` : "/agent"
    : automation && nonAgentSelectedKey === automation.path ? automation.path : "";
  const primarySelectedKey = agent ? agentFlatSelectedKey : inboxFallback ? inboxPath
    : location.pathname === "/work" && !search.has("view") ? workbenchPath : nonAgentSelectedKey;
  const selectPrimary = (path: string, onNavigate: (path: string) => void) => {
    if (path === workbenchPath && agentAvailable) { void navigateAgent(path, onNavigate); return; }
    if (!runtime.getSession().sessionVerified || runtime.currentSessionEpoch() !== epoch) return;
    if (path === inboxPath && !inboxEntry && (!platformInbox || !canManageAutomation(runtime.getSession().user))) return;
    const page = path === inboxEntry?.path ? pages.get(inboxEntry.key) : undefined;
    if (path === inboxEntry?.path && (!page || !cores.canAccess(page.coreId, page.definition.permissions))) return;
    onNavigate(path);
  };
  const notifyWorkspaceFailure = () => toast({ type: "error", title: t("切换空间失败") });
  const documentTitle = agent ? agentSubLabel ?? t("首页")
    : personalPage ?? (inboxFallback ? t("消息中心") : onScopedSettings ? t("供应商与模型") : registered ? corePageText(registered.definition.title, locale)
      : t(publicRoute?.displayLabel ?? publicRoute?.label ?? (saas ? "平台管理面" : "工作台")));
  // Only the matched business route supplies a Core suffix. The remembered Core
  // does not make a platform page or the shared Agent belong to that Core.
  const businessName = selectedCoreId ? businessPresentation?.[selectedCoreId]?.name ?? selectedCore?.name : undefined;
  const documentContext = agent ? "Agent" : registered ? businessName : undefined;
  const platformIdentity = !saas && brandIcon.isPlatformMark && session.tenant?.tenantName && session.tenant.tenantName !== brandName;
  const businessAgent = !saas && !agent && session.sessionVerified && !!workbenchIntegrated && panel == null
    && !layout?.wrapContent && layout?.headerPanelControl == null && registered?.definition.purpose !== "original_read";
  const companion = useBusinessAgent(businessAgent, registered?.coreId, setPanelOpen,
    JSON.stringify([identity, selectedWorkspace?.value]), !!inline);
  const askLabel = english ? "Ask assistant" : "问助手";
  const chatCurrent = () => businessAgent && !!inline && !!preset?.configuration && !!preset.conversationScene
    && window.location.pathname === location.pathname && window.location.search === location.search && window.location.hash === location.hash
    && inline.version === JSON.stringify(preset.configuration) && inline.current()
    && capabilitySource.isCurrent(preset) && sameDraftSession() && draftRoute.current === draftOrigin;
  const adoptSide = (target?: PlatformAgentDraftTarget) => {
    if (!inline || !chatCurrent() || target && !agentLocatorId.test(target.conversationId)) return;
    setSideChat(current => current === inline ? { ...inline, target } : current);
  };
  const fullChat = () => {
    if (!preset || !inline || !chatCurrent()) return;
    const path = agentCapabilityPath(preset) + (conversationId ? "&conversation=" + encodeURIComponent(conversationId) : "")
      + (admissionKey && taskId ? "&admission=" + encodeURIComponent(admissionKey) + "&task=" + encodeURIComponent(taskId) : "");
    // Explicit expansion transfers the reviewed text to the same partition.
    // Keep its revision so a late original receipt still settles only that edit.
    const current = draftStore.current, entry = current.drafts[requestedDraftKey];
    if (currentDraftKey() !== requestedDraftKey || matchingDraft(entry) !== entry
      || entry?.inlineOwner && entry.inlineOwner !== inline.owner
      || !chatCurrent() || !canUpdateDraft() || draftStore.current !== current) return;
    if (entry?.inlineOwner === inline.owner) {
      updateDraftState({ ...current, drafts: { ...current.drafts, [requestedDraftKey]: {
        ...entry, text: draftText(entry), inlineOwner: undefined
      } } });
    }
    navigate(path);
  };
  const workspacePanel = panel ?? (agent ? demo ? <AgentDemoResults controller={demoController} />
    : <AgentResultWorkspace contentRef={setAgentContentTarget} hasContent={Boolean(agentContentOwner)} />
    : businessAgent && inline && Chat && preset && chatCurrent() ? <section className="business-inline">
      <header>
        <Button size="small" type="text" onClick={() => setSideChat(undefined)}>
          {english ? "Back to references" : "返回引用"} · {companion.items.length}</Button>
        <Button size="small" type="text" onClick={() => setAgentPanelOpen(value => !value)}>
          {agentPanelOpen ? english ? "Chat" : "对话" : english ? "Results" : "成果与审批"}</Button>
        <Button size="small" type="text" onClick={fullChat}>{english ? "Full workspace" : "完整工作台"}</Button>
      </header>
      {companion.limit && <p role="status">{english ? "Remove a reference first. Limit 10." : "最多保留 10 项，请先返回引用移除一项。"}</p>}
      <div className="agent-chat-stage" hidden={agentPanelOpen}>
        <Chat key={inline.id} home={false} capability={preset} draft={agentDraft} onDraftChange={setAgentDraft}
          contextDraft={contextDraft} isCapabilityCurrent={chatCurrent} conversationId={conversationId ?? undefined}
          admissionKey={admissionKey ?? undefined} taskId={taskId ?? undefined}
          onConversationChange={(id, origin) => {
            if (id && origin === "created" && !beginDraftHandoff()?.({ conversationId: id })) return;
            adoptSide(id ? { conversationId: id } : undefined);
          }}
          beginDraftHandoff={() => {
            const accept = beginDraftHandoff();
            return accept && (target => {
              if (!chatCurrent() || !accept(target)) return false;
              adoptSide(target);
              return true;
            });
          }} />
      </div>
      <div hidden={!agentPanelOpen}><AgentResultWorkspace contentRef={setAgentContentTarget}
        hasContent={Boolean(agentContentOwner)} /></div>
    </section>
    : businessAgent ? <BusinessAgentPanel key={location.key} context={companion} pageTitle={documentTitle}
      roles={assistants} pageId={registered?.definition.id} close={closePanel}
      transfer={(skill, question, label) => {
        const prefix = label + "\n", text = prefix + question, selection = companion.selection;
        if (!sameDraftSession() || !registered || skill.coreId !== registered.coreId
          || !cores.canAccess(registered.coreId, registered.definition.permissions)
          || !capabilitySource.matchesPageScope(skill, registered.definition.id) || !question.trim() || text.length > 4000
          || selection && (!selection.current() || selection.label !== label)
          || document.hidden || window.location.pathname !== location.pathname
          || window.location.search !== location.search || window.location.hash !== location.hash) return false;
        const id = agentCapabilityKey(skill), key = agentDraftKey(id, null, null, null), previous = draftStore.current;
        // Never overwrite a live editor, a pending original receipt or an attachment.
        if (previous.drafts[key] || previous.handoff?.to === key) return false;
        const owner = skill.configuration && skill.conversationScene && Chat && selection ? Symbol() : undefined;
        updateDraftState({ ...previous, drafts: { ...previous.drafts, [key]: {
          text: owner ? question : text, inlineOwner: owner, textRevision: Symbol(), capability: { coreId: skill.coreId, key: id,
            configuration: draftBasis(skill) }
        } } });
        if (owner && selection) {
          setAgentPanelOpen(false);
          companion.setText("");
          let live = true;
          setSideChat({ route, id, owner, prefix, version: JSON.stringify(skill.configuration), current: () => {
            if (live && (!selection.current() || !sameDraftSession()
              || !capabilitySource.matchesPageScope(skill, registered.definition.id))) live = false;
            return live;
          } });
        } else navigate(agentCapabilityPath(skill));
        return true;
      }} /> : <Empty description={t("当前没有可用的业务工作区")} />);
  const [focusMode, setFocusMode] = useState(false);
  const workspaceHome = agent && workbenchIntegrated && !agentSubLabel && !preset && !demo;
  const versionInfo = <PlatformVersion core={selectedCore && { name: businessName ?? selectedCore.name, version: selectedCore.version }} />;
  const showPanel = agent ? !workbenchIntegrated || Boolean(preset?.conversationScene || demo || agentContentOwner)
    : businessAgent || panel != null || !workbenchIntegrated;
  const activeAttention = !agentPanelOpen && agentAttention && agentAttention.owner === agentContentOwner && agentAttention.scope === attentionScope
    ? agentAttention.view : null;
  const layoutWidthScope = `${session.tenant?.tenantId ?? "platform"}:${session.user?.id ?? "anonymous"}`;
  if (spacePhase) return <div className="workspace-check">
    <header><strong>{brandName}</strong><AppearanceSwitcher iconOnly /></header>
    <main role="status" aria-busy={spacePhase !== "unknown"}>
    <Result status={spacePhase === "unknown" ? "warning" : "info"}
      icon={<span className="uxd-symbol" data-tone={spacePhase === "unknown" ? "warning" : "neutral"}>
        {spacePhase === "unknown" ? <WifiOff size={26}/> : <RefreshCw size={26}/>}
      </span>}
      title={spacePhase === "unknown" ? english ? "Unable to confirm the current workspace" : "暂时无法确认当前空间"
        : spacePhase === "checking" ? english ? "Checking your workspace" : "正在核对当前空间"
        : english ? "Switching workspaces" : "正在切换空间"}
      subTitle={english ? "Access will resume once your identity and workspace are verified." : "核对身份和当前空间后才能继续办理。"}
      extra={spacePhase === "unknown" && <div className="workspace-check-actions">
        <Button type="primary" icon={<RefreshCw size={16}/>} onClick={() => void checkWorkspace()}>{english ? "Check again" : "重新核对"}</Button>
        <Button icon={<LogOut size={16}/>} onClick={() => { if (sameDraftSession()) void Promise.resolve(onSignOut()).catch(() => undefined); }}>{english ? "Sign out" : "退出登录"}</Button>
    </div>}/>
    </main>
  </div>;
  return <WorkspaceDocumentTitle scopeKey={JSON.stringify([identity, location.pathname, location.search, selectedWorkspace?.value])}
    title={documentTitle} brandName={brandName} context={documentContext}>
    <BusinessAgentProvider value={companion.bridge}>
    <AgentWorkspaceControls.Provider value={{ open: agentPanelOpen, toggle: () => setAgentPanelOpen(value => !value),
    draft: agentDraft, setDraft: setAgentDraft, mandateNote, contextDraft, beginDraftHandoff, demoStage, demoController,
    composerScope: composerBusiness && (composerBusiness.tenantWide || composerWorkspace)
      ? [composerBusiness.name, composerWorkspace?.name ?? t("整个企业")].join(" · ") : undefined,
    businessNames: Object.fromEntries(businessChoices.map(item => [item.id, item.name])),
    assistants, pinnedAssistants, stageGoal, stageAssistant, reportDecisions,
    resetPreparedGoal: async () => {
      const before = matchingDraft(draftStore.current.drafts[requestedDraftKey]);
      if (newTaskPending || !before?.text || before.presentation || before.note
        || !activeRole || !preset || preset.conversationScene || !before.capability
        || demo || conversationId || taskId || admissionKey || search.get("view") !== "new") return;
      const href = window.location.href;
      const unchanged = () => canUpdateDraft() && roleCurrent(activeRole) && window.location.href === href
        && currentDraftKey() === requestedDraftKey && draftStore.current.drafts[requestedDraftKey] === before;
      if (!unchanged()) return;
      setNewTaskPending(true);
      try {
        const discard = await modal.confirm({
          title: english ? "Start a new goal?" : "重新准备目标？",
          content: english ? "Only this skill’s unsent text will be cleared. Your desk and other drafts stay as they are."
            : "只清空当前技能的未发送文字。工作台上的目标和其他草稿会保留。",
          okText: english ? "Clear and start" : "清空并新建", cancelText: english ? "Continue editing" : "继续编辑",
        });
        if (discard && unchanged()) setAgentDraft("");
      } finally { setNewTaskPending(false); }
    },
    returnPreparedGoal: (role, skill) => {
      if (!canUpdateDraft() || activeRole !== role || !roleCurrent(role) || skill !== preset
        || skill.conversationScene || !role.skills.includes(skill) || demo || conversationId || taskId || admissionKey
        || search.get("view") !== "new" || currentDraftKey() !== requestedDraftKey) return false;
      const previous = draftStore.current, target = roleKey(role);
      const source = matchingDraft(previous.drafts[requestedDraftKey]);
      // Keep both edits if either side changed while a business page was open.
      if (!source?.text.trim() || source !== draftState.drafts[requestedDraftKey] || !source.capability
        || source.presentation || source.note || previous.drafts[target]) return false;
      const drafts = { ...previous.drafts };
      drafts[target] = { text: source.text, textRevision: Symbol(), roleSkills: role.skills.map(roleSkill) };
      // 只有目标文字可移回岗位。原技能的业务引用不能跟随文字转入另一技能。
      if (source.fields) drafts[requestedDraftKey] = { ...source, text: "", textRevision: undefined };
      else delete drafts[requestedDraftKey];
      updateDraftState({ ...previous, drafts });
      return true;
    },
    hasHomeGoal: () => sameDraftSession() && !!draftStore.current.drafts[JSON.stringify(["assistant-home-goal"])]?.text.trim(),
    hasConversationDraft: (skill, conversation, admission, task) => {
      if (!sameDraftSession() || !skill.configuration || !capabilitySource.isCurrent(skill)
        || !agentLocatorId.test(conversation) || admission !== undefined && (!agentLocatorId.test(admission) || admission.length > 128)
        || task !== undefined && (!admission || !agentLocatorId.test(task))) return false;
      const key = agentCapabilityKey(skill);
      const entry = draftStore.current.drafts[agentDraftKey(key, conversation, admission ?? null, task ?? null)];
      return !!entry && hasDraftContent(entry) && entry.capability?.key === key
        && entry.capability.configuration === draftBasis(skill);
    },
    hasRoleGoal: role => roleCurrent(role) && !!draftState.drafts[roleKey(role)]?.text,
    hasMandateNote: role => sameDraftSession() && assistants.includes(role)
      && role.skills.every(item => capabilitySource.isCurrent(item))
      && !!draftState.drafts[JSON.stringify(["role-mandate", roleKey(role)])]?.note,
    pendingSkill: item => {
      if (!sameDraftSession() || !capabilitySource.isCurrent(item)) return false;
      const original = draftStore.current.drafts[agentDraftKey(agentCapabilityKey(item), null, null, null)];
      return !!original && hasDraftContent(original) && original.capability?.configuration === draftBasis(item);
    },
    rolePreferences: {
      get: role => personal.roles.get(role.id) ?? {},
      update: (role, value) => {
        if (!assistants.includes(role) || !role.skills.some(item => capabilitySource.isCurrent(item))) return;
        const roles = new Map(personal.roles);
        if (value.format || value.tone || value.skill) roles.set(role.id, value);
        else roles.delete(role.id);
        remember({ ...personal, roles });
      },
    },
    pinAssistant: id => {
      if (!sameDraftSession() || !assistants.some(role => role.id === id && role.skills.some(item => capabilitySource.isCurrent(item)))) return;
      const pins = pinnedAssistants.filter(entry => assistants.some(item => item.id === entry));
      if (!pins.includes(id) && pins.length >= 5) {
        toast({ type: "warning", title: english ? "Unpin an assistant first. You can pin up to five." : "最多固定五位助手，请先取消固定一位。" });
        return;
      }
      remember({ ...personal, pins: pins.includes(id) ? pins.filter(entry => entry !== id) : [id, ...pins] });
    },
    skillPreferences: { hidden: hiddenSkills, show: (id, visible) => {
      if (!sameDraftSession()) return;
      const authorized = presets.some(item => agentCapabilityKey(item) === id && capabilitySource.isCurrent(item))
        || assistants.some(role => roleCurrent(role) && role.manualPages?.some(link => {
          const page = pages.get(corePageKey(link.coreId, link.pageId));
          return manualPageKey(role, link) === id && page?.definition.menu && !page.path.includes(":")
            && role.skills.some(skill => skill.coreId === link.coreId) && cores.canAccess(link.coreId, page.definition.permissions);
        }));
      if (!authorized) return;
      const next = new Set(hiddenSkills);
      if (visible) next.delete(id); else next.add(id);
      remember({ ...personal, hidden: [...next] });
    } },
    contentTarget: agentContentTarget, registerContent: registerAgentContent, reportAttention: reportAgentAttention, ensureOpen: ensureDemoPanelOpen,
    navigationTarget: agentNavigation.target, navigationQuery: agentNavigation.query, navigateFromSidebar: navigateFromAgentSidebar,
    reportNavigationMatches: setAgentNavigationMatches }}>
    <BusinessShell fullWidth={!saas} referenceSidebar identity={identity} storageScope={layoutWidthScope}
      selectedKey={agent ? (location.pathname + location.search) : (current?.path ?? location.pathname)}
    brand={corePicker && !sidebarPicker ? <NativeContextSwitcher title={session.tenant?.tenantName || brandName}
      subtitle={[selectedCore?.name, selectedWorkspace?.options.find(option => option.id === selectedWorkspace.value)?.name
        ?? (selectedCore?.scope.kind === "tenant" ? t("整个企业") : undefined)].filter(Boolean).join(" · ") || t("管理后台")}
      brand={brand} brandUnframed={brandIcon.isPlatformMark} compact label={t("业务 Core")} value={selectedCoreId ?? ""}
      options={permittedCoreIds.map(id => ({ id, name: cores.data!.cores.find(entry => entry.core.id === id)!.core.name }))}
      onChange={async id => { await chooseBusiness(id); }} secondary={workspaceSwitch} onError={notifyWorkspaceFailure} />
      : (sidebarPicker ? undefined : contextSwitcher) ?? <NativeContextSwitcher title={saas || platformIdentity ? brandName : session.tenant?.tenantName || brandName}
      subtitle={platformIdentity ? session.tenant!.tenantName : t(saas ? "平台管理面" : "管理后台")}
      brand={brand} platformLogo={brandIcon.isPlatformMark && brandName === ADMIN_BRAND_NAME} brandUnframed={brandIcon.isPlatformMark} compact options={[]} value="" label={t("业务 Core")} onChange={() => undefined} />}
    account={<><NativeAccountMenuView version={versionInfo} role={session.user?.roleNames?.filter(Boolean).join(" · ") || session.user?.organizationName} name={session.user?.displayName ?? ""} account={session.user?.account ?? ""}
      compact
      billingAction={hasSubscriptionPermission(session.user, billingPermission) ? {
        label: t("版本订阅"), icon: <HugeiconsIcon icon={CreditCardIcon} strokeWidth={2} />,
        onSelect: () => navigate(saas ? "/platform/subscriptions" : "/settings/subscription")
      } : undefined}
      actions={[
        { label: t("个人中心"), icon: <AnimatedIcon name="users" />, onSelect: () => navigate("/settings/profile") },
        { label: english ? "Account security" : "账号安全", icon: <ShieldCheck size={16} />, onSelect: () => navigate("/settings/security") },
        { label: t("外观与音效"), icon: <HugeiconsIcon icon={Settings01Icon} strokeWidth={2} />,
          onSelect: () => navigate("/settings/appearance") },
        ...(canPlatformSettings ? [{ label: t("平台参数"), icon: <HugeiconsIcon icon={Settings01Icon} strokeWidth={2} />,
          onSelect: () => navigate("/platform/system") }] : []),
      ]}
      onSignOut={onSignOut} /></>}
    navigation={layout?.navigation ?? (!saas ? ({ query, onNavigate }) => {
      // Matching a category shows its original groups without expanding every submenu.
      const keyword = query.trim().toLocaleLowerCase();
      const search = (label: string) => t(label).toLocaleLowerCase().includes(keyword) ? "" : query;
      const matches = (sections: ShellNavigationSection[], label: string) => keyword
        ? filterNavigationSections(sections, search(label), translate).length > 0 : sections.some(section => section.routes.length);
      const general = matches(primarySections, "常用"), assistant = matches(agentSections, "Agent");
      const showSwitcher = businessChoices.length > 0 && (!search("业务空间").trim() || businessChoices.some(item =>
        item.name.toLocaleLowerCase().includes(keyword) || item.workspaces?.options.some(option => option.name.toLocaleLowerCase().includes(keyword))));
      const waitingForDirectory = sidebarPicker && !keyword && !businessChoices.length && session.sessionVerified
        && (cores.isPending || isTransientRefreshError(cores.error));
      const business = waitingForDirectory || showSwitcher || matches(businessSections, "业务空间"), admin = matches(adminSections, "平台管理");
      const models = modelSection && matches([modelSection], modelSection.label);
      return <>
        {general && <nav className="tenant-menu-section tenant-primary-navigation" aria-label={t("常用")}>
          <NativeNavigation flat sectionControl="toggle" groupIcon={<HugeiconsIcon icon={GridViewIcon} />} showEmpty={false}
            query={search("常用")} onNavigate={path => selectPrimary(path, onNavigate)}
            selectedKey={primarySelectedKey} sections={primarySections} />
        </nav>}
        {agentAvailable && (agent || assistant) && <nav className="tenant-menu-section tenant-agent-navigation" aria-label={workbenchIntegrated ? assistantsLabel : "Agent"}
          hidden={!assistant && !agentNavigationMatches}>
          <NativeNavigation flat sectionControl={workbenchIntegrated ? { label: english ? "Choose assistants to pin" : "选择要固定的助手", onClick: () => void navigateAgent("/agent?view=new", onNavigate) } : "toggle"} groupIcon={<HugeiconsIcon icon={AiBrain01Icon} />} showEmpty={false}
            query={search("Agent")} onNavigate={path => void navigateAgent(path, onNavigate)}
            selectedKey={agentFlatSelectedKey} sections={agentSections} />
          {agent && <AgentWorkspaceNavigationTarget query={query} onNavigate={path => void navigateAgent(path, onNavigate)} onTarget={setAgentNavigationTarget} />}
        </nav>}
        {workbenchIntegrated && <nav className="tenant-menu-section tenant-work-navigation" aria-label={workLabel}>
          <NativeNavigation flat sectionControl="toggle" groupIcon={<AnimatedIcon name="orders" />} showEmpty={false} query=""
            onNavigate={path => void navigateAgent(path, onNavigate)} selectedKey={agentFlatSelectedKey}
            sections={[{ key: "assigned-work", label: workLabel, routes: workRoutes }]} />
        </nav>}
        <nav className="tenant-menu-section tenant-business-navigation" aria-label={t("业务空间")} hidden={!business}>
          <NativeNavigation sectionControl="toggle" sections={businessSections} showEmpty={false} groupLabel={t("业务空间")} groupIcon={<HugeiconsIcon icon={Briefcase01Icon} />}
            beforeHeading={waitingForDirectory ? <div className="business-space-loading" role="status"
              aria-label={locale === "en-US" ? "Refreshing business access" : "正在更新可用业务"}>
              <AnimatedIcon name="refresh" /><span>{locale === "en-US" ? "Updating businesses…" : "正在更新可用业务…"}</span>
            </div> : showSwitcher && <BusinessSpaceSwitcher choices={businessChoices} selected={selectedCoreId}
              onChoose={chooseBusiness} onError={notifyWorkspaceFailure} />}
            selectedKey={nonAgentSelectedKey} query={search("业务空间")} onNavigate={onNavigate} />
        </nav>
        {modelSection && models && <nav className="tenant-menu-section tenant-admin-navigation" aria-label={t(modelSection.label)}>
          <NativeNavigation flat sectionControl="toggle" sections={[modelSection]} showEmpty={false}
            selectedKey={nonAgentSelectedKey} query={search(modelSection.label)} onNavigate={onNavigate} />
        </nav>}
        <nav className="tenant-menu-section tenant-admin-navigation" aria-label={t("平台管理")} hidden={!admin}>
          <NativeNavigation sectionControl="toggle" sections={adminSections} showEmpty={false} groupLabel={t("平台管理")} groupIcon={<HugeiconsIcon icon={Settings01Icon} />}
            selectedKey={nonAgentSelectedKey} query={search("平台管理")} onNavigate={onNavigate} />
        </nav>
        {keyword && !general && !assistant && !business && !admin && !models && !agentNavigationMatches &&
          <NativeNavigation sections={[]} selectedKey="" query={query} onNavigate={onNavigate} />}
      </>;
    } : ({ query, onNavigate }) => <>
      <NativeNavigation sections={navigation.business} groupLabel={selectedCore?.name ?? t("业务 Core")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
      <NativeNavigation sections={navigation.collaboration} groupLabel={t("业务协作")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
      <NativeNavigation sections={otherPublicSections} groupLabel={t("公共管理")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
      {modelSection && <NativeNavigation flat sections={[modelSection]}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />}
    </>)}
    sidebarExtra={layout?.sidebarExtra}
    sidebarFooter={layout?.sidebarFooter}
    headerClassName={[layout?.headerClassName, focusMode && "workspace-in-focus"].filter(Boolean).join(" ")}
    contentClassName={layout?.contentClassName}
    headerTitleTarget={false} headerContext={layout?.headerContext ?? (workspaceHome ? <div className="workspace-home-title"><House size={18} strokeWidth={1.6} aria-hidden="true" /><strong>{t("首页")}</strong><WorkspaceClock calendar /></div> : <Breadcrumb aria-label={t("面包屑")}
      separator={<RightOutlined size={13} className="workspace-breadcrumb-separator" />} items={items} />)}
    headerUtilities={<><AgentTaskReturn workbenchPath={agentAvailable && workbenchIntegrated ? "/agent" : "/work"} />
      <WorkspaceUtilities focus={focusMode} setFocus={setFocusMode}>
        {notifications.available !== false && (!notifications.center || notificationEntry) &&
          <HeaderNotifications inbox={notifications} renderDetails={notificationDetails} />}
      </WorkspaceUtilities></>}
    headerTime={null}
    headerPanelControl={layout?.headerPanelControl ?? (agent && workbenchIntegrated && !showPanel && agentView !== "new" ? <button type="button"
      className="workspace-ask-assistant" aria-label={askLabel} title={askLabel}
      onClick={() => void navigateAgent("/agent?view=new", navigate)}><AssistantSpark /><span className="companion-label">{askLabel}</span></button> : showPanel && <WorkspacePanelToggle open={agent ? agentPanelOpen : panelOpen}
      onChange={agent ? setAgentPanelOpen : setPanelOpen} controls={agent ? "agent-result-workspace" : "platform-workspace-panel"}
      attention={agent && activeAttention ? workspaceAttentionText[activeAttention][locale === "en-US" ? 1 : 0] : undefined}
      companion={businessAgent}
      label={agent ? locale === "en-US" ? "Results workspace" : "成果工作区" : businessAgent ? askLabel : t(panelOpen ? "收起面板" : "展开面板")} />)}
    wrapContent={layout?.wrapContent ?? ((column, { header, body }) => <WorkspacePanel id={agent ? "agent-result-workspace" : "platform-workspace-panel"}
      label={agent ? locale === "en-US" ? "Results workspace" : "成果工作区" : businessAgent ? askLabel : t("业务 Core")} open={showPanel && (agent ? agentPanelOpen : panelOpen)}
      header={saas ? undefined : header}
      defaultWidth={agent ? ADMIN_SHELL_METRICS.agentWorkspaceDefaultWidth : businessAgent ? 380 : ADMIN_SHELL_METRICS.workspacePanelDefaultWidth}
      minWidth={agent || businessAgent ? 340 : ADMIN_SHELL_METRICS.workspacePanelMinWidth}
      maxWidth={ADMIN_SHELL_METRICS.workspacePanelMaxWidth}
      storageKey={`${agent ? "zelo:shell:agent-panel-width" : "zelo:shell:workspace-panel-width"}:${layoutWidthScope}`}
      onClose={agent ? closeAgentPanel : closePanel} panel={workspacePanel}>{saas ? <div className="workspace-main-panel">{column}</div> : body}</WorkspacePanel>)}
    overlay={<SubscriptionExpiryFloatingCard />}>
    {children}
  </BusinessShell></AgentWorkspaceControls.Provider></BusinessAgentProvider></WorkspaceDocumentTitle>;
}

/** 业务只提交选中的插槽，外壳的创建和既有宿主属性由底座持有。 */
export function createShellContribution<P extends PlatformShellProps>(useSlots: (props: P) => Pick<PlatformShellProps,
  "mapNavigation" | "assistantDefinitions" | "businessPresentation" | "coreWorkspaces" | "notifications" | "notificationDetails">) {
  return function ContributedShell(props: P) {
    const slots = useSlots(props);
    return <PlatformShell {...props} mapNavigation={slots.mapNavigation} assistantDefinitions={slots.assistantDefinitions}
      businessPresentation={slots.businessPresentation} coreWorkspaces={slots.coreWorkspaces}
      notifications={slots.notifications} notificationDetails={slots.notificationDetails} />;
  };
}
