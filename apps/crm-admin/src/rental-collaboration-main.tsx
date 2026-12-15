/** 所选 Core 共用原会话、经营空间与公共外壳；未安装 Core 不加载或登记页面及工作来源。 */
import "@rental-os/platform-admin/styles";
import { StrictMode, useLayoutEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { MotionGlobalConfig } from "motion/react";
import { corePageKey, registerCoreAdminPages, type CoreRegisteredPage } from "@rental-os/core-contracts";
import { createPlatformAdminApplication, type PlatformAdminApplicationOptions, type PlatformAgentContribution } from "@rental-os/platform-admin/application";
import { createPublicPlatformModelSettingsPage } from "@rental-os/ai-native-admin/platform-model-settings/public-application";
import { createPublicTenantModelSettingsPage } from "@rental-os/ai-native-admin/tenant-model-settings/public-application";
import { useCoreSession, type CoreRouteComponent } from "@rental-os/platform-admin/core";
import { useLocale } from "@rental-os/platform-admin/locale";
import { ADMIN_BRAND_NAME, AdminBrandMark } from "@rental-os/platform-admin/shell";
import { AnimatedIcon, type AnimatedIconName } from "@rental-os/platform-admin/ui";
import { applyMotionPreference, isMotionReduced } from "@rental-os/platform-admin/motion";
import { CollaborationPage } from "@rental-os/platform-admin/collaboration";
import { AutomationPage } from "@rental-os/platform-admin/automation";
import { FederationSettingsPage, FederationLoginPage, EnterpriseAccountPage } from "@rental-os/platform-admin/external-integrations";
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
import { crm, rental, multimodal, coreOrder } from "virtual:crm-core-manifest";

if (!rental) throw new Error("组合后台缺少已核定的 Rental 清单");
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
  loginDefaults: { title: "一个工作台，管理日常业务。", description: "在已授权的业务空间处理日常工作。",
    highlights: [], footerText: ADMIN_BRAND_NAME } });
const assistant = createRentalAssistant({ session, useNavigation: createRentalAssistantNavigation(pages, session),
  ...(rental.entries.ai ? { discoverHostFeatures: true } : {}) });
const assistantPages = rental.entries.ai ? createRentalAssistantAdminContribution(rental.version, { assistant }).pages : [];
const contributions = [
  { manifest: rental, contribution: createRentalAdminContribution(rental.version, host.contexts, [notifications.page, ...assistantPages]) },
  ...(crm ? [crm] : []),
  ...(multimodal ? [multimodal] : []),
];
const registered = registerCoreAdminPages(coreOrder.map(id => {
  const selected = contributions.find(entry => entry.manifest.id === id);
  if (!selected) { session.dispose(); throw new Error(`组合后台缺少已核定的 ${id} 页面贡献`); }
  return selected;
}));
if (!registered.ok) {
  session.dispose();
  throw new Error(registered.issues.map(issue => `${issue.field} ${issue.message}`).join("\n"));
}
for (const [key, page] of registered.pages) pages.set(key, page);
// Only the ordinary development host offers goal preparation without an AI
// binding. Use the selected Core's own page permissions. No execution route.
const previewGoals = createRentalAgentPresets();
const salesPreviewId = import.meta.env.DEV && !rental.entries.ai ? crm?.manifest.id : undefined;
const customerPage = salesPreviewId && pages.get(corePageKey(salesPreviewId, "customers"));
if (salesPreviewId && customerPage) {
  for (const item of [
    { id: "customer-review", title: "回访准备", description: "梳理回访目的、待确认的问题和下一步",
      prompt: "按客户背景、最近沟通、未确认事项和下一步行动，帮我准备回访提纲。" },
    { id: "follow-up", title: "跟进计划", description: "明确跟进范围、截止时间和人工确认点",
      prompt: "为我负责的客户准备跟进计划。请先核对客户与相关业务记录的关联，缺失时列出待确认项，未经批准不创建待办。" },
    { id: "renewal-review", title: "续租跟进", description: "核对客户与到期订单的关联，准备续租建议和回访安排",
      prompt: "请整理本月即将到期的租赁客户，按负责人和到期日列出已核订单、续租建议与待确认事项。只使用明确关联的订单，创建跟进待办前先让我审阅。" },
  ]) previewGoals.push({ ...item, coreId: salesPreviewId, icon: "customers", requiredPages: ["customers"], permissions: customerPage.definition.permissions });
}
const freightPreviewId = import.meta.env.DEV && !rental.entries.ai ? multimodal?.manifest.id : undefined;
if (freightPreviewId) {
  const coreId = freightPreviewId;
  for (const goal of [
    { id: "freight-inquiry", page: "orders", title: "询价准备", description: "整理货物、起讫地、时效和报价要求",
      prompt: "帮我整理一份运输询价，列出还需要向货主确认的资料。" },
    { id: "freight-plan", page: "transport-plans", title: "运输安排", description: "梳理运输区段、交接要求和到达期限",
      prompt: "帮我梳理这次运输的分段安排、交接要求和时间限制。" },
  ]) {
    const page = pages.get(corePageKey(coreId, goal.page));
    if (page) previewGoals.push({ coreId, id: goal.id, icon: "vehicle", title: goal.title,
      description: goal.description, prompt: goal.prompt, requiredPages: [goal.page], permissions: page.definition.permissions });
  }
}
const navigation = createRentalNavigation(pages, session);
const profileApi = createRentalOrderApi(session.request);
function useNavigationPresentation() {
  const auth = session.useAuthStore(), cores = useCoreSession();
  const profile = useQuery({ queryKey: ["rental-core", "profile"],
    queryFn: ({ signal }) => profileApi.profile({ signal }), meta: { liveRefresh: false },
    enabled: Boolean(auth.sessionVerified && auth.user && !auth.user.isSaasAdmin && auth.currentWorkspaceId
      && cores.canAccess("rental", []) && (auth.hasPermission("rental-os:order:view")
        || auth.hasPermission("rental-core:catalog:view") || auth.hasPermission("rental-core:asset:view"))) });
  return useMemo(() => createRentalNavigationPresentation(pages, profile.data?.terminology), [profile.data?.terminology]);
}
const agentContributions: PlatformAgentContribution[] = [assistant.agentContribution(Boolean(rental.entries.ai))];
if (salesPreviewId) agentContributions.push({ version: 1, coreId: salesPreviewId, assistants: en => [{ id: "sales-followup", name: en ? "Sales assistant" : "销售助手", icon: "customers" as const,
      description: en ? "Prepare customer check-ins and follow-up plans." : "准备客户回访提纲，整理跟进目标和行动计划。",
      skills: ["customer-review", "follow-up", "renewal-review"].map(id => ({ coreId: salesPreviewId, id })),
      delegationExample: { coreId: salesPreviewId, skillId: "renewal-review", label: en ? "Renewal follow-up" : "到期续租跟进",
        goal: en ? "Prepare renewal suggestions and a follow-up plan. Flag missing order links and request my approval before creating a CRM task."
          : "按到期日整理续租建议和回访计划。缺少订单关联时列为待确认，创建 CRM 跟进待办前先让我审阅。",
        scope: en ? "My customers with linked rental orders ending this month" : "我负责的客户中，本月到期且已明确关联的租赁订单",
        trigger: "schedule" as const, condition: en ? "Weekdays at 9 AM" : "每个工作日上午 9 点" },
    }] });
