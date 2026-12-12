/** 有限政策保存企业明确范围；模型只拟稿/模拟，启用须原有权人和正式持久委托同时可核。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { BillingMoney } from "../billing/contracts";
import { CargoQuantityUnit } from "../orders/contracts";
import { TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
const At = z.string().datetime(), Text = z.string().trim().min(1).max(160), Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const POLICY_PERMISSIONS = ["optimization:policy-read", "optimization:policy-manage", "optimization:policy-approve", "optimization:policy-pause"] as const;
export type PolicyPermission = typeof POLICY_PERMISSIONS[number];
export const PolicyAction = z.enum(["quote.issue", "order.accept", "commission.accept", "plan.confirm", "waybill.create", "waybill.assign"]);
export type PolicyAction = z.infer<typeof PolicyAction>;
export const PolicyParty = z.object({ kind: z.enum(["account", "enterprise", "party"]), id: Id }).strict();
export const PolicyObject = z.object({ kind: z.enum(["inquiry", "quote", "order", "commission", "plan", "project_plan", "waybill"]), id: Id, revision: TransportRevision }).strict();
export const PolicyRule = z.object({ kind: z.enum(["price", "tax", "benefit"]), id: Id, version: TransportRevision }).strict();
export const PolicyPeriod = z.object({ from: At, until: At }).strict();
export const PolicyLimit = z.object({ amount: BillingMoney, quantity: TransportQuantity, count: z.number().int().min(1).max(1000000) }).strict();
export type PolicyLimit = z.infer<typeof PolicyLimit>;
export const PolicyOptionalRules = z.discriminatedUnion("status", [
  z.object({ status: z.literal("required"), rules: z.array(PolicyRule).min(1).max(50) }).strict(),
  z.object({ status: z.literal("not_applicable"), evidence: TransportEvidence }).strict()
]);
export const PolicyResourceScope = z.discriminatedUnion("status", [
  z.object({ status: z.literal("required"), resources: z.array(TransportReference).min(1).max(500), personnel: z.array(TransportReference).max(100),
    schedules: z.array(TransportReference).max(100) }).strict(),
  z.object({ status: z.literal("not_applicable"), evidence: TransportEvidence }).strict()
]);
export const PolicyDefinition = z.object({ name: Text, validFrom: At, validUntil: At, timeZone: z.string().trim().min(1).max(100),
  priority: z.number().int().min(0).max(1000000), responsibilityRole: z.enum(["administrator", "dispatch", "operations"]), responsibleUserId: PlatformId,
  actions: z.array(PolicyAction).min(1).max(6), triggerTypes: z.array(Text).min(1).max(20), maximumEventAgeMinutes: z.number().int().min(1).max(43200),
  counterparties: z.array(PolicyParty).min(1).max(500), routes: z.array(TransportReference).min(1).max(100), nodes: z.array(TransportReference).min(2).max(200),
  modes: z.array(TransportMode).min(1).max(4), cargoClasses: z.array(Text).min(1).max(100), quantityUnit: CargoQuantityUnit,
  minimumQuantity: TransportQuantity, maximumQuantity: TransportQuantity, serviceFrom: At, serviceUntil: At, maximumTransitMinutes: z.number().int().min(1).max(525600),
  pricing: z.object({ currency: z.literal("CNY"), minimumAmount: BillingMoney, maximumAmount: BillingMoney, rules: PolicyOptionalRules,
    margin: z.discriminatedUnion("status", [z.object({ status: z.literal("required"), minimumGrossMarginBps: z.number().int().min(0).max(10000) }).strict(),
      z.object({ status: z.literal("not_applicable"), evidence: TransportEvidence }).strict()]) }).strict(),
  perAction: z.array(z.object({ action: PolicyAction, perOrder: PolicyLimit, perPeriod: PolicyLimit }).strict()).min(1).max(6),
  businessPerOrder: PolicyLimit, businessPerPeriod: PolicyLimit, periods: z.array(PolicyPeriod).min(1).max(366), resources: PolicyResourceScope,
  hosting: z.discriminatedUnion("system", [z.object({ system: z.literal("core") }).strict(),
    z.object({ system: z.literal("tms"), interfaceId: Id, version: TransportRevision }).strict()]),
  notification: z.discriminatedUnion("status", [z.object({ status: z.literal("required"), templateId: Id, version: TransportRevision,
    audience: z.enum(["customer", "counterparty", "enterprise"]), channel: z.enum(["in_app", "sms", "email"]) }).strict(),
    z.object({ status: z.literal("not_applicable"), evidence: TransportEvidence }).strict()]),
  escalation: z.object({ userId: PlatformId, on: z.array(z.enum(["unknown", "scope_changed", "quota_exceeded", "source_unavailable", "safety_changed", "authority_revoked"])).min(1).max(6),
    pauseOn: z.array(z.enum(["unknown", "scope_changed", "quota_exceeded", "source_unavailable", "safety_changed", "authority_revoked"])).max(6), evidence: TransportEvidence }).strict()
}).strict();
export type PolicyDefinition = z.infer<typeof PolicyDefinition>;
export const PolicyLocator = z.object({ action: PolicyAction, object: PolicyObject, eventId: Id }).strict();
export type PolicyLocator = z.infer<typeof PolicyLocator>;
/** 仅原来源参加者产生，HTTP不得接受它作为审批或执行输入。 */
export const PolicyFacts = z.object({ tenantId: PlatformId, enterpriseId: Id, locator: PolicyLocator, observedAt: At,
  event: z.object({ type: Text, occurredAt: At, operationId: Id }).strict(), businessKey: Text, intentKey: Text, inputHash: Hash,
  counterpart: PolicyParty, route: TransportReference, nodes: z.array(TransportReference).min(2).max(200), mode: TransportMode,
  cargoClasses: z.array(Text).min(1).max(100), quantityUnit: CargoQuantityUnit, quantity: TransportQuantity,
  from: At, until: At, amount: BillingMoney, cost: BillingMoney.nullable(), rules: z.array(PolicyRule).max(50),
  resources: z.array(TransportReference).max(500), personnel: z.array(TransportReference).max(100), schedules: z.array(TransportReference).max(100),
  hosting: PolicyDefinition.shape.hosting, gates: z.object({ currentObject: z.boolean(), contract: z.boolean(), authority: z.boolean(), capacity: z.boolean(),
    cargo: z.boolean(), qualifications: z.boolean(), safety: z.boolean(), signaturePayment: z.boolean(), customerPromiseUnchanged: z.boolean() }).strict(),
  evidence: TransportEvidence }).strict();
