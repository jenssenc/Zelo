/** 保单是原件登记与覆盖范围证据，不表示本系统已向保险人投保、承保或自动裁决理赔。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { BillingMoney } from "../billing/contracts";
import { CargoLine, PlanSegment } from "../transport-plans/contracts";
import { TransportEvidence as Evidence, TransportRevision as Revision } from "../transport-resources/contracts";
const At = z.string().datetime(), title = z.string().trim().min(1).max(160);
export const InsuranceParty = z.object({ legalName: title, identityEvidence: Evidence }).strict();
export const InsurancePlanBasis = z.object({ kind: z.enum(["contract", "project"]), id: Id, revision: Revision, version: Revision,
  segments: z.array(PlanSegment).min(1).max(100) }).strict();
export const PolicyFields = z.object({ policyNumber: title, insurer: InsuranceParty, policyholder: InsuranceParty, insured: InsuranceParty,
  currency: z.literal("CNY"), insuredValue: BillingMoney, validFrom: At, validUntil: At, issuedAt: At,
  insuranceType: title, deductible: Evidence, exclusions: Evidence, claimInstructions: Evidence, policyEvidence: Evidence }).strict();
export const InsurancePolicySchema = PolicyFields.extend({ id: Id, tenantId: PlatformId, enterpriseId: Id, operatorEnterpriseId: Id,
  orderId: Id, customerUserId: PlatformId, projectId: Id.optional(), revision: Revision, createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At,
  state: z.enum(["draft", "documented", "cancelled", "withdrawn"]), scope: z.enum(["contract", "project"]), sourceEnterpriseId: Id.nullable(),
  plan: InsurancePlanBasis, cargo: z.array(CargoLine).min(1).max(100), shareCoverageWithProject: z.boolean(),
  verification: z.object({ verifiedBy: PlatformId, verifiedAt: At, issuerConfirmedAt: At, documentReference: title, evidence: Evidence }).strict().nullable(),
  cancellation: z.object({ effectiveAt: At, recordedBy: PlatformId, recordedAt: At, documentReference: title, evidence: Evidence }).strict().nullable(),
  withdrawalEvidence: Evidence.nullable(), externalConnection: z.literal("not_connected") }).strict();
export type InsurancePolicy = z.infer<typeof InsurancePolicySchema>;
export const InsuranceOptionsSchema = z.object({ orderId: Id, orderRevision: Revision, projectId: Id.nullable(),
  scopes: z.array(z.enum(["contract", "project"])),
  plans: z.array(InsurancePlanBasis), cargo: z.array(CargoLine.extend({ title }).strict()) }).strict();
export type InsuranceOptions = z.infer<typeof InsuranceOptionsSchema>;
export const SaveInsurancePolicy = PolicyFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2),
  orderId: Id, expectedOrderRevision: Revision, scope: z.enum(["contract", "project"]), planId: Id, expectedPlanRevision: Revision,
  segmentIds: z.array(Id).min(1).max(100), cargo: z.array(CargoLine).min(1).max(100), shareCoverageWithProject: z.boolean() }).strict();
export const VerifyInsurancePolicy = z.object({ operationId: Id, expectedRevision: Revision, issuerConfirmedAt: At, documentReference: title, evidence: Evidence }).strict();
export const CancelInsurancePolicy = z.object({ operationId: Id, expectedRevision: Revision, effectiveAt: At, documentReference: title, evidence: Evidence }).strict();
export const InsuranceCoverageQuery = z.object({ orderId: Id, waybillId: Id.optional() }).strict();
export const InsuranceCoverageSchema = z.object({ orderId: Id, projectId: Id.nullable(), evaluatedAt: At,
  externalConnection: z.literal("not_connected"),
  segments: z.array(z.object({ segmentId: Id, title, fromAt: At, untilAt: At,
    cargo: z.array(CargoLine.extend({ title, status: z.enum(["documented_scope", "pending_verification", "uncovered"]),
      policies: z.array(z.object({ id: Id, revision: Revision, policyNumber: title, insurer: title, scope: z.enum(["contract", "project"]),
        status: z.enum(["documented_scope", "pending_verification"]), deductible: Evidence, exclusions: Evidence }).strict()) }).strict()) }).strict()),
  warnings: z.array(Evidence) }).strict();
export type InsuranceCoverage = z.infer<typeof InsuranceCoverageSchema>;
