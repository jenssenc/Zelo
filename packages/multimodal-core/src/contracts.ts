/** 多式联运主体入驻合同。企业属于现有市级租户，不创建租户、公共账号或资金账户。 */
import { ProcurementReceivableReceipt } from "./settlements/procurement-receivables/contracts";
import { AdditionalChargeReceipt } from "./settlements/additional-charge-bases/contracts";
import { z } from "zod";
import { PlanEtaReceipt } from "./optimization/eta-contracts";
import { OptimizationReceiptSchema, type OptimizationPermission } from "./optimization/contracts";
import { PolicyReceiptSchema } from "./optimization/policy-contracts";
import { PolicyInterventionReceipt } from "./optimization/policy-intervention-contracts";
import { CapacityForecastReceipt } from "./optimization/forecast-contracts";
import { RouteSearchReceipt } from "./optimization/route-contracts";
import { RoutePlanReceipt } from "./optimization/route-plan-contracts";
import { RoutePreferenceReceipt } from "./optimization/route-preference-contracts";
import { CarrierReceipt, type CarrierPermission } from "./integrations/carriers/contracts";
import { PaymentIntegrationReceipt, type PaymentIntegrationPermission } from "./integrations/payments/contracts";
import { MerchantVerificationReceipt } from "./integrations/merchant-verification/contracts";
import { PublishingReceipt, type PublishingPermission } from "./communications/publishing/contracts";
import { SupportReplyDraftReceipt } from "./communications/support-drafts/contracts";
import { SmsReceipt } from "./communications/delivery/contracts";
import { BindingReceipt } from "./knowledge-bindings/contracts";
import { PortalReceipt, type PortalPermission } from "./portal/contracts";
import { ProfileReceipt, type ProfilePermission } from "./customer-profile/contracts";
import { PartySchema, QualificationSchema, AccountSchema, CustomerMemberSchema } from "./directory-contracts";
import { BillingResultSchema, type BillingPermission } from "./billing/contracts";
import { TransportReceiptSchema, type TransportPermission } from "./transport-resources/contracts";
import { SafetyReceiptSchema, type ResourceSafetyPermission } from "./resource-safety/contracts";
import { CommunicationReceipt, type CommunicationPermission } from "./communications/contracts";
import { BenefitsResultSchema, type BenefitsPermission } from "./benefits/contracts";
import { Id, PlatformId, Revision, EnterpriseState, EnterpriseFields, EnterpriseSchema } from "./enterprise-contracts";
import { OrdersReceiptSchema, type OrderPermission } from "./orders/contracts";
import { PlansReceiptSchema, type PlanPermission } from "./transport-plans/contracts";
import { ProjectPlansReceiptSchema } from "./transport-plans/project-contracts";
import { WaybillReceiptSchema, type WaybillPermission } from "./waybills/contracts";
import { HandoversReceiptSchema, type HandoverPermission } from "./handovers/contracts";
import { SettlementResultSchema, type SettlementPermission } from "./settlements/contracts";
import { InvoiceResultSchema, type InvoicePermission } from "./invoices/contracts";
import { ReportingResultSchema, type ReportingPermission } from "./reporting/contracts";
import { ContainerReceiptSchema } from "./handovers/containers/contracts";
import { OperationsCaseDraftReceipt } from "./reporting/operations-cases/contracts";
import { RefundApplicationReceiptView } from "./settlements/refund-applications/contracts";
import { PrepaidReceipt } from "./settlements/prepaid-balances/contracts";
import { StatementDisputePublicReceipt } from "./settlements/statement-disputes/contracts";
import { ExceptionsReceiptSchema, type ExceptionPermission } from "./exceptions/contracts";
import { ClaimAccountingReceipt } from "./settlements/claim-accounting/contracts";
import { TransportEventDraftReceipt } from "./waybills/event-drafts/contracts";
import { CarrierConnectionScopeReceipt } from "./integrations/carrier-webhook-management/connection-scopes/contracts";
import { DirectCostBasisReceipt } from "./settlements/direct-cost-basis/contracts";
import { RefundChangeApprovalReceipt } from "./settlements/refund-change-approvals/contracts";
import { RevenueStageApprovalReceipt } from "./settlements/revenue-stage-approvals/contracts";
import { QuoteNegotiationReceipt } from "./quote-negotiation/contracts";
import { RefundFollowupReceipt } from "./settlements/refund-followups/contracts";
import { InvoiceRequestSplitReceipt } from "./invoices/request-splits/contracts";
export * from "./enterprise-contracts";
export * from "./directory-contracts";

