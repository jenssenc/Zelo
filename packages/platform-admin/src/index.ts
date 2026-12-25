/** 公共后台负责统一工作台与 Agent 交互。所选 Core 提供业务页面、技能和原记录适配。 */
export { AdminUiProvider } from "./AdminUiProvider";
export { AdminRuntimeProvider, useAdminRuntime, useAdminSession, createAdminSessionQueries } from "./runtime";
export type { AdminRuntime, AdminSessionSnapshot, AdminRequestOptions } from "./runtime";
export { PlatformShell } from "./PlatformShell";
export type { PlatformShellProps, PlatformShellLayout } from "./PlatformShell";

export { createShellContribution } from "./PlatformShell";
