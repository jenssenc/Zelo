/** 政策未提交的人工接管依据；不复制自动化状态，也不授予重发或原业务写权。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { TransportEvidence, TransportRevision } from "../transport-resources/contracts";
import { PolicyDefinition, PolicyEvaluation, PolicyLocator, PolicyQuery } from "./policy-contracts";
const At = z.string().datetime();
export const PolicyInterventionReason = z.enum(["scope_changed", "quota_exceeded", "source_unavailable", "safety_changed", "authority_revoked", "policy_conflict"]);
export const PolicyDifference = z.object({ field: z.string().min(1).max(100), expected: TransportEvidence, actual: TransportEvidence }).strict();
export const PolicyInterventionCandidate = z.object({ policyId: Id, revision: TransportRevision, definition: PolicyDefinition,
  evaluation: PolicyEvaluation, reasons: z.array(PolicyInterventionReason).min(1).max(6), differences: z.array(PolicyDifference).max(100),
  assignedUserId: PlatformId, assignment: z.enum(["responsible", "escalation"]), assignmentActive: z.boolean(), stoppedRevision: TransportRevision.nullable() }).strict();
export const PolicyIntervention = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: TransportRevision,
  operationId: Id, locator: PolicyLocator, intentKey: z.string().min(1).max(160).nullable(), execution: z.object({ actionKey: z.string().min(1).max(160), executionId: Id, ruleId: Id, ruleVersion: TransportRevision }).strict(),
  state: z.enum(["open", "acknowledged"]), candidates: z.array(PolicyInterventionCandidate).min(1).max(1000), createdAt: At,
  createdBy: PlatformId, updatedAt: At, acknowledgement: z.object({ userId: PlatformId, at: At, evidence: TransportEvidence }).strict().nullable(),
  allowedActions: z.array(z.enum(["acknowledge", "inspect_original", "revise_policy", "use_original_process"])).min(1).max(4) }).strict();
export type PolicyIntervention = z.infer<typeof PolicyIntervention>;
export const PolicyInterventionReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, interventionId: Id,
  revision: TransportRevision, state: PolicyIntervention.shape.state, action: z.enum(["refer_policy", "acknowledge_policy_intervention"]) }).strict();
export type PolicyInterventionReceipt = z.infer<typeof PolicyInterventionReceipt>;
export const PolicyInterventionLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: PolicyInterventionReceipt }).strict()]);
export const AcknowledgePolicyIntervention = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const PolicyInterventionQuery = PolicyQuery;
export const PolicyInterventionPage = z.object({ rows: z.array(PolicyIntervention), total: z.number().int().min(0) }).strict();
