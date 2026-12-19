/** 合并预览冻结获权观察；提交明确字段去向并沿原预览、当前授权及全部引用再次核定。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmCustomerSchema, CrmPartySchema } from "./customer-contracts";
import { CrmFileIdSchema } from "./attachment-contracts";
import { CrmContactChannelSchema, CrmContactPurposeSchema, CrmContactDecisionSchema } from "./contact-point-contracts";

export const CRM_CUSTOMER_MERGE_MAX_REFERENCES = 500;
export const CRM_CUSTOMER_MERGE_PREVIEW_AGE_MS = 30 * 60 * 1000;
export const PrepareCrmCustomerMergeSchema = z.object({
  operationId: CrmIdSchema, sourceId: CrmIdSchema, targetId: CrmIdSchema,
  sourceRevision: CrmRevisionSchema, targetRevision: CrmRevisionSchema,
  reason: z.string().trim().min(1).max(240)
}).strict();
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
export const CrmCustomerMergeFieldChoicesSchema = z.object({
  name: z.enum(["source", "target"]), sourceId: z.enum(["source", "target"]), lifecycle: z.enum(["source", "target"]),
  region: z.enum(["source", "target"]), industry: z.enum(["source", "target"]), tags: z.enum(["source", "target", "union"])
}).strict();
export const CrmCustomerMergeDatePlanSchema = z.object({ dates: z.array(z.object({ id: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  disposition: z.enum(["retain", "revoke"]) }).strict()).max(20) }).strict();
export const CommitCrmCustomerMergeSchema = z.object({ operationId: CrmIdSchema, identityConfirmed: z.literal(true),
  fieldChoices: CrmCustomerMergeFieldChoicesSchema, maintenancePlan: CrmCustomerMergeDatePlanSchema.optional() }).strict();
export type CommitCrmCustomerMerge = z.infer<typeof CommitCrmCustomerMergeSchema>;
export const CrmCustomerMergePreferenceConflictSchema = z.object({ sourcePointId: CrmIdSchema, targetPointId: CrmIdSchema,
  channel: CrmContactChannelSchema, purpose: CrmContactPurposeSchema, sourceDecision: CrmContactDecisionSchema,
  targetDecision: CrmContactDecisionSchema, effectiveDecision: CrmContactDecisionSchema, retireTarget: z.boolean()
}).strict();
export type CrmCustomerMergePreferenceConflict = z.infer<typeof CrmCustomerMergePreferenceConflictSchema>;
export const CrmCustomerMergeReferenceTypeSchema = z.enum([
  "contact", "contact-point", "opportunity", "activity", "customer-task", "opportunity-task", "attachment", "lead-conversion", "lead-record", "maintenance-date"
]);
export const CrmCustomerMergeReferenceSchema = z.object({
  recordType: CrmCustomerMergeReferenceTypeSchema, id: z.union([CrmIdSchema, CrmFileIdSchema]), customerId: CrmIdSchema,
  revision: CrmRevisionSchema, parentId: CrmIdSchema.optional(), contentHash: hash,
  maintenanceDate: z.object({ title: z.string().min(1).max(160), expiresAt: z.string().datetime({ precision: 3 }),
    source: z.string().min(1).max(120) }).strict().optional()
}).strict();
export type CrmCustomerMergeReference = z.infer<typeof CrmCustomerMergeReferenceSchema>;
export const CrmCustomerMergeBlockerSchema = z.enum([
  "archived", "different_kind", "reference_access", "person_scope", "contact_collision", "visibility_expansion", "service_reference", "retained_reference", "write_access", "merged_record", "pending_upload", "pending_outreach", "maintenance_reference"
]);
export type CrmCustomerMergeBlocker = z.infer<typeof CrmCustomerMergeBlockerSchema>;
export const CrmCustomerMergeConflictSchema = z.object({
  field: z.enum(["name", "sourceId", "lifecycle", "region", "industry", "tags"]),
  source: z.union([z.string(), z.array(z.string()).max(20)]), target: z.union([z.string(), z.array(z.string()).max(20)])
}).strict();
export const CrmCustomerMergeSnapshotSchema = z.object({
  source: CrmCustomerSchema, target: CrmCustomerSchema,
  references: z.array(CrmCustomerMergeReferenceSchema).max(CRM_CUSTOMER_MERGE_MAX_REFERENCES),
  conflicts: z.array(CrmCustomerMergeConflictSchema).max(6), blockers: z.array(CrmCustomerMergeBlockerSchema).max(12),
  partyObservation: hash, observationHash: hash, authorization: hash
}).strict();
export type CrmCustomerMergeSnapshot = z.infer<typeof CrmCustomerMergeSnapshotSchema>;
export const CrmCustomerMergePreviewSchema = z.object({
  id: CrmIdSchema, createdAt: z.string().datetime(), expiresAt: z.string().datetime(),
  status: z.enum(["current", "blocked", "stale", "expired", "restricted", "merged"]), commitAvailable: z.boolean(),
  mergeId: CrmIdSchema.optional(), targetId: CrmIdSchema.optional(),
  source: CrmCustomerSchema.optional(), target: CrmCustomerSchema.optional(),
  reason: z.string().trim().min(1).max(240).optional(),
  references: z.array(CrmCustomerMergeReferenceSchema.omit({ contentHash: true })).max(CRM_CUSTOMER_MERGE_MAX_REFERENCES).optional(),
  conflicts: z.array(CrmCustomerMergeConflictSchema).max(6).optional(), blockers: z.array(CrmCustomerMergeBlockerSchema).max(12).optional(),
  preferenceConflicts: z.array(CrmCustomerMergePreferenceConflictSchema).max(3000).optional()
}).strict();
export type CrmCustomerMergePreview = z.infer<typeof CrmCustomerMergePreviewSchema>;
export const CrmStoredCustomerMergePreviewSchema = z.object({
  id: CrmIdSchema, tenantId: CrmIdSchema, actorId: CrmMemberIdSchema,
  operationId: CrmIdSchema, fingerprint: hash, createdAt: z.string().datetime(), expiresAt: z.string().datetime(),
  reason: z.string().trim().min(1).max(240), snapshot: CrmCustomerMergeSnapshotSchema
}).strict();
export type CrmStoredCustomerMergePreview = z.infer<typeof CrmStoredCustomerMergePreviewSchema>;
export const CrmCustomerMergeReceiptSchema = z.object({ operationId: CrmIdSchema, previewId: CrmIdSchema, action: z.literal("preview_prepared") }).strict();
export type CrmCustomerMergeReceipt = z.infer<typeof CrmCustomerMergeReceiptSchema>;
export const CrmCustomerMergeReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmCustomerMergeReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export type CrmCustomerMergeReceiptLookup = z.infer<typeof CrmCustomerMergeReceiptLookupSchema>;
export const CrmCustomerMergeCommitReceiptSchema = z.object({ operationId: CrmIdSchema, previewId: CrmIdSchema, mergeId: CrmIdSchema,
  sourceId: CrmIdSchema, targetId: CrmIdSchema, sourceRevision: CrmRevisionSchema, targetRevision: CrmRevisionSchema,
  action: z.literal("merged"), at: z.string().datetime({ precision: 3 }) }).strict();
export type CrmCustomerMergeCommitReceipt = z.infer<typeof CrmCustomerMergeCommitReceiptSchema>;
export const CrmCustomerMergeCommitLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmCustomerMergeCommitReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export type CrmCustomerMergeCommitLookup = z.infer<typeof CrmCustomerMergeCommitLookupSchema>;
export const CrmStoredCustomerMergeResultSchema = z.object({ tenantId: CrmIdSchema, actorId: CrmMemberIdSchema, fingerprint: hash,
  receipt: CrmCustomerMergeCommitReceiptSchema, preview: CrmStoredCustomerMergePreviewSchema, command: CommitCrmCustomerMergeSchema,
  parties: z.array(CrmPartySchema).length(2), target: CrmCustomerSchema, source: CrmCustomerSchema,
  changes: z.array(z.object({ recordType: CrmCustomerMergeReferenceTypeSchema, id: z.union([CrmIdSchema, CrmFileIdSchema]),
    before: z.unknown(), after: z.unknown() }).strict()).max(1000),
  pointMappings: z.array(z.object({ sourcePointId: CrmIdSchema, targetPointId: CrmIdSchema }).strict()).max(500)
}).strict();
export type CrmStoredCustomerMergeResult = z.infer<typeof CrmStoredCustomerMergeResultSchema>;
export const CRM_CUSTOMER_MERGE_PERMISSIONS = [{ resource: "data", action: "merge", name: "明确核对本人客户的合并及全部引用" }] as const;
