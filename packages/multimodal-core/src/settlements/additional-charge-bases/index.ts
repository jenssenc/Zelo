/** 附加费依据唯一模块出口；浏览器只消费contracts，Native和原合同权威留服务端。 */
export * from "./contracts";
export { AdditionalChargeBasisService } from "./service";
export { createAdditionalChargeServices, type AdditionalChargeModuleContext, type AdditionalChargeModuleServices } from "./services";
export { PostgresAdditionalChargeRepository } from "./postgres";
export { decodeIndependentAdditionalChargeReceipt, createAdditionalChargeOperations, type AdditionalChargeReceiptRow, type AdditionalChargeAudit } from "./operations";
export { ADDITIONAL_CHARGE_HTTP, createAdditionalChargeHttpHandlers } from "./http";
export { additionalChargeModule } from "./module";
export type { AdditionalChargeOptions, AdditionalChargeRepository, AdditionalChargeContext, AdditionalChargeDependencies } from "./ports";
