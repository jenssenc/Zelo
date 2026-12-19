/** 起点实际退还由原货主本人确认；方案同意、实收确认和合同/资金处置分别留据。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoMeasurement } from "../transport-plans/contracts";
import { TransportEvidence, TransportQuantity, TransportRevision } from "../transport-resources/contracts";

export const OriginReturnActual = z.object({ positionId: Id, quantity: TransportQuantity,
  measurement: CargoMeasurement, evidence: TransportEvidence }).strict();
export const ConfirmOriginReturn = z.object({ operationId: Id, expectedRevision: TransportRevision,
  occurredAt: z.string().datetime(), receivedBy: z.string().trim().min(1).max(160), identityEvidence: TransportEvidence,
  evidence: TransportEvidence, lines: z.array(OriginReturnActual).min(1).max(100) }).strict();
export type ConfirmOriginReturn = z.infer<typeof ConfirmOriginReturn>;
export const OriginReturnConfirmation = z.object({ operationId: Id, userId: PlatformId, method: z.literal("customer_platform"),
  confirmedAt: z.string().datetime(), actual: ConfirmOriginReturn }).strict();
