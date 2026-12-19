/** 项目是货物来源及协同边界，合同才是销售责任；此基础合同不导入订单或计划服务，供两者同源消费。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
const At = z.string().datetime(), title = z.string().trim().min(1).max(160);
export const ProjectMode = z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]);
export type ProjectMode = z.infer<typeof ProjectMode>;
export const ProjectCargo = z.object({ lineId: Id, unit: z.enum(["tonne", "kg", "m3", "piece", "container", "vehicle"]), quantity: TransportQuantity }).strict();
export const ProjectSegment = z.object({ id: Id, title, from: TransportReference, to: TransportReference, mode: TransportMode,
  fromAt: At, untilAt: At, boundaryEvidence: TransportEvidence }).strict();
export type ProjectSegment = z.infer<typeof ProjectSegment>;
export const ProjectServiceFields = z.object({ id: Id, title, category: z.enum(["full_transport", "transport_segment", "handling", "storage", "insurance_service", "customs", "other"]),
  segmentId: Id.nullable(), serviceCode: z.string().trim().regex(/^[a-z][a-z0-9._-]{0,63}$/).nullable(),
  from: TransportReference, to: TransportReference, fromAt: At, untilAt: At, boundaryEvidence: TransportEvidence,
  includedInScopeId: Id.nullable() }).strict();
export type ProjectServiceFields = z.infer<typeof ProjectServiceFields>;
export const ProjectServiceScope = ProjectServiceFields.extend({ revision: TransportRevision, rootShareId: Id.nullable(),
  sourceShareId: Id, cargo: z.array(ProjectCargo).min(1).max(100) }).strict();
export type ProjectServiceScope = z.infer<typeof ProjectServiceScope>;
export const ProjectCoordinationFields = z.object({ enterpriseId: Id, scope: z.enum(["plan_and_progress"]), validFrom: At, validUntil: At,
  evidence: TransportEvidence }).strict();
export const ProjectCoordinationAuthorization = z.object({ operationId: Id, projectRevision: TransportRevision }).strict();
export const ProjectCoordinationResponse = z.object({ decision: z.enum(["accept", "decline", "withdraw"]), operationId: Id,
  projectRevision: TransportRevision, authorization: ProjectCoordinationAuthorization,
  respondedBy: PlatformId, respondedAt: At, evidence: TransportEvidence }).strict();
export const ProjectCoordination = ProjectCoordinationFields.extend({ authorizedBy: PlatformId, authorizedAt: At,
  // 旧授权缺原号或企业接受证据时仍可读历史，但不能由兼容默认值恢复协调写权。
  authorization: ProjectCoordinationAuthorization.optional(), response: ProjectCoordinationResponse.nullable().optional() }).strict();
export type ProjectCoordination = z.infer<typeof ProjectCoordination>;
export const ProjectCoordinationStatus = z.enum(["unverified", "pending", "accepted", "declined", "withdrawn", "expired"]);
export type ProjectCoordinationStatus = z.infer<typeof ProjectCoordinationStatus>;
export const TransportProjectSchema = z.object({ id: Id, tenantId: PlatformId, revision: TransportRevision, demandId: Id, sourceShareId: Id,
  requesterUserId: PlatformId, number: title, mode: ProjectMode, configurationRevision: TransportRevision,
  state: z.enum(["inquiring", "partially_contracted", "contracted", "reconfigured"]), coordinator: ProjectCoordination.nullable(),
  cargo: z.array(ProjectCargo).min(1).max(100), segments: z.array(ProjectSegment).min(1).max(100), scopes: z.array(ProjectServiceScope).min(1).max(200),
  contractIds: z.array(Id).max(1000), modeLockedAt: At.nullable(), modeLockedBy: PlatformId.nullable(),
  source: z.literal("customer_confirmed"), evidence: TransportEvidence,
  createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At }).strict();
export type TransportProject = z.infer<typeof TransportProjectSchema>;
export const ProjectShareReference = z.object({ projectId: Id, configurationRevision: TransportRevision, scopeId: Id, scopeRevision: TransportRevision }).strict();
export const ContractProjectSnapshot = ProjectShareReference.extend({ mode: ProjectMode, sourceShareId: Id,
  service: ProjectServiceFields, cargo: z.array(ProjectCargo).min(1).max(100),
  includedServices: z.array(ProjectServiceFields).max(200) }).strict();
export type ContractProjectSnapshot = z.infer<typeof ContractProjectSnapshot>;
export const ConfigureTransportProject = z.object({ operationId: Id, demandId: Id, sourceShareId: Id, expectedDemandRevision: TransportRevision,
  expectedShareRevision: TransportRevision, expectedProjectRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2), mode: ProjectMode, segments: z.array(ProjectSegment).min(1).max(100),
  services: z.array(ProjectServiceFields).min(1).max(200), coordinator: ProjectCoordinationFields.nullable(),
  evidence: TransportEvidence }).strict();
export const ProjectResultReference = z.object({ id: Id, revision: TransportRevision }).strict();
export const AuthorizeProjectCoordinator = z.object({ operationId: Id, projectId: Id, expectedRevision: TransportRevision,
  coordinator: ProjectCoordinationFields.nullable(), evidence: TransportEvidence }).strict();
export const RespondProjectCoordinator = z.object({ operationId: Id, expectedRevision: TransportRevision,
  authorization: ProjectCoordinationAuthorization, decision: z.enum(["accept", "decline", "withdraw"]), evidence: TransportEvidence }).strict();
export const ProjectCoordinationView = z.object({ projectId: Id, projectRevision: TransportRevision, number: title, mode: z.literal("MULTI_DIRECT"),
  cargo: z.array(ProjectCargo.extend({ title })).min(1).max(100), segments: z.array(ProjectSegment).min(1).max(100),
  coordinator: ProjectCoordination, status: ProjectCoordinationStatus, active: z.boolean() }).strict();
export const LegacyProjectView = z.object({ id: Id, tenantId: PlatformId, number: title, mode: z.literal("SINGLE_LEAD"),
  source: z.literal("legacy_contract"), orderId: Id, orderRevision: TransportRevision, sourceShareId: Id,
  enterpriseId: Id, requesterUserId: PlatformId, cargo: z.array(ProjectCargo),
  origin: TransportReference.nullable(), destination: TransportReference.nullable(), createdAt: At }).strict();
const ProjectRebookingTrade = z.object({ orderId: Id, quoteId: Id }).strict();
const ProjectRebooking = z.object({ shareId: Id, scopeId: Id,
  release: ProjectRebookingTrade.extend({ orderRevision: TransportRevision, at: At, kind: z.enum(["contract_adjustment", "trunk_failure"]) }).strict(),
  currentShares: z.array(z.object({ id: Id, revision: TransportRevision, state: z.enum(["open", "accepted", "withdrawn"]),
    cargo: z.array(ProjectCargo).min(1).max(100), trade: ProjectRebookingTrade.nullable() }).strict()).min(1) }).strict();
export const ProjectRebookings = z.discriminatedUnion("status", [z.object({ status: z.literal("available"), rows: z.array(ProjectRebooking).min(1).max(1000) }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()]);
export const ProjectLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("configured"), project: TransportProjectSchema, rebookings: ProjectRebookings.optional() }).strict(),
  z.object({ status: z.literal("legacy"), project: LegacyProjectView }).strict(), z.object({ status: z.literal("unconfigured") }).strict()]);
export type ProjectLookup = z.infer<typeof ProjectLookup>;
export const ProjectRouteQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20), search: z.string().trim().max(160).optional() }).strict();
export const ProjectRouteChoices = z.object({ rows: z.array(z.object({ id: Id, version: TransportRevision, title, segmentCount: z.number().int().min(1) }).strict()), total: z.number().int().min(0) }).strict();
export const ProjectPreparationQuery = z.object({ routeId: Id, routeVersion: TransportRevision }).strict();
export const ProjectPreparation = z.object({ demandId: Id, sourceShareId: Id, expectedDemandRevision: TransportRevision, expectedShareRevision: TransportRevision,
  expectedProjectRevision: z.number().int().min(0), routeId: Id, routeVersion: TransportRevision, routeTitle: title,
  endpointMatch: z.object({ origin: z.boolean(), destination: z.boolean() }).strict().optional(),
  readyFrom: At, requestedArrivalAt: At, cargo: z.array(ProjectCargo).min(1).max(100),
  segments: z.array(z.object({ id: Id, title, from: TransportReference, to: TransportReference, mode: TransportMode,
    fromTitle: title, toTitle: title, travelMinutes: z.number().int().min(0).nullable(), handlingMinutes: z.number().int().min(0).nullable() }).strict()).min(1).max(30)
}).strict();
export const ProjectContractSummary = z.object({ orderId: Id, number: title, enterpriseId: Id, state: z.string(), scopeId: Id, scopeRevision: TransportRevision,
  cargo: z.array(ProjectCargo), acceptedAt: At.nullable(), contract: z.string(), dispatch: z.string() }).strict();
