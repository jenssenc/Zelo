/** 运维诊断窄出口；只提供脱敏观察，原业务/AI/事件所有者继续持有执行与结果账。 */
export { PlatformDiagnosticRecorder, DEFAULT_DIAGNOSTIC_POLICY, classifyDiagnosticError } from "./recorder";
export type { DiagnosticReference } from "./recorder";
export { createPlatformDiagnosticsRuntime } from "./runtime";
export type { PlatformDiagnosticRuntimeOptions } from "./runtime";
export { PlatformDiagnosticRequestInterceptor, PLATFORM_DIAGNOSTIC_HTTP_OPERATIONS } from "./request";
export { PlatformDiagnosticsApplication, readAuthorizedObjectDiagnostics } from "./application";
export type { PlatformDiagnosticsHost } from "./application";
export type { PlatformHostDiagnostics } from "./http";
export { PlatformDiagnosticsModule, PLATFORM_DIAGNOSTICS_APPLICATION, PLATFORM_DIAGNOSTIC_RECORDER, withPlatformDiagnosticsHttpAccess,
  createPlatformDiagnosticsOpenApi, platformDiagnosticsHttpPolicy } from "./http";
