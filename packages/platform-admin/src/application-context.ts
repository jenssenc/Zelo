/** 公共应用组合依赖，只由宿主提供；业务Core不创建第二个会话或修改公共路由内部判断。 */
import { createContext, useContext, type ComponentType, type ReactNode } from "react";
import type { CoreRegisteredPage, CoreScopeReference } from "@rental-os/core-contracts";
import type { CoreRouteAlias, CoreRouteComponent } from "./core/CoreRoutes";
import type { createBrowserAdminSession } from "./runtime/browser-session";
import type { PlatformShellProps } from "./PlatformShell";
import type { AdminLoginDisplay } from "./session-pages";
import type { PublicManagementCoreAdapter } from "./features/access/management-adapter";
import type { AdminMessages } from "./app/locale";
import type { CoreWorkSource } from "./core/work-sources";

export interface PlatformAdminApplicationOptions {
  brandName: string;
  brand: ReactNode;
  /** 原登录展示的可选宿主端口，不赋予租户或 Core 权限。 */
  loginDisplay?: AdminLoginDisplay;
  /** 宿主合并 Core 词条，沿同一语言上下文呈现。 */
  messages?: AdminMessages;
  /** 所选 Core 对原账号/租户页提供业务内容；公共权限与会话仍由同一宿主裁定。 */
  management?: PublicManagementCoreAdapter;
  /** 显式选用的原平台模型配置页；入口仍受同一 SaaS 权限限制。 */
  platformAiPage?: ComponentType;
  /** Optional tenant-only AI settings supplied by a public host; no Core or workspace capability. */
  tenantAiPage?: ComponentType;
  /** 公共 AI 工作中心的显式装配。沿同一 Router/会话；不为 SaaS 身份创建租户范围。 */
  agentPage?: ComponentType<PlatformAgentPageProps>;
  /** 所选 Core 的 SaaS 管理页；复用公共身份守卫，不要求租户业务分配或经营空间。 */
  saasPages?: readonly PlatformSaasPage[];
  /** 原公共页面的领域文案由 Core 提供，不改变路由、权限或数据范围。 */
  publicPageContent?: {
    subscription?: { description?: string };
    subscriptionPro?: { standardDescription?: string };
    dispatch?: { description?: string; businessScopeLabel?: string };
    operatorInvitation?: { invitationTitle?: string; businessScopeLabel?: string };
  };
  session: ReturnType<typeof createBrowserAdminSession>;
  pages?: ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>>;
  /** 固定Core的只读工作/搜索贡献，复用当前目录、范围和原业务接口。 */
  workSources?: readonly CoreWorkSource[];
  /** 同源自动化页面是否已由应用工厂登记；只控制入口，仍核当前原管理权限。 */
  automationPage?: ComponentType;
  coreRouteAliases?: readonly CoreRouteAlias[];
  /** 首选的已登记业务入口；未获权时仍从当前可用集合定位，不把偏好作为授权。 */
  initialPage?: { coreId: string; pageId: string };
  /** 原登录响应明确需要初始化时优先进入此已获权登记页。 */
  onboardingPage?: { coreId: string; pageId: string };
  /** 宿主向同一公共外壳供给业务上下文、通知和详情。 */
  Shell?: ComponentType<PlatformShellProps>;
  /** 同一 Router 内的无 DOM 宿主桥接，覆盖登录和受保护页面，不创建第二个 Router。 */
  RouterBridge?: ComponentType;
  /** 原客户端授权内容，固定公共路径及租户 system:params:manage 守卫。 */
  clientAuthorizationPage?: ComponentType;
  /** 与同版externalClients API配对；独立客户管理权限，不能借当前Core角色或员工开户。 */
  externalCustomersPage?: ComponentType;
  /** 显式选装商业运营；不改变旧订阅或登录权威，匿名向导只使用宿主原公开HTTP。 */
  commerce?: {
    tenantPage: ComponentType;
    operatorPage: ComponentType;
    onboardingPage: ComponentType<{ apiBaseURL: string; brandName: string }>;
  };
  /** 宿主复用原菜单呈现 hook，仅重排当前公共/Core 登记项及品类称呼。 */
  useNavigationPresentation?: () => PlatformShellProps["mapNavigation"];
  /** 各 Core 自己的受权空间和原切换命令；由公共壳呈现 Core → 空间，不创建第二份身份。 */
  useCoreWorkspaces?: () => PlatformShellProps["coreWorkspaces"];
  /** 当前已验证业务投影；变化时调用同一 session.invalidateBusinessScope，使旧请求和页面失效。 */
  getCoreContainer?: (coreId: string, pageId: string) => CoreScopeReference["container"];
  /** 宿主提供原页面图标，沿公共页头呈现，不改变页面准入。 */
  getCorePageIcon?: (coreId: string, pageId: string) => ReactNode;
}
export interface PlatformAgentPageProps {
  conversationId?: string;
  onConversationChange(id?: string): void;
  onSettings(): void;
}
export interface PlatformSaasPage {
  path: `/platform/${string}`;
  label: string;
  permission: string;
  component: ComponentType;
  icon?: ReactNode;
  section: { key: string; label: string; icon?: ReactNode };
}
export const PlatformApplicationContext = createContext<PlatformAdminApplicationOptions | null>(null);
export function usePlatformApplication() {
  const value = useContext(PlatformApplicationContext);
  if (!value) throw new Error("公共应用必须由正式组合入口创建");
  return value;
}
