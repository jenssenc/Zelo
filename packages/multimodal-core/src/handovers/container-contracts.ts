/** 唯一箱、使用授权与实际装拆区间合同。货物位置仍归原数量账；定位事件不产生到货、交接或签收。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoQuantityUnit } from "../orders/contracts";
import { TransportEvidence, TransportQuantity, TransportReference, TransportRevision, TransportSource } from "../transport-resources/contracts";

const At = z.string().datetime(), title = z.string().trim().min(1).max(160);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, revision: TransportRevision, createdAt: At, updatedAt: At, createdBy: PlatformId, updatedBy: PlatformId };
export const ContainerSchema = z.object({ ...stamp, state: z.enum(["draft", "active", "retired"]), registry: z.string().regex(/^[A-Z0-9][A-Z0-9._-]{0,39}$/),
  identifier: z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/), containerType: title, ownerLegalName: title,
  controlBasis: z.enum(["owned", "contracted"]), controlEvidence: TransportEvidence, availableFrom: At, availableUntil: At,
  maximumWeightTonnes: TransportQuantity, maximumVolumeM3: TransportQuantity, teu: TransportQuantity, source: TransportSource, externalConnection: z.literal("not_connected") }).strict();
export type Container = z.infer<typeof ContainerSchema>;
export const ContainerGrantSchema = z.object({ ...stamp, containerId: Id, containerRevision: TransportRevision, receiverEnterpriseId: Id,
  state: z.enum(["offered", "accepted", "rejected", "revoked"]), from: At, until: At, evidence: TransportEvidence,
  offeredBy: PlatformId, offeredAt: At, decidedBy: PlatformId.nullable(), decidedAt: At.nullable(), decisionEvidence: TransportEvidence.nullable() }).strict();
export type ContainerGrant = z.infer<typeof ContainerGrantSchema>;
export const ContainerCargo = z.object({ lineId: Id, batchId: Id, positionId: Id, unit: CargoQuantityUnit, quantity: TransportQuantity,
  weightTonnes: TransportQuantity, volumeM3: TransportQuantity }).strict();
export type ContainerCargo = z.infer<typeof ContainerCargo>;
export const ContainerBindingSchema = z.object({ ...stamp, orderId: Id, operatorEnterpriseId: Id, commissionId: Id.nullable(), containerId: Id,
  containerRevision: TransportRevision, registry: ContainerSchema.shape.registry, identifier: ContainerSchema.shape.identifier, containerType: title,
  state: z.enum(["packed", "unpacked"]), node: TransportReference, cargo: z.array(ContainerCargo).min(1).max(100),
  packedAt: At, packingEvidence: TransportEvidence, unpackedAt: At.nullable(), unpackingEvidence: TransportEvidence.nullable(), unpackingNode: TransportReference.nullable(),
  sealAtPacking: title.nullable(), sealAtUnpacking: title.nullable(), grantId: Id.nullable(), externalConnection: z.literal("not_connected") }).strict();
export type ContainerBinding = z.infer<typeof ContainerBindingSchema>;
export const ContainerSealSchema = z.object({ ...stamp, containerId: Id, previousSeal: title.nullable(), seal: title.nullable(), occurredAt: At,
  reason: TransportEvidence, evidence: TransportEvidence, bindingIds: z.array(Id).max(500) }).strict();
export type ContainerSeal = z.infer<typeof ContainerSealSchema>;
export const TrackingCoordinates = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
  system: z.enum(["WGS84", "GCJ02", "BD09"]) }).strict();
export const TrackingTarget = z.object({ kind: z.enum(["container", "resource", "trip"]), id: Id }).strict();
export type TrackingTarget = z.infer<typeof TrackingTarget>;
export const TrackingPointSchema = z.object({ ...stamp, target: TrackingTarget, state: z.enum(["recorded", "corrected"]),
  kind: z.enum(["position", "station_event", "manual"]), provider: title, originalEventId: title, occurredAt: At, receivedAt: At,
  coordinates: TrackingCoordinates.nullable(), node: TransportReference.nullable(), quality: z.enum(["reported", "verified", "suspect", "invalid"]),
  qualityEvidence: TransportEvidence, evidence: TransportEvidence, correctionOfId: Id.nullable(),
  conversion: z.object({ coordinates: TrackingCoordinates, provider: title, convertedAt: At, evidence: TransportEvidence }).strict().nullable(),
  sourceMethod: z.enum(["manual", "document_import"]), externalConnection: z.literal("not_connected") }).strict();
export type TrackingPoint = z.infer<typeof TrackingPointSchema>;
/** 区间必须由已获权订单的装拆或原运单保管事实构造，不能接受客户传入的可见时间范围。 */
export const CargoTrackingInterval = z.object({ tenantId: PlatformId, orderId: Id, target: TrackingTarget, source: z.enum(["container_binding", "waybill_custody"]),
  sourceId: Id, sourceRevision: TransportRevision, from: At, until: At.nullable() }).strict();
export type CargoTrackingInterval = z.infer<typeof CargoTrackingInterval>;
export const CargoTrackingProjection = z.object({ orderId: Id, connectionStatus: z.literal("not_connected"),
  points: z.array(TrackingPointSchema.pick({ id: true, revision: true, target: true, kind: true, provider: true, originalEventId: true, occurredAt: true, receivedAt: true,
    coordinates: true, node: true, quality: true, sourceMethod: true }).extend({ authorizedSourceIds: z.array(Id).min(1), displayCoordinates: TrackingCoordinates.nullable() }).strict()) }).strict();
export type CargoTrackingProjection = z.infer<typeof CargoTrackingProjection>;
