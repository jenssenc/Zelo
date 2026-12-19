/** 箱货后继命令及闭合结果；原手工/导入来源不冒充外部实时连接，客户不提供可见区间。 */
import { z } from "zod";
import { Id, PlatformId } from "../../enterprise-contracts";
import { TransportEvidence, TransportReference, TransportRevision } from "../../transport-resources/contracts";
import { CargoMeasurement } from "../../transport-plans/contracts";
import { CargoTrackingProjection, ContainerBindingSchema, ContainerCargo, ContainerGrantSchema, ContainerSchema, ContainerSealSchema, TrackingPointSchema, TrackingTarget } from "../container-contracts";

const At = z.string().datetime(), expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
export const ContainerAction = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const SaveContainer = ContainerSchema.omit({ id: true, tenantId: true, enterpriseId: true, revision: true, state: true,
  createdAt: true, updatedAt: true, createdBy: true, updatedBy: true, externalConnection: true }).extend({ operationId: Id, id: Id.optional(), expectedRevision: expected }).strict();
export const OfferContainerGrant = z.object({ operationId: Id, containerId: Id, expectedContainerRevision: TransportRevision,
  receiverEnterpriseId: Id, from: At, until: At, evidence: TransportEvidence }).strict();
export const PackContainer = z.object({ operationId: Id, containerId: Id, expectedContainerRevision: TransportRevision, orderId: Id,
  commissionId: Id.nullable(), node: TransportReference, cargo: z.array(ContainerCargo.extend({ expectedPositionRevision: TransportRevision, measurement: CargoMeasurement }).strict()).min(1).max(100),
  packedAt: At, seal: z.string().trim().min(1).max(160).nullable(), evidence: TransportEvidence }).strict();
export const UnpackContainer = ContainerAction.extend({ unpackedAt: At, node: TransportReference, seal: z.string().trim().min(1).max(160).nullable() }).strict();
export const ChangeContainerSeal = z.object({ operationId: Id, containerId: Id, expectedContainerRevision: TransportRevision,
  previousSeal: z.string().trim().min(1).max(160).nullable(), seal: z.string().trim().min(1).max(160).nullable(), occurredAt: At,
  reason: TransportEvidence, evidence: TransportEvidence }).strict();
export const ContainerSealRecord = ContainerSealSchema.extend({ operatorEnterpriseId: Id }).strict();
export const StoredContainerBinding = ContainerBindingSchema.extend({ measurements: z.array(z.object({ positionId: Id, measurement: CargoMeasurement }).strict()).min(1).max(100),
  unpackingEnterpriseId: Id.nullable() }).strict();
export type StoredContainerBinding = z.infer<typeof StoredContainerBinding>;
export const StoredTrackingPoint = TrackingPointSchema.extend({ operatorEnterpriseId: Id, targetRevision: TransportRevision, bindingReferences: z.array(TransportReference).max(500),
  custodyReferences: z.array(TransportReference).max(2000) }).strict();
export type StoredTrackingPoint = z.infer<typeof StoredTrackingPoint>;
export const RecordTrackingPoint = TrackingPointSchema.pick({ target: true, kind: true, provider: true, originalEventId: true, occurredAt: true,
  coordinates: true, node: true, quality: true, qualityEvidence: true, evidence: true, conversion: true, sourceMethod: true })
  .extend({ operationId: Id, expectedTargetRevision: TransportRevision, correctionOfId: Id.nullable(), expectedCorrectedRevision: TransportRevision.nullable() }).strict();
export const ContainerRecordKind = z.enum(["container", "grant", "binding", "seal", "tracking"]);
export type ContainerRecordKind = z.infer<typeof ContainerRecordKind>;
export const ContainerRecordSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("container"), value: ContainerSchema }).strict(), z.object({ kind: z.literal("grant"), value: ContainerGrantSchema }).strict(),
  z.object({ kind: z.literal("binding"), value: StoredContainerBinding }).strict(), z.object({ kind: z.literal("seal"), value: ContainerSealRecord }).strict(),
  z.object({ kind: z.literal("tracking"), value: StoredTrackingPoint }).strict()
]);
export type ContainerRecord = z.infer<typeof ContainerRecordSchema>;
export interface ContainerRecordMap { container: z.infer<typeof ContainerSchema>; grant: z.infer<typeof ContainerGrantSchema>;
  binding: StoredContainerBinding; seal: z.infer<typeof ContainerSealRecord>; tracking: StoredTrackingPoint }
export type ContainerRecordOf<Kind extends ContainerRecordKind> = ContainerRecordMap[Kind];
export const ContainerQuery = z.object({ kind: ContainerRecordKind, search: z.string().trim().min(1).max(100).optional(),
  containerId: Id.optional(), orderId: Id.optional(),
  state: z.enum(["draft","active","retired","offered","accepted","rejected","revoked","packed","unpacked","recorded","corrected"]).optional(),
  targetKind: TrackingTarget.shape.kind.optional(), targetId: Id.optional(), quality: TrackingPointSchema.shape.quality.optional(),
  occurredFrom: z.string().datetime({ precision: 3 }).optional(), occurredUntil: z.string().datetime({ precision: 3 }).optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type ContainerQuery = z.infer<typeof ContainerQuery>;
export const ContainerPage = z.object({ rows: z.array(ContainerRecordSchema), total: z.number().int().min(0) }).strict();
export const ContainerReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id,
  action: z.enum(["save_container", "activate_container", "retire_container", "offer_container_grant", "accept_container_grant", "reject_container_grant", "revoke_container_grant",
    "pack_container", "unpack_container", "change_container_seal", "record_tracking_point"]),
  records: z.array(z.object({ kind: ContainerRecordKind, id: Id, revision: TransportRevision }).strict()).min(1).max(100) }).strict();
export type ContainerReceipt = z.infer<typeof ContainerReceiptSchema>;
export const ContainerReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: ContainerReceiptSchema }).strict()]);
export const ContainerAvailability = ContainerSchema.pick({ id: true, revision: true, enterpriseId: true, state: true, registry: true, identifier: true, containerType: true,
  ownerLegalName: true, maximumWeightTonnes: true, maximumVolumeM3: true, teu: true, availableFrom: true, availableUntil: true, externalConnection: true })
  .extend({ grantId: Id.nullable(), empty: z.boolean(), currentSeal: z.string().nullable(), sourceObservedAt: At }).strict();
export const ContainerAvailabilityPage = z.object({ rows: z.array(ContainerAvailability), total: z.number().int().min(0) }).strict();
export const TrackingQuery = z.object({ orderId: Id, waybillId: Id.optional(), target: TrackingTarget.optional(), from: At.optional(), until: At.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(50) }).strict();
export type TrackingQuery = z.infer<typeof TrackingQuery>;
export const ContainerAvailableQuery = z.object({ offset: ContainerQuery.shape.offset, limit: ContainerQuery.shape.limit }).strict();
export const CargoTrackingPage = CargoTrackingProjection.extend({ total: z.number().int().min(0) }).strict();
export const PackingOptionsQuery = z.object({ orderId: Id, nodeId: Id, nodeVersion: TransportRevision, commissionId: Id.optional() }).strict();
export const PackingOptions = z.object({ orderId: Id, node: TransportReference, rows: z.array(ContainerCargo.omit({ weightTonnes: true, volumeM3: true })
  .extend({ revision: TransportRevision, title: z.string(), batchTitle: z.string() }).strict()) }).strict();