if (freightPreviewId) agentContributions.push({ version: 1, coreId: freightPreviewId,
  references: [
    ...["orders-detail", "transport-plans-enterprise", "transport-waybill-project", "transport-project-plans", "containers-pack"]
      .map(pageId => ({ pageId, kind: "record" as const, resourceType: "transport-contract", skills: ["freight-plan"] })),
    ...["orders-detail", "orders-quote-inquiry", "orders-pool-detail"]
      .map(pageId => ({ pageId, kind: "record" as const, resourceType: "inquiry", skills: ["freight-inquiry"] })),
    ...["waybills-detail", "waybills-edit", "handovers-edit", "handovers-prepare", "containers-edit"]
      .map(pageId => ({ pageId, kind: "record" as const, resourceType: "waybill", skills: ["freight-plan"] })),
  ].filter(item => pages.has(corePageKey(freightPreviewId, item.pageId))),
  assistants: en => [{
    id: "freight-preparation", name: en ? "Transport assistant" : "运输助手", icon: "vehicle" as const,
    description: en ? "Prepare freight enquiries and transport requirements." : "整理运输询价和交接要求，准备一份清晰的工作目标。",
    skills: ["freight-inquiry", "freight-plan"].map(id => ({ coreId: freightPreviewId, id })),
    delegationExample: { coreId: freightPreviewId, skillId: "freight-plan", label: en ? "Delivery delays" : "运输延误跟进",
      goal: en ? "Check the affected legs and prepare alternatives for my review. Do not change the itinerary or contact the customer."
        : "核对受影响的运输区段，准备备选安排供我审阅。不要直接改班或联系客户。",
      scope: en ? "Active shipments I manage" : "我负责的在途运单", trigger: "event" as const,
      condition: en ? "Estimated arrival is later than the agreed delivery time" : "预计到达时间晚于约定交付时间" },
    }] });
