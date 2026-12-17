/** 整箱交接只描述双方所见的箱体、封志及整箱计量；箱内数量沿原装箱清单，不声明逐件实测。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { CargoMeasurement } from "../transport-plans/contracts";
import { TransportEvidence, TransportQuantity, TransportReference } from "../transport-resources/contracts";
import { ContainerSchema } from "./container-contracts";

const seal = z.string().trim().min(1).max(160).nullable();
export const WholeBoxObservation = z.object({ registry: ContainerSchema.shape.registry, identifier: ContainerSchema.shape.identifier,
  seal, exterior: z.enum(["intact", "damaged", "needs_review"]), measurement: CargoMeasurement.nullable(), evidence: TransportEvidence }).strict();
export type WholeBoxObservation = z.infer<typeof WholeBoxObservation>;
export const WholeBoxObservations = z.array(WholeBoxObservation).min(1).max(100);
export const SharedBoxArrival = z.object({ container: TransportReference, tripId: Id }).strict();
export type SharedBoxArrival = z.infer<typeof SharedBoxArrival>;
export function sameSharedBoxArrival(left: SharedBoxArrival | undefined, right: SharedBoxArrival | undefined) {
  return Boolean(left && right && left.tripId === right.tripId && left.container.id === right.container.id && left.container.version === right.container.version);
}
export const WholeBoxTransfer = z.object({ basis: z.literal("unopened_manifest"), boxes: z.array(z.object({ container: TransportReference,
  containerType: ContainerSchema.shape.containerType, teu: TransportQuantity, sealReference: TransportReference.nullable(),
  bindings: z.array(TransportReference).min(1).max(100), positionIds: z.array(Id).min(1).max(100),
  sent: WholeBoxObservation, received: WholeBoxObservation.nullable() }).strict()).min(1).max(100),
  sharedArrival: SharedBoxArrival.optional(), confirmationOperationId: Id.optional() }).strict();
export type WholeBoxTransfer = z.infer<typeof WholeBoxTransfer>;

export function wholeBoxManifestMeasurement(at: string, evidence: string): z.infer<typeof CargoMeasurement> {
  return { gross: null, tare: null, net: null, volumeM3: null, weightUnit: "kg", measuredAt: at,
    source: "按箱封、外观和原装箱清单；箱内未逐件核验", externalReference: "原整箱交接", evidence };
}
