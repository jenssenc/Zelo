/** 唯一逐行对账工厂及同Native仓储、合同和消费者；不修改原财务中心或共享索引。 */
export { createStatementDisputeService, StatementDisputeService } from "./service";
export { createStatementDisputeServices } from "./services";
export type { StatementDisputeModuleContext, StatementDisputeModuleServices } from "./services";
export { PostgresStatementDisputeRepository } from "./postgres";
export { createStatementDisputeOperations, decodeIndependentStatementDisputeReceipt, statementDisputeAuditProjection } from "./operations";
export type { StatementDisputeReceiptRow } from "./operations";
export { STATEMENT_DISPUTE_HTTP, createStatementDisputeHttpHandlers } from "./http";
export { createStatementDisputeInvoiceChanges } from "./invoice-changes";
export { readStatementDisputeExposureIn, statementDisputeInvoiceLimit } from "./exposure";
export { createStatementDisputeClientPort, STATEMENT_DISPUTE_CLIENT_ROUTE, STATEMENT_DISPUTE_DECISION_ROUTE } from "./client";
export { statementDisputeModule } from "./module";
export * from "./contracts";
export type { StatementDisputeOptions, StatementDisputeRepository } from "./ports";
