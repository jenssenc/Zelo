/** 公共 Web 组合工厂，默认空Core。宿主注入登记页面，身份/权限来自原API。 */
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { isAiTaskMetadataPage, type AuthUser, type PlatformLoginResponse } from "@rental-os/platform-contracts";
import { AI_PUBLIC_WORK_CENTER_PERMISSION } from "@rental-os/platform-contracts/ai-work-center";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, RouterProvider, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { coreNavigationEntries, coreOriginalReadPage, corePageKey, corePageText } from "@rental-os/core-contracts";
import { AdminRuntimeProvider } from "./runtime";
import { isTenantLoginAliasPath, resolveLoginTenantCode } from "./features/auth/login-entry";
import { BrandIconProvider } from "./app/BrandIconProvider";
import { AdminUiProvider } from "./AdminUiProvider";
import { PlatformShell, type PlatformShellProps } from "./PlatformShell";
import { coreNavigationMessage } from "./coreNavigationMessage";
import { WorkbenchPage, WorkNavigationTracker } from "./features/workbench/WorkbenchPage";
import { isPermanentHistoryDenial, PublicAgentLanding } from "./features/workbench/PublicAgentLanding";
import { validateCoreWorkSources } from "./core/work-sources";
import { agentCapabilityKey, validateAgentCapabilities } from "./features/workbench/agent-capabilities";
import { assembleAgentContributions } from "./features/workbench/agent-contributions";
import { agentTaskContainerKeyForCore, agentTaskSourceIsInitiatorOnly, canReadAgentTaskSource, validateAgentTaskSources, visibleAgentTaskSources } from './features/workbench/agent-task-sources';
import { AgentCapabilityDirectoryProvider, useAgentCapabilityDirectory } from "./features/workbench/useAgentCapabilities";
import { AdminLoginPage, AdminPasswordPage, PasswordChangeGate } from "./session-pages";
import { LoadingState, PageHeading, QueryState, WorkspaceRouteReady } from "./shell";
import { ActionButton, Alert, AnimatedIcon, Button, Result } from "./components/ui";
import { SafetyCertificateOutlined } from "./components/ui/icons";
import { useLocale } from "./app/locale";
import { createCoreRouteElements } from "./core/CoreRoutes";
import { useCoreSession } from "./core/useCoreSession";
import { PlatformApplicationContext, usePlatformApplication, type PlatformAdminApplicationOptions } from "./application-context";
import { createPublicAdminLocationAccess, LEGACY_PUBLIC_ADMIN_ROUTE_ALIASES, publicAdminNavigation,
  PLATFORM_AI_SETTINGS_PATH, TENANT_AI_SETTINGS_PATH, TENANT_AI_SETTINGS_PERMISSION } from "./application-navigation";
import { lazyAdminPage } from "./lazyAdminPage";
import { AGENT_CAPABILITIES_PATH } from "./features/agent-capabilities/client";
import { canManagePublicResource } from "./application-access";
import { useAdminRuntime, useAdminSession } from "./runtime";
import { PublicManagementCoreProvider } from "./features/access/management-adapter";
import { PublicManagementPage } from "./features/access/PublicManagementPages";
import { SubscriptionRoute } from "./features/subscription/SubscriptionRoute";
import { SUBSCRIPTION_ROUTES } from "./features/subscription/subscriptionRoutes";
import { TENANT_INTEGRATIONS_ROUTE } from "./features/integrations/integrationAccess";
import { PLATFORM_SETTINGS_ROUTES } from "./features/platform-settings/platformSettingsAccess";
import { PLATFORM_TOOLS_ROUTE } from "./features/platform-tools/platformToolsAccess";
import { createOperatorInvitationApi } from "./features/messaging/client";
import { AUTOMATION_PAGE_PATH, canManageAutomation } from "./features/automation/client";
import { EXTERNAL_INTEGRATIONS_PATH, canManageExternalIntegrations, createExternalIntegrationsApi } from "./features/external-integrations/client";
import { continueFederation, type FederationLoginPageProps } from "./features/external-integrations/FederationLogin";
import { clearFederationReturn, stageFederationReturn, takeFederationReturn } from "./runtime/federation-return";
import { COMMERCE_TENANT_PATH, COMMERCE_OPERATOR_PATH, COMMERCE_ONBOARDING_PATH, canReadCommerce } from "./features/commerce/client";
export type PlatformAutomationPageContribution = Pick<PlatformAdminApplicationOptions, "automationPage">;
export interface PlatformExternalIntegrationPageContribution {
  externalIntegrationsPage?: ComponentType;
  enterpriseAccountPage?: ComponentType;
  federationLoginPage?: ComponentType<FederationLoginPageProps>;
  federationSettingsPage?: ComponentType;
}
import { COLLABORATION_PAGE_PATH, canManageCollaboration } from "./features/collaboration/client";
export { lazyAdminPage };

const clientAuthorizationPath = "/settings/client-authorization";
const AccountAppearancePage = lazyAdminPage(() => import("./SettingsPage").then(m => m.AccountAppearancePage));
const SelfProfilePage = lazyAdminPage(() => import("./SettingsPage").then(m => m.SelfProfilePage));
const TenantProfilePage = lazyAdminPage(() => import("./SettingsPage").then(m => m.TenantProfilePage));
const CoreAccessPage = lazyAdminPage(() => import("./CoreAccessPage").then(m => m.CoreAccessPage));
const AgentCapabilitiesPage = lazyAdminPage(() => import("./features/agent-capabilities/AgentCapabilitiesPage").then(m => m.AgentCapabilitiesPage));
const CorePackagesPage = lazyAdminPage(() => import("./features/core-packages/CorePackagesPage").then(m => m.CorePackagesPage));
const TenantSubscriptionPage = lazyAdminPage(() => import("./features/subscription/TenantSubscriptionPage").then(m => m.TenantSubscriptionPage));
const SubscriptionProPage = lazyAdminPage(() => import("./features/subscription/SubscriptionProPage").then(m => m.SubscriptionProPage));
const SubscriptionRequestDetailPage = lazyAdminPage(() => import("./features/subscription/SubscriptionRequestDetailPage").then(m => m.SubscriptionRequestDetailPage));
const PlatformSubscriptionsPage = lazyAdminPage(() => import("./features/subscription/PlatformSubscriptionsPage").then(m => m.PlatformSubscriptionsPage));
const PlatformSubscriptionDetailPage = lazyAdminPage(() => import("./features/subscription/PlatformSubscriptionDetailPage").then(m => m.PlatformSubscriptionDetailPage));
const SubscriptionCatalogPage = lazyAdminPage(() => import("./features/subscription/SubscriptionCatalogPage").then(m => m.SubscriptionCatalogPage));
const TenantIntegrationsPage = lazyAdminPage(() => import("./features/integrations/TenantIntegrationsPage").then(m => m.TenantIntegrationsPage));
const OrganizationsPage = lazyAdminPage(() => import("./features/platform-settings/OrganizationsPage").then(m => m.OrganizationsPage));
const PlatformPage = lazyAdminPage(() => import("./features/platform-settings/PlatformPage").then(m => m.PlatformPage));
const PlatformSystemPage = lazyAdminPage(() => import("./features/platform-settings/PlatformSystemPage").then(m => m.PlatformSystemPage));
const PlatformOperationsPage = lazyAdminPage(() => import("./features/platform-settings/PlatformOperationsPage").then(m => m.PlatformOperationsPage));
const DemoRequestsPage = lazyAdminPage(() => import("./features/platform-settings/DemoRequestsPage").then(m => m.DemoRequestsPage));
const OfficialCalendarSourcePage = lazyAdminPage(() => import("./features/platform-settings/OfficialCalendarSourcePage").then(m => m.OfficialCalendarSourcePage));
const PlatformToolsPage = lazyAdminPage(() => import("./features/platform-tools/PlatformToolsPage").then(m => m.PlatformToolsPage));
const AcceptOperatorInvitationPage = lazyAdminPage(() => import("./features/messaging/AcceptOperatorInvitationPage").then(m => m.AcceptOperatorInvitationPage));
const CustomerSupportPage = lazyAdminPage(() => import("./features/messaging/CustomerSupportPage").then(m => m.CustomerSupportPage));
const TenantDispatchPage = lazyAdminPage(() => import("./features/messaging/TenantDispatchPage").then(m => m.TenantDispatchPage));
const AgentSkills = lazyAdminPage(() => import("./features/workbench/AgentWorkbench").then(m => m.AgentSkills));
const AssistantDesk = lazyAdminPage(() => import("./features/workbench/AgentWorkbench").then(m => m.AssistantDesk));
const PersonalWork = lazyAdminPage(() => import("./features/workbench/AgentWorkbench").then(m => m.PersonalWork));
const AgentWorkbench = lazyAdminPage(() => import("./features/workbench/AgentWorkbench").then(m => m.AgentWorkbench));

