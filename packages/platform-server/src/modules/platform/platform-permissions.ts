/** 公共权限目录沿原system编码；Core权限由受控注册贡献，不从客户端字段自注册。 */
import { hasEffectivePermission } from "../../permission-match";
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION } from "@rental-os/platform-contracts";

export const TENANT_ROLE_READ_PERMISSIONS = ["system:user:manage", "system:role:manage"] as const;

export const PLATFORM_PERMISSIONS = [
  { code: "system:tenant:manage", name: "租户管理", module: "SaaS平台" },
  { code: "system:tenant:bootstrap", name: "租户初始化", module: "SaaS平台" },
  { code: "system:user:manage", name: "账号管理", module: "系统设置" },
  { code: "system:role:manage", name: "角色权限", module: "系统设置" },
  { code: "system:integration:manage", name: "公共外观与集成设置", module: "系统设置" },
  { code: "system:params:manage", name: "公共参数与安全基线", module: "系统设置" },
  { code: "system:dictionary:manage", name: "数据字典", module: "系统设置" },
  { code: "system:number-rule:manage", name: "编号规则", module: "系统设置" },
  { code: AI_TASK_PARTICIPANT_MANAGE_PERMISSION, name: "管理本人 Agent 任务参与者", module: "系统设置" },
  { code: "system:tenant:subscription:manage", name: "租户订阅办理", module: "SaaS平台" },
  // 已有角色继续使用原订阅编码，公共能力迁移保持原授权记录。
  { code: "rental-os:subscription:view", name: "查看版本与订阅", module: "版本与订阅" },
  { code: "rental-os:subscription:manage", name: "申请升级与续费", module: "版本与订阅" },
] as const;

/** 原 Guard 以当前 SaaS 身份提供的能力，不写入租户角色可授予目录或初始化权限表。 */
export const PLATFORM_SAAS_IDENTITY_PERMISSIONS = [
  { code: "system:demo-request:view", name: "查看平台演示预约", module: "SaaS平台", authority: "saas_identity", assignable: false },
  { code: "system:calendar-source:manage", name: "维护公共日历来源", module: "SaaS平台", authority: "saas_identity", assignable: false },
] as const;

export const managesPlatformTenants = (user: { isSaasAdmin?: boolean; permissions: string[] }) =>
  user.isSaasAdmin === true && (user.permissions.includes("*") || user.permissions.includes("system:tenant:manage"));

export const managesTenant = (user: { isSaasAdmin?: boolean; isPlatformAdmin: boolean; dataScope: string; permissions: string[] }, permission: string) =>
  user.isSaasAdmin !== true && (user.isPlatformAdmin || user.dataScope === "all" && hasEffectivePermission(user.permissions, permission));
