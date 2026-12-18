/** CSV 导出冻结查询、字段及来源观察。文件只从当前获权入口释放，原请求收据不代表字节已生成。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmCustomerQuerySchema } from "./customer-contracts";
import { CrmContactQuerySchema } from "./contact-contracts";
import { CrmLeadQuerySchema } from "./lead-contracts";
import { CrmOpportunitySchema } from "./opportunity-contracts";
import { CrmFileIdSchema } from "./attachment-contracts";

export const CRM_EXPORT_MAX_ROWS = 500;
export const CRM_EXPORT_MAX_BYTES = 20 * 1024 * 1024;
export const CRM_EXPORT_MAX_AGE_MS = 60 * 60 * 1000;
export const CRM_EXPORT_SCENE = "crm-export-result";
export const CRM_EXPORT_FIELDS = {
  lead: ["id", "name", "kind", "state", "sourceId", "demand", "nextContactAt", "ownerId", "archived", "revision", "createdAt", "updatedAt"],
  customer: ["id", "name", "kind", "lifecycle", "sourceId", "region", "industry", "tags", "ownerId", "archived", "revision", "createdAt", "updatedAt"],
  contact: ["id", "customerId", "displayName", "title", "role", "endedAt", "email", "phone", "revision", "createdAt", "updatedAt"],
  opportunity: ["id", "customerId", "title", "status", "pipelineVersion", "stageId", "expectedCloseDate", "expectedAmount", "expectedCurrency", "probability", "ownerId", "revision", "createdAt", "updatedAt"]
} as const;
export const CrmExportRecordTypeSchema = z.enum(["lead", "customer", "contact", "opportunity"]);
const common = { ids: z.array(CrmIdSchema).min(1).max(CRM_EXPORT_MAX_ROWS).optional(), includeArchived: z.boolean().default(false) };
const customer = CrmCustomerQuerySchema.omit({ offset: true, limit: true }).extend(common).strict();
const lead = CrmLeadQuerySchema.omit({ offset: true, limit: true }).extend({ ids: common.ids }).strict();
const contact = CrmContactQuerySchema.omit({ offset: true, limit: true }).extend({ ...common, customerId: CrmIdSchema.optional() }).strict();
const opportunity = z.object({ ...common, search: z.string().trim().max(160).optional(), customerId: CrmIdSchema.optional(),
  status: CrmOpportunitySchema.shape.status.optional(), pipelineVersion: CrmRevisionSchema.optional(), stageId: CrmIdSchema.optional() }).strict();
export const CrmExportSelectionSchema = z.discriminatedUnion("recordType", [
  z.object({ recordType: z.literal("lead"), fields: z.array(z.enum(CRM_EXPORT_FIELDS.lead)).min(1).max(12), filters: lead }).strict(),
  z.object({ recordType: z.literal("customer"), fields: z.array(z.enum(CRM_EXPORT_FIELDS.customer)).min(1).max(13), filters: customer }).strict(),
  z.object({ recordType: z.literal("contact"), fields: z.array(z.enum(CRM_EXPORT_FIELDS.contact)).min(1).max(11), filters: contact }).strict(),
  z.object({ recordType: z.literal("opportunity"), fields: z.array(z.enum(CRM_EXPORT_FIELDS.opportunity)).min(1).max(14), filters: opportunity }).strict()
]);
export type CrmExportSelection = z.infer<typeof CrmExportSelectionSchema>;
export const PrepareCrmExportSchema = z.object({ operationId: CrmIdSchema, selection: CrmExportSelectionSchema }).strict();
export const GenerateCrmExportSchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema }).strict();
export const CancelCrmExportSchema = GenerateCrmExportSchema.extend({ reason: z.string().trim().min(1).max(240) }).strict();
export const CrmExportQuerySchema = z.object({ after: CrmIdSchema.optional(), limit: z.number().int().min(1).max(50).default(20) }).strict();
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const parent = z.object({ id: CrmIdSchema, ownerId: CrmMemberIdSchema, revision: CrmRevisionSchema }).strict();
export const CrmExportReferenceSchema = z.object({ id: CrmIdSchema, ownerId: CrmMemberIdSchema.nullable(), revision: CrmRevisionSchema,
  parent: parent.optional(), points: z.array(z.object({ id: CrmIdSchema, revision: CrmRevisionSchema }).strict()).max(100).optional() }).strict();
export type CrmExportReference = z.infer<typeof CrmExportReferenceSchema>;
export const CrmExportSnapshotSchema = z.object({ selection: CrmExportSelectionSchema, observedAt: z.string().datetime(),
  authorization: hash, contentHash: hash, sizeBytes: z.number().int().min(1).max(CRM_EXPORT_MAX_BYTES),
  rowCount: z.number().int().min(0).max(CRM_EXPORT_MAX_ROWS), references: z.array(CrmExportReferenceSchema).max(CRM_EXPORT_MAX_ROWS) }).strict();
export type CrmExportSnapshot = z.infer<typeof CrmExportSnapshotSchema>;
export const CrmExportFileSchema = z.object({ fileAssetId: CrmFileIdSchema, sessionId: CrmIdSchema,
  fileName: z.string().min(1).max(180), contentHash: hash, sizeBytes: z.number().int().min(1).max(CRM_EXPORT_MAX_BYTES) }).strict();
export const CrmExportContentSchema = CrmExportFileSchema.extend({ base64: z.string().min(4).max(4 * Math.ceil(CRM_EXPORT_MAX_BYTES / 3)) }).strict();
export const CrmExportJobSchema = z.object({ id: CrmIdSchema, revision: CrmRevisionSchema,
  recordType: CrmExportRecordTypeSchema, state: z.enum(["prepared", "generating", "unknown", "ready", "cancelled"]),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime(), expiresAt: z.string().datetime(), expired: z.boolean(),
  accessible: z.boolean(), canGenerate: z.boolean(), canCancel: z.boolean(), canReconcile: z.boolean(),
  selection: CrmExportSelectionSchema.optional(), observedAt: z.string().datetime().optional(), rowCount: z.number().int().min(0).max(CRM_EXPORT_MAX_ROWS).optional(),
  sizeBytes: z.number().int().min(1).max(CRM_EXPORT_MAX_BYTES).optional(), file: CrmExportFileSchema.optional() }).strict();
export type CrmExportJob = z.infer<typeof CrmExportJobSchema>;
export const CrmStoredExportJobSchema = CrmExportJobSchema.omit({ expired: true, accessible: true, canGenerate: true, canCancel: true,
  canReconcile: true, selection: true, observedAt: true, rowCount: true, sizeBytes: true }).extend({ tenantId: CrmIdSchema, ownerId: CrmMemberIdSchema,
    snapshot: CrmExportSnapshotSchema, claimId: CrmIdSchema.optional(),
    dispatch: z.object({ sessionId: CrmIdSchema, fileAssetId: CrmFileIdSchema, at: z.string().datetime() }).strict().optional() }).strict();
export type CrmStoredExportJob = z.infer<typeof CrmStoredExportJobSchema>;
export const CrmExportPageSchema = z.object({ rows: z.array(CrmExportJobSchema).max(50), next: CrmIdSchema.optional() }).strict();
export const CrmExportReceiptSchema = z.object({ operationId: CrmIdSchema, jobId: CrmIdSchema, revision: CrmRevisionSchema,
  action: z.enum(["prepared", "generation_requested", "cancelled"]) }).strict();
export type CrmExportReceipt = z.infer<typeof CrmExportReceiptSchema>;
export const CrmExportReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmExportReceiptSchema }).strict(), z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmExportOptionsSchema = z.object({ fileAvailable: z.boolean(), maxRows: z.literal(CRM_EXPORT_MAX_ROWS), maxBytes: z.literal(CRM_EXPORT_MAX_BYTES),
  maxAgeSeconds: z.literal(CRM_EXPORT_MAX_AGE_MS / 1000), recordTypes: z.array(CrmExportRecordTypeSchema).max(4),
  contactValuesAvailable: z.boolean(), amountAvailable: z.boolean(), probabilityAvailable: z.boolean() }).strict();
export const CRM_EXPORT_PERMISSIONS = [{ resource: "data", action: "export", name: "明确生成和下载当前获权 CRM CSV 文件" }] as const;