export type PolicyFacts = z.infer<typeof PolicyFacts>;
export const PolicyIssue = z.object({ code: Text, message: TransportEvidence }).strict();
export type PolicyIssue = z.infer<typeof PolicyIssue>;
/** 原占额的人工接管只记录核对责任，不批准重发、释放额度或改写业务结果。 */
export const PolicyUsageReview = z.object({ reason: z.literal("unknown"), assignedUserId: PlatformId, openedAt: At,
  evidence: TransportEvidence, acknowledgement: z.object({ userId: PlatformId, at: At, evidence: TransportEvidence }).strict().nullable(),
  resolvedAt: At.nullable() }).strict();
export const PolicyUsage = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, policyId: Id, policyRevision: TransportRevision, revision: TransportRevision,
  action: PolicyAction, operationId: Id, intentKey: Text, businessKey: Text, inputHash: Hash, object: PolicyObject, eventId: Id,
  execution: z.object({ actionKey: Text, executionId: Id, ruleId: Id, ruleVersion: TransportRevision }).strict(),
  period: PolicyPeriod, quantityUnit: CargoQuantityUnit, amount: BillingMoney, quantity: TransportQuantity,
  state: z.enum(["pending", "unknown", "recorded", "not_submitted"]), originalReference: z.object({ kind: Text, id: Text }).strict().nullable(),
  stoppedPolicyRevision: TransportRevision.nullable(), review: PolicyUsageReview.nullable().default(null), createdAt: At, updatedAt: At, evidence: TransportEvidence }).strict();
