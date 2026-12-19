/** 交接仅冻结明确选中的记录；未选记录、版本和附件仍留在原主关联。 */
import { z } from "zod";
import { CrmIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmManualActivitySchema } from "./manual-activity-contracts";
import { CrmAttachmentSchema, CrmFileIdSchema } from "./attachment-contracts";

const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const reason = z.string().trim().min(1).max(240);
const source = z.object({ objectType: z.enum(["lead", "activity"]), objectId: CrmIdSchema }).strict();
const activitySelection = { activityId: CrmIdSchema, expectedRevision: CrmRevisionSchema };
const attachmentSelection = { fileAssetId: CrmFileIdSchema, expectedHash: hash };
export const CrmLeadActivitySelectionSchema = z.discriminatedUnion("action", [
  z.object({ ...activitySelection, action: z.literal("retain") }).strict(),
  z.object({ ...activitySelection, action: z.literal("customer"), reason }).strict()
]);
export const CrmLeadAttachmentSelectionSchema = z.discriminatedUnion("action", [
  z.object({ ...attachmentSelection, action: z.literal("retain") }).strict(),
  z.object({ ...attachmentSelection, action: z.literal("customer"), reason }).strict()
]);
export const CrmLeadRecordSelectionSchema = z.object({
  activities: z.array(CrmLeadActivitySelectionSchema).max(50).default([]),
  attachments: z.array(CrmLeadAttachmentSelectionSchema).max(50).default([])
}).strict();
export type CrmLeadRecordSelection = z.infer<typeof CrmLeadRecordSelectionSchema>;
export const CrmLeadRecordCandidateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("activity"), recordId: CrmIdSchema, sourceRevision: CrmRevisionSchema,
    contentHash: hash, activity: CrmManualActivitySchema }).strict(),
  z.object({ kind: z.literal("attachment"), recordId: CrmFileIdSchema, source,
    contentHash: hash, attachedAt: z.string().datetime(), attachment: CrmAttachmentSchema }).strict()
]);
export type CrmLeadRecordCandidate = z.infer<typeof CrmLeadRecordCandidateSchema>;
export const CrmLeadRecordQuerySchema = z.object({ kind: z.enum(["activity", "attachment"]),
  after: z.string().min(1).max(37).optional(), limit: z.number().int().min(1).max(50).default(30) }).strict();
export type CrmLeadRecordQuery = z.infer<typeof CrmLeadRecordQuerySchema>;
export const CrmLeadRecordCandidatePageSchema = z.object({ rows: z.array(CrmLeadRecordCandidateSchema).max(50),
  next: z.string().min(1).max(37).optional() }).strict();
export const CrmLeadRecordPreviewSchema = z.object({ record: CrmLeadRecordCandidateSchema,
  action: z.enum(["retain", "customer"]), reason: reason.optional() }).strict();
export type CrmLeadRecordPreview = z.infer<typeof CrmLeadRecordPreviewSchema>;
export const CrmLeadRecordMappingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("activity"), recordId: CrmIdSchema, sourceRevision: CrmRevisionSchema, contentHash: hash }).strict(),
  z.object({ kind: z.literal("attachment"), recordId: CrmFileIdSchema, source, contentHash: hash }).strict()
]);
export const CrmLeadRecordTransferSchema = z.object({ leadId: CrmIdSchema, conversionId: CrmIdSchema,
  customerId: CrmIdSchema, transferredAt: z.string().datetime({ precision: 3 }), reason,
  record: CrmLeadRecordCandidateSchema }).strict();
export type CrmLeadRecordTransfer = z.infer<typeof CrmLeadRecordTransferSchema>;
export const CrmLeadRecordHistoryPageSchema = z.object({ rows: z.array(CrmLeadRecordTransferSchema).max(50),
  next: z.string().min(1).max(37).optional() }).strict();

export function crmLeadRecordMapping(record: CrmLeadRecordCandidate) {
  return CrmLeadRecordMappingSchema.parse(record.kind === "activity"
    ? { kind: record.kind, recordId: record.recordId, sourceRevision: record.sourceRevision, contentHash: record.contentHash }
    : { kind: record.kind, recordId: record.recordId, source: record.source, contentHash: record.contentHash });
}
