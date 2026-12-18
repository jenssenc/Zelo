/** 逆向安排附在原数量处置版本；路径与签收来源用于客户确认，不创建新首接、运单或费用账。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoLine, PlanFlow, PlanSegment, ReverseUncollectedOrigin } from "../transport-plans/contracts";
import { TransportEvidence, TransportReference, TransportRevision } from "../transport-resources/contracts";

const At = z.string().datetime(), name = z.string().trim().min(1).max(160);
export const ReverseTransportArrangementInput = z.object({
  carrierEnterpriseId: Id,
  pickupSignerName: name, pickupAuthorityEvidence: TransportEvidence,
  receiver: z.object({ node: TransportReference, name, authorityEvidence: TransportEvidence }).strict(),
  fees: z.object({ payer: z.enum(["customer", "contract_carrier"]), basis: TransportEvidence }).strict(),
  segments: z.array(PlanSegment).min(1).max(100), flows: z.array(PlanFlow).min(1).max(500)
}).strict();
export type ReverseTransportArrangementInput = z.infer<typeof ReverseTransportArrangementInput>;
export const ReverseTransportSourceLine = CargoLine.extend({ positionId: Id, positionRevision: TransportRevision, batchId: Id,
  deliveryId: Id.optional(), deliveryRevision: TransportRevision.optional(), deliveryMovementId: Id.optional(), deliveryOperationId: Id.optional(),
  deliveredAt: At.optional(), uncollectedOrigin: ReverseUncollectedOrigin.optional() }).strict();
export type ReverseTransportSourceLineValue = z.infer<typeof ReverseTransportSourceLine>;
export const ReverseTransportNodeSnapshot = z.object({ reference: TransportReference, title: name, address: TransportEvidence }).strict();
export const ReverseTransportArrangementSchema = ReverseTransportArrangementInput.omit({ carrierEnterpriseId: true }).extend({
  carrier: z.object({ enterpriseId: Id, revision: TransportRevision, legalName: name }).strict(),
  source: z.object({ orderId: Id, orderRevision: TransportRevision, projectId: Id.nullable(), projectRevision: TransportRevision.nullable(),
    pickupNode: TransportReference, lines: z.array(ReverseTransportSourceLine).min(1).max(100) }).strict(),
  nodes: z.array(ReverseTransportNodeSnapshot).min(2).max(200),
  preparedBy: PlatformId, preparedAt: At, basisHash: z.string().regex(/^[a-f0-9]{64}$/)
}).strict();
export type ReverseTransportArrangement = z.infer<typeof ReverseTransportArrangementSchema>;
