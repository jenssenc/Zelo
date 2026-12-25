import { useContext } from "react";
import { WorkspaceHeaderActiveContext } from "./components/workspace/WorkspaceHeaderContext";

/** 保留的工作页只在重新激活后恢复原记录查询。 */
export function useWorkspacePageActive() {
  return useContext(WorkspaceHeaderActiveContext);
}

export { BusinessShell } from "./components/BusinessShell";
export type { BusinessShellProps, ShellNavigation } from "./components/BusinessShell";
export { NativeNavigation } from "./components/animate-sidebar/NativeNavigation";
export type { ShellNavigationSection } from "./components/animate-sidebar/NativeNavigation";
export { NativeContextSwitcher } from "./components/animate-sidebar/NativeContextSwitcher";
export { NativeAccountMenuView } from "./components/animate-sidebar/NativeAccountMenuView";
export { HeaderNotifications } from "./features/notifications/HeaderNotifications";
export type { ShellNotifications, ShellNotice } from "./features/notifications/HeaderNotifications";
export { RestProvider } from "./features/rest/RestProvider";
export { RestEntry } from "./features/rest/RestEntry";
export { PageHeading } from "./components/PageHeading";
export type { PageHeadingProps } from "./components/PageHeading";
export { usePageDocumentTitle } from "./components/workspace/WorkspaceDocumentTitle";
export { RecordFacts, type RecordFact } from "./components/RecordFacts";
export { WorkspaceRouteReady } from "./components/workspace/WorkspaceNavigation";
export { WorkspacePanel, WorkspacePanelToggle } from "./components/workspace/WorkspacePanel";
export { QueryState } from "./components/QueryState";
export { LoadingState } from "./components/LoadingState";
export { SettingsWorkspace, SettingsGroups } from "./components/settings/SettingsWorkspace";
export { WorkspacePageActions, WorkspacePageTitle, WorkspaceBreadcrumbCurrent } from "./components/workspace/WorkspaceHeader";
// 供宿主已登记的工作区与对话历史插槽复用同一侧栏和选择上下文。
export { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "./components/animate-sidebar/runtime/sidebar";
export { BusinessUiScopeProvider, useBusinessUiScope } from "./components/ui/BusinessUiScope";
export { ArcLocale } from "./components/ui/ArcLocale";
export { useServerFormSync } from "./app/useServerFormSync";
export { AdminBrandMark, BrandIconProvider, useAdminBrandIcon } from "./app/BrandIconProvider";
export { ADMIN_BRAND_NAME, ADMIN_DEFAULT_LOGO, ADMIN_DEFAULT_MARK, ADMIN_DEFAULT_FAVICON, ADMIN_LOGIN_DEFAULTS, defaultAdminBrandLogo, resolveAdminBrandName, resolveAdminLogo, resolveAdminMark, resolveAdminFavicon, applyAdminFavicon } from "./app/branding";
export { AppearanceSwitcher } from "./components/AppearanceSwitcher";
export { LanguageSwitcher } from "./components/LanguageSwitcher";
export { defaultAdminBrandIcon, safeBrandIconUrl, isSvgBrandIcon, adaptMonochromeBrandSvg, readBrandSvg } from "./app/brandIcon";
