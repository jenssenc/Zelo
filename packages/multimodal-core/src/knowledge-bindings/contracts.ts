/** MM04发布版本到C06原文档版本的引用合同；不保存知识正文、不发布文档或修改ACL。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../enterprise-contracts";

export const BindingProjection = z.enum(["public", "client", "enterprise", "government", "operations"]);
export const BindingSource = z.object({ contentId: Id, contentRevision: Revision, categoryId: Id,
  categoryRevision: Revision, enterpriseId: Id.nullable(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type BindingSource = z.infer<typeof BindingSource>;
export const BindingDocument = z.object({ documentId: PlatformId, documentVersion: PlatformId,
  aclRevision: z.number().int().positive().max(4294967294) }).strict();
export type BindingDocument = z.infer<typeof BindingDocument>;
export const BindingSelection = z.object({ contentId: Id, expectedContentRevision: Revision,
  expectedCategoryRevision: Revision, projection: BindingProjection, document: BindingDocument }).strict();
export const BindingEvidence = z.object({ source: BindingSource, document: BindingDocument,
  sourceEvidenceRevision: PlatformId, validFrom: z.string().datetime(), validUntil: z.string().datetime().nullable() }).strict();
export type BindingEvidence = z.infer<typeof BindingEvidence>;
export const KnowledgeBinding = z.object({ id: Id, tenantId: PlatformId, revision: Revision,
  state: z.enum(["draft", "active", "withdrawn"]), projection: BindingProjection,
  source: BindingSource, document: BindingDocument, evidence: BindingEvidence.nullable(),
  note: z.string().trim().min(1).max(2000), createdBy: PlatformId, createdAt: z.string().datetime(),
  updatedBy: PlatformId, updatedAt: z.string().datetime() }).strict();
export type KnowledgeBinding = z.infer<typeof KnowledgeBinding>;
export const SaveKnowledgeBinding = BindingSelection.extend({ operationId: Id, id: Id.optional(),
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), note: z.string().trim().min(1).max(2000) }).strict();
export const BindingDecision = z.object({ operationId: Id, expectedRevision: Revision,
  action: z.enum(["activate", "withdraw"]), previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  note: z.string().trim().min(1).max(2000) }).strict();
export const BindingQuery = z.object({ offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(20), categoryId: Id.optional(), contentId: Id.optional(),
  state: KnowledgeBinding.shape.state.optional(), projection: BindingProjection.optional() }).strict();
export type BindingQuery = z.infer<typeof BindingQuery>;
export const BindingPage = z.object({ rows: z.array(KnowledgeBinding), total: z.number().int().nonnegative() }).strict();
export const BindingPreview = z.object({ status: z.enum(["ready", "not_connected", "unavailable"]),
  binding: KnowledgeBinding, previewHash: z.string().regex(/^[a-f0-9]{64}$/), evidence: BindingEvidence.nullable(),
  reason: z.enum(["ready", "knowledge_scope_not_connected", "source_evidence_not_connected", "current_source_unavailable"]) }).strict();
export const BindingReceipt = z.object({ domain: z.literal("knowledge_binding"), operationId: Id, tenantId: PlatformId,
  enterpriseId: Id.nullable(), actorAudience: z.literal("operator"), id: Id, revision: Revision,
  action: z.enum(["save", "activate", "withdraw"]), state: KnowledgeBinding.shape.state }).strict();
export type BindingReceipt = z.infer<typeof BindingReceipt>;
export const BindingReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: BindingReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()
]);
