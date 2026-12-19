/** 承运商交换只定位原领域动作、对象和收据；连接不是身份，技术收到不是业务完成。 */
import { z } from "zod";
import { CoreEventNameSchema, CoreEventFieldNameSchema } from "@rental-os/core-contracts/events";
import { ServiceIdentityIdSchema } from "@rental-os/core-contracts/service-identities";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { ProjectMode } from "../../orders/project-contracts";
const text = z.string().trim().min(1).max(160), evidence = z.string().trim().min(1).max(2000), at = z.string().datetime({ offset: true }), hash = z.string().regex(/^[a-f0-9]{64}$/);
export const CarrierDomain = z.enum(["resources", "quotes", "contracts", "bookings", "execution", "handovers", "safety", "billing", "payments", "invoices", "support", "reconciliation"]);
export const CarrierDirection = z.enum(["inbound", "outbound", "bidirectional"]);
export const CarrierReference = z.object({ id: CoreEventNameSchema, version: Revision }).strict();
export const CarrierCapability = z.object({ operation: CoreEventNameSchema, version: Revision, domain: CarrierDomain,
  kind: z.enum(["query", "command", "event"]), fields: z.array(CoreEventFieldNameSchema).min(1).max(64) }).strict();
export type CarrierCapability = z.infer<typeof CarrierCapability>;
export const CarrierAuthority = z.object({ domain: CarrierDomain, mode: z.enum(["platform", "carrier", "cooperative"]),
  rules: z.array(z.object({ operation: CoreEventNameSchema, authority: z.enum(["platform", "carrier"]), fields: z.array(CoreEventFieldNameSchema).min(1).max(64),
    creates: z.enum(["platform", "carrier"]), approves: z.enum(["platform", "carrier"]), confirms: z.enum(["platform", "carrier"]), corrects: z.enum(["platform", "carrier"]),
    platformAccess: z.enum(["edit", "read_only", "request"]), evidence }).strict()).min(1).max(100) }).strict();
export const CarrierScope = z.object({ customers: z.array(Id).max(100), projects: z.array(Id).max(100), contracts: z.array(Id).max(100),
  mode: z.enum(["selected", "enterprise"]) }).strict();
/** 原领域同Native读取的实际业务关系；不接受请求自报模式或把项目协调权当合同经营权。 */
export const CarrierDomainScope = z.object({ tenantId: PlatformId, enterpriseId: Id, customerId: Id.nullable(), projectId: Id.nullable(),
  contractId: Id.nullable(), serviceScopeId: Id.nullable(), transactionMode: ProjectMode.nullable(),
  source: z.object({ type: CoreEventNameSchema, id: PlatformId, revision: Revision }).strict() }).strict().superRefine((value, context) => {
    if ((value.projectId || value.contractId) && !value.transactionMode || value.serviceScopeId && !value.projectId
      || value.transactionMode === "MULTI_DIRECT" && (!value.projectId || value.contractId && !value.serviceScopeId))
      context.addIssue({ code: "custom", message: "原项目、合同、交易模式和服务范围须完整对应" });
  });
export type CarrierDomainScope = z.infer<typeof CarrierDomainScope>;
/** 动作注册时固定，不从请求payload或外部source.actor推导审批权。 */
export const CarrierActionResponsibility = z.object({ kind: z.enum(["creates", "approves", "confirms", "corrects"]), side: z.enum(["platform", "carrier"]) }).strict();
export type CarrierActionResponsibility = z.infer<typeof CarrierActionResponsibility>;
export const CarrierDefinition = z.object({ name: text, provider: text, sourceSystem: CoreEventNameSchema, environment: z.enum(["test", "production"]),
  direction: CarrierDirection, apiVersion: text, schemaVersion: z.literal("carrier-business-v1"), mappingVersion: Revision,
  serviceIdentityId: ServiceIdentityIdSchema.nullable(), target: CarrierReference.nullable(), credentialReference: CarrierReference.nullable(),
  callbackPolicy: CarrierReference.nullable(), capabilities: z.array(CarrierCapability).max(100), authorities: z.array(CarrierAuthority).max(12),
  scope: CarrierScope, ownerUserId: PlatformId, timeoutSeconds: z.number().int().min(1).max(120), perMinute: z.number().int().min(1).max(10000),
  historyFrom: at.nullable(), stopPlan: evidence, evidence }).strict();
