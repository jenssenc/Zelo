/** 公共HTTP方法、鉴权及接口资料的同源声明；业务Core另按其注册目录和当前授权接入。 */
import { SUBSCRIPTION_HTTP_OPERATIONS } from "./modules/subscription/subscription-http-policy";
import { INTEGRATION_HTTP_OPERATIONS } from "./modules/integrations/integration-http-policy";
import { OFFICIAL_CALENDAR_HTTP_OPERATIONS } from "./modules/official-calendars/official-calendar-http-policy";
import { PLATFORM_SETTINGS_HTTP_OPERATIONS } from "./modules/platform/platform-settings-http-policy";
import { PLATFORM_TOOLS_HTTP_OPERATIONS } from "./modules/platform-tools/platform-tools-http-policy";
import { PLATFORM_FILTER_PRESET_HTTP_OPERATIONS } from "./modules/platform-tools/filter-presets-http-policy";
import { DEMO_REQUEST_HTTP_OPERATIONS } from "./modules/demo-requests/demo-request-http-policy";
import { TENANT_MESSAGING_HTTP_OPERATIONS } from "./modules/messaging/tenant-messaging-http-policy";
import { COMMERCE_HTTP_OPERATIONS } from "./modules/commerce/commerce-http-contract";
import { PLATFORM_PERMISSIONS, PLATFORM_SAAS_IDENTITY_PERMISSIONS, TENANT_ROLE_READ_PERMISSIONS } from "./modules/platform/platform-permissions";

/** HTTP 扫描目录包含角色码及原 SaaS 身份能力；不供 Seed 或租户角色分配使用。
 * authority/assignable 说明授权来源，实际准入仍由对应 access 和原 Guard 裁定。 */
export const PLATFORM_HTTP_PERMISSION_CATALOG = [
  ...PLATFORM_PERMISSIONS.map(permission => ({ ...permission, authority: "role" as const, assignable: true as const })),
  ...PLATFORM_SAAS_IDENTITY_PERMISSIONS,
] as const;
export const PLATFORM_HTTP_OPERATIONS = [
  { method: "GET", path: "/health", id: "health", summary: "读取公共宿主健康状态", access: "anonymous", response: "Health" },
  { method: "GET", path: "/openapi.json", id: "openApi", summary: "读取当前宿主接口资料", access: "anonymous", response: "OpenApi" },
  { method: "POST", path: "/auth/login", id: "login", summary: "登录公共管理后台", access: "anonymous", request: "LoginRequest", response: "LoginResponse" },
  { method: "POST", path: "/auth/refresh", id: "refresh", summary: "单次轮换原刷新会话", access: "anonymous", request: "RefreshSessionRequest", response: "LoginResponse" },
  { method: "POST", path: "/auth/logout", id: "logout", summary: "撤销原刷新会话", access: "anonymous", request: "RefreshSessionRequest", response: "Logout" },
  { method: "GET", path: "/auth/me", id: "me", summary: "读取当前账号资料", access: "self", response: "AuthUser" },
  { method: "GET", path: "/auth/session-context", id: "sessionContext", summary: "读取公共租户与本人会话", access: "self", response: "SessionContext" },
  { method: "POST", path: "/auth/change-password", id: "changePassword", summary: "修改密码并撤销旧会话", access: "self", request: "ChangePasswordRequest", response: "LoginResponse" },
  { method: "GET", path: "/platform/account-appearance", id: "readAccountAppearance", summary: "读取本人的外观设置", access: "self", response: "AccountAppearance" },
  { method: "PUT", path: "/platform/account-appearance", id: "saveAccountAppearance", summary: "保存本人的外观设置", access: "self", request: "SaveAccountAppearance", response: "AccountAppearance" },
  { method: "GET", path: "/platform/appearance", id: "readTenantAppearance", summary: "读取本租户的品牌与外观", access: "tenant", permission: "system:integration:manage", response: "TenantAppearance" },
  { method: "PUT", path: "/platform/appearance", id: "saveTenantAppearance", summary: "保存本租户的品牌与外观", access: "tenant", permission: "system:integration:manage", request: "SaveTenantAppearance", response: "TenantAppearance" },
  { method: "GET", path: "/platform/tenants", id: "listTenants", summary: "SaaS读取公共租户", access: "saas", permission: "system:tenant:manage", response: "Tenants" },
  { method: "GET", path: "/platform/tenants/:id", id: "getTenant", summary: "SaaS读取指定公共租户", access: "saas", permission: "system:tenant:manage", response: "TenantSummary" },
  { method: "POST", path: "/platform/tenants", id: "createTenant", summary: "创建无业务前置的公共租户", access: "saas", permission: "system:tenant:bootstrap", request: "CreateTenant", response: "CreatedTenant" },
  { method: "PUT", path: "/platform/tenants/:id", id: "updateTenant", summary: "SaaS更新公共租户资料", access: "saas", permission: "system:tenant:manage", request: "UpdateTenant", response: "TenantSummary" },
  { method: "PUT", path: "/platform/tenants/:id/status", id: "tenantStatus", summary: "冻结恢复租户并撤销旧会话", access: "saas", permission: "system:tenant:manage", request: "TenantStatus", response: "TenantSummary" },
  { method: "POST", path: "/platform/tenants/:id/admin/reset-password", id: "resetTenantAdminPassword", summary: "SaaS重置原租户管理员密码并撤销旧会话", access: "saas", permission: "system:tenant:manage", response: "ResetPassword" },
  { method: "GET", path: "/platform/tenant", id: "readOwnTenant", summary: "读取本租户公共资料", access: "tenant", permission: "system:tenant:manage", response: "TenantSummary" },
  { method: "PUT", path: "/platform/tenant", id: "updateOwnTenant", summary: "更新本租户公共名称", access: "tenant", permission: "system:tenant:manage", request: "UpdateTenant", response: "TenantSummary" },
  { method: "GET", path: "/platform/self-profile", id: "readSelfProfile", summary: "读取本人姓名和联系方式", access: "self", response: "SystemUser" },
  { method: "PUT", path: "/platform/self-profile", id: "saveSelfProfile", summary: "保存本人姓名和联系方式", access: "self", request: "SelfProfile", response: "SystemUser" },
  { method: "GET", path: "/platform/users", id: "listUsers", summary: "读取本租户账号", access: "tenant", permission: "system:user:manage", query: ["tenantId"], response: "Users" },
  { method: "POST", path: "/platform/users", id: "createUser", summary: "创建本租户账号", access: "tenant", permission: "system:user:manage", request: "SaveUser", response: "SystemUser" },
  { method: "PUT", path: "/platform/users/:id", id: "saveUser", summary: "保存本租户账号和角色", access: "tenant", permission: "system:user:manage", request: "SaveUser", response: "SystemUser" },
  { method: "PUT", path: "/platform/users/:id/status", id: "userStatus", summary: "启停账号并撤销旧会话", access: "tenant", permission: "system:user:manage", request: "UserStatus", response: "SystemUser" },
  { method: "POST", path: "/platform/users/:id/reset-password", id: "resetUserPassword", summary: "重置成员密码并撤销旧会话", access: "tenant", permission: "system:user:manage", request: "ResetUserPasswordInput", requestRequired: false, response: "ResetPassword" },
  { method: "GET", path: "/platform/roles", id: "listRoles", summary: "读取本租户角色", access: "tenant", permission: TENANT_ROLE_READ_PERMISSIONS, query: ["tenantId"], response: "Roles" },
  { method: "POST", path: "/platform/roles", id: "createRole", summary: "创建本租户角色", access: "tenant", permission: "system:role:manage", request: "SaveRole", response: "Role" },
  { method: "PUT", path: "/platform/roles/:id", id: "saveRole", summary: "保存本租户角色权限", access: "tenant", permission: "system:role:manage", request: "SaveRole", response: "Role" },
  { method: "PUT", path: "/platform/roles/:id/permissions", id: "saveRolePermissions", summary: "保存原角色权限并保留角色资料", access: "tenant", permission: "system:role:manage", request: "RolePermissions", response: "Role" },
  { method: "DELETE", path: "/platform/roles/:id", id: "deleteRole", summary: "删除未分配的普通角色", access: "tenant", permission: "system:role:manage", query: ["tenantId"], response: "Deleted" },
  { method: "GET", path: "/platform/permission-tree", id: "permissionTree", summary: "读取实际登记的公共与Core权限", access: "tenant", permission: "system:role:manage", response: "PermissionTree" },
  ...SUBSCRIPTION_HTTP_OPERATIONS,
  ...INTEGRATION_HTTP_OPERATIONS,
  ...OFFICIAL_CALENDAR_HTTP_OPERATIONS,
  ...PLATFORM_SETTINGS_HTTP_OPERATIONS,
  ...PLATFORM_TOOLS_HTTP_OPERATIONS,
  ...PLATFORM_FILTER_PRESET_HTTP_OPERATIONS,
  ...DEMO_REQUEST_HTTP_OPERATIONS,
  ...TENANT_MESSAGING_HTTP_OPERATIONS,
  ...COMMERCE_HTTP_OPERATIONS,
] as const;

