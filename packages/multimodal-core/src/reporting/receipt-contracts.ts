/** 前后台共用的报告原收据合同；当前权限与原明细校验仍由服务端receipts和原服务执行。 */
import { z } from "zod";
import { EnterpriseSchema, Id } from "../enterprise-contracts";
import { ReportingResultSchema } from "./contracts";
export const ReportingReceiptSchema = z.object({ operationId: Id, enterprise: EnterpriseSchema, reporting: ReportingResultSchema }).strict();
export type ReportingReceipt = z.infer<typeof ReportingReceiptSchema>;
