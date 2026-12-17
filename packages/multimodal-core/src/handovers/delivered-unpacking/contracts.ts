/** 签收、授权和可核的开箱实绩分别记录；此合同不产生新的收货、计量或还箱。 */
import { z } from "zod";
import { Id, PlatformId } from "../../enterprise-contracts";
import { TransportEvidence, TransportReference, TransportRevision } from "../../transport-resources/contracts";
import { ContainerSchema } from "../container-contracts";

const At = z.string().datetime();
export const DeliveredUnpackingCondition = z.enum(["intact", "damaged", "needs_review"]);
const Seal = z.string().trim().min(1).max(160).nullable();
const Recorded = z.object({ operationId: Id, actorId: PlatformId, recordedAt: At, evidence: TransportEvidence }).strict();
const Bindings = z.array(TransportReference).min(1).max(100);
const Box = TransportReference.extend({ registry: ContainerSchema.shape.registry, identifier: ContainerSchema.shape.identifier,
  containerType: ContainerSchema.shape.containerType }).strict();
export const AuthorizeDeliveredUnpacking = z.object({ operationId: Id, expectedDeliveryRevision: TransportRevision, box: TransportReference,
  workerEnterpriseId: Id, validUntil: At, evidence: TransportEvidence }).strict();
export const RevokeDeliveredUnpacking = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const PerformDeliveredUnpacking = RevokeDeliveredUnpacking.extend({ occurredAt: At, node: TransportReference, seal: Seal, condition: DeliveredUnpackingCondition,
  fullyUnpacked: z.literal(true) }).strict();
const Outcome = z.discriminatedUnion("kind", [
  Recorded.extend({ kind: z.literal("revoked") }).strict(),
  Recorded.extend({ kind: z.literal("unpacked"), occurredAt: At, seal: Seal, condition: DeliveredUnpackingCondition, resultingBindings: Bindings }).strict(),
]);
export const DeliveredUnpackingRecord = z.object({ id: Id, tenantId: PlatformId, orderId: Id, delivery: TransportReference, box: Box,
  node: TransportReference, movement: TransportReference, originalBindings: Bindings, workerEnterpriseId: Id, workerName: ContainerSchema.shape.ownerLegalName,
  equipmentGrant: TransportReference.nullable(), revision: TransportRevision, authorization: Recorded.extend({ validUntil: At }).strict(), outcome: Outcome.nullable() }).strict();
export type DeliveredUnpackingRecord = z.infer<typeof DeliveredUnpackingRecord>;
export const DeliveredUnpackingSummary = DeliveredUnpackingRecord.omit({ tenantId: true, movement: true, equipmentGrant: true, originalBindings: true,
  authorization: true, outcome: true }).extend({
  validUntil: At, authorizedAt: At, status: z.enum(["authorized", "expired", "revoked", "unpacked"]), occurredAt: At.nullable(), condition: DeliveredUnpackingCondition.nullable(),
  authorizationEvidence: TransportEvidence, resultEvidence: TransportEvidence.nullable(),
}).strict();
export type DeliveredUnpackingSummary = z.infer<typeof DeliveredUnpackingSummary>;
export const DeliveredUnpackingList = z.object({ rows: z.array(DeliveredUnpackingSummary) }).strict();
export const UnpackingChoice = z.object({ box: Box, workers: z.array(z.object({ enterpriseId: Id, legalName: ContainerSchema.shape.ownerLegalName }).strict()).min(1).max(2) }).strict();
export const DeliveredUnpackingPreparation = z.object({ delivery: TransportReference, orderId: Id,
  options: z.array(UnpackingChoice).max(100), rows: z.array(DeliveredUnpackingSummary) }).strict();
export const DeliveredUnpackingReceipt = z.object({ operationId: Id, tenantId: PlatformId, record: TransportReference, delivery: TransportReference,
  action: z.enum(["authorize", "revoke"]) }).strict();
export type DeliveredUnpackingReceipt = z.infer<typeof DeliveredUnpackingReceipt>;
export const DeliveredUnpackingReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: DeliveredUnpackingReceipt }).strict()]);
