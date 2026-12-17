/** 公共 Web 组合工厂，默认空Core。宿主注入登记页面，身份/权限来自原API。 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { isAiTaskMetadataPage, type AuthUser, type PlatformLoginResponse } from "@rental-os/platform-contracts";
import { AI_PUBLIC_WORK_CENTER_PERMISSION } from "@rental-os/platform-contracts/ai-work-center";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, RouterProvider, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { coreNavigationEntries, corePageKey } from "@rental-os/core-contracts";
import { AdminRuntimeProvider } from "./runtime";
import { isTenantLoginAliasPath, resolveLoginTenantCode } from "./features/auth/login-entry";
import { BrandIconProvider } from "./app/BrandIconProvider";
import { AdminUiProvider } from "./AdminUiProvider";
import { PlatformShell, type PlatformShellProps } from "./PlatformShell";
import { coreNavigationMessage } from "./coreNavigationMessage";
import { WorkbenchPage, WorkNavigationTracker } from "./features/workbench/WorkbenchPage";
import { AgentWorkbench } from "./features/workbench/AgentWorkbench";
import { validateCoreWorkSources } from "./core/work-sources";
import { agentCapabilityKey, validateAgentCapabilities } from "./features/workbench/agent-capabilities";
import { canReadAgentTaskSource, validateAgentTaskSources, visibleAgentTaskSources } from './features/workbench/agent-task-sources';
import { AgentCapabilityDirectoryProvider, useAgentCapabilityDirectory } from "./features/workbench/useAgentCapabilities";
import { AdminLoginPage, AdminPasswordPage, PasswordChangeGate } from "./session-pages";
import { LoadingState, PageHeading, QueryState, WorkspaceRouteReady } from "./shell";
import { Alert, AnimatedIcon, Button, Result } from "./components/ui";
import { SafetyCertificateOutlined } from "./components/ui/icons";
import { useLocale } from "./app/locale";
import { createCoreRouteElements, useCoreSession } from "./core";
import { PlatformApplicationContext, usePlatformApplication, type PlatformAdminApplicationOptions } from "./application-context";
import { createPublicAdminLocationAccess, LEGACY_PUBLIC_ADMIN_ROUTE_ALIASES, publicAdminNavigation,
  TENANT_AI_SETTINGS_PATH, TENANT_AI_SETTINGS_PERMISSION } from "./application-navigation";
import { AccountAppearancePage, SelfProfilePage, TenantAppearancePage, TenantProfilePage } from "./SettingsPage";
import { CoreAccessPage } from "./CoreAccessPage";
import { AgentCapabilitiesPage } from "./features/agent-capabilities/AgentCapabilitiesPage";
import { AGENT_CAPABILITIES_PATH } from "./features/agent-capabilities/client";
import { CorePackagesPage } from "./features/core-packages";
import { canManagePublicResource } from "./application-access";
import { useAdminRuntime, useAdminSession } from "./runtime";
import { PublicManagementCoreProvider } from "./features/access/management-adapter";
import { PublicManagementPage } from "./features/access/PublicManagementPages";
import { TenantSubscriptionPage, SubscriptionProPage, SubscriptionRequestDetailPage, PlatformSubscriptionsPage,
  PlatformSubscriptionDetailPage, SubscriptionCatalogPage, SubscriptionExpiryFloatingCard, SubscriptionRoute,
  SUBSCRIPTION_ROUTES, hasSubscriptionPermission } from "./features/subscription";
import { TenantIntegrationsPage, TENANT_INTEGRATIONS_ROUTE, hasTenantIntegrationPermission } from "./features/integrations";
import { OrganizationsPage, PlatformPage, PlatformSystemPage, PlatformOperationsPage,
  DemoRequestsPage, OfficialCalendarSourcePage, PLATFORM_SETTINGS_ROUTES } from "./features/platform-settings";
import { PlatformToolsPage, PLATFORM_TOOLS_ROUTE, canManagePlatformTools } from "./features/platform-tools";
import { AcceptOperatorInvitationPage, CustomerSupportPage, TenantDispatchPage, createOperatorInvitationApi,
  hasTenantMessagingPermission } from "./features/messaging";

const clientAuthorizationPath = "/settings/client-authorization";
import { AUTOMATION_PAGE_PATH, canManageAutomation } from "./features/automation/client";
import { EXTERNAL_INTEGRATIONS_PATH, canManageExternalIntegrations, createExternalIntegrationsApi } from "./features/external-integrations/client";
import { continueFederation, type FederationLoginPageProps } from "./features/external-integrations/FederationLogin";
import { COMMERCE_TENANT_PATH, COMMERCE_OPERATOR_PATH, COMMERCE_ONBOARDING_PATH, canReadCommerce } from "./features/commerce/client";
export type PlatformAutomationPageContribution = Pick<PlatformAdminApplicationOptions, "automationPage">;
export interface PlatformExternalIntegrationPageContribution {
  externalIntegrationsPage?: ComponentType;
  enterpriseAccountPage?: ComponentType;
  federationLoginPage?: ComponentType<FederationLoginPageProps>;
  federationSettingsPage?: ComponentType;
}
import { COLLABORATION_PAGE_PATH, canManageCollaboration } from "./features/collaboration/client";
export interface PlatformCollaborationPageContribution { collaborationPage?: ComponentType }
type ApplicationOptions = PlatformAdminApplicationOptions & PlatformAutomationPageContribution & PlatformExternalIntegrationPageContribution & PlatformCollaborationPageContribution;

function applicationPublicSections(options: ApplicationOptions, user: AuthUser, showOverview: boolean) {
  const sections = publicAdminNavigation(user, showOverview, Boolean(options.platformAiPage), options.saasPages, Boolean(options.tenantAiPage));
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
    { path: AUTOMATION_PAGE_PATH, label: "自动化" }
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
  const entries = state.sessionVerified && state.user && cores.data
    ? coreNavigationEntries(options.pages ?? new Map(), cores.data, locale) : [];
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
  return <>{RouterBridge && <RouterBridge />}<WorkNavigationTracker /><Outlet /></>;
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
  useEffect(() => {
    if (state.sessionVerified && state.tenant && state.user) previousOwner.current = { tenantId: state.tenant.tenantId, subjectId: state.user.id };
  }, [state]);
  if (!state.ready) return <LoadingState />;
  if (state.verificationError) return <><QueryState loading={false} error={state.verificationError} onRetry={session.bootstrap}>{null}</QueryState>
    <Button onClick={() => { void session.signOut().catch(() => undefined); }}>{en ? "Return to sign in" : "返回登录"}</Button></>;
  if (!state.sessionVerified || !state.user) return <Navigate to="/login" replace state={{
    returnTo: location.pathname + location.search + location.hash, returnEpoch: session.currentSessionEpoch(), returnOwner: previousOwner.current,
  }} />;
  if (state.user.mustChangePassword) return <PasswordChangeGate onChange={session.changePassword} />;
  const hasBusinessMenu = Boolean(cores.data && coreNavigationEntries(pages ?? new Map(), cores.data, locale).length);
  return <AgentCapabilityDirectoryProvider key={session.currentSessionEpoch()} enabled={Boolean(options.agentPage || options.agentWorkspace)}
    preview={Boolean(options.agentDemo && options.agentCapabilitySource === "preview")} presets={options.agentCapabilities} pages={pages ?? new Map()}>
    <Shell brandName={brandName} brand={brand} pages={pages} onSignOut={async () => {
    try { await session.signOut(); } finally { navigate("/login", { replace: true, state: null }); }
  }}
    coreWorkspaces={coreWorkspaces}
    agentAvailable={Boolean(options.agentPage || options.agentWorkspace)}
    workbenchIntegrated={Boolean(options.agentWorkspace && !options.agentPage)}
    agentDemo={options.agentDemo}
    agentTaskSources={options.agentTaskSources}
    getCoreContainer={options.getCoreContainer}
    publicSections={applicationPublicSections(options, state.user, !state.user.isSaasAdmin && !hasBusinessMenu)}>
    <WorkspaceRouteReady><Outlet key={session.currentSessionEpoch()} /></WorkspaceRouteReady>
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
  const taskList = !agentPage && (view === "tasks" || view === "attention" || view === "recent");
  const capabilityId = taskList ? undefined : search.get("capability") ?? undefined;
  const conversationId = taskList ? undefined : search.get("conversation") ?? undefined;
  const demo = agentDemo && search.get("demo") === "multimodal" ? "multimodal" : undefined;
  if (!agentPage && !demo) {
    const availability = directory.availability(capabilityId?.split(":", 1)[0]);
    const hasTaskEntry = visibleAgentTaskSources(agentTaskSources ?? [], pages ?? new Map(), cores.canAccess, '*', cores.canReadPage).length > 0;
    const capability = capabilityId && directory.data.find(item => agentCapabilityKey(item) === capabilityId && directory.isCurrent(item));
    const missingSelection = capabilityId && !capability
      || conversationId && (!agentWorkspaceChat || !capability || !capability.configuration || !capability.conversationScene);
    const noTaskEntry = taskList && !hasTaskEntry && (!agentTaskSources?.length || !cores.isPending && !cores.error);
    const noCapabilityEntry = !taskList && !directory.data.length && (view === "new" || !hasTaskEntry);
    if (missingSelection || noTaskEntry || noCapabilityEntry) {
      const message = noTaskEntry ? agentTaskSources?.length
        ? (en ? "No task source is available to this account" : "当前账号没有可用的 Agent 任务来源")
        : (en ? "Agent task history is not connected" : "尚未接通 Agent 任务记录")
        : availability.state === "denied" ? (en ? "Work capability access was denied" : "当前账号无权读取工作能力")
        : availability.state === "unavailable" ? (en ? "The work capability directory is unavailable" : "工作能力目录尚未接通")
        : missingSelection ? (en ? "The requested Agent entry is unavailable" : "此 Agent 入口当前不可用")
        : (en ? "No work capability is available to this account" : "当前账号没有可用的工作能力");
      const failed = !noTaskEntry && availability.state === "failed";
      return <><PageHeading brandName={brandName} title={en ? "Agent workspace" : "Agent 工作台"} />
        <QueryState loading={!noTaskEntry && availability.state === "loading"}
          error={failed ? availability.error : undefined} onRetry={failed ? directory.refetch : undefined}>
          <Alert type="info" title={message} />
        </QueryState>
        {hasTaskEntry && <Button onClick={() => navigate("/agent?view=tasks")}>{en ? "View my tasks" : "查看我的任务"}</Button>}
        {business}
      </>;
    }
  }
  return <Page view={view === "new" || view === "tasks" || view === "attention" || view === "recent" ? view : "home"} conversationId={conversationId}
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
    onSettings={() => navigate(tenantAiPage ? TENANT_AI_SETTINGS_PATH : "/agent")} />;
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
  async function signIn(work: () => Promise<PlatformLoginResponse>) {
    if (loginLocation.current !== location.key || pending.current) throw new DOMException("登录入口已变化或正在登录", "AbortError");
    // Check the intent before the original login advances the session epoch.
    const intent = readLoginReturnIntent(location.state, session.currentSessionEpoch());
    const attempt: LoginAttempt = { locationKey: location.key, intent };
    pending.current = attempt;
    setSigningInAt(location.key);
    try {
      const receipt = await work();
      if (pending.current !== attempt || !ownsReceipt(receipt)) throw new DOMException("登录结果已失效", "AbortError");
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
      exchange: (signal, code) => signIn(() => federation.exchange(signal, code)),
      recover: (input, signal) => signIn(() => federation.recover(input, signal)),
    } };
    return <FederationLogin session={loginSession} brandName={brandName} tenantCode={tenantCode} onSignedIn={completeSignIn} />;
  }
  const federationApi = createExternalIntegrationsApi(session.runtime.request);
  const currentReturn = () => loginReturnPath(readLoginReturnIntent(location.state, session.currentSessionEpoch()), state.tenant?.tenantId, state.user?.id);
  return state.sessionVerified && sameTenant && signingInAt !== location.key && pending.current?.locationKey !== location.key
    ? <Navigate to={currentReturn()} replace />
    : <AdminLoginPage {...loginDisplay} key={tenantCode} brandName={brandName} tenantCode={tenantCode}
      socialLogin={federation ? { discover: federationApi.discoverSocialLogin,
        start: async (code, providerId, signal) => {
          const result = await federationApi.startSocialLogin(code, providerId, signal);
          if (!signal.aborted) continueFederation(result);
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
  const { brandName, pages, initialPage, agentInitialPage, agentPage, agentWorkspace, agentWorkspaceChat, agentTaskSources,
    onboardingPage, platformAiPage, saasPages } = usePlatformApplication();
  const location = useLocation();
  const cores = useCoreSession(), { locale } = useLocale(), en = locale === "en-US";
  const { user, tenant } = useAdminSession();
  if (user?.isSaasAdmin) {
    const target = publicAdminNavigation(user, false, Boolean(platformAiPage), saasPages).flatMap(section => section.routes)[0];
    if (target) return <Navigate to={target.path} replace />;
  }
  const needsOnboarding = location.state?.needsTenantOnboarding === true;
  const checkingCores = tenant && cores.isPending && cores.fetchStatus !== "paused";
  const needsCoreDirectory = needsOnboarding || user?.isSaasAdmin;
  if (checkingCores || needsCoreDirectory && (cores.isPending || cores.error))
    return <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>{null}</QueryState>;
  const available = cores.data && cores.isCurrent() ? coreNavigationEntries(pages ?? new Map(), cores.data, locale) : [];
  const start = needsOnboarding ? onboardingPage ?? initialPage : initialPage;
  const preferred = start && available.find(page => page.key === corePageKey(start.coreId, start.pageId));
  const fallback = preferred?.path ?? (needsOnboarding ? available[0]?.path : undefined) ?? "/work";
  const agentTarget = agentInitialPage && pages?.get(corePageKey(agentInitialPage.coreId, agentInitialPage.pageId));
  if (!needsOnboarding && !user?.isSaasAdmin) {
    if (agentTarget && !agentTarget.path.includes(":") && cores.canAccess(agentTarget.coreId, agentTarget.definition.permissions))
      return <Navigate to={agentTarget.path} replace />;
    // The optional public work center retains its own original permission and runtime checks.
    if (agentPage && canManagePublicResource(user, "tenant", AI_PUBLIC_WORK_CENTER_PERMISSION)) return <Navigate to="/agent" replace />;
    if (tenant && user && agentWorkspace && !agentPage && (agentWorkspaceChat || agentTaskSources?.length))
      return <SharedAgentLanding fallback={fallback} />;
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
  const waitingForDirectory = Boolean(agentWorkspaceChat && directory.availability().state === "loading");
  const sources = currentMember() && !hasConversationEntry()
    ? visibleAgentTaskSources(agentTaskSources ?? [], pages ?? new Map(), cores.canAccess, '*', cores.canReadPage) : [];
  const entries = sources.map(source => {
    const containerKey = JSON.stringify(getCoreContainer?.(source.coreId, source.pageId));
    const core = cores.data?.cores.find(entry => entry.core.id === source.coreId);
    const key = ["agent-home-task-read", epoch, tenantId, subjectId, source.coreId, source.id, containerKey, JSON.stringify(core)];
    const current = () => currentMember() && canReadAgentTaskSource(source, pages ?? new Map(), cores.canAccess, cores.canReadPage)
      && containerKey === JSON.stringify(getCoreContainer?.(source.coreId, source.pageId));
    return { source, key, current };
  });
  const history = useQueries({ queries: entries.map(({ source, key, current }) => ({
    queryKey: key, retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchInterval: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const canRead = () => !active.aborted && current();
      if (!canRead() || !subjectId) return false;
      // The source reauthorizes the original history scope. Core business
      // readiness and the capability directory do not authorize this read.
      const request = { initiatorId: subjectId, limit: 1 };
      const result = await source.list(request, active, canRead);
      return canRead() && isAiTaskMetadataPage(result, request);
    },
  })) });
  const hasHistoryEntry = () => entries.some(({ key, current }) => {
    const result = client.getQueryState<boolean>(key);
    return result?.status === "success" && result.data === true && current();
  });
  // A slow creation directory cannot hold an independently authorized history
  // entry. Either successful reader can establish the default landing.
  const waiting = !hasConversationEntry() && !hasHistoryEntry()
    && (waitingForDirectory || history.some(query => query.isPending && query.fetchStatus !== "paused"));
  useEffect(() => {
    if (!waiting && currentMember()) navigate(hasConversationEntry() || hasHistoryEntry() ? "/agent" : fallback, { replace: true });
  });
  return waiting ? <><LoadingState /><Button onClick={() => {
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

export function createPlatformAdminApplication(options: ApplicationOptions) {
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
    ...(PlatformAiPage ? [{ path: "/platform/ai", element: <SaasPage permission="system:ai-provider:view"><PlatformAiPage /></SaasPage> }] : []),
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

  function PlatformAdminApplication() {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const pathname = useSyncExternalStore(router.subscribe, () => router.state.location.pathname);
  const publicLogin = pathname === "/login" || pathname.startsWith("/login/") || pathname === COMMERCE_ONBOARDING_PATH || isTenantLoginAliasPath(pathname);
  useEffect(() => { void session.bootstrap(); }, []);
  const identity = JSON.stringify([state.tenant?.tenantId, state.user?.id, state.user?.permissions, state.user?.dataScope,
    state.user?.locationScope, state.user?.organizationId, session.currentSessionEpoch(), state.sessionVerified]);
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  return <AdminUiProvider queryClient={session.queryClient} scope={{ identity, currentIdentity: () => currentIdentity.current }}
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
    if (!options.agentPage || !state.sessionVerified || !state.user || state.user.isSaasAdmin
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
export type { AgentCapabilityPreset } from "./features/workbench/agent-capabilities";
export type { PlatformAgentTaskSource } from './features/workbench/agent-task-sources';
export { agentCapabilityKey, agentCapabilityPath } from './features/workbench/agent-capabilities';
export { AgentWorkspaceContentPortal, AgentWorkspaceNavigationPortal, useAgentWorkspaceControls } from './features/workbench/AgentResultWorkspace';