export type PolicyUsage = z.infer<typeof PolicyUsage>;
const ObservationLimit = PolicyLimit.extend({ count: z.number().int().min(0).max(1000000) });
export const PolicyEvaluation = z.object({ locator: PolicyLocator, facts: PolicyFacts.nullable(), issues: z.array(PolicyIssue).max(100),
  eligible: z.boolean(), evaluatedAt: At, inputHash: Hash.nullable(), period: PolicyPeriod.nullable(),
  usage: z.object({ business: ObservationLimit, action: ObservationLimit }).strict(), remaining: z.object({ business: ObservationLimit, action: ObservationLimit }).strict().nullable()
}).strict();
export type PolicyEvaluation = z.infer<typeof PolicyEvaluation>;
export const PolicySimulation = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, policyId: Id, policyRevision: TransportRevision,
  definitionHash: Hash, createdAt: At, createdBy: PlatformId, samples: z.array(PolicyEvaluation).min(1).max(20), evidence: TransportEvidence }).strict();
export type PolicySimulation = z.infer<typeof PolicySimulation>;
export const PolicyApproval = z.object({ userId: PlatformId, at: At, simulationId: Id, definitionHash: Hash, authorityRevision: Text, delegationReference: Text,
  evidence: TransportEvidence }).strict();
export const PolicySchema = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: TransportRevision, version: TransportRevision,
  state: z.enum(["draft", "pending_review", "enabled", "paused", "expired", "revoked"]), definition: PolicyDefinition,
  approval: PolicyApproval.nullable(), lastSimulationId: Id.nullable(), createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At,
  evidence: TransportEvidence }).strict();
export type CarrierPolicy = z.infer<typeof PolicySchema>;
export const SavePolicy = z.object({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0), definition: PolicyDefinition, evidence: TransportEvidence }).strict();
export const PolicyCommand = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const SimulatePolicy = PolicyCommand.extend({ samples: z.array(PolicyLocator).min(1).max(20) }).strict();
export const ActivatePolicy = PolicyCommand.extend({ simulationId: Id }).strict();
export const PolicyUsageCommand = PolicyCommand.extend({ originalOperationId: Id, expectedUsageRevision: TransportRevision }).strict();
export const PolicyUsageReference = z.object({ id: Id, revision: TransportRevision, originalOperationId: Id, state: PolicyUsage.shape.state }).strict();
export const PolicyReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, policyId: Id, revision: TransportRevision,
  state: PolicySchema.shape.state, action: z.enum(["save_policy", "simulate_policy", "submit_policy", "enable_policy", "resume_policy", "pause_policy", "revoke_policy", "reconcile_usage", "acknowledge_usage"]),
  simulationId: Id.nullable(), usage: PolicyUsageReference.optional() }).strict();
export type PolicyReceipt = z.infer<typeof PolicyReceiptSchema>;
export const PolicyReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: PolicyReceiptSchema }).strict()]);
export const PolicyQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type PolicyQuery = z.infer<typeof PolicyQuery>;
export const PolicyPage = z.object({ rows: z.array(PolicySchema), total: z.number().int().min(0) }).strict();
export const PolicyStatus = z.object({ policy: PolicySchema, effectiveState: PolicySchema.shape.state, automation: z.enum(["not_connected", "available"]),
  detailsAccess: z.enum(["available", "not_connected", "restricted"]), simulation: PolicySimulation.nullable(), usage: z.array(PolicyUsage).max(10000).nullable() }).strict();
export type PolicyStatus = z.infer<typeof PolicyStatus>;

/** 仅原政策占额观察；不可读业务引用保持null，计数不等于业务已回滚或额度已释放。 */
export const PolicyPausePending = PolicyUsage.pick({ id: true, revision: true, policyRevision: true, operationId: true, action: true, object: true,
  eventId: true, originalReference: true, review: true }).extend({ state: z.enum(["pending", "unknown"]) }).strict();
export const PolicyPauseImpact = z.object({ policyId: Id, throughPolicyRevision: TransportRevision, currentPolicyRevision: TransportRevision,
  currentState: PolicySchema.shape.state, effectiveState: PolicySchema.shape.state, observedAt: At,
  detailsAccess: z.enum(["available", "not_connected", "restricted"]), totalUnsettled: z.number().int().min(0),
  counts: z.object({ pending: z.number().int().min(0), unknown: z.number().int().min(0) }).strict(),
  pending: z.array(PolicyPausePending).max(50).nullable(), truncated: z.boolean() }).strict();
export type PolicyPauseImpact = z.infer<typeof PolicyPauseImpact>;
export const PolicyPauseOutcome = z.object({ receipt: PolicyReceiptSchema, impact: PolicyPauseImpact }).strict();
export type PolicyPauseOutcome = z.infer<typeof PolicyPauseOutcome>;
