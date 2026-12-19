/** 拒绝行修订关联原冻结行。新领域操作只属于明确核定的修订，unknown和成功行不能换键。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CRM_IMPORT_FIELDS, CRM_IMPORT_MAX_ROWS, CrmImportCountsSchema, CrmImportRowCorrectionSchema,
  CrmImportRowKeySchema, CrmImportRowSchema, CrmImportRowStateSchema, CrmImportStoredRowSchema } from "./import-contracts";

const rowNumber = z.number().int().min(1).max(CRM_IMPORT_MAX_ROWS);
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const cell = z.string().trim().max(2000).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$(?![\s\S])/).optional();
export const CrmImportRevisionFieldsSchema = z.object(Object.fromEntries(CRM_IMPORT_FIELDS.map(field => [field, cell])) as
  Record<typeof CRM_IMPORT_FIELDS[number], typeof cell>).extend({ recordType: z.enum(["lead", "customer", "contact"]), rowKey: CrmImportRowKeySchema }).strict();
export const PrepareCrmImportCorrectionSchema = z.object({ previewId: CrmIdSchema, rowNumber }).strict();
export const CorrectCrmImportRowSchema = PrepareCrmImportCorrectionSchema.extend({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  fields: CrmImportRevisionFieldsSchema, reason: z.string().trim().min(1).max(240) }).strict();
export const CrmImportCorrectionPreparationSchema = z.object({ previewId: CrmIdSchema, batchRevision: CrmRevisionSchema, row: CrmImportRowSchema,
  available: z.boolean(), fields: CrmImportRevisionFieldsSchema.partial().optional() }).strict();
export const CrmImportDependencyInputSchema = z.object({ rowNumber, operationId: CrmIdSchema, fingerprint: hash }).strict();
export const CrmImportStoredRowRevisionSchema = z.object({ id: CrmIdSchema, previewId: CrmIdSchema, rowNumber, revision: CrmRevisionSchema,
  parentId: CrmIdSchema.optional(), rootOperationId: CrmIdSchema, rootFingerprint: hash,
  row: CrmImportStoredRowSchema, dependencyInputs: z.array(CrmImportDependencyInputSchema).max(2),
  actorId: CrmMemberIdSchema, reason: z.string().min(1).max(240), at: z.string().datetime() }).strict();
export type CrmImportStoredRowRevision = z.infer<typeof CrmImportStoredRowRevisionSchema>;
export const CrmImportRevisionHistoryQuerySchema = PrepareCrmImportCorrectionSchema.extend({ before: CrmRevisionSchema.optional(),
  limit: z.number().int().min(1).max(50).default(20) }).strict();
export const CrmImportRevisionHistorySchema = z.object({ previewId: CrmIdSchema, rowNumber, rows: z.array(CrmImportRowCorrectionSchema).max(50),
  next: CrmRevisionSchema.optional() }).strict();
export const CrmImportReportQuerySchema = z.object({ previewId: CrmIdSchema, expectedRevision: CrmRevisionSchema.optional(),
  after: z.number().int().min(0).max(CRM_IMPORT_MAX_ROWS).default(0), limit: z.number().int().min(1).max(50).default(30),
  states: z.array(CrmImportRowStateSchema).max(7).default([]) }).strict();
export const CrmImportReportSchema = z.object({ batchId: CrmIdSchema, previewId: CrmIdSchema, batchRevision: CrmRevisionSchema,
  generatedAt: z.string().datetime(), sourceHash: hash, mappingHash: hash, originalCounts: CrmImportCountsSchema,
  counts: CrmImportCountsSchema, states: z.array(CrmImportRowStateSchema).max(7),
  rows: z.array(CrmImportRowSchema).max(50), next: z.number().int().min(1).max(CRM_IMPORT_MAX_ROWS).optional() }).strict();
