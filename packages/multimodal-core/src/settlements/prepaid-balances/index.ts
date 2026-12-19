/** 预收余款模块唯一业务工厂；根服务、金额消费者、HTTP和正式迁移由中心统一装配。 */
export { createPrepaidBalanceService } from "./service";
export type { PrepaidBalanceServicePort } from "./service";
export * from "./contracts";
export type * from "./ports";
export { PostgresPrepaidRepository } from "./postgres";
export { createPrepaidOperations, decodeIndependentPrepaidReceipt } from "./operations";
export { PREPAID_BALANCE_HTTP, bindPrepaidHttpHandlers } from "./http";
export * from "./customer-contracts";