export const MULTIMODAL_CORE_ID = "multimodal";
export const MULTIMODAL_CORE_VERSION = "0.1.0";
export { MULTIMODAL_DATA_VERSION, MULTIMODAL_DATA_READABLE } from "./data-contracts";
export const SubmitEnterprise = EnterpriseFields.extend({ operationId: Id }).strict();
export const ResubmitEnterprise = SubmitEnterprise.extend({ expectedRevision: Revision }).strict();
export const ReviewEnterprise = z.object({ operationId: Id, expectedRevision: Revision,
  decision: z.enum(["approve", "reject"]), note: z.string().trim().min(1).max(2000) }).strict();
export const ActivateEnterprise = z.object({ operationId: Id, expectedRevision: Revision,
  administratorId: PlatformId, evidence: z.string().trim().min(1).max(2000) }).strict();
export const SetEnterpriseAvailability = z.object({ operationId: Id, expectedRevision: Revision,
  enabled: z.boolean(), reason: z.string().trim().min(1).max(2000) }).strict();
export const EnterpriseQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20), state: EnterpriseState.optional(),
  search: z.string().trim().max(160).optional() }).strict();
export type EnterpriseQuery = z.infer<typeof EnterpriseQuery>;
export const EnterprisePage = z.object({ rows: z.array(EnterpriseSchema), total: z.number().int().min(0) }).strict();
export const MemberRole = z.enum(["administrator", "business", "dispatch", "operations", "finance"]);
export const EnterpriseMemberSchema = z.object({ enterpriseId: Id, userId: PlatformId, role: MemberRole,
  active: z.boolean(), evidence: z.string().min(1).max(2000), revision: Revision,
  updatedAt: z.string().datetime().nullable() }).strict();
