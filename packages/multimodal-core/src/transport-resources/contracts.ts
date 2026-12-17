/** 运输资源的同源合同；版本、来源和确认分别保存，发布资料不表示订舱或调度成功。 */
import { z } from "zod";

const Id = z.string().uuid();
const PlatformId = z.string().min(1).max(191);
export const TransportRevision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
export const TransportQuantity = z.string().regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, "数量最多保留六位小数");
export const TransportMode = z.enum(["road", "rail", "water", "air"]);
export const TransportKind = z.enum(["node", "reference_route", "service_route", "resource", "schedule"]);
export type TransportKind = z.infer<typeof TransportKind>;
export const TransportState = z.enum(["draft", "in_review", "published", "withdrawn", "deleted"]);
export const TransportReference = z.object({ id: Id, version: TransportRevision }).strict();
export type TransportReference = z.infer<typeof TransportReference>;
export const TransportEvidence = z.string().trim().min(1).max(2000);
export const TransportSource = z.object({
  origin: z.enum(["self_owned", "contracted", "enterprise_report", "external_source"]),
  method: z.enum(["manual", "document_import"]), provider: z.string().trim().min(1).max(160),
  observedAt: z.string().datetime(), evidence: TransportEvidence,
  externalReference: z.string().trim().min(1).max(160).nullable(),
  confirmation: z.enum(["unconfirmed", "confirmed", "unknown"]), confirmedAt: z.string().datetime().nullable()
}).strict();
export type TransportSource = z.infer<typeof TransportSource>;
export const CargoLimits = z.object({
  cargoDescription: z.string().trim().min(1).max(1000),
  maximumWeightTonnes: TransportQuantity.nullable(), maximumVolumeM3: TransportQuantity.nullable(),
  containerTypes: z.array(z.string().trim().min(1).max(40)).max(30),
  dangerousGoods: z.enum(["not_supported", "subject_to_verification", "supported"]),
  temperatureRequirements: z.string().trim().max(500), evidence: TransportEvidence
}).strict();
export const TransportCapacity = z.object({
  unit: z.enum(["tonne", "m3", "teu", "wagon", "kg", "piece", "vehicle"]),
  declared: TransportQuantity.nullable(), confirmed: TransportQuantity.nullable()
}).strict();
export const RouteLeg = z.object({
  from: TransportReference, to: TransportReference, mode: TransportMode,
  travelMinutes: z.number().int().min(0).max(525600).nullable(),
  handlingMinutes: z.number().int().min(0).max(525600).nullable(), distanceKm: TransportQuantity.nullable()
}).strict();
export type RouteLeg = z.infer<typeof RouteLeg>;
export const NodeData = z.object({
  kind: z.literal("node"), nodeType: z.enum(["factory", "rail_station", "port", "airport", "warehouse", "transfer", "delivery"]),
  region: z.string().trim().min(1).max(160), address: z.string().trim().min(1).max(500),
  modes: z.array(TransportMode).min(1).max(4), operatorName: z.string().trim().min(1).max(160),
  operatingHours: z.string().trim().min(1).max(500), handlingConditions: z.string().trim().min(1).max(1000),
  latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable(),
  coordinateSystem: z.enum(["WGS84", "GCJ02", "BD09"]).nullable(), limits: CargoLimits
}).strict();
export const ReferenceRouteData = z.object({ kind: z.literal("reference_route"), legs: z.array(RouteLeg).min(1).max(30), limits: CargoLimits }).strict();
export const ServiceRouteData = z.object({
  kind: z.literal("service_route"), referenceRoute: TransportReference.nullable(), legs: z.array(RouteLeg).max(30),
  serviceArea: z.string().trim().min(1).max(1000), limits: CargoLimits,
  validFrom: z.string().datetime(), validUntil: z.string().datetime(),
  leadTimeMinutes: z.number().int().min(1).max(525600).nullable(),
  pricingRule: TransportReference.nullable(), additionalServices: z.array(z.string().trim().min(1).max(100)).max(30)
}).strict();
export const ResourceType = z.enum(["road_vehicle", "road_trailer", "road_driver", "water_vessel", "rail_wagon", "air_quota"]);
export type ResourceType = z.infer<typeof ResourceType>;
export const ResourceData = z.object({
  kind: z.literal("resource"), resourceType: ResourceType, railWagon: z.object({ wagonType: z.string().trim().min(1).max(160) }).strict().optional(), registry: z.string().trim().min(1).max(80),
  identifier: z.string().trim().min(1).max(120), operatorPartyId: Id.nullable(),
  controlBasis: z.enum(["owned", "contracted", "reported"]), controlEvidence: TransportEvidence,
  qualificationEvidence: TransportEvidence, qualificationValidUntil: z.string().datetime().nullable(),
  specification: z.string().trim().min(1).max(1000), capacities: z.array(TransportCapacity).max(7),
  availableFrom: z.string().datetime(), availableUntil: z.string().datetime(), limits: CargoLimits
}).strict();
export const ScheduleData = z.object({
  kind: z.literal("schedule"), mode: TransportMode, code: z.string().trim().min(1).max(120),
  carrierPartyId: Id.nullable(), from: TransportReference, to: TransportReference,
  departureAt: z.string().datetime(), arrivalAt: z.string().datetime(), cutoffAt: z.string().datetime().nullable(),
  resourceRefs: z.array(TransportReference).max(30), capacities: z.array(TransportCapacity).min(1).max(7),
  capacityBasis: z.enum(["owned_total", "confirmed_share", "reported"]), shareReference: z.string().trim().min(1).max(160).nullable(),
  movementState: z.enum(["planned", "delayed", "cancelled"]), visibility: z.enum(["internal", "public"]), limits: CargoLimits
}).strict();
export const TransportData = z.discriminatedUnion("kind", [NodeData, ReferenceRouteData, ServiceRouteData, ResourceData, ScheduleData]);
export type TransportData = z.infer<typeof TransportData>;
export const TransportRecordSchema = z.object({
  id: Id, tenantId: PlatformId, enterpriseId: Id.nullable(), title: z.string().trim().min(1).max(160),
  kind: TransportKind, revision: TransportRevision, state: TransportState, publishedVersion: TransportRevision.nullable(),
  data: TransportData, source: TransportSource, connectionStatus: z.literal("not_connected"),
  createdBy: PlatformId, updatedBy: PlatformId, organizationId: PlatformId.nullable(),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime(), decisionEvidence: TransportEvidence.nullable()
}).strict();
export type TransportRecord = z.infer<typeof TransportRecordSchema>;
export const SaveTransportRecord = z.object({
  operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2),
  enterpriseId: Id.nullable(), title: z.string().trim().min(1).max(160), data: TransportData, source: TransportSource
}).strict();
export const TransportAction = z.enum(["publish", "submit_review", "approve", "reject", "withdraw", "delete_draft"]);
export type TransportAction = z.infer<typeof TransportAction>;
export const DecideTransportRecord = z.object({ operationId: Id, expectedRevision: TransportRevision, action: TransportAction, evidence: TransportEvidence }).strict();
export const TransportQuery = z.object({
  enterpriseId: Id.optional(), kind: TransportKind, offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20), search: z.string().trim().max(160).optional(),
  state: TransportState.optional(), mode: TransportMode.optional(), fromNodeId: Id.optional(), toNodeId: Id.optional(),
  region: z.string().trim().max(160).optional(), fromTime: z.string().datetime().optional(), toTime: z.string().datetime().optional(),
  sort: z.enum(["updated_desc", "title_asc", "departure_asc"]).default("updated_desc")
}).strict();
export type TransportQuery = z.infer<typeof TransportQuery>;
export const TransportPage = z.object({ rows: z.array(TransportRecordSchema), total: z.number().int().min(0) }).strict();
export const TransportHistoryQuery = z.object({ offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export const TransportReceiptSchema = z.object({
  operationId: Id, action: z.enum(["save", ...TransportAction.options]), record: TransportRecordSchema
}).strict();
export type TransportReceipt = z.infer<typeof TransportReceiptSchema>;
export const TransportReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: TransportReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const TRANSPORT_PERMISSIONS = ["transport:read", "transport:manage", "transport:publish", "transport-public:manage", "transport-public:review"] as const;
export type TransportPermission = typeof TRANSPORT_PERMISSIONS[number];
export const RESOURCE_MODES: Record<ResourceType, z.infer<typeof TransportMode>> = {
  road_vehicle: "road", road_trailer: "road", road_driver: "road", water_vessel: "water", rail_wagon: "rail", air_quota: "air"
};

export function transportReferences(data: TransportData): TransportReference[] {
  const refs = data.kind === "reference_route" || data.kind === "service_route"
    ? [...data.legs.flatMap(leg => [leg.from, leg.to]), ...(data.kind === "service_route" && data.referenceRoute ? [data.referenceRoute] : [])]
    : data.kind === "schedule" ? [data.from, data.to, ...data.resourceRefs] : [];
  return [...new Map(refs.map(ref => [`${ref.id}:${ref.version}`, ref])).values()];
}

export function transportPublicProjection(record: TransportRecord) {
  if (record.state !== "published" || record.kind === "resource" || record.data.kind === "schedule" && record.data.visibility !== "public")
    throw new Error("当前记录不属于公开发布资料");
  const source = { origin: record.source.origin, provider: record.source.provider, observedAt: record.source.observedAt,
    confirmation: record.source.confirmation, connectionStatus: record.connectionStatus };
  const data = record.data.kind === "schedule" ? { mode: record.data.mode, code: record.data.code, from: record.data.from, to: record.data.to,
    departureAt: record.data.departureAt, arrivalAt: record.data.arrivalAt, cutoffAt: record.data.cutoffAt,
    movementState: record.data.movementState, capacities: record.data.capacities, capacityBasis: record.data.capacityBasis }
    : record.data.kind === "service_route" ? { referenceRoute: record.data.referenceRoute, legs: record.data.legs,
      serviceArea: record.data.serviceArea, limits: record.data.limits, validFrom: record.data.validFrom, validUntil: record.data.validUntil,
      leadTimeMinutes: record.data.leadTimeMinutes, additionalServices: record.data.additionalServices } : record.data;
  return { id: record.id, version: record.revision, enterpriseId: record.enterpriseId, kind: record.kind, title: record.title, data, source };
}
