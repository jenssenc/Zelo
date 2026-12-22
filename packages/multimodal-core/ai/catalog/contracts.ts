/** 本Core的版本化目录与确定性候选投影，不冒充公共协作合同或持久授权。
 * Task/Run/知识引用及资源形状消费正式出口；实际发布、委托与执行仍属原宿主。 */
import { z } from "zod";
import { CoreObjectReferenceSchema } from "@rental-os/core-contracts";
import { AI_KNOWLEDGE_DRAFT_SCHEMAS, type AiKnowledgeSourceDraft } from "@rental-os/platform-contracts";
import { AI_TEXT_MODEL_STEP_CODE, AI_TOOL_DRAFT_VERSION } from "@rental-os/platform-contracts/ai-task";
import { AI_SCOPE_DRAFT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { aiTaskRunnerLimitsSchema } from "@rental-os/ai-native-server/task-runner-resources";

export const CATALOG_VERSION = "multimodal-agent-catalog-1" as const;
export const Key = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const Revision = z.number().int().min(1).max(4294967294);
export const OwnerCode = z.enum(["multimodal.agent.shipper", "multimodal.agent.regulator", "multimodal.agent.carrier", "multimodal.agent.operator"]);
export type OwnerCode = z.infer<typeof OwnerCode>;
export const SpecialistCode = z.enum(["multimodal.specialist.quotation", "multimodal.specialist.dispatch", "multimodal.specialist.fulfillment",
  "multimodal.specialist.finance", "multimodal.specialist.analytics", "multimodal.specialist.governance"]);
export type SpecialistCode = z.infer<typeof SpecialistCode>;
export type DefinitionCode = OwnerCode | SpecialistCode;
export const Projection = z.enum(["customer_self", "enterprise_current", "regulatory_current", "operations_current"]);
export type Projection = z.infer<typeof Projection>;
export const Subject = z.object({ tenantId: Key, userId: Key, audience: z.enum(["operator", "client"]),
  /** 原MM02当前范围版本定位，不能从模型、URL或企业ID独自形成授权。 */
  businessScope: z.object({ projection: Projection, reference: Key, revision: Revision }).strict() }).strict();
export type Subject = z.infer<typeof Subject>;
export const RunnerLimits = aiTaskRunnerLimitsSchema.refine(value => value.maxStepMs <= value.maxTotalMs);
export type RunnerLimits = z.infer<typeof RunnerLimits>;
export const OriginalInput = z.object({ inputRef: Key, inputRevision: Revision, inputHash: Hash }).strict();
export type OriginalInput = z.infer<typeof OriginalInput>;

const sourceCommon = { observedAt: z.string().datetime({ offset: true }), projection: Projection,
  fields: z.array(Key).min(1).max(100), purposes: z.array(Key).min(1).max(10) };
const knowledgeSchemas = { ...AI_SCOPE_DRAFT_SCHEMAS, ...AI_KNOWLEDGE_DRAFT_SCHEMAS };
const document = z.custom<Extract<AiKnowledgeSourceDraft, { kind: "document" }>>(value =>
  !!value && typeof value === "object" && "kind" in value && value.kind === "document"
  && validateAiLeafSchemaValue(AI_KNOWLEDGE_DRAFT_SCHEMAS.AiKnowledgeSourceDraft, value, knowledgeSchemas));
export const ArtifactSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("business"), reference: CoreObjectReferenceSchema.extend({ coreId: z.literal("multimodal"), revision: Key }).strict(), ...sourceCommon }).strict(),
  z.object({ kind: z.literal("knowledge"), reference: document, ...sourceCommon }).strict()
]);
export type ArtifactSource = z.infer<typeof ArtifactSource>;
export const BusinessIntent = z.object({ intentKey: Key, operationId: z.string().uuid(), toolCode: Key, toolVersion: z.literal("1"),
  source: CoreObjectReferenceSchema.extend({ coreId: z.literal("multimodal"), revision: Key }).strict(), inputHash: Hash,
  executor: z.discriminatedUnion("kind", [z.object({ kind: z.literal("agent"), nodeId: Key }).strict(),
    z.object({ kind: z.literal("automation"), originalPolicyRef: Key, policyRevision: Revision }).strict()]) }).strict();
export type BusinessIntent = z.infer<typeof BusinessIntent>;
export const PlannedTool = z.discriminatedUnion("kind", [z.object({ kind: z.literal("business"), toolCode: Key, toolVersion: z.literal("1"), registrationRef: Key,
  operation: z.enum(["readonly", "idempotent", "external_unknown"]),
  intentKey: Key.nullable() }).strict(),
  z.object({ kind: z.literal("model"), toolCode: z.literal(AI_TEXT_MODEL_STEP_CODE), toolVersion: z.literal(AI_TOOL_DRAFT_VERSION),
    registrationRef: Key, operation: z.literal("external_unknown"), intentKey: z.null(),
    purpose: z.enum(["clarify", "plan", "analyze", "synthesize"]) }).strict()]);
export const CatalogPlan = z.object({ contractVersion: z.literal(CATALOG_VERSION), templateCode: Key, templateVersion: z.literal("1"),
  variant: Key, rootTaskId: Key.max(36), planRevision: Revision, subject: Subject, input: OriginalInput,
  resourcePolicy: z.object({ reference: Key, revision: Revision, limits: RunnerLimits,
    gatewayBudgetRef: Key, gatewayBudgetRevision: Revision }).strict(),
  nodes: z.array(z.object({ nodeId: Key, taskId: Key.max(36), definitionCode: z.union([OwnerCode, SpecialistCode]), definitionVersion: z.literal("1"),
    subject: Subject, parentTaskId: Key.max(36).nullable(), dependsOn: z.array(Key).max(3), required: z.boolean(),
    limits: RunnerLimits, tools: z.array(PlannedTool).max(100) }).strict()).min(1).max(4),
  intents: z.array(BusinessIntent).max(100) }).strict();
export type CatalogPlan = z.infer<typeof CatalogPlan>;
export const ArtifactEnvelope = z.object({ outputVersion: z.literal("multimodal-agent-output-1"), taskId: Key.max(36), resultId: Key,
  definitionCode: z.union([OwnerCode, SpecialistCode]), definitionVersion: z.literal("1"), subject: Subject,
  purpose: Key, text: z.string().min(1).max(16000), sources: z.array(ArtifactSource).min(1).max(64),
  missing: z.array(z.object({ field: Key, reason: z.string().min(1).max(500) }).strict()).max(64),
  receiptReferences: z.array(z.object({ operationId: z.string().uuid(), receiptReference: Key.nullable(),
    state: z.enum(["recorded", "unknown", "unavailable"]) }).strict()).max(100), modelTextIsBusinessReceipt: z.literal(false) }).strict();
export type ArtifactEnvelope = z.infer<typeof ArtifactEnvelope>;
export class CatalogError extends Error {
  constructor(readonly code: "invalid" | "denied" | "changed" | "not_connected", message: string) { super(message); }
}
export function fail(message: string): never { throw new CatalogError("invalid", message); }
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}
