/** 显式双 Core 后台共用 Rental 原会话、经营空间与公共外壳；Core 页面仍按当前目录授权。 */
import "@rental-os/platform-admin/styles";
import { StrictMode, useLayoutEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { MotionGlobalConfig } from "motion/react";
import { registerCoreAdminPages, type CoreRegisteredPage } from "@rental-os/core-contracts";
import { createPlatformAdminApplication, type PlatformAdminApplicationOptions } from "@rental-os/platform-admin/application";
import { useCoreSession, type CoreRouteComponent } from "@rental-os/platform-admin/core";
import { useLocale } from "@rental-os/platform-admin/locale";
import { ADMIN_BRAND_NAME, AdminBrandMark } from "@rental-os/platform-admin/shell";
import { applyMotionPreference, isMotionReduced } from "@rental-os/platform-admin/motion";
import { CollaborationPage } from "@rental-os/platform-admin/collaboration";
import { AutomationPage } from "@rental-os/platform-admin/automation";
import { FederationSettingsPage, FederationLoginPage, EnterpriseAccountPage } from "@rental-os/platform-admin/external-integrations";
import { createCrmAdmin, createCrmWorkSources } from "@rental-os/crm-core/admin";
import { createRentalAdminContribution, createRentalBrowserAdminHost, createRentalNavigation,
  createRentalNavigationPresentation, createRentalShell, rentalPublicManagement,
  rentalPublicPageContent, createRentalWorkSources } from "@rental-os/rental-core/admin";
import { createRentalBrowserAdminSession } from "@rental-os/rental-core/admin/browser";
import { createRentalBrowserNotifications } from "@rental-os/rental-core/admin/browser-notifications";
import { createRentalOrderApi } from "@rental-os/rental-core/admin/orders";
import { rentalAdminMessages } from "@rental-os/rental-core/admin/messages";
import { rentalCorePageIcon } from "@rental-os/rental-core/admin/browser-page-icons";
import { createRentalAgentPresets, createRentalAssistantAdminContribution } from "@rental-os/rental-core/admin/assistant-pages";
import { createRentalAssistant } from '@rental-os/rental-core/admin/assistant';
import { createRentalAssistantNavigation } from '@rental-os/rental-core/admin/assistant-navigation';
import crm, { rental, multimodal } from "virtual:crm-core-manifest";

if (!rental) throw new Error("双 Core 后台缺少已核定的 Rental 清单");
const sessionOptions = { baseURL: import.meta.env.VITE_API_BASE_URL ?? "/api",
  federation: import.meta.env.MODE === "monorepo" || import.meta.env.VITE_FEDERATION_ENABLED === "true",
  loginDevelopment: import.meta.env.VITE_SHOW_ACCOUNT_SHORTCUTS === undefined
    ? import.meta.env.DEV : import.meta.env.VITE_SHOW_ACCOUNT_SHORTCUTS === "true" };
type HotRuntime = { factory: typeof createRentalBrowserAdminSession; options: string;
  session: ReturnType<typeof createRentalBrowserAdminSession>; root?: ReturnType<typeof createRoot>;
  app: ReturnType<typeof createPlatformAdminApplication> };
const previous = import.meta.hot?.data.runtime as HotRuntime | undefined;
const optionsKey = JSON.stringify([sessionOptions, rental.entries.openapi]);
const reuseSession = previous?.factory === createRentalBrowserAdminSession && previous.options === optionsKey;
if (previous && !reuseSession) previous.session.dispose();
const session = reuseSession ? previous.session : createRentalBrowserAdminSession(sessionOptions);
if (!reuseSession && rental.entries.openapi === "dist/http-openapi-portable.json") {
  session.http.interceptors.request.use(config => {
    if (config.url?.startsWith("/rental/v1/")) config.url = "/cores/rental/v1/" + config.url.slice("/rental/v1/".length);
    return config;
  });
}
const pages = new Map<string, CoreRegisteredPage<CoreRouteComponent>>();
const notifications = createRentalBrowserNotifications({ session,
  resolveHref: (item, auth) => navigation.resolveNoticeHref(item, auth),
  hasPageAccess: (pageId, auth) => navigation.canAccessPage(pageId, auth),
  soundScopeKey: auth => JSON.stringify([auth.tenant?.tenantId, auth.user?.id]) });
const host = createRentalBrowserAdminHost({ session, categoryGovernancePreviewEnabled: false,
  loginDefaults: { title: "一个工作台，管理日常业务。", description: "租赁与客户管理，共用账号和工作空间。",
    highlights: [], footerText: ADMIN_BRAND_NAME } });
const assistant = createRentalAssistant({ session, useNavigation: createRentalAssistantNavigation(pages, session) });
const assistantPages = rental.entries.ai ? createRentalAssistantAdminContribution(rental.version, { assistant }).pages : [];
const registered = registerCoreAdminPages([
  { manifest: rental, contribution: createRentalAdminContribution(rental.version, host.contexts, [notifications.page, ...assistantPages]) },
  { manifest: crm, contribution: createCrmAdmin() },
  ...(multimodal ? [multimodal] : []),
]);
if (!registered.ok) {
  session.dispose();
  throw new Error(registered.issues.map(issue => `${issue.field} ${issue.message}`).join("\n"));
}
for (const [key, page] of registered.pages) pages.set(key, page);
const navigation = createRentalNavigation(pages, session);
const profileApi = createRentalOrderApi(session.request);
function useNavigationPresentation() {
  const auth = session.useAuthStore(), cores = useCoreSession();
  const profile = useQuery({ queryKey: ["rental-core", "profile"],
    queryFn: ({ signal }) => profileApi.profile({ signal }),
    enabled: Boolean(auth.sessionVerified && auth.user && !auth.user.isSaasAdmin && auth.currentWorkspaceId
      && cores.canAccess("rental", []) && (auth.hasPermission("rental-os:order:view")
        || auth.hasPermission("rental-core:catalog:view") || auth.hasPermission("rental-core:asset:view"))) });
  return useMemo(() => createRentalNavigationPresentation(pages, profile.data?.terminology), [profile.data?.terminology]);
}
const Shell = createRentalShell({ session, notifications, resolveHref: navigation.resolveNoticeHref,
  hasPageAccess: navigation.canAccessPage, workspaceHref: navigation.resolvePageHref("/workbench") });
function useCoreWorkspaces(): ReturnType<NonNullable<PlatformAdminApplicationOptions["useCoreWorkspaces"]>> {
  const auth = session.useAuthStore(), cores = useCoreSession(), { locale } = useLocale();
  const location = useLocation(), navigate = useNavigate(), locationKey = useRef(location.key), mounted = useRef(true);
  locationKey.current = location.key;
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  if (!auth.sessionVerified || auth.user?.isSaasAdmin || !cores.canAccess("rental", [])) return {};
  return { rental: {
    label: locale === "en-US" ? "Operating workspace" : "经营空间",
    value: auth.currentWorkspaceId ?? "",
    options: auth.workspaces.map(entry => ({ id: entry.id, name: entry.name })),
    onChange: async (id: string) => {
      if (!mounted.current || locationKey.current !== location.key || !cores.canAccess("rental", []))
        throw new DOMException("经营空间选择页面已变化", "AbortError");
      await session.useAuthStore.getState().switchWorkspace(id);
      const current = session.useAuthStore.getState();
      if (!mounted.current || locationKey.current !== location.key || !current.sessionVerified
        || current.user?.id !== auth.user?.id || current.tenant?.tenantId !== auth.tenant?.tenantId) return;
      // Provider 可随空间重建；导航有效性由其外层的同一 Router 持有。
      const href = navigation.resolvePageHref("/workbench");
      if (href) navigate(href, { replace: true });
    },
  } };
}
previous?.app?.dispose();
const App = createPlatformAdminApplication({ brandName: ADMIN_BRAND_NAME, brand: <AdminBrandMark />, session, pages,
  agentWorkspace: true,
  agentWorkspaceChat: assistant.AgentWorkbenchChat,
  agentTaskSources: rental.entries.ai ? assistant.agentTaskSources : [],
  agentCapabilities: createRentalAgentPresets(),
  agentCapabilitySource: import.meta.env.DEV && !rental.entries.ai ? "preview" : "configured",
  agentDemo: import.meta.env.DEV,
  workSources: [...createRentalWorkSources(), ...createCrmWorkSources()],
  ...(sessionOptions.federation ? { federationSettingsPage: FederationSettingsPage, federationLoginPage: FederationLoginPage,
    enterpriseAccountPage: EnterpriseAccountPage } : {}),
  coreRouteAliases: navigation.aliases, getCoreContainer: navigation.getCoreContainer,
  getCorePageIcon: rentalCorePageIcon, useNavigationPresentation, useCoreWorkspaces, Shell,
  loginDisplay: session.loginDisplay, management: rentalPublicManagement, publicPageContent: rentalPublicPageContent,
  messages: rentalAdminMessages, automationPage: AutomationPage, collaborationPage: CollaborationPage });
applyMotionPreference();
MotionGlobalConfig.skipAnimations = isMotionReduced();
const root = document.getElementById("root");
if (!root) throw new Error("双 Core 后台缺少应用挂载节点");
// 页面工厂的更新可传到宿主入口；保留唯一会话和 React root，避免重复 root 与并发刷新。
const reactRoot = previous?.root ?? createRoot(root);
reactRoot.render(<StrictMode><host.Provider><App /></host.Provider></StrictMode>);
if (import.meta.hot) {
  import.meta.hot.data.runtime = { factory: createRentalBrowserAdminSession, options: optionsKey, session, root: reactRoot, app: App } satisfies HotRuntime;
  import.meta.hot.accept();
  import.meta.hot.prune(() => { reactRoot.unmount(); App.dispose(); session.dispose(); });
}
