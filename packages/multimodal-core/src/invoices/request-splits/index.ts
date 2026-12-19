/** 分票子域唯一工厂、原收据解码器与普通接点；此出口不装配根服务、不执行迁移或税务。 */
export * from "./contracts";
export { createInvoiceRequestSplitServices, type InvoiceRequestSplitModuleContext, type InvoiceRequestSplitModuleServices } from "./services";
export { InvoiceRequestSplitService } from "./service";
export { PostgresInvoiceRequestSplitRepository } from "./postgres";
export { createInvoiceRequestSplitOperations, decodeIndependentInvoiceRequestSplitReceipt, type InvoiceRequestSplitReceiptRow } from "./operations";
export { INVOICE_REQUEST_SPLIT_HTTP, createInvoiceRequestSplitHttpHandlers } from "./http";
export { invoiceRequestSplitModule } from "./module";
export { createInvoiceRequestSplitClientPort, INVOICE_REQUEST_SPLIT_CLIENT_ROUTE } from "./client";
export type { InvoiceRequestSplitOptions, InvoiceRequestSplitRepository } from "./ports";