export type CarrierDefinition = z.infer<typeof CarrierDefinition>;
export const CarrierSwitchProof = z.object({ watermark: text, reconciledAt: at, responsibilityEvidence: evidence }).strict();
export const CarrierConnection = CarrierDefinition.extend({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: Revision,
  state: z.enum(["draft", "active", "disabled"]), createdBy: PlatformId, updatedBy: PlatformId, createdAt: at, updatedAt: at,
  enabledAt: at.nullable(), disabledAt: at.nullable(), governingRevision: Revision.nullable(), switchWatermark: text.nullable(), switchProof: CarrierSwitchProof.nullable() }).strict();
export type CarrierConnection = z.infer<typeof CarrierConnection>;
export const SaveCarrierConnection = CarrierDefinition.extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0), switchProof: CarrierSwitchProof.nullable() }).strict();
export const CarrierConnectionAction = z.object({ operationId: Id, expectedRevision: Revision, evidence }).strict();
export const CarrierAdoptManual = CarrierConnectionAction.extend({ switchProof: CarrierSwitchProof }).strict();
export const CarrierPageQuery = z.object({ state: CarrierConnection.shape.state.optional(), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type CarrierPageQuery = z.infer<typeof CarrierPageQuery>;
export const CarrierConnectionPage = z.object({ rows: z.array(CarrierConnection), total: z.number().int().min(0) }).strict();
export const CarrierMapping = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, connectionId: Id, mappingVersion: Revision,
  objectType: CoreEventNameSchema, externalId: text, localId: PlatformId, localRevision: Revision, revision: Revision,
  state: z.enum(["active", "retired"]), evidence, createdAt: at, updatedAt: at, createdBy: PlatformId, updatedBy: PlatformId }).strict();
export type CarrierMapping = z.infer<typeof CarrierMapping>;
export const SaveCarrierMapping = CarrierMapping.pick({ objectType: true, externalId: true, localId: true, localRevision: true, evidence: true })
  .extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0), expectedConnectionRevision: Revision }).strict();
export const RetireCarrierMapping = CarrierConnectionAction.extend({ expectedConnectionRevision: Revision }).strict();
export const CarrierObject = z.object({ type: CoreEventNameSchema, id: PlatformId.nullable(), externalId: text, expectedRevision: Revision.nullable() }).strict();
export const CarrierSource = z.object({ system: CoreEventNameSchema, actor: text, occurredAt: at, evidence }).strict();
export const CarrierCause = z.object({ rootId: text, eventId: text.nullable(), parentId: text.nullable(), systems: z.array(CoreEventNameSchema).max(8),
  sequence: Revision.nullable() }).strict();
export const CarrierCommand = z.object({ schemaVersion: z.literal("carrier-business-v1"), operationId: Id, externalRequestId: text, traceId: text,
  connection: z.object({ id: Id, version: Revision }).strict(), capability: CarrierReference, object: CarrierObject,
  mappingVersion: Revision, source: CarrierSource, cause: CarrierCause, requestDigest: hash, payload: z.unknown() }).strict();
export type CarrierCommand = z.infer<typeof CarrierCommand>;
export const CarrierQuery = z.object({ schemaVersion: z.literal("carrier-business-v1"), connection: z.object({ id: Id, version: Revision }).strict(), capability: CarrierReference,
  mappingVersion: Revision, object: CarrierObject, fields: z.array(CoreEventFieldNameSchema).min(1).max(64), payload: z.unknown() }).strict();
export type CarrierQuery = z.infer<typeof CarrierQuery>;
export const CarrierQueryResult = z.object({ records: z.array(z.object({ type: CoreEventNameSchema, id: PlatformId, revision: Revision,
  values: z.record(CoreEventFieldNameSchema, z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()])) }).strict()).max(100),
  cutoffAt: at, scopeDigest: hash, total: z.number().int().nonnegative(), cursor: text.nullable() }).strict();
export type CarrierQueryResult = z.infer<typeof CarrierQueryResult>;
export const CarrierBusinessOutcome = z.object({ state: z.enum(["pending_approval", "accepted", "completed", "rejected", "unknown", "needs_review", "unavailable"]),
  originalOperationId: Id, originalReference: z.object({ type: CoreEventNameSchema, id: PlatformId }).strict().nullable(),
  records: z.array(z.object({ type: CoreEventNameSchema, id: PlatformId, revision: Revision, state: text }).strict()).max(100),
  acceptedAt: at.nullable(), completedAt: at.nullable(), code: CoreEventNameSchema.nullable(), fields: z.array(CoreEventFieldNameSchema).max(64),
  next: z.enum(["read_original", "correct_input", "original_approval", "manual_review", "none"]) }).strict().superRefine((value, context) => {
    if (["accepted", "completed"].includes(value.state) && (!value.originalReference || !value.acceptedAt)
      || value.state === "completed" && (!value.completedAt || !value.records.length)
      || value.state !== "completed" && value.completedAt !== null
      || value.acceptedAt && value.completedAt && Date.parse(value.completedAt) < Date.parse(value.acceptedAt))
      context.addIssue({ code: "custom", message: "业务受理和完成须有原对象、时间及实际记录，技术ACK不能代替" });
  });
