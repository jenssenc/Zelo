/** 本Core人工企业读取范围合同；浏览器可用，不引入SDK服务/签名，也不接请求自报的tenant/owner/grant。 */
import { z } from "zod";
import { WebhookIdSchema } from "@rental-os/core-contracts/external-webhooks";
import { CoreServiceOperationScopeSchema } from "@rental-os/core-contracts/service-identities";
import { Id, PlatformId } from "../../../enterprise-contracts";

export const CARRIER_CONNECTION_SCOPE_STORAGE = "carrier_connection_scope";
const revision = z.number().int().positive().safe(), hash = z.string().regex(/^[a-f0-9]{64}$/), at = z.string().datetime({ precision: 3 });
const evidence = z.string().trim().min(1).max(2000);
const enterprises = z.array(Id).min(1).max(100).refine(ids => new Set(ids).size === ids.length, "企业选择不能重复");
export const CarrierConnectionScopeSelection = z.object({ connectionId: WebhookIdSchema, targetVersion: revision, enterpriseIds: enterprises }).strict();
export const CarrierConnectionScopeQuery = CarrierConnectionScopeSelection.pick({ connectionId: true, targetVersion: true });
export const ConfirmCarrierConnectionScope = CarrierConnectionScopeSelection.extend({ operationId: Id,
  expectedRevision: z.number().int().nonnegative().safe(), authorityHash: hash, evidence }).strict();
export const RevokeCarrierConnectionScope = CarrierConnectionScopeQuery.extend({ operationId: Id, expectedRevision: revision, evidence }).strict();
export const CarrierConnectionScopeApproval = z.object({ enterpriseId: Id, enterpriseRevision: revision,
  memberRevision: revision, role: z.enum(["administrator", "dispatch"]) }).strict();
const approvals = z.array(CarrierConnectionScopeApproval).min(1).max(100)
  .refine(values => new Set(values.map(value => value.enterpriseId)).size === values.length, "原批准企业不能重复");
export const CarrierConnectionScopeRecord = z.object({ tenantId: PlatformId, connectionId: WebhookIdSchema, targetVersion: revision,
  serviceId: WebhookIdSchema, revision, state: z.enum(["confirmed", "revoked"]),
  configurationHash: hash, serviceScopeHash: hash, serviceRevision: revision, authorityHash: hash,
  grant: CoreServiceOperationScopeSchema, approvals,
  approval: z.object({ operationId: Id, userId: PlatformId, at, evidence }).strict(),
  change: z.object({ operationId: Id, userId: PlatformId, at, evidence }).strict() }).strict();
export type CarrierConnectionScopeRecord = z.infer<typeof CarrierConnectionScopeRecord>;
export const CarrierConnectionScopeReceipt = z.object({ domain: z.literal(CARRIER_CONNECTION_SCOPE_STORAGE), operationId: Id, tenantId: PlatformId,
  enterpriseId: z.null(), actorId: PlatformId, fingerprint: hash, action: z.enum(["confirm", "revoke"]),
  connectionId: WebhookIdSchema, targetVersion: revision, revision, state: z.enum(["confirmed", "revoked"]), approvalOperationId: Id }).strict();
export type CarrierConnectionScopeReceipt = z.infer<typeof CarrierConnectionScopeReceipt>;
export const CarrierConnectionScopePreparation = z.object({ connectionId: WebhookIdSchema, targetVersion: revision, serviceId: WebhookIdSchema,
  ready: z.boolean(), currentVersion: revision, serviceRevision: revision, configurationHash: hash, serviceScopeHash: hash, authorityHash: hash,
  grant: CoreServiceOperationScopeSchema, enterpriseIds: enterprises, current: CarrierConnectionScopeRecord.nullable() }).strict();
export type CarrierConnectionScopePreparation = z.infer<typeof CarrierConnectionScopePreparation>;
/** 只呈现原登记；confirmed不是当前服务仍可运行的证明。撤销入口不依赖已过期的服务grant。 */
export const CarrierConnectionScopeState = z.object({ connectionId: WebhookIdSchema, targetVersion: revision,
  currentVersion: revision, ready: z.boolean(), record: CarrierConnectionScopeRecord.nullable() }).strict();
export type CarrierConnectionScopeState = z.infer<typeof CarrierConnectionScopeState>;
export const CarrierConnectionScopeLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CarrierConnectionScopeReceipt }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CarrierConnectionScopeMutation = z.object({ receipt: CarrierConnectionScopeReceipt, record: CarrierConnectionScopeRecord }).strict();
export type CarrierConnectionScopeSelection = z.infer<typeof CarrierConnectionScopeSelection>;
export type CarrierConnectionScopeQuery = z.infer<typeof CarrierConnectionScopeQuery>;
export type ConfirmCarrierConnectionScope = z.infer<typeof ConfirmCarrierConnectionScope>;
export type RevokeCarrierConnectionScope = z.infer<typeof RevokeCarrierConnectionScope>;
export type CarrierConnectionScopeLookup = z.infer<typeof CarrierConnectionScopeLookup>;
export type CarrierConnectionScopeMutation = z.infer<typeof CarrierConnectionScopeMutation>;
