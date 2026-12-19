/** 查重使用单一服务端合同；HTTP只授予查询资格，原对象与字段权威仍在事务内复验。 */
import { CrmDuplicatePageSchema, CrmDuplicateQuerySchema } from "./duplicate-contracts";
export const CRM_DUPLICATE_HTTP = { duplicateQuery: { method: "POST", path: "duplicates/query", resource: "data", permission: "deduplicate",
  purpose: "business", startsNewBusiness: false, summary: "按当前对象与联系字段权限核对重复候选",
  body: CrmDuplicateQuerySchema, response: CrmDuplicatePageSchema } } as const;
