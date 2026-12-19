/** 持久导入委托与行占用只绑定冻结意图和原领域操作，不保存会话或权限数组。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CreateCrmCustomerSchema } from "./customer-contracts";
import { CreateCrmLeadSchema } from "./lead-contracts";
import { CreateCrmContactSchema } from "./contact-contracts";
import { CrmImportExecutionSummarySchema, CrmImportIssueSchema, CrmImportRowResultSchema, CrmImportRowStateSchema } from "./import-contracts";

const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const customer = z.object({ id: CrmIdSchema, revision: CrmRevisionSchema }).strict();
const anchor = z.object({ customerId: CrmIdSchema, customerRevision: CrmRevisionSchema, personId: CrmIdSchema,
  contactId: CrmIdSchema.optional(), contactRevision: CrmRevisionSchema.optional() }).strict();
export const CrmImportResolvedActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lead-create"), command: CreateCrmLeadSchema, fingerprint: hash }).strict(),
  z.object({ kind: z.literal("customer-create"), command: CreateCrmCustomerSchema, fingerprint: hash }).strict(),
  z.object({ kind: z.literal("customer-reference"), target: customer, fingerprint: hash }).strict(),
  z.object({ kind: z.literal("contact-create"), target: customer, command: CreateCrmContactSchema,
    anchor: anchor.optional(), fingerprint: hash }).strict()
]);
export type CrmImportResolvedAction = z.infer<typeof CrmImportResolvedActionSchema>;
export const CrmImportStoredResultSchema = z.object({ value: CrmImportRowResultSchema, personId: CrmIdSchema.optional() }).strict();
export type CrmImportStoredResult = z.infer<typeof CrmImportStoredResultSchema>;
export const CrmImportExecutionRowSchema = z.object({ rowNumber: z.number().int().min(1).max(500), operationId: CrmIdSchema,
  fingerprint: hash, revision: CrmRevisionSchema, state: CrmImportRowStateSchema, issues: z.array(CrmImportIssueSchema).max(12),
  claimId: CrmIdSchema.optional(), recoverAfter: z.string().datetime().optional(), action: CrmImportResolvedActionSchema.optional(), result: CrmImportStoredResultSchema.optional(),
  notCommitted: z.enum(["not_dispatched", "transaction_fenced"]).optional(), correctionId: CrmIdSchema.optional(), updatedAt: z.string().datetime() }).strict();
export type CrmImportExecutionRow = z.infer<typeof CrmImportExecutionRowSchema>;
export const CrmImportExecutionSchema = CrmImportExecutionSummarySchema.extend({ tenantId: CrmIdSchema, batchId: CrmIdSchema,
  ownerId: CrmMemberIdSchema, contentHash: hash, mappingHash: hash, submittedOperationId: CrmIdSchema,
  bindingId: CrmIdSchema, bindingRevision: CrmRevisionSchema }).strict();
export type CrmImportExecution = z.infer<typeof CrmImportExecutionSchema>;
export type CrmImportExecutionCandidate = { tenantId: string; batchId: string; executionId: string; ownerId: string };
export interface CrmImportWorkerLease {
  tenantId: string; userId: string; bindingId: string; bindingRevision: number;
  canRead: { lead: boolean; customer: boolean; contact: boolean };
  canCreate: { lead: boolean; customer: boolean; contact: boolean };
  revisionDataAvailable?: boolean;
  revalidate(): Promise<void>;
}
