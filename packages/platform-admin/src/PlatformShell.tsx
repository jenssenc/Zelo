/** 公共后台外壳组合。业务路由、菜单和面包屑来自同一受控注册表，当前使用权来自服务端目录。 */
import { Breadcrumb } from "antd";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { matchRoutes, useLocation, useNavigate } from "react-router-dom";
import { coreBreadcrumbEntries, coreNavigationEntries, type CoreRegisteredPage } from "@rental-os/core-contracts";
import { BusinessShell } from "./components/BusinessShell";
import { NativeNavigation, type ShellNavigationSection } from "./components/animate-sidebar/NativeNavigation";
import { NativeAccountMenuView } from "./components/animate-sidebar/NativeAccountMenuView";
import { NativeContextSwitcher, type ShellContextGroup } from "./components/animate-sidebar/NativeContextSwitcher";
import { WorkspaceBreadcrumbCurrent } from "./components/workspace/WorkspaceHeader";
import { WorkspacePanel, WorkspacePanelToggle } from "./components/workspace/WorkspacePanel";
import { Empty } from "./components/ui/Empty";
import { Button, Tabs, useFeedback } from "./components/ui";
import { RightOutlined } from "./components/ui/icons";
import { HeaderNotifications, type ShellNotifications } from "./features/notifications/HeaderNotifications";
import { RestProvider } from "./features/rest/RestProvider";
import { RestEntry } from "./features/rest/RestEntry";
import { useAdminRuntime, useAdminSession } from "./runtime";
import { useCoreSession } from "./core/useCoreSession";
import type { CoreRouteComponent } from "./core/CoreRoutes";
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

const shellMessages = {
  "功能导航": "Navigation", "业务 Core": "Business Core", "平台管理面": "Platform administration", "管理后台": "Admin console",
  "面包屑": "Breadcrumb", "收起面板": "Collapse panel", "展开面板": "Expand panel",
  "当前没有可用的业务工作区": "No business workspace is currently available",
  "Agent工作台": "Agent", "管理控制台": "Admin", "工作模式": "Workspace mode",
  "公共管理": "Shared administration", "跨 Core 协作": "Cross-Core collaboration",
  "整个企业": "Tenant-wide", "切换空间失败": "Workspace switch failed"
};

const noMessages: ShellNotifications = { available: false, messages: [], loading: false, error: false, refresh: () => undefined, update: () => undefined };
const noPages: ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>> = new Map();

/** 可信宿主接回原 Agent/Copilot 呈现；插槽不改变菜单、路由或接口的授权集合。 */
export type PlatformShellLayout = Pick<ComponentProps<typeof BusinessShell>,
  "navigation" | "sidebarExtra" | "headerContext" | "headerClassName" | "headerPanelControl" | "contentClassName" | "wrapContent">;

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
  /** 只有实际装配公共工作中心的宿主才展示双模式；普通底座走明确的安装说明。 */
  agentAvailable?: boolean;
  /** 受控宿主仅调整已获权菜单的呈现与排序，业务访问仍由原路由/API核验。 */
  mapNavigation?: (sections: ShellNavigationSection[]) => ShellNavigationSection[];
}

export function PlatformShell(props: PlatformShellProps) {
  const session = useAdminSession(), runtime = useAdminRuntime();
  const identity = JSON.stringify([session.tenant?.tenantId, session.user?.id, runtime.currentSessionEpoch()]);
  return <RestProvider key={identity} browserSession={Boolean(session.user && session.tenant && !session.user.isSaasAdmin)} verified={session.sessionVerified}>
    <ShellContents {...props} identity={identity} />
  </RestProvider>;
}

