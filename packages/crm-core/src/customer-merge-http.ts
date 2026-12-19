/** 预览与合并提交分别登记；原键核对只返回自己的收据，不重复迁移引用。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { PrepareCrmCustomerMergeSchema, CrmCustomerMergeReceiptSchema, CrmCustomerMergeReceiptLookupSchema, CrmCustomerMergePreviewSchema,
  CommitCrmCustomerMergeSchema, CrmCustomerMergeCommitReceiptSchema, CrmCustomerMergeCommitLookupSchema } from "./customer-merge-contracts";
const common = { resource: "data", permission: "merge", purpose: "business", startsNewBusiness: false } as const;
export const CRM_CUSTOMER_MERGE_HTTP = {
  customerMergeCommit: { ...common, method: "POST", path: "customer-merge-previews/:previewId/commit", params: z.object({ previewId: CrmIdSchema }).strict(),
    body: CommitCrmCustomerMergeSchema, response: CrmCustomerMergeCommitReceiptSchema, summary: "重核原预览并同事务迁移当前引用、保留旧标识映射和原收据" },
  customerMergeCommitReceipt: { ...common, method: "GET", path: "customer-merge-commit-operations/:operationId", purpose: "original_receipt",
    params: z.object({ operationId: CrmIdSchema }).strict(), response: CrmCustomerMergeCommitLookupSchema, summary: "在最终客户当前范围核对本人原合并提交" },
  customerMergePrepare: { ...common, method: "POST", path: "customer-merge-previews", body: PrepareCrmCustomerMergeSchema,
    response: CrmCustomerMergeReceiptSchema, summary: "冻结当前本人客户合并观察，不改变客户、自然人或引用" },
  customerMergeRead: { ...common, method: "GET", path: "customer-merge-previews/:previewId", params: z.object({ previewId: CrmIdSchema }).strict(),
    response: CrmCustomerMergePreviewSchema, summary: "重核本人客户和全部已观察引用后读取合并预览" },
  customerMergeReceipt: { ...common, method: "GET", path: "customer-merge-operations/:operationId", purpose: "original_receipt",
    params: z.object({ operationId: CrmIdSchema }).strict(), response: CrmCustomerMergeReceiptLookupSchema, summary: "核对本人原合并预览请求，不代表客户已合并" }
} as const;
