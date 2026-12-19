/** 归档HTTP政策与原用例同源；历史与原结果读取不创建新业务。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmCustomerReceiptSchema, CrmCustomerReceiptLookupSchema } from "./customer-contracts";
import { ArchiveCrmCustomerSchema, UnarchiveCrmCustomerSchema, CrmCustomerArchiveQuerySchema, CrmCustomerArchiveHistorySchema } from "./customer-archive-contracts";
const params = z.object({ customerId: CrmIdSchema }).strict();
const business = { resource: "customer", purpose: "business", startsNewBusiness: false } as const;
export const CRM_CUSTOMER_ARCHIVE_HTTP = {
  customerArchive: { ...business, method: "POST", path: "customers/:customerId/archive", permission: "archive", params,
    summary: "按全部当前依赖归档获权客户", body: ArchiveCrmCustomerSchema, response: CrmCustomerReceiptSchema },
  customerUnarchive: { ...business, method: "POST", path: "customers/:customerId/unarchive", permission: "unarchive", params,
    summary: "核定原负责人后恢复原客户关系", body: UnarchiveCrmCustomerSchema, response: CrmCustomerReceiptSchema },
  customerArchiveHistory: { ...business, method: "POST", path: "customers/:customerId/archive/history", permission: "read", params,
    summary: "读取当前获权客户归档与恢复记录", body: CrmCustomerArchiveQuerySchema, response: CrmCustomerArchiveHistorySchema },
  customerArchiveReceipt: { ...business, method: "GET", path: "customer-archive-operations/:operationId", permission: "read", purpose: "original_receipt",
    params: z.object({ operationId: CrmIdSchema }).strict(), summary: "核对本人客户归档原结果", response: CrmCustomerReceiptLookupSchema }
} as const;
