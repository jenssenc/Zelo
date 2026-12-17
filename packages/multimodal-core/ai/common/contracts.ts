/** MM21四项R0工具的闭合业务合同；身份、Native、授权和原Task引用不从模型输入取得。 */
import { z } from "zod";
import { Id, PlatformId, Revision, EnterpriseState } from "../../src/enterprise-contracts";
import { MemberRole, OperationReceiptLookup } from "../../src/contracts";
import { CustomerMemberRole, PartyState } from "../../src/directory-contracts";
import { CustomerSettlementReceiptLookupSchema } from "../../src/settlements/customer-contracts";
import { CustomerInvoiceReceiptLookupSchema } from "../../src/invoices/customer-contracts";
import { CustomerBenefitsReceiptSchema } from "../../src/benefits/receipts";
import { ExceptionsReceiptLookup } from "../../src/exceptions/contracts";
import { CommonManualEntry } from "../../src/knowledge-bindings/reference-contracts";
export { CommonManualEntry, KnowledgeObjectReference, KnowledgeSearchInput, KnowledgeProjection, KnowledgeSelection,
  KnowledgeDocumentSource, KnowledgeSearchOutput } from "../../src/knowledge-bindings/reference-contracts";

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const page = { offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(20).default(10) };
export const PartyIdentity = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("id"), id: Id }).strict(),
  z.object({ kind: z.literal("name"), value: z.string().trim().min(2).max(160) }).strict(),
  z.object({ kind: z.literal("registration_code"), value: z.string().regex(/^[0-9A-HJ-NPQRTUWXY]{18}$/u) }).strict()
]);
export const PartyResolveInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("enterprise"), identity: PartyIdentity, ...page }).strict(),
  z.object({ kind: z.literal("customer"), enterpriseId: Id, identity: PartyIdentity, ...page }).strict(),
  z.object({ kind: z.literal("carrier"), enterpriseId: Id, identity: PartyIdentity, ...page }).strict()
]);
export const PartyCandidate = z.object({ kind: z.enum(["enterprise", "customer", "carrier"]), id: Id, enterpriseId: Id.nullable(),
  legalName: z.string().min(1).max(160), registrationCode: z.string().max(40).nullable(), entityKind: z.enum(["organization", "individual"]),
  state: z.union([EnterpriseState, PartyState]), revision: Revision, updatedAt: z.string().datetime() }).strict();
export const PartyResolveOutput = z.object({ status: z.enum(["candidates", "no_candidates", "not_connected"]), candidates: z.array(PartyCandidate).max(20),
  offset: count, limit: z.number().int().min(1).max(20), total: count.nullable(), hasMore: z.boolean(),
  selection: z.literal("explicit_selection_required"), missing: z.array(z.enum(["client_party_projection"])).max(1), manualEntry: CommonManualEntry }).strict();

const receiptReference = { operationId: Id };
const ref = <D extends string>(domain: D) => z.object({ domain: z.literal(domain), ...receiptReference }).strict();
const customerRef = <D extends string>(domain: D) => ref(domain).extend({ enterpriseId: Id, customerId: Id }).strict();
export const OperationReceiptInput = z.discriminatedUnion("domain", [
  ref("core"), ref("orders"), ref("messages"), ref("support"), ref("subscription"), ref("address"), ref("account"), ref("portal"),
  customerRef("settlements"), customerRef("invoices"), customerRef("benefits"),
  z.object({ domain: z.literal("exceptions"), ...receiptReference, enterpriseId: Id.nullable() }).strict()
]);
// 原结果schema直接复用；不以通用JSON或重新计算的业务成功摘要替代原收据。
export const CommonOriginalReceipt = z.union([OperationReceiptLookup, CustomerSettlementReceiptLookupSchema, CustomerInvoiceReceiptLookupSchema,
  z.object({ status: z.literal("recorded"), action: z.enum(["claim", "exchange"]), receipt: CustomerBenefitsReceiptSchema }).strict(), ExceptionsReceiptLookup]);
export const OperationReceiptOutput = z.object({ status: z.enum(["recorded", "unavailable"]), operationId: Id,
  original: CommonOriginalReceipt, evidence: z.enum(["original_record", "unresolved"]),
  missing: z.array(z.enum(["original_receipt_not_available", "domain_receipt_source", "bounded_result_projection"])).max(3),
  retry: z.literal("read_original_reference_only"), manualEntry: CommonManualEntry }).strict();

