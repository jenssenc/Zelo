/** 本理赔财务依据模块的唯一公开出口；浏览器只消费contracts，不引入Native、仓储或后台源码。 */
export * from "./contracts";
export { ClaimAccountingService } from "./service";
export { createClaimAccountingServices, type ClaimAccountingModuleContext, type ClaimAccountingModuleServices } from "./services";
export { PostgresClaimAccountingRepository } from "./postgres";
export { decodeIndependentClaimAccountingReceipt, createClaimAccountingOperations, type ClaimAccountingReceiptRow, type ClaimAccountingAudit } from "./operations";
export { CLAIM_ACCOUNTING_HTTP, createClaimAccountingHttpHandlers } from "./http";
export { claimAccountingModule } from "./module";
export type { ClaimAccountingOptions, ClaimAccountingRepository, ClaimAccountingContext } from "./ports";