type HttpPolicy = (typeof PLATFORM_HTTP_OPERATIONS)[number];
type MethodRoutes = {
  literal: Map<string, HttpPolicy>;
  templates: Map<number, { segments: string[]; policy: HttpPolicy }[]>;
};

function matchTemplate(routes: MethodRoutes, path: string) {
  const parts = path.split("/");
  return routes.templates.get(parts.length)?.find(({ segments }) => segments.every((part, index) =>
    part.startsWith(":") ? Boolean(parts[index]) : part === parts[index]))?.policy;
}

// Only index declarations. An earlier parameter route still wins over a later literal.
const routesByMethod = new Map<string, MethodRoutes>();
for (const policy of PLATFORM_HTTP_OPERATIONS) {
  let routes = routesByMethod.get(policy.method);
  if (!routes) {
    routes = { literal: new Map(), templates: new Map() };
    routesByMethod.set(policy.method, routes);
  }
  const segments = policy.path.split("/");
  if (segments.some(part => part.startsWith(":"))) {
    const group = routes.templates.get(segments.length) ?? [];
    group.push({ segments, policy });
    routes.templates.set(segments.length, group);
  } else if (!routes.literal.has(policy.path)) {
    routes.literal.set(policy.path, matchTemplate(routes, policy.path) ?? policy);
  }
}

export function platformHttpPolicy(method: string, path: string) {
  const verb = method.toUpperCase();
  const routes = routesByMethod.get(verb === "HEAD" ? "GET" : verb);
  return routes && (routes.literal.get(path) ?? matchTemplate(routes, path));
}

/** 权限列表沿原 Guard 的任一匹配语义；公开与本人入口分别由 access 判定。 */
export function platformHttpPermissions(policy: HttpPolicy | undefined): readonly string[] {
  if (!policy || !("permission" in policy)) return [];
  return typeof policy.permission === "string" ? [policy.permission] : policy.permission;
}