const Shell = createRentalShell({ session, notifications, resolveHref: navigation.resolveNoticeHref,
  businessLabels: en => ({
    ...(crm && { [crm.manifest.id]: { icon: <AnimatedIcon name="chart" />,
      groupLabel: en ? "Customers & opportunities" : "客户与商机", groupIcon: <AnimatedIcon name="customers" /> } }),
    ...(multimodal && { [multimodal.manifest.id]: { icon: <AnimatedIcon name="globe" />, groupIcons: {
      "订单管理": <AnimatedIcon name="orders" />, "运输履约": <AnimatedIcon name="vehicle" />,
      "客户与物流企业": <AnimatedIcon name="customers" />, "运力资源": <AnimatedIcon name="inventory" />,
      "财务结算": <AnimatedIcon name="finance" />, "运营服务": <AnimatedIcon name="messages" />,
      "统计监管": <AnimatedIcon name="report" />, "系统设置": <AnimatedIcon name="settings" />,
    } } }),
  }),
  hasPageAccess: navigation.canAccessPage, workspaceHref: navigation.resolvePageHref("/workbench") });
const rentalCategoryIcons: Record<string, AnimatedIconName> = {
  camera: "camera", vehicle: "vehicle", camping: "camping", construction: "construction",
};
function useCoreWorkspaces(): ReturnType<NonNullable<PlatformAdminApplicationOptions["useCoreWorkspaces"]>> {
  const auth = session.useAuthStore(), cores = useCoreSession(), { locale } = useLocale();
  const location = useLocation(), navigate = useNavigate(), locationKey = useRef(location.key), mounted = useRef(true);
  locationKey.current = location.key;
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  if (!auth.sessionVerified || auth.user?.isSaasAdmin || !cores.canAccess("rental", [])) return {};
  return { rental: {
    label: locale === "en-US" ? "Operating workspace" : "经营空间",
    value: auth.currentWorkspaceId ?? "",
    options: auth.workspaces.map(entry => ({ id: entry.id, name: entry.name,
      icon: <AnimatedIcon name={rentalCategoryIcons[entry.categoryCode] ?? "inventory"} style={{ fontSize: 20 }} /> })),
    onChange: async (id: string) => {
      if (!mounted.current || locationKey.current !== location.key || !cores.canAccess("rental", []))
        throw new DOMException("经营空间选择页面已变化", "AbortError");
      await session.useAuthStore.getState().switchWorkspace(id);
      const current = session.useAuthStore.getState();
      if (!mounted.current || locationKey.current !== location.key || !current.sessionVerified
        || current.user?.id !== auth.user?.id || current.tenant?.tenantId !== auth.tenant?.tenantId) return;
      // Provider 可随空间重建；导航有效性由其外层的同一 Router 持有。
      const href = navigation.resolvePageHref("/workbench");
      if (href && location.pathname !== "/agent") navigate(href, { replace: true });
    },
  } };
}
previous?.app?.dispose();
const App = createPlatformAdminApplication({ brandName: ADMIN_BRAND_NAME, brand: <AdminBrandMark />, session, pages,
  // The selected AI host already owns /settings/ai through its guarded workspace alias.
  // The ordinary host has no configuration store. Never send a key or a read there.
  platformAiPage: createPublicPlatformModelSettingsPage(session.runtime, rental.entries.ai
    ? { finance: true } : { preparationOnly: true }),
  ...(!rental.entries.ai ? { tenantAiPage: createPublicTenantModelSettingsPage(session.runtime, { preparationOnly: true, directory: true }) } : {}),
  agentWorkspace: true,
  agentContributions,
  agentDemoChat: import.meta.env.DEV ? assistant.AgentWorkbenchChat : undefined,
  agentCapabilities: previewGoals,
  agentCapabilitySource: import.meta.env.DEV && !rental.entries.ai ? "preview" : "configured",
  agentDemo: import.meta.env.DEV,
  workSources: [...createRentalWorkSources(), ...(crm?.workSources ?? [])],
  ...(sessionOptions.federation ? { federationSettingsPage: FederationSettingsPage, federationLoginPage: FederationLoginPage,
    enterpriseAccountPage: EnterpriseAccountPage } : {}),
  coreRouteAliases: navigation.aliases, getCoreContainer: navigation.getCoreContainer,
  getCorePageIcon: rentalCorePageIcon, useNavigationPresentation, useCoreWorkspaces, Shell,
  loginDisplay: session.loginDisplay, management: rentalPublicManagement, publicPageContent: rentalPublicPageContent,
  messages: rentalAdminMessages, automationPage: AutomationPage, collaborationPage: CollaborationPage });
applyMotionPreference();
MotionGlobalConfig.skipAnimations = isMotionReduced();
const root = document.getElementById("root");
if (!root) throw new Error("组合后台缺少应用挂载节点");
// 页面工厂的更新可传到宿主入口；保留唯一会话和 React root，避免重复 root 与并发刷新。
const reactRoot = previous?.root ?? createRoot(root);
reactRoot.render(<StrictMode><host.Provider><App /></host.Provider></StrictMode>);
if (import.meta.hot) {
  import.meta.hot.data.runtime = { factory: createRentalBrowserAdminSession, options: optionsKey, session, root: reactRoot, app: App } satisfies HotRuntime;
  import.meta.hot.accept();
  import.meta.hot.prune(() => { reactRoot.unmount(); App.dispose(); session.dispose(); });
}
