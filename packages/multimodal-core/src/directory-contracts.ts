/** 客户、合作承运商、人工核验账户及资格合同；与公共账号、支付通道分开，不据同名自动合并。 */
import { z } from "zod";
const Id = z.string().uuid(), UserId = z.string().min(1).max(191), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const ExpectedRevision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
export const Evidence = z.string().trim().min(1).max(2000);
export const BusinessScope = z.enum(["road", "rail", "water", "air", "warehouse", "customs", "handling", "dangerous-goods"]);
export const BusinessScopes = z.array(BusinessScope).max(8).refine(value => new Set(value).size === value.length, "业务范围不能重复");
export const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`); return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "日期无效");
const common = { id: Id, tenantId: UserId, enterpriseId: Id, revision: Revision, createdBy: UserId, updatedBy: UserId,
  createdAt: z.string().datetime(), updatedAt: z.string().datetime() };
export const PartyKind = z.enum(["customer", "carrier"]);
export const PartyState = z.enum(["draft", "active", "inactive", "deleted"]);
export const PartyFields = z.object({ kind: PartyKind, entityKind: z.enum(["organization", "individual"]),
  legalName: z.string().trim().min(2).max(160), registrationCode: z.string().regex(/^[0-9A-HJ-NPQRTUWXY]{18}$/).nullable(),
  contactName: z.string().trim().min(1).max(80), contactPhone: z.string().trim().min(5).max(40),
  address: z.string().trim().min(1).max(500), serviceScopes: BusinessScopes, evidence: Evidence }).strict();
export const PartySchema = PartyFields.extend({ ...common, state: PartyState, linkedEnterpriseId: Id.nullable(),
  linkageEvidence: Evidence.nullable(), activatedAt: z.string().datetime().nullable(), source: z.literal("manual") }).strict();
export type Party = z.infer<typeof PartySchema>;
export const SaveParty = PartyFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: ExpectedRevision,
  application: z.object({applicationNo:Id,revision:Revision}).strict().optional() }).strict();
export const PartyDecision = z.object({ operationId: Id, expectedRevision: Revision, state: z.enum(["active", "inactive", "deleted"]), evidence: Evidence }).strict();
export const LinkCarrier = z.object({ operationId: Id, expectedRevision: Revision, linkedEnterpriseId: Id, evidence: Evidence }).strict();
export const LinkCustomer = LinkCarrier;
export const PartyQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  kind: PartyKind, search: z.string().trim().max(160).optional(), state: z.enum(["draft", "active", "inactive"]).optional() }).strict();
export type PartyQuery = z.infer<typeof PartyQuery>;
export const PartyPage = z.object({ rows: z.array(PartySchema), total: z.number().int().min(0) }).strict();
const subject = { partyId: Id.nullable() }; // null明确表示本企业法律主体。
export const QualificationFields = z.object({ ...subject, category: z.enum(["business-license", "transport", "service", "special-cargo", "insurance", "other"]),
  title: z.string().trim().min(1).max(160), certificateNumber: z.string().trim().min(1).max(160), issuer: z.string().trim().min(1).max(160),
  scopes: BusinessScopes, validFrom: DateOnly, validUntil: DateOnly.nullable(), validityNote: z.string().trim().max(500), evidence: Evidence }).strict();
export const QualificationSchema = QualificationFields.extend({ ...common, state: z.enum(["draft", "verified", "revoked"]),
  verifiedBy: UserId.nullable(), verifiedAt: z.string().datetime().nullable(), verificationEvidence: Evidence.nullable() }).strict();
export type Qualification = z.infer<typeof QualificationSchema>;
export const QualificationView = QualificationSchema.extend({ validity: z.enum(["unverified", "valid", "not-yet-valid", "expired", "revoked"]) }).strict();
export const SaveQualification = QualificationFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: ExpectedRevision }).strict();
export const VerifyQualification = z.object({ operationId: Id, expectedRevision: Revision, decision: z.enum(["verify", "revoke"]), evidence: Evidence }).strict();
export const AccountFields = z.object({ ...subject, accountName: z.string().trim().min(2).max(160), bankName: z.string().trim().min(1).max(160),
  accountNumber: z.string().trim().min(5).max(80), currency: z.string().regex(/^[A-Z]{3}$/), evidence: Evidence }).strict();
export const AccountSchema = AccountFields.extend({ ...common, state: z.enum(["draft", "verified", "disabled"]),
  verifiedBy: UserId.nullable(), verifiedAt: z.string().datetime().nullable(), verificationEvidence: Evidence.nullable(),
  channelStatus: z.literal("not_connected") }).strict();
export type SettlementAccount = z.infer<typeof AccountSchema>;
export const SaveAccount = AccountFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: ExpectedRevision }).strict();
export const VerifyAccount = z.object({ operationId: Id, expectedRevision: Revision, decision: z.enum(["verify", "disable"]), evidence: Evidence }).strict();
export const CustomerMemberRole = z.enum(["administrator", "business", "finance", "viewer"]);
export const CustomerLinkNumber = z.string().regex(/^KH[A-F0-9]{16}$/);
const CustomerLink = z.object({ number: CustomerLinkNumber, partyRevision: Revision }).strict();
export const CustomerMemberSchema = z.object({ enterpriseId: Id, partyId: Id, userId: UserId, role: CustomerMemberRole, active: z.boolean(),
  evidence: Evidence, revision: Revision, updatedBy: UserId, updatedAt: z.string().datetime(), link: CustomerLink.optional(),
  organizationDecision: z.object({ basis: z.string().regex(/^[a-f0-9]{64}$/), administratorRevision: Revision,
    partyRevision: Revision }).strict().optional() }).strict();
export type CustomerMember = z.infer<typeof CustomerMemberSchema>;
export const SetCustomerMember = z.object({ operationId: Id, userId: UserId, role: CustomerMemberRole, active: z.boolean(),
  evidence: Evidence, expectedRevision: ExpectedRevision, link: CustomerLink.optional() }).strict();
export const SubjectQuery = z.object({ partyId: Id.optional() }).strict();