export interface PlatformCollaborationPageContribution { collaborationPage?: ComponentType }
type ApplicationOptions = PlatformAdminApplicationOptions & PlatformAutomationPageContribution & PlatformExternalIntegrationPageContribution & PlatformCollaborationPageContribution;

function applicationPublicSections(options: ApplicationOptions, user: AuthUser, showOverview: boolean) {
  const sections = publicAdminNavigation(user, showOverview, Boolean(options.platformAiPage), options.saasPages, Boolean(options.tenantAiPage));
  if (options.agentWorkspace && !options.agentPage && !user.isSaasAdmin) {
    // Reorganize the authorized routes only. Model and skill administration
    // retain separate permissions and their original page guards.
    const routes = sections.flatMap(group => group.routes.filter(route => route.path === AGENT_CAPABILITIES_PATH));
    for (const group of sections) group.routes = group.routes.filter(route => route.path !== AGENT_CAPABILITIES_PATH);
    if (routes.length) {
      const skills = routes.map(route => ({ ...route, label: "岗位助手与技能", displayLabel: "岗位助手与技能" }));
      const group = sections.find(section => section.key === "agent-administration");
      if (group) group.routes.unshift(...skills);
      else sections.push({ key: "agent-administration", label: "AI 与助手", icon: <AnimatedIcon name="ai" />, routes: skills });
    }
  }
  if (options.clientAuthorizationPage && canManagePublicResource(user, "tenant", "system:params:manage")) {
    let group = sections.find(section => section.key === "account-access");
    if (!group) {
      group = { key: "account-access", label: "账号与权限", displayLabel: "账号权限", icon: <AnimatedIcon name="access" />, routes: [] };
      const following = sections.findIndex(section => section.key === "service-channels" || section.key === "platform-management");
      sections.splice(following < 0 ? sections.length : following, 0, group);
    }
    group.routes.push({ path: clientAuthorizationPath, label: "客户端授权", icon: <SafetyCertificateOutlined /> });
  }
  if (options.automationPage && canManageAutomation(user)) sections.push({ key: "automation", label: "自动化", icon: <AnimatedIcon name="automation" />, routes: [
    { path: AUTOMATION_PAGE_PATH, label: options.agentWorkspace && !options.agentPage ? "自动化规则" : "自动化" }
  ] });
  const external = [];
  if (options.externalIntegrationsPage && canManageExternalIntegrations(user)) external.push({ path: EXTERNAL_INTEGRATIONS_PATH, label: "外部系统接入" });
  if (options.federationSettingsPage && canManageExternalIntegrations(user)) {
    let accounts = sections.find(section => section.key === "account-access");
    if (!accounts) {
      accounts = { key: "account-access", label: "账号与权限", displayLabel: "账号权限", icon: <AnimatedIcon name="access" />, routes: [] };
      sections.push(accounts);
    }
    accounts.routes.push({ path: "/settings/social-login", label: "登录设置", icon: <AnimatedIcon name="access" /> });
  }
  if (external.length) sections.push({ key: "external-integrations", label: "外部接入", icon: <AnimatedIcon name="globe" />, routes: external });
  if (options.collaborationPage && canManageCollaboration(user)) sections.push({ key: "collaboration", label: "业务协作", icon: <AnimatedIcon name="blocks" />, routes: [
    { path: COLLABORATION_PAGE_PATH, label: "业务协作" }
  ] });
  if (options.commerce && canReadCommerce(user, !!user.isSaasAdmin)) sections.push({ key: "commerce", label: user.isSaasAdmin ? "商业运营" : "套餐与账单", icon: <AnimatedIcon name="finance" />, routes: [
    { path: user.isSaasAdmin ? COMMERCE_OPERATOR_PATH : COMMERCE_TENANT_PATH, label: user.isSaasAdmin ? "商业运营" : "套餐与账单", icon: <AnimatedIcon name="wallet" /> }
  ] });
  return sections;
}

/** 同一会话、目录和原生成器供给已过滤菜单，宿主呈现 hook 不改变准入。 */
function useApplicationNavigationSections(): PlatformShellProps["publicSections"] {
  const options = usePlatformApplication();
  const state = useSyncExternalStore(options.session.subscribe, options.session.getSnapshot);
  const { locale, t } = useLocale();
  const cores = useCoreSession();
  const presentation = options.useNavigationPresentation?.();
  const directory = state.sessionVerified && state.user ? cores.data : undefined;
  const entries = useMemo(() => options.pages && directory
    ? coreNavigationEntries(options.pages, directory, locale) : [], [options.pages, directory, locale]);
  const publicSections = state.sessionVerified && state.user
    ? applicationPublicSections(options, state.user, !state.user.isSaasAdmin && !entries.length) : [];
  const groups = new Map<string, PlatformShellProps["publicSections"][number]>(publicSections
    .map(section => [section.key, { ...section, routes: [...section.routes] }]));
  for (const entry of entries) {
    const label = entry.group ?? entry.coreName;
    const shared = publicSections.find(section => t(section.label) === label || section.label === label);
    const key = shared?.key ?? JSON.stringify([entry.coreId, entry.group]);
    const group = groups.get(key) ?? { key, label, routes: [] };
    group.routes.push({ path: entry.path, label: entry.label });
    groups.set(key, group);
  }
  const sections = [...groups.values()];
  return presentation ? presentation(sections) : sections;
}

function ApplicationRouterLayout() {
  const { RouterBridge } = usePlatformApplication();
  return <>{RouterBridge && <RouterBridge />}<WorkNavigationTracker /><Suspense fallback={<LoadingState />}><Outlet /></Suspense></>;
}

function ClientAuthorization() {
  const { clientAuthorizationPage: Page } = usePlatformApplication();
  const { user, sessionVerified } = useAdminSession();
  return Page && sessionVerified && canManagePublicResource(user, "tenant", "system:params:manage")
    ? <Page /> : <Result status="403" title="403" />;
}

type LoginReturnOwner = { tenantId: string; subjectId: string };
type LoginReturnIntent = { path: string; owner?: LoginReturnOwner };
type LoginAttempt = { locationKey: string; intent?: LoginReturnIntent; accepted?: { receipt: PlatformLoginResponse; epoch: number } };