function ShellContents({ children, brandName, brand, publicSections, pages = noPages, onSignOut,
  notifications = noMessages, notificationDetails, panel, contextSwitcher, coreWorkspaces, mapNavigation, layout, identity, agentAvailable }: PlatformShellProps & { identity: string }) {
  const { t: translate, locale } = useLocale(), session = useAdminSession(), cores = useCoreSession();
  const runtime = useAdminRuntime(), { toast } = useFeedback();
  const t = (value: string) => locale === "en-US" ? shellMessages[value as keyof typeof shellMessages] ?? translate(value) : value;
  const location = useLocation(), navigate = useNavigate();
  const agent = agentAvailable && !session.user?.isSaasAdmin && location.pathname === "/agent";
  const lastAdmin = useRef("/"), lastAgent = useRef("/agent");
  if (agent) lastAgent.current = location.pathname + location.search;
  else if (location.pathname !== "/agent") lastAdmin.current = location.pathname + location.search + location.hash;
  const brandIcon = useAdminBrandIcon();
  const [panelOpen, setPanelOpen] = useState(false);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  // 收展属于公共外壳；缺业务插槽只显示空态，不因此开放 Agent 或业务操作。
  const workspacePanel = panel ?? <Empty description={t("当前没有可用的业务工作区")} />;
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
  const publicPathname = publicAdminMenuPath(location.pathname);
  const publicRoute = publicSections.flatMap(section => section.routes)
    .filter(route => route.path === publicPathname || publicPathname.startsWith(`${route.path}/`))
    .sort((left, right) => right.path.length - left.path.length)[0];
  const breadcrumbs = registered && cores.data ? coreBreadcrumbEntries(pages, registered,
    Object.fromEntries(Object.entries(matched?.params ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string")), cores.data, locale) : [];
  // 菜单沿 Router 已匹配的路径定位，编码后的 Core 和静态页片段也对应同一登记项。
  const currentPathname = matched?.pathname ?? publicPathname;
  const menuRoutes = sections.flatMap(section => section.routes);
  // Core details often have a shared URL prefix; use their registered parent to select the business menu.
  const ancestor = breadcrumbs.slice().reverse().find(crumb => entries.some(entry => entry.key === crumb.key));
  const ancestorPath = ancestor && entries.find(entry => entry.key === ancestor.key)?.path;
  const current = (ancestorPath ? menuRoutes.find(route => route.path === ancestorPath) : undefined)
    ?? menuRoutes.filter(route => currentPathname === route.path || currentPathname.startsWith(`${route.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0];
  const currentSection = sections.find(section => section.routes.some(route => route.path === current?.path));
  const sectionCrumb = currentSection?.label ? [{ key: "section", title: <span className="breadcrumb-section">{t(currentSection.label)}</span> }] : [];
  const items = breadcrumbs.length ? [...sectionCrumb, ...breadcrumbs.map((crumb, index) => ({ key: crumb.key, title: crumb.path
    ? <button type="button" className="breadcrumb-link" onClick={() => navigate(crumb.path!)}>{crumb.label}</button>
    : index === breadcrumbs.length - 1 ? <WorkspaceBreadcrumbCurrent>{crumb.label}</WorkspaceBreadcrumbCurrent> : crumb.label }))]
    : [...(agent ? [] : sectionCrumb), { key: "current", title: <WorkspaceBreadcrumbCurrent>{t(agent ? "Agent工作台" : publicRoute?.label ?? "工作台")}</WorkspaceBreadcrumbCurrent> }];
  const saas = session.user?.isSaasAdmin === true;
  const canPlatformSettings = canManagePublicResource(session.user, "saas", "system:params:manage");
  const billingPermission = saas ? "system:tenant:subscription:manage" : "rental-os:subscription:view";
  const returnToAdmin = () => {
    const path = lastAdmin.current.split(/[?#]/u)[0];
    // 只回到当前仍有菜单准入的原页面；已撤权的页面不从旧定位恢复。
    return path === "/" || sections.some(section => section.routes.some(route => path === route.path || path.startsWith(route.path + "/")))
      ? lastAdmin.current : sections[0]?.routes[0]?.path ?? "/";
  };
  const coreSwitch = (coreId: string) => {
    const available = entries.filter(entry => entry.coreId === coreId &&
      cores.canAccess(coreId, pages.get(entry.key)?.definition.permissions ?? []));
    const target = available.find(entry => entry.path === preference.paths[coreId]) ?? available[0];
    if (target) navigate(target.path);
  };
  const workspaceSwitch = selectedWorkspace && selectedCoreId ? { ...selectedWorkspace, onChange: async (id: string) => {
    const before = runtime.getSession();
    if (!before.sessionVerified || !cores.canAccess(selectedCoreId, [])
      || !selectedWorkspace.options.some(option => option.id === id)) throw new Error("空间选择已失效");
    // 原空间命令负责会话与页面寿命。它可能重建整个 Shell，公共壳不在成功后补旧导航。
    await selectedWorkspace.onChange(id);
  } } : undefined;
  return <BusinessShell fullWidth={!saas} referenceSidebar identity={identity} selectedKey={current?.path ?? location.pathname}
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
        { label: t("外观与音效"), icon: <HugeiconsIcon icon={Settings01Icon} strokeWidth={2} />,
          onSelect: () => navigate("/settings/appearance") },
        ...(canPlatformSettings ? [{ label: t("平台参数"), icon: <HugeiconsIcon icon={Settings01Icon} strokeWidth={2} />,
          onSelect: () => navigate("/platform/system") }] : []),
      ]}
      onSignOut={onSignOut} /></>}
    navigation={layout?.navigation ?? (({ query, onNavigate }) => <>
      <NativeNavigation sections={navigation.business} groupLabel={selectedCore?.name ?? t("业务 Core")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
      <NativeNavigation sections={navigation.collaboration} groupLabel={t("跨 Core 协作")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
      <NativeNavigation sections={navigation.public} groupLabel={t("公共管理")}
        selectedKey={current?.path ?? location.pathname} query={query} onNavigate={onNavigate} />
    </>)}
    sidebarExtra={slots => <>{agentAvailable && !saas && <div className="operator-mode-switch" style={{ padding: "var(--space-2)" }}>
      <Tabs aria-label={t("工作模式")} className="group-data-[collapsible=icon]:hidden" activeKey={agent ? "agent" : "admin"}
        items={[{ key: "agent", label: t("Agent工作台") }, { key: "admin", label: t("管理控制台") }]}
        onChange={key => slots.onNavigate(key === "agent" ? lastAgent.current : returnToAdmin())} />
      <Button className="hidden group-data-[collapsible=icon]:inline-flex" type="text" size="small"
        aria-label={t(agent ? "管理控制台" : "Agent工作台")} title={t(agent ? "管理控制台" : "Agent工作台")}
        onClick={() => slots.onNavigate(agent ? returnToAdmin() : lastAgent.current)}>{agent ? "A" : "AI"}</Button>
    </div>}{layout?.sidebarExtra?.(slots)}</>}
    headerClassName={layout?.headerClassName}
    contentClassName={layout?.contentClassName}
    headerTitleTarget={false} headerContext={layout?.headerContext ?? <Breadcrumb aria-label={t("面包屑")}
      separator={<RightOutlined size={13} className="workspace-breadcrumb-separator" />} items={items} />}
    headerUtilities={<><RestEntry /><HeaderNotifications inbox={notifications} renderDetails={notificationDetails} /></>}
    headerTime={<WorkspaceClock />}
    headerPanelControl={layout?.headerPanelControl ?? <WorkspacePanelToggle open={panelOpen} onChange={setPanelOpen} controls="platform-workspace-panel"
      label={t(panelOpen ? "收起面板" : "展开面板")} />}
    wrapContent={layout?.wrapContent ?? (column => <WorkspacePanel id="platform-workspace-panel" label={t("业务 Core")} open={panelOpen}
      onClose={closePanel} panel={workspacePanel}><div className="workspace-main-panel">{column}</div></WorkspacePanel>)}
    overlay={<SubscriptionExpiryFloatingCard />}>
    {children}
  </BusinessShell>;
}
