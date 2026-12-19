/** 归档是原客户关系的受控开关，不删除主体、不关闭商机，也不恢复已并入标识。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";

const command = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  reason: z.string().trim().min(1).max(240) }).strict();
export const ArchiveCrmCustomerSchema = command;
export const UnarchiveCrmCustomerSchema = command;
export const CrmCustomerArchiveEventSchema = z.object({ customerId: CrmIdSchema, operationId: CrmIdSchema,
  action: z.enum(["archived", "unarchived"]), revision: CrmRevisionSchema, ownerId: CrmMemberIdSchema,
  actorId: CrmMemberIdSchema, at: z.string().datetime({ precision: 3 }), reason: z.string().trim().min(1).max(240) }).strict();
export type CrmCustomerArchiveEvent = z.infer<typeof CrmCustomerArchiveEventSchema>;
export const CrmCustomerArchiveQuerySchema = z.object({ before: CrmRevisionSchema.optional(),
  limit: z.number().int().min(1).max(50).default(30) }).strict();
export const CrmCustomerArchiveHistorySchema = z.object({ customerId: CrmIdSchema,
  available: z.boolean(), entries: z.array(CrmCustomerArchiveEventSchema).max(50), next: CrmRevisionSchema.optional() }).strict();

export const CRM_CUSTOMER_ARCHIVE_PERMISSIONS = [
  { resource: "customer", action: "archive", name: "按依赖核定归档获权客户" },
  { resource: "customer", action: "unarchive", name: "核定原负责人后取消获权客户归档" },
  { resource: "customer", action: "archive-tenant", name: "在显式租户客户读权内管理归档与取消归档" }
] as const;