function readLoginReturnIntent(state: unknown, epoch: number): LoginReturnIntent | undefined {
  const intent = state as { returnTo?: unknown; returnEpoch?: unknown; returnOwner?: LoginReturnOwner } | null;
  const path = intent?.returnTo;
  if (intent?.returnEpoch !== epoch || typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")
    || /[\\\u0000-\u001f\u007f]/u.test(path) || path.split(/[?#]/u)[0].startsWith("/login")) return;
  const owner = intent.returnOwner;
  if (owner !== undefined && (typeof owner?.tenantId !== "string" || typeof owner?.subjectId !== "string")) return;
  return owner ? { path, owner: { tenantId: owner.tenantId, subjectId: owner.subjectId } } : { path };
}

function loginReturnPath(intent: LoginReturnIntent | undefined, tenantId?: string, subjectId?: string) {
  if (!intent || intent.owner && (intent.owner.tenantId !== tenantId || intent.owner.subjectId !== subjectId)) return "/";
  return intent.path;
}

function ProtectedLayout() {
  const navigate = useNavigate(), location = useLocation();
  const options = usePlatformApplication();
  const coreWorkspaces = options.useCoreWorkspaces?.();
  const { session, brandName, brand, pages, Shell = PlatformShell } = options;
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { locale } = useLocale(), en = locale === "en-US";
  const cores = useCoreSession();
  const previousOwner = useRef<LoginReturnOwner | undefined>(undefined);
  const hasBusinessMenu = useMemo(() => Boolean(pages && cores.data && coreNavigationEntries(pages, cores.data, locale).length),
    [pages, cores.data, locale]);
  useEffect(() => {
    if (state.sessionVerified && state.tenant && state.user) previousOwner.current = { tenantId: state.tenant.tenantId, subjectId: state.user.id };
  }, [state]);
  if (!state.ready) return <div className="auth-loader"><LoadingState /></div>;
  if (state.verificationError) return <><QueryState loading={false} error={state.verificationError} onRetry={session.bootstrap}>{null}</QueryState>
    <Button onClick={() => { void session.signOut().catch(() => undefined); }}>{en ? "Return to sign in" : "返回登录"}</Button></>;
  if (!state.sessionVerified || !state.user) return <Navigate to="/login" replace state={{
    returnTo: location.pathname + location.search + location.hash, returnEpoch: session.currentSessionEpoch(), returnOwner: previousOwner.current,
  }} />;
  if (state.user.mustChangePassword) return <PasswordChangeGate onChange={session.changePassword} />;
  return <AgentCapabilityDirectoryProvider key={session.currentSessionEpoch()} enabled={Boolean(options.agentPage || options.agentWorkspace
    && (options.agentWorkspaceChat || options.agentCapabilitySource || options.agentCapabilities?.length))}
    acceptsConversation={options.acceptsConversation} hasConversationSource={options.hasConversationSource}
    preview={Boolean(options.agentDemo && options.agentCapabilitySource === "preview")} presets={options.agentCapabilities} pages={pages ?? new Map()}>
    <Shell brandName={brandName} brand={brand} pages={pages} onSignOut={async () => {
    try { await session.signOut(); } finally { navigate("/login", { replace: true, state: null }); }
  }}
    assistantDefinitions={options.registeredAssistants?.(en)}
    coreWorkspaces={coreWorkspaces}
    agentAvailable={Boolean(options.agentPage || options.agentWorkspace)}
    workbenchIntegrated={Boolean(options.agentWorkspace && !options.agentPage)}
    agentDemo={options.agentDemo}
    agentTaskSources={options.agentTaskSources}
    getCoreContainer={options.getCoreContainer}
    publicSections={applicationPublicSections(options, state.user, !state.user.isSaasAdmin && !hasBusinessMenu)}>
    <Suspense fallback={<LoadingState />}>
      <WorkspaceRouteReady><Outlet key={session.currentSessionEpoch()} /></WorkspaceRouteReady>
    </Suspense>
  </Shell></AgentCapabilityDirectoryProvider>;
}

function AgentWorkspace() {
  const { agentPage, agentWorkspace, agentWorkspaceChat, agentTaskSources, agentDemo, tenantAiPage, brandName, pages } = usePlatformApplication();
  const Page = agentPage ?? (agentWorkspace ? AgentWorkbench : undefined);
  const { user, sessionVerified } = useAdminSession();
  const [search, setSearch] = useSearchParams(), navigate = useNavigate();
  const runtime = useAdminRuntime(), location = useLocation(), epoch = runtime.currentSessionEpoch();
  const taskLocationOwner = useRef<{ key: string; epoch: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const owner = { key: location.key, epoch };
    taskLocationOwner.current = owner;
    return () => { if (taskLocationOwner.current === owner) taskLocationOwner.current = undefined; };
  }, [location.key, epoch]);
  const cores = useCoreSession(), directory = useAgentCapabilityDirectory();
  const { locale } = useLocale(), en = locale === "en-US";
  const business = <Button onClick={() => navigate("/work")}>{en ? "Open business workbench" : "打开业务工作台"}</Button>;
  if (!sessionVerified || !user || user.isSaasAdmin) return <Result status="403"
    title={en ? "Sign in with a tenant account" : "请使用租户账号进入 Agent 工作台"}
    subTitle={en ? "Platform administration does not grant a tenant identity." : "平台管理身份不自动取得租户 Agent 身份。"} />;
  if (!Page) return <><PageHeading brandName={brandName} title={en ? "Enable the Agent workspace" : "启用 Agent 工作台"} />
    <Alert type="info" title={en ? "Public AI is not installed in this Web host" : "此 Web 宿主未选装公共 AI"}
      description={en ? "Choose the public AI API and Web from the same pinned source. Apply its selected data migrations explicitly before starting it. The standard admin console remains available."
        : "从同一固定源码选择公共 AI API 与 Web，并显式核对所选数据迁移后启动。普通管理后台可继续独立使用。"} />
    <Button href="https://github.com/JinPen-G/Zelo/blob/main/apps/platform-admin/README.md#选装公共-ai-管理" target="_blank" rel="noopener noreferrer">
      {en ? "Installation guide" : "查看安装说明"}</Button>{business}</>;
  const view = search.get("view");
  const partialNotice = !agentPage && directory.partial && <Alert type="warning" showIcon
    title={en ? "Some skills could not be verified. Available skills are shown." : "部分技能暂时无法核实。你可以继续使用已核实的技能。"}
    action={<ActionButton variant="secondary" label={en ? "Retry unavailable sources" : "重新核对"} onAction={async () => {
      await directory.retryFailed();
    }} />} />;
  if (!agentPage && agentWorkspace && (view === "skills" || view === "assistant" || view === "mandates" || view === "deliveries")) {
    const id = search.get("role");
    if (["capability", "conversation", "task", "admission", "demo"].some(key => search.has(key))
      || search.getAll("role").length > 1 || search.getAll("view").length > 1)
      return <Navigate to="/agent?view=new" replace />;
    if (view === "skills") return <>{partialNotice}<AgentSkills roleId={id ?? undefined} /></>;
    if (view === "assistant") return id ? <>{partialNotice}<AssistantDesk key={id} id={id} /></> : <Navigate to="/agent?view=new" replace />;
    return <PersonalWork key={view} section={view} />;
  }
  const taskList = !agentPage && (view === "tasks" || view === "attention" || view === "recent");
  const capabilityId = taskList ? undefined : search.get("capability") ?? undefined;
  const conversationId = taskList ? undefined : search.get("conversation") ?? undefined;
  const demo = agentDemo && search.get("demo") === "multimodal" ? "multimodal" : undefined;
  if (!agentPage && !demo) {
    const availability = directory.availability(capabilityId?.split(":", 1)[0], capabilityId);
    const hasTaskEntry = visibleAgentTaskSources(agentTaskSources ?? [], pages ?? new Map(), cores.canAccess, '*', cores.canReadPage).length > 0;
    const capability = capabilityId && directory.data.find(item => agentCapabilityKey(item) === capabilityId && directory.isCurrent(item));
    const missingSelection = capabilityId && !capability
      || conversationId && (!agentWorkspaceChat || !capability || !capability.configuration || !capability.conversationScene);
    const noCapabilityEntry = !taskList && !directory.data.length && view !== "new" && !hasTaskEntry;
    if (noCapabilityEntry && !missingSelection && !view && !search.has("task") && !search.has("admission")
      && availability.state !== "failed" && availability.state !== "loading") return <Navigate to="/work" replace />;
    if (missingSelection || noCapabilityEntry) {
      const message = availability.state === "denied" ? (en ? "Work capability access was denied" : "当前账号无权读取工作能力")
        : availability.state === "unavailable" ? (en ? "The work capability directory is unavailable" : "工作能力目录尚未接通")
        : missingSelection ? (en ? "The requested Agent entry is unavailable" : "此 Agent 入口当前不可用")
        : (en ? "No work capability is available to this account" : "当前账号没有可用的工作能力");
      const failed = availability.state === "failed";
      return <><PageHeading brandName={brandName} title={en ? "Agent workspace" : "Agent 工作台"} />
        <QueryState loading={availability.state === "loading"}
          error={failed ? availability.error : undefined} onRetry={failed ? directory.refetch : undefined}>
          <Alert type="info" title={message} />
        </QueryState>
        {hasTaskEntry && <Button onClick={() => navigate("/agent?view=tasks")}>{en ? "View my tasks" : "查看我的任务"}</Button>}
        {business}
      </>;
    }
  }
  return <>{!taskList && !capabilityId && !conversationId && !demo && partialNotice}
    <Page view={view === "new" || view === "tasks" || view === "attention" || view === "recent" ? view : "home"} conversationId={conversationId}
    admissionKey={taskList ? undefined : search.get("admission") ?? undefined} taskId={taskList ? undefined : search.get("task") ?? undefined}
    capabilityId={capabilityId} demo={demo}
    onConversationChange={id => setSearch(current => {
      const next = new URLSearchParams(current);
      if (id) next.set('conversation', id); else next.delete('conversation');
      next.delete('admission'); next.delete('task');
      next.delete('demo');
      return next;
    })}
    onTaskLocationChange={({ conversationId: confirmedConversation, admissionKey, taskId }) => {
      // Only the originating composer may adopt its confirmed original receipt.
      // Replacing the locator preserves a single history entry for this task.
      if (taskLocationOwner.current?.key !== location.key || taskLocationOwner.current.epoch !== epoch
        || runtime.currentSessionEpoch() !== epoch || !runtime.getSession().sessionVerified) return;
      setSearch(current => {
        const next = new URLSearchParams(current);
        next.set('conversation', confirmedConversation);
        next.set('admission', admissionKey);
        next.set('task', taskId);
        next.delete('demo');
        return next;
      }, { replace: true });
    }}
    onSettings={() => navigate(tenantAiPage ? TENANT_AI_SETTINGS_PATH : "/agent")} /></>;
}

function SignIn() {
  const { session, brandName, loginDisplay, commerce, federationLoginPage: FederationLogin } = usePlatformApplication() as ApplicationOptions;
  const location = useLocation(), query = new URLSearchParams(location.search);
  const { tenantCode: rawTenantCode } = useParams();
  const tenantCode = resolveLoginTenantCode(rawTenantCode);
  const navigate = useNavigate();
  const [signingInAt, setSigningInAt] = useState<string>();
  const loginLocation = useRef<string | undefined>(undefined);
  const pending = useRef<LoginAttempt | undefined>(undefined);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const sameTenant = !tenantCode || state.tenant?.tenantCode === tenantCode;
  useLayoutEffect(() => {
    loginLocation.current = location.key;
    return () => { loginLocation.current = undefined; pending.current = undefined; };
  }, [location.key]);

  const ownsReceipt = (result: PlatformLoginResponse) => {
    const current = session.getSnapshot();
    return current.sessionVerified && current.tenant?.tenantId === result.tenant.tenantId && current.user?.id === result.user.id;
  };
  const startEpoch = session.currentSessionEpoch();
  const startLogin: NonNullable<FederationLoginPageProps["onLoginStart"]> = (start, code) => {
    if (loginLocation.current !== location.key || pending.current || session.currentSessionEpoch() !== startEpoch) return;
    stageFederationReturn(start, code, readLoginReturnIntent(location.state, startEpoch));
    continueFederation(start);
  };
  async function signIn(work: () => Promise<PlatformLoginResponse>, exchange = false) {
    if (loginLocation.current !== location.key || pending.current) throw new DOMException("登录入口已变化或正在登录", "AbortError");
    // Check the intent before the original login advances the session epoch.
    if (!exchange) clearFederationReturn();
    const intent = exchange ? undefined : readLoginReturnIntent(location.state, session.currentSessionEpoch());
    const attempt: LoginAttempt = { locationKey: location.key, intent };
    pending.current = attempt;
    setSigningInAt(location.key);
    try {
      const receipt = await work();
      if (pending.current !== attempt || !ownsReceipt(receipt)) throw new DOMException("登录结果已失效", "AbortError");
      if (exchange) attempt.intent = takeFederationReturn(receipt);
      attempt.accepted = { receipt, epoch: session.currentSessionEpoch() };
      return receipt;
    } catch (error) {
      if (pending.current === attempt) { pending.current = undefined; setSigningInAt(undefined); }
      throw error;
    }
  }
  function completeSignIn(result: PlatformLoginResponse) {
    const attempt = pending.current;
    if (loginLocation.current !== location.key || !attempt?.accepted || attempt.accepted.receipt !== result) return;
    // Only the accepted receipt from this invocation can consume the route once.
    pending.current = undefined;
    if (attempt.accepted.epoch !== session.currentSessionEpoch() || !ownsReceipt(result)) { setSigningInAt(undefined); return; }
    navigate(result.needsTenantOnboarding ? "/" : loginReturnPath(attempt.intent, result.tenant.tenantId, result.user.id),
      { replace: true, state: { needsTenantOnboarding: result.needsTenantOnboarding === true } });
  }

  const { federation } = session;
  if (FederationLogin && federation && (query.has("federation") || query.get("method") === "enterprise")) {
    const loginSession: typeof session = { ...session, federation: {
      exchange: (signal, code) => signIn(() => federation.exchange(signal, code), true),
      recover: (input, signal) => signIn(() => federation.recover(input, signal)),
    } };
    return <FederationLogin session={loginSession} brandName={brandName} tenantCode={tenantCode}
      onLoginStart={startLogin} onSignedIn={completeSignIn} />;
  }
  const federationApi = createExternalIntegrationsApi(session.runtime.request);
  const currentReturn = () => loginReturnPath(readLoginReturnIntent(location.state, session.currentSessionEpoch()), state.tenant?.tenantId, state.user?.id);
  return state.sessionVerified && sameTenant && signingInAt !== location.key && pending.current?.locationKey !== location.key
    ? <Navigate to={currentReturn()} replace />
    : <AdminLoginPage {...loginDisplay} key={tenantCode} brandName={brandName} tenantCode={tenantCode}
      socialLogin={federation ? { discover: federationApi.discoverSocialLogin,
        start: async (code, providerId, signal) => {
          const result = await federationApi.startSocialLogin(code, providerId, signal);
          if (!signal.aborted) startLogin(result, code);
        } } : undefined}
      onEnterpriseLogin={FederationLogin && federation ? () => navigate(`${location.pathname}?method=enterprise`, { state: location.state }) : undefined}
      onOnboarding={commerce ? () => navigate(COMMERCE_ONBOARDING_PATH) : undefined}
      onLogin={input => signIn(() => session.login(input))} onLoginSuccess={completeSignIn} />;
}

function TenantLoginAlias() {
  const { pathname } = useLocation();
  return isTenantLoginAliasPath(pathname) ? <SignIn /> : <Result status="404" title="404" />;
}

function Home() {
  const { brandName, pages, initialPage, agentInitialPage, agentPage, agentLanding, agentWorkspace, agentWorkspaceChat, agentTaskSources,
    onboardingPage, platformAiPage, saasPages } = usePlatformApplication();
  const location = useLocation();
  const cores = useCoreSession(), { locale } = useLocale(), en = locale === "en-US";
  const { user, tenant } = useAdminSession();
  if (user?.isSaasAdmin) {
    const target = publicAdminNavigation(user, false, Boolean(platformAiPage), saasPages).flatMap(section => section.routes)[0];
    if (target) return <Navigate to={target.path} replace />;
  }
  const needsOnboarding = location.state?.needsTenantOnboarding === true;
  const start = needsOnboarding ? onboardingPage ?? initialPage : initialPage;
  const preferredKey = start && corePageKey(start.coreId, start.pageId);
  const registeredAgent = agentInitialPage && pages?.get(corePageKey(agentInitialPage.coreId, agentInitialPage.pageId));
  const agentTarget = registeredAgent && !registeredAgent.path.includes(":") ? registeredAgent : undefined;
  const usesSharedAgent = Boolean(tenant && user && agentWorkspace && !agentPage && (agentWorkspaceChat || agentTaskSources?.length));
  const needsCoreDirectory = needsOnboarding || user?.isSaasAdmin;
  // The public Agent readers reauthorize their own tenant session. When no
  // registered landing depends on this directory, start them in parallel.
  const checksRegisteredLanding = Boolean(agentTarget || (preferredKey && pages?.size) || usesSharedAgent);
  const checkingCores = (needsCoreDirectory || checksRegisteredLanding) && tenant && cores.isPending && cores.fetchStatus !== "paused";
  if (checkingCores || needsCoreDirectory && (cores.isPending || cores.error))
    return <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>{null}</QueryState>;
  const available = (needsOnboarding || preferredKey) && pages?.size && cores.data && cores.isCurrent()
    ? coreNavigationEntries(pages, cores.data, locale) : [];
  const preferred = preferredKey ? available.find(page => page.key === preferredKey) : undefined;
  const fallback = preferred?.path ?? (needsOnboarding ? available[0]?.path : undefined) ?? "/work";
  if (!needsOnboarding && !user?.isSaasAdmin) {
    if (agentTarget && cores.canAccess(agentTarget.coreId, agentTarget.definition.permissions))
      return <Navigate to={agentTarget.path} replace />;
    if (tenant && agentPage && agentLanding && canManagePublicResource(user, "tenant", AI_PUBLIC_WORK_CENTER_PERMISSION))
      return <PublicAgentLanding readers={agentLanding} fallback={fallback} />;
    if (usesSharedAgent) return <SharedAgentLanding fallback={fallback} />;
  }
  if (!user?.isSaasAdmin || fallback !== "/work") return <Navigate to={fallback} replace />;
  return <><PageHeading title={en ? "Workbench" : "工作台"} brandName={brandName} />
    <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>
      <Alert type="info" showIcon title={en ? `Welcome to ${brandName}` : `欢迎使用 ${brandName}`}
        description={coreNavigationMessage(pages, cores, locale, Boolean(user?.isSaasAdmin))} />
    </QueryState></>;
}

/** Default entry only. History is checked through the original read port when
 * no configured conversation entry is available. This never checks execution. */
function SharedAgentLanding({ fallback }: { fallback: string }) {
  const { pages, agentWorkspaceChat, agentTaskSources, getCoreContainer } = usePlatformApplication();
  const runtime = useAdminRuntime(), { tenant, user } = useAdminSession(), cores = useCoreSession();
  const directory = useAgentCapabilityDirectory(), client = useQueryClient();
  const navigate = useNavigate(), { locale } = useLocale();
  const epoch = runtime.currentSessionEpoch(), tenantId = tenant?.tenantId, subjectId = user?.id;
  const currentMember = () => {
    const current = runtime.getSession();
    return Boolean(tenantId && subjectId && runtime.currentSessionEpoch() === epoch && current.sessionVerified
      && current.tenant?.tenantId === tenantId && current.user?.id === subjectId && !current.user.isSaasAdmin && !current.user.mustChangePassword);
  };
  const hasConversationEntry = () => Boolean(agentWorkspaceChat && directory.availability().state === "configured"
    && directory.data.some(preset => preset.configuration && preset.conversationScene && directory.isCurrent(preset)));
  const directoryState = agentWorkspaceChat ? directory.availability() : { state: "inactive" as const };
  const waitingForDirectory = directoryState.state === "loading";
  const directoryFailed = directoryState.state === "failed";
  const registeredSources = agentTaskSources ?? [];
  const coreDirectoryFailed = Boolean(cores.error);
  const unresolvedCoreHistory = currentMember() && registeredSources.length > 0
    && (coreDirectoryFailed || registeredSources.some(source => {
      const entry = cores.data?.cores.find(candidate => candidate.core.id === source.coreId);
      const registered = pages?.get(corePageKey(source.coreId, source.pageId));
      if (!entry || entry.admission.state !== "unknown" || !pages || !registered || !cores.isCurrent(source.coreId)) return false;
      const readPage = coreOriginalReadPage(pages, registered) ?? registered;
      return readPage.definition.permissions.every(permission =>
        entry.permissions.includes(`${source.coreId}:${permission.resource}:${permission.action}`));
    }));
  const sources = currentMember() && !hasConversationEntry()
    ? visibleAgentTaskSources(registeredSources, pages ?? new Map(), cores.canAccess, '*', cores.canReadPage) : [];
  const [, refreshScopes] = useState(0);
  const mounted = useRef(false);
  const owner = JSON.stringify([epoch, tenantId, subjectId]);
  const scopeState = useRef({ owner, failed: new Set<string>(), generations: new Map<string, number>() });
  if (scopeState.current.owner !== owner)
    scopeState.current = { owner, failed: new Set<string>(), generations: new Map<string, number>() };
  const lifetime = scopeState.current;
  const live = useRef({ sources, getter: getCoreContainer, directory: cores.data });
  live.current = { sources, getter: getCoreContainer, directory: cores.data };
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const sourceKey = (source: typeof sources[number]) => JSON.stringify([source.coreId, source.id]);
  // A failed sample ends only this source's lifetime. Never reinterpret it as
  // the valid empty tenant container, or restore old results after A -> error -> A.
  const containerSnapshot = useSyncExternalStore(runtime.subscribe, () => JSON.stringify(sources.map(source => {
    const id = sourceKey(source);
    if (lifetime.failed.has(id)) return null;
    try {
      const scope = cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.scope;
      const key = agentTaskContainerKeyForCore(scope, getCoreContainer?.(source.coreId, source.pageId));
      if (key !== null) return key;
    } catch { /* The failed source stays unavailable until explicit retry. */ }
    lifetime.failed.add(id);
    return null;
  })));
  const containerKeys: Array<string | null> = JSON.parse(containerSnapshot);
  const entries = sources.map((source, index) => {
    const id = sourceKey(source), containerKey = containerKeys[index];
    const core = cores.data?.cores.find(entry => entry.core.id === source.coreId);
    const grant = JSON.stringify(core), generation = lifetime.generations.get(id) ?? 0;
    const key = ["agent-home-task-read", epoch, tenantId, subjectId, source.coreId, source.id, containerKey, grant, generation];
    const current = () => {
      if (!mounted.current || scopeState.current !== lifetime || lifetime.failed.has(id) || containerKey === null
        || (lifetime.generations.get(id) ?? 0) !== generation || !currentMember()
        || !live.current.sources.includes(source) || live.current.getter !== getCoreContainer
        || JSON.stringify(live.current.directory?.cores.find(entry => entry.core.id === source.coreId)) !== grant
        || !canReadAgentTaskSource(source, pages ?? new Map(), cores.canAccess, cores.canReadPage)) return false;
      try {
        if (agentTaskContainerKeyForCore(core?.core.scope, getCoreContainer?.(source.coreId, source.pageId)) === containerKey) return true;
      } catch { /* Discard replies as soon as their original scope is lost. */ }
      lifetime.failed.add(id);
      queueMicrotask(() => { if (mounted.current && scopeState.current === lifetime) refreshScopes(value => value + 1); });
      return false;
    };
    return { source, id, key, current, containerKey };
  });
  const history = useQueries({ queries: entries.map(({ source, id, key, current, containerKey }) => ({
    queryKey: key, retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchInterval: false,
    enabled: containerKey !== null && !lifetime.failed.has(id),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const canRead = () => !active.aborted && current();
      if (!canRead() || !subjectId) return false;
      // The source reauthorizes the original history scope. Core business
      // readiness and the capability directory do not authorize this read.
      const request = { limit: 1, ...(agentTaskSourceIsInitiatorOnly(source) ? { initiatorId: subjectId } : {}) };
      const result = await source.list(request, active, canRead);
      if (!canRead()) return false;
      if (!isAiTaskMetadataPage(result, request)) throw Error("AI_INVALID_HISTORY_RESPONSE");
      return true;
    },
  })) });
  const hasHistoryEntry = () => entries.some(({ key, current }) => {
    const result = client.getQueryState<boolean>(key);
    return result?.status === "success" && result.data === true && current();
  });
  // A slow creation directory cannot hold an independently authorized history
  // entry. Either successful reader can establish the default landing.
  const available = hasConversationEntry() || hasHistoryEntry();
  const failed = entries.filter(
    ({ id }, index) => lifetime.failed.has(id) || (history[index].isError && !isPermanentHistoryDenial(history[index].error)),
  );
  const waiting = !available && (waitingForDirectory || history.some((query, index) =>
    entries[index].containerKey !== null && !lifetime.failed.has(entries[index].id) && query.isPending && query.fetchStatus !== "paused"));
  const showRetry = !available && (directoryFailed || unresolvedCoreHistory || failed.length > 0);
  const directoryLabel = locale === "en-US" ? "Agent capability directory" : "Agent 能力目录";
  const coreDirectoryLabel = locale === "en-US" ? "Business directory" : "业务目录";
  useEffect(() => {
    if (!currentMember()) return;
    if (hasConversationEntry() || hasHistoryEntry()) navigate("/agent", { replace: true });
    else if (!waiting && !showRetry && !entries.some(({ id }) => lifetime.failed.has(id))) navigate(fallback, { replace: true });
  });
  return waiting || showRetry ? <>{waiting && <LoadingState />}
    {unresolvedCoreHistory && <section aria-label={coreDirectoryLabel}>
      <p>{coreDirectoryFailed
        ? (locale === "en-US" ? "The business directory could not be loaded." : "业务目录暂时无法读取。")
        : (locale === "en-US" ? "Task access for a business could not be confirmed." : "暂无法确认业务的任务读取状态。")}</p>
      <QueryState loading={cores.isFetching} error={true} transitionKey={`${owner}:core-directory`} onRetry={() => {
        if (currentMember()) void cores.refetch().catch(() => undefined);
      }}>{null}</QueryState>
    </section>}
    {directoryFailed && <section aria-label={directoryLabel}>
      <p>{directoryLabel}</p>
      <QueryState loading={false} error={true} transitionKey={`${owner}:capability-directory`} onRetry={() => {
        if (currentMember()) void directory.refetch().catch(() => undefined);
      }}>{null}</QueryState>
    </section>}
    {failed.map(({ source, id }) => <section key={id} aria-label={corePageText(source.label, locale)}>
      <p>{corePageText(source.label, locale)}</p>
      <QueryState loading={false} error={true} transitionKey={`${owner}:${id}`} onRetry={() => {
        if (!currentMember() || scopeState.current !== lifetime || !live.current.sources.includes(source)) return;
        lifetime.failed.delete(id);
        lifetime.generations.set(id, (lifetime.generations.get(id) ?? 0) + 1);
        refreshScopes(value => value + 1);
      }}>{null}</QueryState>
    </section>)}
    <Button onClick={() => {
    if (currentMember()) navigate(fallback, { replace: true });
  }}>{locale === "en-US" ? "Continue to business management" : "继续办理业务"}</Button></> : null;
}

function TenantSetting() {
  const { session } = usePlatformApplication();
  const { user } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const allowed = canManagePublicResource(user, "tenant", "system:tenant:manage");
  return allowed ? <TenantProfilePage /> : <Result status="403" title="403" />;
}

function AccountSecurity() {
  const { session, brandName } = usePlatformApplication(), { locale } = useLocale();
  return <><PageHeading brandName={brandName} title={locale === "en-US" ? "Account security" : "账号安全"} />
    <AdminPasswordPage embedded onChange={session.changePassword} /></>;
}

function SaasPage({ permission, children }: { permission: string; children: ReactNode }) {
  const { user, sessionVerified } = useAdminSession();
  return sessionVerified && canManagePublicResource(user, "saas", permission)
    ? children : <Result status="403" title="403" />;
}

function TenantAiSettings({ children }: { children: ReactNode }) {
  const { user, sessionVerified } = useAdminSession();
  return sessionVerified && canManagePublicResource(user, "tenant", TENANT_AI_SETTINGS_PERMISSION)
    ? children : <Result status="403" title="403" />;
}

function ToolsPage() {
  const { user } = useAdminSession();
  return user?.isSaasAdmin
    ? <SaasPage permission="system:params:manage"><PlatformToolsPage /></SaasPage>
    : <PlatformToolsPage />;
}

export function createPlatformAdminApplication(input: ApplicationOptions) {
  // The tenant workbench ships with the shell. Its presence is not evidence
  // that a model, a task reader or a Core execution endpoint is installed.
  const options = { ...input, agentWorkspace: input.agentWorkspace ?? true,
    ...(input.agentContributions !== undefined ? assembleAgentContributions(input) : {}) };
  validateCoreWorkSources(options.workSources ?? [], options.pages ?? new Map());
  validateAgentCapabilities(options.agentCapabilities ?? [], options.pages ?? new Map());
  validateAgentTaskSources(options.agentTaskSources ?? [], options.pages ?? new Map());
  const { session } = options;
  const PlatformAiPage = options.platformAiPage;
  const TenantAiPage = options.tenantAiPage;
  const AutomationPage = options.automationPage;
  const ExternalIntegrationsPage = options.externalIntegrationsPage, EnterpriseAccountPage = options.enterpriseAccountPage;
  const FederationSettingsPage = options.federationSettingsPage;
  const CollaborationPage = options.collaborationPage;
  const commerce = options.commerce;
  const CommerceTenant = commerce?.tenantPage, CommerceOperator = commerce?.operatorPage, CommerceOnboarding = commerce?.onboardingPage;
  const invitationApi = createOperatorInvitationApi(session.apiBaseURL);
  const router = createBrowserRouter([{ element: <ApplicationRouterLayout />, children: [
  { path: "/login", element: <SignIn /> },
  { path: "/login/:tenantCode", element: <SignIn /> },
  { path: "/:tenantCode", element: <TenantLoginAlias /> },
  { path: "/invite", element: <AcceptOperatorInvitationPage api={invitationApi} brandName={options.brandName} {...options.publicPageContent?.operatorInvitation} /> },
  ...(CommerceOnboarding ? [{ path: COMMERCE_ONBOARDING_PATH, element: <CommerceOnboarding apiBaseURL={session.apiBaseURL} brandName={options.brandName} /> }] : []),
  { element: <ProtectedLayout />, children: [
    { path: "/", element: <Home /> }, { path: "/work", element: <WorkbenchPage /> },
    { path: "/agent", element: <AgentWorkspace /> }, { path: "/settings/profile", element: <SelfProfilePage accountBindingAvailable={Boolean(EnterpriseAccountPage)} /> },
    { path: "/settings/security", element: <AccountSecurity /> },
    ...(AutomationPage ? [{ path: `${AUTOMATION_PAGE_PATH}/*`, element: <AutomationPage /> }] : []),
    ...(ExternalIntegrationsPage ? [{ path: EXTERNAL_INTEGRATIONS_PATH, element: <ExternalIntegrationsPage /> }] : []),
    ...(EnterpriseAccountPage ? [{ path: "/settings/enterprise-login", element: <EnterpriseAccountPage /> }] : []),
    ...(FederationSettingsPage ? [{ path: "/settings/social-login", element: <FederationSettingsPage /> }] : []),
    ...(CollaborationPage ? [{ path: `${COLLABORATION_PAGE_PATH}/*`, element: <CollaborationPage /> }] : []),
    ...(CommerceTenant ? [COMMERCE_TENANT_PATH, `${COMMERCE_TENANT_PATH}/invoices/:invoiceId`].map(path => ({ path,
      element: <SubscriptionRoute permission="rental-os:subscription:view"><CommerceTenant /></SubscriptionRoute> })) : []),
    ...(CommerceOperator ? [COMMERCE_OPERATOR_PATH, `${COMMERCE_OPERATOR_PATH}/invoices/:invoiceId`].map(path => ({ path,
      element: <SaasPage permission="system:tenant:manage"><CommerceOperator /></SaasPage> })) : []),
    ...(options.clientAuthorizationPage ? [{ path: clientAuthorizationPath, element: <ClientAuthorization /> }] : []),
    { path: "/settings/appearance", element: <AccountAppearancePage /> },
    { path: "/settings/tenant", element: <TenantSetting /> }, { path: "/settings/tenant-appearance", element: <AccountAppearancePage /> },
    { path: TENANT_INTEGRATIONS_ROUTE.path, element: <TenantIntegrationsPage /> },
    ...(TenantAiPage ? [{ path: TENANT_AI_SETTINGS_PATH, element: <TenantAiSettings><TenantAiPage /></TenantAiSettings> }] : []),
    { path: "/settings/dispatch", element: <TenantDispatchPage {...options.publicPageContent?.dispatch} /> },
    { path: "/settings/support", element: <CustomerSupportPage /> },
    { path: "/tenant/dispatch", element: <TenantDispatchPage {...options.publicPageContent?.dispatch} /> },
    { path: "/tenant/support", element: <CustomerSupportPage /> },
    { path: PLATFORM_SETTINGS_ROUTES.organizations.path, element: <OrganizationsPage /> },
    { path: PLATFORM_SETTINGS_ROUTES.security.path, element: <SaasPage permission="system:params:manage"><PlatformSystemPage platformAiAvailable={Boolean(PlatformAiPage)} /></SaasPage> },
    { path: "/platform/operations", element: <SaasPage permission="system:params:manage"><PlatformOperationsPage /></SaasPage> },
    { path: "/platform/users", element: <SaasPage permission="system:user:manage"><PlatformPage /></SaasPage> },
    { path: "/platform/demo-requests", element: <SaasPage permission="system:demo-request:view"><DemoRequestsPage /></SaasPage> },
    { path: "/platform/official-calendars", element: <SaasPage permission="system:calendar-source:manage"><OfficialCalendarSourcePage /></SaasPage> },
    ...(PlatformAiPage ? [{ path: PLATFORM_AI_SETTINGS_PATH, element: <SaasPage permission="system:ai-provider:view"><PlatformAiPage /></SaasPage> }] : []),
    ...(options.saasPages ?? []).map(({ path, permission, component: Page }) => ({ path,
      element: <SaasPage permission={permission}><Page /></SaasPage> })),
    { path: PLATFORM_TOOLS_ROUTE, element: <ToolsPage /> },
    { path: SUBSCRIPTION_ROUTES.subscription.path, element: <SubscriptionRoute permission="rental-os:subscription:view"><TenantSubscriptionPage {...options.publicPageContent?.subscription} /></SubscriptionRoute> },
    { path: SUBSCRIPTION_ROUTES.subscriptionPro.path, element: <SubscriptionRoute permission="rental-os:subscription:view"><SubscriptionProPage {...options.publicPageContent?.subscriptionPro} /></SubscriptionRoute> },
    { path: SUBSCRIPTION_ROUTES.subscriptionRequestDetail.path, element: <SubscriptionRoute permission="rental-os:subscription:view"><SubscriptionRequestDetailPage /></SubscriptionRoute> },
    { path: SUBSCRIPTION_ROUTES.platformSubscriptions.path, element: <SubscriptionRoute permission="system:tenant:subscription:manage"><PlatformSubscriptionsPage /></SubscriptionRoute> },
    { path: SUBSCRIPTION_ROUTES.platformSubscriptionDetail.path, element: <SubscriptionRoute permission="system:tenant:subscription:manage"><PlatformSubscriptionDetailPage /></SubscriptionRoute> },
    { path: SUBSCRIPTION_ROUTES.subscriptionCatalog.path, element: <SubscriptionRoute permission="system:tenant:subscription:manage"><SubscriptionCatalogPage /></SubscriptionRoute> },
    { path: "/platform/core-access", element: <CoreAccessPage audience="saas" /> },
    { path: "/platform/core-packages", element: <CorePackagesPage brandName={options.brandName} /> },
    { path: "/settings/member-cores", element: <CoreAccessPage audience="tenant" /> },
    { path: AGENT_CAPABILITIES_PATH, element: <AgentCapabilitiesPage /> },
    { path: "/platform/tenants", element: <PublicManagementPage kind="tenants" /> },
    { path: "/platform/tenants/new", element: <PublicManagementPage kind="tenants" edit /> },
    { path: "/platform/tenants/:id", element: <PublicManagementPage kind="tenants" edit /> },
    { path: "/platform/tenants/:id/status", element: <PublicManagementPage kind="tenants" edit status /> },
    { path: "/settings/users/:id/reset-password", element: <PublicManagementPage kind="users" action /> },
    { path: "/settings/roles/:id/delete", element: <PublicManagementPage kind="roles" action /> },
    { path: "/tenant/accounts", element: <PublicManagementPage kind="users" /> },
    { path: "/tenant/roles", element: <PublicManagementPage kind="roles" /> },
    ...(["users", "roles"] as const).flatMap(kind => [
      { path: `/settings/${kind}`, element: <PublicManagementPage kind={kind} /> },
      { path: `/settings/${kind}/new`, element: <PublicManagementPage kind={kind} edit /> },
      { path: `/settings/${kind}/:id`, element: <PublicManagementPage kind={kind} edit /> }
    ]),
    ...createRoutesFromElements(createCoreRouteElements(options.pages ?? new Map(), {
      brandName: options.brandName, getContainer: options.getCoreContainer, aliases: options.coreRouteAliases,
      getPageIcon: options.getCorePageIcon,
    })),
    ...Object.entries(LEGACY_PUBLIC_ADMIN_ROUTE_ALIASES).map(([path, target]) => ({ path, element: <Navigate to={target} replace /> })),
    { path: "*", element: <Result status="404" title="404" /> }
  ] }
  ] }]);

  // Ordinary navigation belongs to RouterProvider. The theme only needs to
  // observe transitions into/out of public login, not every pathname change.
  const usesPublicAppearance = () => {
    const { matches, location } = router.state;
    const path = matches.at(-1)?.route.path;
    return path === "/login" || path === "/login/:tenantCode" || path === COMMERCE_ONBOARDING_PATH
      || path === "/:tenantCode" && isTenantLoginAliasPath(location.pathname);
  };

  function PlatformAdminApplication() {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const publicLogin = useSyncExternalStore(router.subscribe, usesPublicAppearance);
  useEffect(() => { void session.bootstrap(); }, []);
  const identity = JSON.stringify([state.tenant?.tenantId, state.user?.id, state.user?.permissions, state.user?.dataScope,
    state.user?.locationScope, state.user?.organizationId, session.currentSessionEpoch(), state.sessionVerified]);
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  const scope = useMemo(() => ({ identity, currentIdentity: () => currentIdentity.current }), [identity]);
  return <AdminUiProvider queryClient={session.queryClient} scope={scope}
    messages={options.messages}
    soundScope={state.sessionVerified && state.user ? { key: JSON.stringify([state.tenant?.tenantId, state.user.id]), epoch: session.currentSessionEpoch() } : null}
    accountThemeColor={state.sessionVerified && !publicLogin ? state.user?.accountThemeColor : undefined}
    radii={state.sessionVerified && !publicLogin ? { container: state.tenant?.adminContainerRadius, button: state.tenant?.adminButtonRadius,
      input: state.tenant?.adminInputRadius, legacy: state.tenant?.adminCornerRadius } : undefined}>
    <AdminRuntimeProvider runtime={session.runtime}><PlatformApplicationContext.Provider value={options}>
      <PublicManagementCoreProvider adapter={options.management}><BrandIconProvider><RouterProvider router={router} /></BrandIconProvider></PublicManagementCoreProvider></PlatformApplicationContext.Provider></AdminRuntimeProvider>
  </AdminUiProvider>;
  }
  const navigation = createPublicAdminLocationAccess({
    routes: router.routes, getSession: session.getSnapshot, platformAiAvailable: Boolean(PlatformAiPage), saasPages: options.saasPages,
    tenantAiAvailable: Boolean(TenantAiPage),
  });
  const canClientAuthorization = () => {
    const state = session.getSnapshot();
    return Boolean(options.clientAuthorizationPage && state.sessionVerified
      && canManagePublicResource(state.user, "tenant", "system:params:manage"));
  };
  const agentLocation = (href: string) => {
    const state = session.getSnapshot();
    if (!(options.agentPage || options.agentWorkspace) || !state.sessionVerified || !state.user || state.user.isSaasAdmin
      || !href.startsWith("/") || href.startsWith("//") || /[\\\u0000-\u001f\u007f]/u.test(href)) return null;
    try {
      const url = new URL(href, "https://platform.invalid");
      return url.pathname === "/agent" ? url.pathname + url.search + url.hash : null;
    } catch { return null; }
  };
  const automationLocation = (href: string) => {
    const state = session.getSnapshot();
    if (!AutomationPage || !state.sessionVerified || !canManageAutomation(state.user) || !href.startsWith("/") || href.startsWith("//") || /[\\\u0000-\u001f\u007f]/u.test(href)) return null;
    try { const url = new URL(href, "https://platform.invalid");
      return /^\/settings\/automation(?:\/new|\/rules\/rule_[a-f0-9-]{36}|\/executions\/auto_[a-f0-9-]{36})?$/u.test(url.pathname)
        ? url.pathname + url.search + url.hash : null;
    } catch { return null; }
  };
  const publicAccess = {
    canAccess: (route: { path: string }) => commerceLocation(route.path) !== null || automationLocation(route.path) !== null || agentLocation(route.path) !== null || (route.path === clientAuthorizationPath
      ? canClientAuthorization() : navigation.canAccess(route)),
    resolve: (href: string) => commerceLocation(href) ?? automationLocation(href) ?? agentLocation(href) ?? (href === clientAuthorizationPath && canClientAuthorization()
      ? clientAuthorizationPath : navigation.resolve(href)),
    originalPath: (pathname: string) => commerceLocation(pathname) !== null ? pathname.startsWith(COMMERCE_OPERATOR_PATH) ? COMMERCE_OPERATOR_PATH : COMMERCE_TENANT_PATH
      : automationLocation(pathname) !== null ? AUTOMATION_PAGE_PATH : agentLocation(pathname) !== null ? "/agent" : pathname === clientAuthorizationPath && canClientAuthorization()
      ? clientAuthorizationPath : navigation.originalPath(pathname),
  };
  function commerceLocation(href: string) {
    const state = session.getSnapshot();
    if (!commerce || !state.sessionVerified || !href.startsWith("/") || href.startsWith("//") || /[\\\u0000-\u001f\u007f]/u.test(href)) return null;
    try { const url = new URL(href, "https://platform.invalid");
      const match = /^\/platform\/(commerce|commerce-operator)(?:\/invoices\/[a-f0-9-]{36})?$/u.exec(url.pathname);
      return match && canReadCommerce(state.user, match[1] === "commerce-operator") ? url.pathname + url.search + url.hash : null;
    } catch { return null; }
  }
  function useMenuAccess() {
    const sections = useApplicationNavigationSections();
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
    const cores = useCoreSession();
    const epoch = session.currentSessionEpoch();
    const registered = new Map([...(options.pages?.values() ?? [])].map(page => [page.path, page]));
    const routes = Object.fromEntries(sections.flatMap(section => section.routes).map(route => [
      registered.get(route.path)?.key ?? route.path,
      { path: route.path, label: route.label, permission: "", menu: true, coreId: registered.get(route.path)?.coreId },
    ]));
    const byPath = new Map(Object.values(routes).map(route => [route.path, route]));
    function canAccess(route: { path: string }) {
      if (!byPath.has(route.path) || session.getSnapshot() !== state || session.currentSessionEpoch() !== epoch
        || !state.sessionVerified || !state.user) return false;
      const page = registered.get(route.path);
      return page ? options.pages?.get(page.key) === page && cores.canAccess(page.coreId, page.definition.permissions)
        : publicAccess.canAccess(route);
    }
    return {
      routes,
      canAccess,
      resolve: (href: string) => canAccess({ path: href }) ? href : null,
      originalPath: (pathname: string) => canAccess({ path: pathname }) ? pathname : null,
    };
  }
  return Object.assign(PlatformAdminApplication, { dispose: () => router.dispose(), navigation: {
    ...publicAccess,
    useSections: useApplicationNavigationSections,
    useMenuAccess,
  } });
}
export type { PlatformAdminApplicationOptions, PlatformAgentPageProps, PlatformAgentChatProps, PlatformSaasPage } from "./application-context";
export type { PlatformAgentLandingReaders } from "./features/workbench/PublicAgentLanding";
export type { AgentCapabilityPreset } from "./features/workbench/agent-capabilities";
export type { AssistantDefinition } from "./features/workbench/agent-capabilities";
export { AgentChat, createAgentChat, type AgentChatPresentation, type AiChatProps, type ChatSuggestion } from "./features/workbench/chat/AgentChat";
export * as agentChatState from "./features/workbench/chat/chat-state";
export type { AiChatHistoryItem, AiChatMessage, ChatAttachment, ChatModel, ChatRespond, ChatSource, ChatStreamEvent, ChatTool, ChatConversation, ChatNode } from "./features/workbench/chat/chat-state";
export { AgentConversationHistory, type AgentHistorySource, type AgentHistoryProps } from "./features/workbench/AgentConversationHistory";
export { useAgentModels, agentModelMenu, type AgentModelSource } from "./features/workbench/agent-models";
export type { PlatformAgentContribution } from "./features/workbench/agent-contributions";
export type { PlatformAgentTaskSource } from './features/workbench/agent-task-sources';
export { agentCapabilityKey, agentCapabilityPath } from './features/workbench/agent-capabilities';
export { AgentWorkspaceContentPortal, AgentWorkspaceNavigationPortal, useAgentWorkspaceControls } from './features/workbench/AgentResultWorkspace';
export { AgentConversationIntro, AgentConversationSearch } from './features/workbench/AgentConversationIntro';