export type EnterpriseMember = z.infer<typeof EnterpriseMemberSchema>;
export const SetEnterpriseMember = z.object({ operationId: Id, userId: PlatformId, role: MemberRole, active: z.boolean(),
  evidence: z.string().trim().min(1).max(2000), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();
export const EnterpriseMembers = z.array(EnterpriseMemberSchema);
export const ReceiptSchema = z.object({ operationId: Id, enterprise: EnterpriseSchema, member: EnterpriseMemberSchema.optional(), party: PartySchema.optional(),
  qualification: QualificationSchema.optional(), account: AccountSchema.optional(), customerMember: CustomerMemberSchema.optional(), billing: BillingResultSchema.optional(), benefits: BenefitsResultSchema.optional(), settlement: SettlementResultSchema.optional(), invoice: InvoiceResultSchema.optional(), reporting: ReportingResultSchema.optional() }).strict();
export type Receipt = z.infer<typeof ReceiptSchema>;
type RecordedReceipt = z.ZodObject<{ status: z.ZodLiteral<"recorded">; receipt: typeof ReceiptSchema }, "strict">;
type UnavailableReceipt = z.ZodObject<{ status: z.ZodLiteral<"unavailable"> }, "strict">;
export const ReceiptLookup: z.ZodDiscriminatedUnion<"status", [RecordedReceipt, UnavailableReceipt]> = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: ReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
/** 通用原号展示只去除内部办理人/请求指纹；人工范围仍由该域当前权限与批准来源核验。 */
export const CarrierConnectionScopePublicReceipt = CarrierConnectionScopeReceipt.omit({ actorId: true, fingerprint: true });
/** 公共节点没有企业；只在统一查询外层接入领域收据，不削弱原企业收据的主体要求。 */
const operationReceiptSchemas: readonly [
  typeof CarrierReceipt, typeof PaymentIntegrationReceipt, typeof MerchantVerificationReceipt, typeof ReceiptSchema,
  typeof TransportReceiptSchema, typeof SafetyReceiptSchema, typeof CommunicationReceipt, typeof OrdersReceiptSchema,
  typeof PlansReceiptSchema, typeof ProjectPlansReceiptSchema, typeof WaybillReceiptSchema, typeof HandoversReceiptSchema,
  typeof ContainerReceiptSchema, typeof ProfileReceipt, typeof PortalReceipt, typeof PublishingReceipt,
  typeof SupportReplyDraftReceipt, typeof OperationsCaseDraftReceipt, typeof RefundApplicationReceiptView, typeof PrepaidReceipt,
  typeof SmsReceipt, typeof BindingReceipt, typeof StatementDisputePublicReceipt, typeof ExceptionsReceiptSchema,
  typeof ClaimAccountingReceipt, typeof TransportEventDraftReceipt, typeof CarrierConnectionScopePublicReceipt, typeof InvoiceRequestSplitReceipt, typeof DirectCostBasisReceipt, typeof RefundFollowupReceipt, typeof ProcurementReceivableReceipt, typeof AdditionalChargeReceipt, typeof RefundChangeApprovalReceipt, typeof QuoteNegotiationReceipt, typeof RevenueStageApprovalReceipt, typeof PlanEtaReceipt,
  typeof OptimizationReceiptSchema, typeof PolicyReceiptSchema, typeof PolicyInterventionReceipt, typeof CapacityForecastReceipt, typeof RouteSearchReceipt, typeof RoutePlanReceipt, typeof RoutePreferenceReceipt
] = [CarrierReceipt, PaymentIntegrationReceipt, MerchantVerificationReceipt, ReceiptSchema, TransportReceiptSchema, SafetyReceiptSchema, CommunicationReceipt, OrdersReceiptSchema, PlansReceiptSchema, ProjectPlansReceiptSchema, WaybillReceiptSchema, HandoversReceiptSchema, ContainerReceiptSchema, ProfileReceipt, PortalReceipt, PublishingReceipt, SupportReplyDraftReceipt, OperationsCaseDraftReceipt, RefundApplicationReceiptView, PrepaidReceipt, SmsReceipt, BindingReceipt, StatementDisputePublicReceipt, ExceptionsReceiptSchema, ClaimAccountingReceipt, TransportEventDraftReceipt, CarrierConnectionScopePublicReceipt, InvoiceRequestSplitReceipt, DirectCostBasisReceipt, RefundFollowupReceipt, ProcurementReceivableReceipt, AdditionalChargeReceipt, RefundChangeApprovalReceipt, QuoteNegotiationReceipt, RevenueStageApprovalReceipt, PlanEtaReceipt, OptimizationReceiptSchema, PolicyReceiptSchema, PolicyInterventionReceipt, CapacityForecastReceipt, RouteSearchReceipt, RoutePlanReceipt, RoutePreferenceReceipt];
type OperationReceipt = z.infer<(typeof operationReceiptSchemas)[number]>;
export const OperationReceiptLookup: z.ZodType<{ status: "recorded"; receipt: OperationReceipt } | { status: "unavailable" }, z.ZodTypeDef, unknown> = z.discriminatedUnion("status", [
   z.object({ status: z.literal("recorded"), receipt: z.union(operationReceiptSchemas) }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export type Permission = "enterprise:read" | "enterprise:submit" | "onboarding:review" | "onboarding:activate" | "onboarding:suspend"
  | "members:read" | "members:manage" | "parties:read" | "parties:manage" | "qualifications:read" | "qualifications:manage"
  | "accounts:read" | "accounts:manage" | "customer-members:read" | "customer-members:manage" | "operations:read" | "platform-operations:read"
  | CarrierPermission | PaymentIntegrationPermission | TransportPermission | BillingPermission | ResourceSafetyPermission | CommunicationPermission | BenefitsPermission | OrderPermission | PlanPermission | WaybillPermission | HandoverPermission | SettlementPermission | InvoicePermission | ReportingPermission | ProfilePermission | PortalPermission | PublishingPermission | ExceptionPermission | OptimizationPermission | import("./optimization/policy-contracts").PolicyPermission;
export class MultimodalError extends Error {
  constructor(readonly code: "denied" | "not_found" | "revision_conflict" | "state_conflict" | "operation_conflict", message: string) { super(message); }
}
