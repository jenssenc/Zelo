/** 本委托应收财务依据模块的唯一公开出口；浏览器只消费contracts，不引入Native、仓储或后台源码。 */
export * from "./contracts";
export { ProcurementReceivableService } from "./service";
export { createProcurementReceivableServices, type ProcurementReceivableModuleContext, type ProcurementReceivableModuleServices } from "./services";
export { PostgresProcurementReceivableRepository } from "./postgres";
export { decodeIndependentProcurementReceivableReceipt, createProcurementReceivableOperations, type ProcurementReceivableReceiptRow, type ProcurementReceivableAudit } from "./operations";
export { PROCUREMENT_RECEIVABLE_HTTP, createProcurementReceivableHttpHandlers } from "./http";
export { procurementReceivableModule } from "./module";
export type { ProcurementReceivableOptions, ProcurementReceivableRepository, ProcurementReceivableContext, ProcurementAcceptanceReader } from "./ports";
