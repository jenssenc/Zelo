/** 公共 Web 组合工厂，默认空Core。宿主注入登记页面，身份/权限来自原API。 */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import type { AuthUser } from "@rental-os/platform-contracts";
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, RouterProvider, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { coreNavigationEntries, corePageKey } from "@rental-os/core-contracts";
import { AdminRuntimeProvider } from "./runtime";
import { isTenantLoginAliasPath, resolveLoginTenantCode } from "./features/auth/login-entry";
import { BrandIconProvider } from "./app/BrandIconProvider";
import { AdminUiProvider } from "./AdminUiProvider";
import { PlatformShell, type PlatformShellProps } from "./PlatformShell";
import { coreNavigationMessage } from "./coreNavigationMessage";
import { WorkbenchPage, WorkNavigationTracker } from "./features/workbench/WorkbenchPage";
import { validateCoreWorkSources } from "./core/work-sources";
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
import { CorePackagesPage } from "./features/core-packages";
import { canManagePublicResource } from "./application-access";
import { useAdminSession } from "./runtime";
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
import { EXTERNAL_CUSTOMERS_PATH, canManageExternalCustomers } from "./features/external-customers/client";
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
  if (options.externalCustomersPage && canManageExternalCustomers(user)) {
    let group = sections.find(section => section.key === "account-access");
    if (!group) { group = { key: "account-access", label: "账号与权限", displayLabel: "账号权限", icon: <AnimatedIcon name="access" />, routes: [] }; sections.push(group); }
    group.routes.push({ path: EXTERNAL_CUSTOMERS_PATH, label: "外部客户", icon: <AnimatedIcon name="users" /> });
  }
  if (options.automationPage && canManageAutomation(user)) sections.push({ key: "automation", label: "自动化", routes: [
    { path: AUTOMATION_PAGE_PATH, label: "自动化" }
  ] });
  const external = [];
  if (options.externalIntegrationsPage && canManageExternalIntegrations(user)) external.push({ path: EXTERNAL_INTEGRATIONS_PATH, label: "外部系统接入" });
  if (options.federationSettingsPage && canManageExternalIntegrations(user)) external.push({ path: "/settings/social-login", label: "第三方与企业登录" });
  if (options.enterpriseAccountPage && !user.isSaasAdmin) external.push({ path: "/settings/enterprise-login", label: "登录账号绑定" });
  if (external.length) sections.push({ key: "external-integrations", label: "外部接入", routes: external });
  if (options.collaborationPage && canManageCollaboration(user)) sections.push({ key: "collaboration", label: "跨Core协作", routes: [
    { path: COLLABORATION_PAGE_PATH, label: "跨Core协作" }
  ] });
  if (options.commerce && canReadCommerce(user, !!user.isSaasAdmin)) sections.push({ key: "commerce", label: user.isSaasAdmin ? "商业运营" : "套餐与账单", routes: [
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
function ExternalCustomers() {
  const { externalCustomersPage: Page } = usePlatformApplication();
  const { user, sessionVerified } = useAdminSession();
  return Page && sessionVerified && canManageExternalCustomers(user) ? <Page /> : <Result status="403" title="403" />;
}

function ProtectedLayout() {
  const options = usePlatformApplication();
  const coreWorkspaces = options.useCoreWorkspaces?.();
  const { session, brandName, brand, pages, Shell = PlatformShell } = options;
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { locale } = useLocale(), en = locale === "en-US";
  const cores = useCoreSession();
  if (!state.ready) return <LoadingState />;
  if (state.verificationError) return <><QueryState loading={false} error={state.verificationError} onRetry={session.bootstrap}>{null}</QueryState>
    <Button onClick={() => { void session.signOut().catch(() => undefined); }}>{en ? "Return to sign in" : "返回登录"}</Button></>;
  if (!state.sessionVerified || !state.user) return <Navigate to="/login" replace />;
  if (state.user.mustChangePassword) return <PasswordChangeGate onChange={session.changePassword} />;
  const hasBusinessMenu = Boolean(cores.data && coreNavigationEntries(pages ?? new Map(), cores.data, locale).length);
  return <Shell brandName={brandName} brand={brand} pages={pages} onSignOut={session.signOut}
    coreWorkspaces={coreWorkspaces}
    agentAvailable={Boolean(options.agentPage)}
    publicSections={applicationPublicSections(options, state.user, !state.user.isSaasAdmin && !hasBusinessMenu)}>
    <WorkspaceRouteReady><Outlet key={session.currentSessionEpoch()} /></WorkspaceRouteReady>
  </Shell>;
}

function AgentWorkspace() {
  const { agentPage: Page, tenantAiPage, brandName } = usePlatformApplication();
  const { user, sessionVerified } = useAdminSession();
  const [search, setSearch] = useSearchParams(), navigate = useNavigate();
  const { locale } = useLocale(), en = locale === "en-US";
  if (!Page) return <><PageHeading brandName={brandName} title={en ? "Enable the Agent workspace" : "启用 Agent 工作台"} />
    <Alert type="info" title={en ? "Public AI is not installed in this Web host" : "此 Web 宿主未选装公共 AI"}
      description={en ? "Choose the public AI API and Web from the same pinned source. Apply its selected data migrations explicitly before starting it. The standard admin console remains available."
        : "从同一固定源码选择公共 AI API 与 Web，并显式核对所选数据迁移后启动。普通管理后台可继续独立使用。"} />
    <Button href="https://github.com/JinPen-G/Zelo/blob/main/apps/platform-admin/README.md#选装公共-ai-管理" target="_blank" rel="noopener noreferrer">
      {en ? "Installation guide" : "查看安装说明"}</Button></>;
  if (!sessionVerified || !user || user.isSaasAdmin) return <Result status="403"
    title={en ? "Sign in with a tenant account" : "请使用租户账号进入 Agent 工作台"}
    subTitle={en ? "Platform administration does not grant a tenant identity." : "平台管理身份不自动取得租户 Agent 身份。"} />;
  return <Page conversationId={search.get("conversation") ?? undefined}
    onConversationChange={id => setSearch(id ? { conversation: id } : {})}
    onSettings={() => navigate(tenantAiPage ? TENANT_AI_SETTINGS_PATH : "/agent")} />;
}

function SignIn() {
  const { session, brandName, loginDisplay, commerce, federationLoginPage: FederationLogin } = usePlatformApplication() as ApplicationOptions;
  const location = useLocation(), query = new URLSearchParams(location.search);
  const { tenantCode: rawTenantCode } = useParams();
  const tenantCode = resolveLoginTenantCode(rawTenantCode);
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState(false);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const sameTenant = !tenantCode || state.tenant?.tenantCode === tenantCode;
  const signedIn = (result: Parameters<FederationLoginPageProps["onSignedIn"]>[0]) => navigate("/", { replace: true, state: { needsTenantOnboarding: result.needsTenantOnboarding === true } });
  const federationApi = createExternalIntegrationsApi(session.runtime.request);
  if (FederationLogin && session.federation && (query.has("federation") || query.get("method") === "enterprise"))
    return <FederationLogin session={session} brandName={brandName} tenantCode={tenantCode} onSignedIn={signedIn} />;
  return state.sessionVerified && sameTenant && !signingIn ? <Navigate to="/" replace />
    : <AdminLoginPage {...loginDisplay} key={tenantCode} brandName={brandName} tenantCode={tenantCode}
      socialLogin={session.federation ? { discover: federationApi.discoverSocialLogin,
        start: async (code, providerId, signal) => {
          const result = await federationApi.startSocialLogin(code, providerId, signal);
          if (!signal.aborted) continueFederation(result);
        } } : undefined}
      onEnterpriseLogin={FederationLogin && session.federation ? () => navigate(`${location.pathname}?method=enterprise`) : undefined}
      onOnboarding={commerce ? () => navigate(COMMERCE_ONBOARDING_PATH) : undefined} onLogin={async input => {
      setSigningIn(true);
      try { return await session.login(input); } catch (error) { setSigningIn(false); throw error; }
    }} onLoginSuccess={result => navigate("/", { replace: true, state: { needsTenantOnboarding: result.needsTenantOnboarding === true } })} />;
}

function TenantLoginAlias() {
  const { pathname } = useLocation();
  return isTenantLoginAliasPath(pathname) ? <SignIn /> : <Result status="404" title="404" />;
}

function Home() {
  const { brandName, pages, initialPage, onboardingPage, platformAiPage, saasPages } = usePlatformApplication();
  const location = useLocation();
  const navigate = useNavigate();
  const cores = useCoreSession(), { locale } = useLocale(), en = locale === "en-US";
  const { user } = useAdminSession();
  if (user?.isSaasAdmin) {
    const target = publicAdminNavigation(user, false, Boolean(platformAiPage), saasPages).flatMap(section => section.routes)[0];
    if (target) return <Navigate to={target.path} replace />;
  }
  const available = cores.data ? coreNavigationEntries(pages ?? new Map(), cores.data, locale) : [];
  if (cores.isPending || cores.error) return <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>{null}</QueryState>;
  const start = location.state?.needsTenantOnboarding ? onboardingPage ?? initialPage : initialPage;
  const preferred = start && available.find(page => page.key === corePageKey(start.coreId, start.pageId));
  const target = preferred ?? (location.state?.needsTenantOnboarding ? available[0] : undefined);
  if (target) return <Navigate to={target.path} replace />;
  if (!user?.isSaasAdmin) return <Navigate to="/work" replace />;
  return <><PageHeading title={en ? "Workbench" : "工作台"} brandName={brandName} />
    <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>
      <Alert type="info" showIcon title={en ? `Welcome to ${brandName}` : `欢迎使用 ${brandName}`}
        description={coreNavigationMessage(pages, cores, locale, Boolean(user?.isSaasAdmin))} />
    </QueryState>{!user?.isSaasAdmin && <Button onClick={() => navigate("/agent")}>{en ? "Agent workspace" : "Agent 工作台"}</Button>}</>;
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
    { path: "/agent", element: <AgentWorkspace /> }, { path: "/settings/profile", element: <SelfProfilePage /> },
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
    ...(options.externalCustomersPage ? [{ path: EXTERNAL_CUSTOMERS_PATH, element: <ExternalCustomers /> }] : []),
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
  const customersLocation = (href: string) => {
    const state = session.getSnapshot();
    return href === EXTERNAL_CUSTOMERS_PATH && options.externalCustomersPage && state.sessionVerified && canManageExternalCustomers(state.user)
      ? EXTERNAL_CUSTOMERS_PATH : null;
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
    canAccess: (route: { path: string }) => route.path === EXTERNAL_CUSTOMERS_PATH ? customersLocation(route.path) !== null
      : commerceLocation(route.path) !== null || automationLocation(route.path) !== null || agentLocation(route.path) !== null || (route.path === clientAuthorizationPath
      ? canClientAuthorization() : navigation.canAccess(route)),
    resolve: (href: string) => customersLocation(href) ?? commerceLocation(href) ?? automationLocation(href) ?? agentLocation(href) ?? (href === clientAuthorizationPath && canClientAuthorization()
      ? clientAuthorizationPath : navigation.resolve(href)),
    originalPath: (pathname: string) => customersLocation(pathname) ?? (commerceLocation(pathname) !== null ? pathname.startsWith(COMMERCE_OPERATOR_PATH) ? COMMERCE_OPERATOR_PATH : COMMERCE_TENANT_PATH
      : automationLocation(pathname) !== null ? AUTOMATION_PAGE_PATH : agentLocation(pathname) !== null ? "/agent" : pathname === clientAuthorizationPath && canClientAuthorization()
      ? clientAuthorizationPath : navigation.originalPath(pathname)),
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
export type { PlatformAdminApplicationOptions, PlatformAgentPageProps, PlatformSaasPage } from "./application-context";