/** 只准备已登记的Core权限差异；不接受通配符、租户超级权限或Agent定义名作为角色。 */
export const PREPARABLE_PERMISSION_CODES = ["multimodal:enterprise:read", "multimodal:members:read", "multimodal:members:manage",
  "multimodal:parties:read", "multimodal:parties:manage", "multimodal:customer-members:read", "multimodal:customer-members:manage",
  "multimodal:qualifications:read", "multimodal:qualifications:manage", "multimodal:accounts:read", "multimodal:accounts:manage",
  "multimodal:orders:read", "multimodal:orders:self", "multimodal:settlements:read", "multimodal:settlements:self", "multimodal:invoices:read",
  "multimodal:invoices:self", "multimodal:reporting:read", "multimodal:messages:read", "multimodal:support:read"] as const;
export const PreparablePermission = z.enum(PREPARABLE_PERMISSION_CODES);
const change = { targetUserId: PlatformId, expectedRelationRevision: count, reason: z.string().trim().min(1).max(1000),
  permissions: z.object({ add: z.array(PreparablePermission).max(20), remove: z.array(PreparablePermission).max(20) }).strict() };
export const PermissionChangeInput = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("enterprise_member"), enterpriseId: Id, ...change, desired: z.object({ role: MemberRole, active: z.boolean() }).strict() }).strict(),
  z.object({ scope: z.literal("customer_member"), enterpriseId: Id, customerId: Id, ...change, desired: z.object({ role: CustomerMemberRole, active: z.boolean() }).strict() }).strict()
]);
export const PermissionIdentitySnapshot = z.object({ tenantId: PlatformId, userId: PlatformId, audience: z.enum(["operator", "client"]),
  sourceRevision: PlatformId, active: z.boolean(), mustChangePassword: z.boolean(), coreAssigned: z.boolean(),
  roleIds: z.array(PlatformId).max(20), effectivePermissions: z.array(PreparablePermission).max(20),
  inspectedPermissions: z.array(PreparablePermission).max(20),
  managementEntries: z.array(z.enum(["/tenant/accounts", "/tenant/roles"])).max(2) }).strict();
const relation = z.object({ role: z.union([MemberRole, CustomerMemberRole]), active: z.boolean(), revision: count }).strict();
export const PermissionTaskImpact = z.discriminatedUnion("status", [
  z.object({ status: z.literal("available"), taskIds: z.array(PlatformId).max(20), truncated: z.boolean(), sourceRevision: PlatformId }).strict(),
  z.object({ status: z.literal("not_connected") }).strict()
]);
export const PermissionChangeOutput = z.object({ status: z.enum(["prepared", "not_connected", "unavailable"]), persisted: z.literal(false), executable: z.literal(false),
  identityRevision: PlatformId.nullable(), relation: relation.nullable(), desired: relation.omit({ revision: true }).nullable(),
  difference: z.object({ add: z.array(PreparablePermission).max(20), remove: z.array(PreparablePermission).max(20), relationChanged: z.boolean() }).strict().nullable(),
  impacts: z.array(z.enum(["current_tasks_require_reauthorization", "business_relationship_only", "last_administrator_requires_review", "account_not_ready", "permission_scope_requires_manual_review"])).max(5),
  tasks: PermissionTaskImpact, reviewOwners: z.array(PlatformId).max(20), materials: z.object({ targetUserId: PlatformId, enterpriseId: Id,
    customerId: Id.nullable(), reason: z.string().min(1).max(1000), identityRoleIds: z.array(PlatformId).max(20) }).strict().nullable(),
  missing: z.array(z.enum(["target_identity_permission_read", "current_identity_access", "task_impact_read", "bounded_member_read"])).max(4),
  manualEntry: CommonManualEntry, identityEntries: z.array(CommonManualEntry).max(2) }).strict();

export type PartyResolveInput = z.infer<typeof PartyResolveInput>;
export type PermissionChangeInput = z.infer<typeof PermissionChangeInput>;
export type CommonToolCode = "multimodal.knowledge.search" | "multimodal.party.resolve" | "multimodal.operation.receipt" | "multimodal.permission.change.prepare";
