/** 本人 CSV 批次与冻结预览合同。预览不代表领域提交；原文件、映射、行键和操作号不可混换。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmAttachmentNameSchema, CrmAttachmentSessionSchema, CrmFileIdSchema } from "./attachment-contracts";
import { CreateCrmCustomerSchema } from "./customer-contracts";
import { CreateCrmLeadSchema } from "./lead-contracts";
import { CreateCrmContactSchema } from "./contact-contracts";

export const CRM_IMPORT_MAX_BYTES = 1024 * 1024;
export const CRM_IMPORT_MAX_ROWS = 500;
export const CRM_IMPORT_TEMPLATE_VERSION = 1;
export const CRM_IMPORT_SCENE = "crm_import_source";
export const CRM_IMPORT_FIELDS = ["recordType", "rowKey", "kind", "name", "sourceId", "ownerId", "customerId", "customerKey",
  "personId", "personKey", "personName", "demand", "nextContactAt", "lifecycle", "region", "industry", "tags", "displayName", "title", "role"] as const;
export const CrmImportFieldSchema = z.enum(CRM_IMPORT_FIELDS);
export const CrmImportRowKeySchema = z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$(?![\s\S])/);
export const CrmImportMappingSchema = z.array(z.object({ field: CrmImportFieldSchema,
  column: z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f\u007f]+$(?![\s\S])/) }).strict()).min(2).max(CRM_IMPORT_FIELDS.length);
export type CrmImportMapping = z.infer<typeof CrmImportMappingSchema>;
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
export const CreateCrmImportBatchSchema = z.object({ operationId: CrmIdSchema, name: z.string().trim().min(1).max(160) }).strict();
export const BeginCrmImportUploadSchema = z.object({ operationId: CrmIdSchema, fileName: CrmAttachmentNameSchema,
  mimeType: z.literal("text/csv"), sizeBytes: z.number().int().min(1).max(CRM_IMPORT_MAX_BYTES) }).strict();
export const CrmImportSourceSchema = z.object({ fileAssetId: CrmFileIdSchema, fileName: CrmAttachmentNameSchema,
  mimeType: z.literal("text/csv"), sizeBytes: z.number().int().min(1).max(CRM_IMPORT_MAX_BYTES),
  contentHash: hash, attachedAt: z.string().datetime() }).strict();
export type CrmImportSource = z.infer<typeof CrmImportSourceSchema>;
export const CrmImportColumnsSchema = z.object({ fileAssetId: CrmFileIdSchema, contentHash: hash,
  headers: z.array(z.string().min(1).max(80)).min(1).max(32) }).strict();
export const CrmImportUploadSessionSchema = CrmAttachmentSessionSchema;
export const PreviewCrmImportSchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  fileAssetId: CrmFileIdSchema, contentHash: hash, templateVersion: z.literal(1), mappingVersion: z.literal(1),
  mapping: CrmImportMappingSchema }).strict();
export type PreviewCrmImport = z.infer<typeof PreviewCrmImportSchema>;
export const CrmImportRowStateSchema = z.enum(["pending", "processing", "committed", "rejected", "dependency_unmet", "unknown", "cancelled"]);
const count = z.number().int().min(0).max(CRM_IMPORT_MAX_ROWS);
export const CrmImportCountsSchema = z.object({ pending: count, processing: count, committed: count, rejected: count,
  dependency_unmet: count, unknown: count, cancelled: count }).strict();
export type CrmImportCounts = z.infer<typeof CrmImportCountsSchema>;
export const CrmImportPreviewSchema = z.object({ id: CrmIdSchema, fileAssetId: CrmFileIdSchema, contentHash: hash,
  templateVersion: z.literal(1), mappingVersion: z.literal(1), mapping: CrmImportMappingSchema, mappingHash: hash,
  rowCount: z.number().int().min(1).max(CRM_IMPORT_MAX_ROWS), counts: CrmImportCountsSchema,
  createdAt: z.string().datetime() }).strict();
export type CrmImportPreview = z.infer<typeof CrmImportPreviewSchema>;
export const CRM_IMPORT_EXECUTION_VERSION = 1;
export const CrmImportStopReasonSchema = z.enum(["cancelled", "authority", "source", "interrupted", "version", "integrity", "correction"]);
export const CrmImportExecutionSummarySchema = z.object({ id: CrmIdSchema, previewId: CrmIdSchema,
  revision: CrmRevisionSchema, version: z.number().int().safe().positive(), state: z.enum(["active", "stopped", "complete"]),
  stopReason: CrmImportStopReasonSchema.optional(), counts: CrmImportCountsSchema,
  startedAt: z.string().datetime(), updatedAt: z.string().datetime() }).strict();
export type CrmImportExecutionSummary = z.infer<typeof CrmImportExecutionSummarySchema>;
export const CrmImportBatchSchema = z.object({ tenantId: CrmIdSchema, id: CrmIdSchema, ownerId: CrmMemberIdSchema,
  name: z.string().min(1).max(160), state: z.enum(["draft", "validated", "running", "completed", "partial", "stopped", "reconciling"]), revision: CrmRevisionSchema,
  source: CrmImportSourceSchema.optional(), preview: CrmImportPreviewSchema.optional(),
  execution: CrmImportExecutionSummarySchema.optional(),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime() }).strict();
export type CrmImportBatch = z.infer<typeof CrmImportBatchSchema>;
export const CrmImportBatchQuerySchema = z.object({ after: CrmIdSchema.optional(), limit: z.number().int().min(1).max(50).default(30) }).strict();
export const CrmImportBatchPageSchema = z.object({ rows: z.array(CrmImportBatchSchema).max(50), next: CrmIdSchema.optional() }).strict();
export const CrmImportRowQuerySchema = z.object({ previewId: CrmIdSchema, after: z.number().int().min(0).max(CRM_IMPORT_MAX_ROWS).default(0),
  limit: z.number().int().min(1).max(50).default(30) }).strict();
export const CrmImportIssueSchema = z.object({ code: z.enum(["field_invalid", "domain_unavailable", "owner_unavailable", "source_unavailable",
  "target_unavailable", "duplicate_key", "identity_conflict", "dependency_unmet", "execution_uncommitted", "execution_unknown"]), field: CrmImportFieldSchema.optional(), message: z.string().min(1).max(180) }).strict();
export const CrmImportRowResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lead"), id: CrmIdSchema, revision: CrmRevisionSchema }).strict(),
  z.object({ kind: z.literal("customer"), id: CrmIdSchema, revision: CrmRevisionSchema, referenced: z.boolean() }).strict(),
  z.object({ kind: z.literal("contact"), id: CrmIdSchema, customerId: CrmIdSchema, revision: CrmRevisionSchema }).strict()
]);
export type CrmImportRowResult = z.infer<typeof CrmImportRowResultSchema>;
export const CrmImportRowCorrectionSchema = z.object({ id: CrmIdSchema, revision: CrmRevisionSchema, parentId: CrmIdSchema.optional(),
  operationId: CrmIdSchema, fingerprint: hash, rowKey: CrmImportRowKeySchema, recordType: z.enum(["lead", "customer", "contact"]),
  at: z.string().datetime(), reason: z.string().min(1).max(240).optional() }).strict();
export const CrmImportRowSchema = z.object({ rowNumber: z.number().int().min(1).max(CRM_IMPORT_MAX_ROWS), rowKey: CrmImportRowKeySchema.optional(),
  operationId: CrmIdSchema, fingerprint: hash, recordType: z.enum(["lead", "customer", "contact", "invalid"]),
  state: CrmImportRowStateSchema, name: z.string().max(160).optional(), dependencies: z.array(CrmImportRowKeySchema).max(2),
  issues: z.array(CrmImportIssueSchema).max(12), result: CrmImportRowResultSchema.optional(), redacted: z.boolean().optional(),
  correction: CrmImportRowCorrectionSchema.optional() }).strict();
export type CrmImportRow = z.infer<typeof CrmImportRowSchema>;
export const CrmImportRowPageSchema = z.object({ previewId: CrmIdSchema, rows: z.array(CrmImportRowSchema).max(50), next: count.optional() }).strict();
export const CrmImportReceiptSchema = z.object({ operationId: CrmIdSchema, batchId: CrmIdSchema,
  action: z.enum(["created", "previewed", "started", "cancelled", "continued", "reconciled", "corrected"]), revision: CrmRevisionSchema,
  previewId: CrmIdSchema.optional(), executionId: CrmIdSchema.optional() }).strict();
export type CrmImportReceipt = z.infer<typeof CrmImportReceiptSchema>;
export const CrmImportReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmImportReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()
]);
export const StartCrmImportExecutionSchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, previewId: CrmIdSchema }).strict();
export const ControlCrmImportExecutionSchema = z.object({ operationId: CrmIdSchema, executionId: CrmIdSchema,
  expectedRevision: CrmRevisionSchema, reason: z.string().trim().min(1).max(240) }).strict();
export const ReconcileCrmImportExecutionSchema = z.object({ operationId: CrmIdSchema, executionId: CrmIdSchema }).strict();
export const CrmImportOptionsSchema = z.object({ fileAvailable: z.boolean(), executionAvailable: z.boolean(), correctionAvailable: z.boolean().optional(),
  maxBytes: z.literal(CRM_IMPORT_MAX_BYTES), maxRows: z.literal(CRM_IMPORT_MAX_ROWS), templateVersion: z.literal(1), mappingVersion: z.literal(1),
  fields: z.array(CrmImportFieldSchema), defaultMapping: CrmImportMappingSchema, templateCsv: z.string().max(4000),
  sources: z.array(z.object({ id: CrmIdSchema, name: z.string().min(1).max(80) }).strict()).max(100),
  canRead: z.object({ lead: z.boolean(), customer: z.boolean(), contact: z.boolean() }).strict(),
  canCreate: z.object({ lead: z.boolean(), customer: z.boolean(), contact: z.boolean() }).strict() }).strict();
export const CRM_IMPORT_PERMISSIONS = [{ resource: "data", action: "import", name: "管理本人 CSV 导入批次与冻结预览" }] as const;

// 只持规范化领域输入。后续执行仍须原用例核权与取原收据，不能把预览资格当执行委托。
const target = z.discriminatedUnion("kind", [z.object({ kind: z.literal("existing"), customerId: CrmIdSchema, revision: CrmRevisionSchema }).strict(),
  z.object({ kind: z.literal("batch"), rowKey: CrmImportRowKeySchema }).strict()]);
const identity = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("batch"), personKey: CrmImportRowKeySchema, declarationRowKey: CrmImportRowKeySchema }).strict(),
  z.object({ kind: z.literal("existing"), personId: CrmIdSchema, source: z.discriminatedUnion("kind", [
    CreateCrmContactSchema.shape.identity.options[1], CreateCrmContactSchema.shape.identity.options[2]]),
    customerRevision: CrmRevisionSchema, contactRevision: CrmRevisionSchema.optional() }).strict()
]);
export const CrmImportIntentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lead-create"), fields: CreateCrmLeadSchema.omit({ operationId: true }) }).strict(),
  z.object({ kind: z.literal("customer-create"), fields: CreateCrmCustomerSchema.omit({ operationId: true }) }).strict(),
  z.object({ kind: z.literal("customer-reference"), customerId: CrmIdSchema, revision: CrmRevisionSchema }).strict(),
  z.object({ kind: z.literal("contact-create"), target, identity, fields: CreateCrmContactSchema.omit({ operationId: true, identity: true }) }).strict()
]);
export type CrmImportIntent = z.infer<typeof CrmImportIntentSchema>;
export const CrmImportStoredRowSchema = CrmImportRowSchema.extend({ intent: CrmImportIntentSchema.optional() });
export type CrmImportStoredRow = z.infer<typeof CrmImportStoredRowSchema>;