export type CarrierBusinessOutcome = z.infer<typeof CarrierBusinessOutcome>;
export const CarrierReceipt = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id, connectionId: Id, connectionRevision: Revision,
  action: z.enum(["save_connection", "enable_connection", "disable_connection", "adopt_manual", "save_mapping", "retire_mapping", "carrier_command"]),
  technical: z.literal("recorded"), receivedAt: at, externalRequestId: text.nullable(), digest: hash, business: CarrierBusinessOutcome.nullable(),
  record: z.object({ kind: z.enum(["connection", "mapping", "inbox"]), id: Id, revision: Revision, state: text }).strict() }).strict();
export type CarrierReceipt = z.infer<typeof CarrierReceipt>;
/** 冲突已沿原MM20登记；不能覆盖或冒充原请求的业务收据。 */
export const CarrierConflict = z.object({ status: z.literal("conflict"), technical: z.literal("recorded"), operationId: Id, connectionId: Id,
  code: z.literal("external-key-conflict"), next: z.literal("manual_review") }).strict();
export const CarrierReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("recorded"), receipt: CarrierReceipt }).strict()]);
export const CarrierCommandResult = z.union([CarrierReceiptLookup, CarrierConflict]);
export const CarrierInbox = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, connectionId: Id, connectionRevision: Revision, mappingVersion: Revision,
  operationId: Id, externalRequestId: text, traceId: text, digest: hash, object: CarrierObject, capability: CarrierReference, source: CarrierSource, cause: CarrierCause,
  disposition: z.enum(["applied", "needs_review", "loop_suppressed"]), reason: CoreEventNameSchema.nullable(), receivedAt: at }).strict();
export type CarrierInbox = z.infer<typeof CarrierInbox>;
export const CarrierOutbox = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, connectionId: Id, connectionRevision: Revision,
  eventId: text, eventType: CoreEventNameSchema, eventVersion: Revision, target: CarrierReference, objectId: PlatformId, objectRevision: text,
  rootEventId: text, causeEventId: text.nullable(), sourceSystems: z.array(CoreEventNameSchema).min(1).max(8), fields: z.array(CoreEventFieldNameSchema).max(64), occurredAt: at,
  disposition: z.enum(["ready", "held"]), reason: CoreEventNameSchema.nullable(), createdAt: at,
  executionId: PlatformId.nullable(), jobId: PlatformId.nullable(), actionKey: PlatformId.nullable() }).strict();
export type CarrierOutbox = z.infer<typeof CarrierOutbox>;
export const CarrierReadiness = z.object({ status: z.enum(["ready", "not_connected"]), reasons: z.array(z.string()),
  operations: z.array(z.object({ operation: CoreEventNameSchema, version: Revision, available: z.boolean(), reason: z.string().nullable() }).strict()) }).strict();
export const CarrierSwitchReadiness = z.object({ watermark: text.nullable(), checkedAt: at, pending: z.array(z.object({ operationId: PlatformId, reason: text }).strict()).max(100),
  complete: z.boolean() }).strict();
export type CarrierSwitchReadiness = z.infer<typeof CarrierSwitchReadiness>;
export const CarrierDetail = z.object({ connection: CarrierConnection, readiness: CarrierReadiness, switching: CarrierSwitchReadiness,
  mappings: z.array(CarrierMapping), inbox: z.array(CarrierInbox), outbox: z.array(CarrierOutbox) }).strict();
export type CarrierDetail = z.infer<typeof CarrierDetail>;
export const CarrierCatalog = z.object({ capabilities: z.array(CarrierCapability.extend({ title: text, available: z.boolean() })), targets: z.array(CarrierReference.extend({ title: text })),
  serviceIdentities: z.array(z.object({ id: ServiceIdentityIdSchema, name: text }).strict()), credentials: z.array(CarrierReference.extend({ title: text })), callbackPolicies: z.array(CarrierReference.extend({ title: text })) }).strict();
export type CarrierCatalog = z.infer<typeof CarrierCatalog>;
export const CARRIER_PERMISSIONS = ["carrier-integrations:read", "carrier-integrations:manage", "carrier-integrations:operate"] as const;
export type CarrierPermission = typeof CARRIER_PERMISSIONS[number];
