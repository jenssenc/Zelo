/** T01原知识引用与人工接续合同；只声明有限数据，不加载检索、收据、权限或服务端实现。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../enterprise-contracts";

const pageLimit = z.number().int().min(1).max(20).default(10);
export const CommonManualEntry = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("core_page"), audience: z.literal("operator"), coreId: z.literal("multimodal"),
    pageId: z.enum(["enterprises", "detail", "customers", "carriers", "members", "customer-members", "portal", "communications"]), params: z.record(z.string().max(191)) }).strict(),
  z.object({ kind: z.literal("platform_page"), audience: z.literal("operator"), path: z.enum(["/tenant/accounts", "/tenant/roles"]) }).strict(),
  z.object({ kind: z.literal("original_task_entry"), audience: z.enum(["operator", "client"]), reason: z.literal("use_original_registered_business_entry") }).strict(),
  z.object({ kind: z.literal("not_connected"), reason: z.enum(["knowledge_entry_not_bound", "client_directory_not_bound"]) }).strict()
]);
export const KnowledgeObjectReference = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("content"), id: Id, revision: Revision }).strict(),
  z.object({ kind: z.literal("enterprise"), id: Id }).strict(),
  z.object({ kind: z.literal("party"), enterpriseId: Id, id: Id }).strict(),
  z.object({ kind: z.literal("order"), id: Id }).strict()
]);
export const KnowledgeSearchInput = z.object({ question: z.string().trim().min(1).max(1000), categoryId: Id,
  references: z.array(KnowledgeObjectReference).max(10), limit: pageLimit }).strict();
export const KnowledgeProjection = z.enum(["public", "client", "enterprise", "government", "operations"]);
export const KnowledgeSelection = z.object({ categoryId: Id, bindingRevision: PlatformId, projection: KnowledgeProjection,
  documents: z.array(z.object({ documentId: PlatformId, documentVersion: PlatformId, aclRevision: Revision }).strict()).min(1).max(50) }).strict();
/** 这是C06 document来源的本Core租户投影，不接收任意URL或可执行正文。 */
export const KnowledgeDocumentSource = z.object({ kind: z.literal("document"), documentId: PlatformId, documentVersion: PlatformId,
  chunkId: PlatformId, aclRevision: Revision, scope: z.object({ kind: z.literal("tenant"), tenantId: PlatformId }).strict(),
  locator: z.discriminatedUnion("kind", [z.object({ kind: z.literal("page"), page: z.number().int().min(1), paragraph: z.number().int().min(1) }).strict(),
    z.object({ kind: z.literal("section"), sectionId: PlatformId, paragraph: z.number().int().min(1) }).strict()]) }).strict();
const snippet = z.object({ source: KnowledgeDocumentSource, title: z.string().min(1).max(256), excerpt: z.string().min(1).max(2000),
  validFrom: z.string().datetime(), validUntil: z.string().datetime().nullable(), trust: z.literal("untrusted_data") }).strict();
export const KnowledgeSearchOutput = z.object({ status: z.enum(["ready", "no_results", "not_ready", "failed", "unavailable", "not_connected"]),
  projection: KnowledgeProjection.nullable(), bindingRevision: PlatformId.nullable(), matches: z.array(snippet).max(20),
  missing: z.array(z.enum(["knowledge_ports", "category_source_binding", "current_source_access", "parsing", "not_indexed", "parse_failed", "index_failed", "matching_excerpt"])).max(8),
  manualEntry: CommonManualEntry }).strict();

export type KnowledgeSearchInput = z.infer<typeof KnowledgeSearchInput>;
export type KnowledgeSearchOutput = z.infer<typeof KnowledgeSearchOutput>;
export type KnowledgeDocumentSource = z.infer<typeof KnowledgeDocumentSource>;
