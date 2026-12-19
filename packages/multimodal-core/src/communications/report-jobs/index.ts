/** MM20报告作业的静态装配入口；不注册worker，不修改公共动作目录或启用真实环境。 */
export * from "./plan";
export * from "./ports";
export * from "./records";
export * from "./result";
export * from "./rule-commands";
export * from "./jobs";
export * from "./participant";
export * from "./platform";
export * from "./access";
export * from "./module";
export { createPostgresReportJobNatives } from "./natives";
export type { PostgresReportJobNativeSource } from "./natives";
