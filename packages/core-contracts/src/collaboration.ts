/** 跨 Core 的显式对象关系和静态协作声明。引用、映射和登记都不授予业务权限。
 * 每步仍由原 events/automation 派发，并沿目标 Core 的批准、原动作键和原收据恢复。 */
import { z } from "zod";
import { CoreIdSchema, type CoreManifest } from "./manifest";
import { CoreReleaseVersionSchema } from "./version";
import { CoreObjectReferenceSchema } from "./reference";
import { CoreEventNameSchema, CoreEventFieldNameSchema, CoreEventValueSchema, type CoreEventRegistry, type CoreEventValue } from "./events";
import type { AutomationActor, AutomationObservationPurpose, CoreAutomationRegistry } from "./automation";

export const CollaborationIdSchema = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$(?![\s\S])/);
export const CollaborationRevisionSchema = z.number().int().min(1).max(2_000_000_000);
export const CollaborationReferenceSchema = CoreObjectReferenceSchema.extend({ revision: z.string().min(1).max(128) }).strict();
export type CollaborationReference = z.infer<typeof CollaborationReferenceSchema>;
const object = z.object({ coreId: CoreIdSchema, implementationVersion: CoreReleaseVersionSchema,
  objectType: CoreEventNameSchema, containerType: z.string().min(1).max(80).optional(), fields: z.array(CoreEventFieldNameSchema).max(32) }).strict();
const trigger = z.object({ coreId: CoreIdSchema, type: CoreEventNameSchema, version: CollaborationRevisionSchema }).strict();
export const CollaborationDefinitionSchema = z.object({
  id: CoreEventNameSchema, version: CollaborationRevisionSchema, title: z.string().min(1).max(100),
  source: object, target: object,
  steps: z.array(z.object({ id: CoreEventNameSchema, title: z.string().min(1).max(100), trigger,
    action: z.object({ coreId: CoreIdSchema, id: CoreEventNameSchema, version: CollaborationRevisionSchema }).strict()
  }).strict()).min(1).max(8)
}).strict();
export type CollaborationDefinition = z.infer<typeof CollaborationDefinitionSchema>;
export interface CollaborationRegistry {
  readonly entries: readonly CollaborationDefinition[];
  resolve(id: string, version: number): CollaborationDefinition | undefined;
}

/** 声明必须来自实际所选 Core/事件/动作版本；不建立虚拟 Core 或第二套动作目录。 */
export function registerCoreCollaborations(input: { manifests: readonly CoreManifest[]; events: CoreEventRegistry;
  actions: CoreAutomationRegistry; definitions: readonly CollaborationDefinition[] }): CollaborationRegistry {
  if (input.definitions.length > 100) throw new Error("collaboration_definition_limit");
  const manifests = new Map(input.manifests.map(value => [value.id, value]));
  if (manifests.size !== input.manifests.length) throw new Error("collaboration_manifest_duplicate");
  const entries: CollaborationDefinition[] = [], keys = new Set<string>();
  for (const value of input.definitions) {
    const definition = CollaborationDefinitionSchema.parse(value), key = `${definition.id}:${definition.version}`;
    if (keys.has(key) || definition.source.coreId === definition.target.coreId)
      throw new Error("collaboration_definition_invalid");
    for (const side of [definition.source, definition.target]) {
      if (manifests.get(side.coreId)?.version !== side.implementationVersion || new Set(side.fields).size !== side.fields.length)
        throw new Error("collaboration_object_registration_invalid");
    }
    const steps = new Set<string>();
    for (const [index, step] of definition.steps.entries()) {
      const event = input.events.resolve(step.trigger.coreId, step.trigger.type, step.trigger.version);
      const action = input.actions.resolve(step.action.coreId, step.action.id, step.action.version);
      if (steps.has(step.id) || !event || !action || step.action.coreId !== definition.target.coreId
        || event.implementationVersion !== manifests.get(event.coreId)?.version
        || action.implementationVersion !== definition.target.implementationVersion
        || index === 0 && (event.coreId !== definition.source.coreId || event.objectType !== definition.source.objectType)
        || index > 0 && event.coreId !== definition.target.coreId)
        throw new Error("collaboration_step_registration_invalid");
      steps.add(step.id);
    }
    entries.push(definition); keys.add(key);
  }
  return Object.freeze({ get entries() { return structuredClone(entries); }, resolve(id: string, version: number) {
    const value = entries.find(item => item.id === id && item.version === version);
    return value && structuredClone(value);
  } });
}

export const CollaborationMappingSchema = z.object({
  id: CollaborationIdSchema, tenantId: z.string().min(1).max(191), definitionId: CoreEventNameSchema,
  definitionVersion: CollaborationRevisionSchema, revision: CollaborationRevisionSchema,
  source: CollaborationReferenceSchema, target: CollaborationReferenceSchema, active: z.boolean(),
  createdBy: z.string().min(1).max(191), updatedBy: z.string().min(1).max(191),
  createdAt: z.string().datetime({ precision: 3 }), updatedAt: z.string().datetime({ precision: 3 }),
  reason: z.string().trim().min(1).max(300)
}).strict().superRefine((value, context) => {
  if (value.source.tenantId !== value.tenantId || value.target.tenantId !== value.tenantId)
    context.addIssue({ code: z.ZodIssueCode.custom, message: "关系两端必须属于同一当前租户" });
});
export type CollaborationMapping = z.infer<typeof CollaborationMappingSchema>;
/** 交办前由人指定两端定位。只返回双方原投影，候选本身不能作为正式关联。 */
export const CollaborationCandidateQuerySchema = z.object({
  definitionId: CoreEventNameSchema, definitionVersion: CollaborationRevisionSchema,
  source: CoreObjectReferenceSchema, target: CoreObjectReferenceSchema
}).strict();
const candidateSide = z.object({ reference: CollaborationReferenceSchema,
  fields: z.record(CoreEventFieldNameSchema, CoreEventValueSchema) }).strict();
export const CollaborationCandidateSchema = z.object({
  candidateId: CollaborationIdSchema, status: z.literal("unverified_candidate"),
  definitionId: CoreEventNameSchema, definitionVersion: CollaborationRevisionSchema,
  source: candidateSide, target: candidateSide, observedAt: z.string().datetime({ precision: 3 })
}).strict();
export type CollaborationCandidate = z.infer<typeof CollaborationCandidateSchema>;
export const SaveCollaborationMappingSchema = z.object({
  operationId: CollaborationIdSchema, id: CollaborationIdSchema.optional(),
  candidateId: CollaborationIdSchema.optional(),
  expectedRevision: z.number().int().min(0).max(1_999_999_999), definitionId: CoreEventNameSchema,
  definitionVersion: CollaborationRevisionSchema, source: CollaborationReferenceSchema,
  target: CollaborationReferenceSchema, active: z.boolean(), reason: z.string().trim().min(1).max(300)
}).strict().superRefine((value, context) => {
  if (Boolean(value.id) !== (value.expectedRevision > 0))
    context.addIssue({ code: z.ZodIssueCode.custom, message: "新关系从修订0开始，修正须指定原关系与版本" });
  if (value.candidateId && (value.id || !value.active || value.expectedRevision !== 0))
    context.addIssue({ code: z.ZodIssueCode.custom, message: "候选仅用于从修订0确认新关联" });
});
export type SaveCollaborationMapping = z.infer<typeof SaveCollaborationMappingSchema>;

export const CollaborationRunSchema = z.object({
  id: CollaborationIdSchema, tenantId: z.string().min(1).max(191), definitionId: CoreEventNameSchema,
  definitionVersion: CollaborationRevisionSchema, revision: CollaborationRevisionSchema,
  sourceEventId: CollaborationIdSchema, delegateUserId: z.string().min(1).max(191),
  source: CollaborationReferenceSchema, mapping: CollaborationMappingSchema.nullable(),
  /** 只记录关系决策；业务成功/失败/unknown从原AutomationExecution和AsyncJob投影。 */
  status: z.enum(["waiting_mapping", "mapping_conflict", "linked", "mapping_changed", "stopped"]),
  createdAt: z.string().datetime({ precision: 3 }), updatedAt: z.string().datetime({ precision: 3 })
}).strict();
export type CollaborationRun = z.infer<typeof CollaborationRunSchema>;

export interface CollaborationObjectObservation {
  /** 由所属 Core 裁定此版本是当前对象或可读的原事实，不由公共层拼接业务字段。 */
  reference: CollaborationReference;
  fields: Readonly<Record<string, CoreEventValue>>;
}
export interface CollaborationObjectRequest {
  actor: AutomationActor; reference: CollaborationReference; purpose: AutomationObservationPurpose;
  intent: "read" | "link" | "execute"; fields: readonly string[];
}
export interface CollaborationObjectParticipant<Tx> {
  readonly coreId: string; readonly implementationVersion: string; readonly objectType: string;
  /** 同一原事务锁定当前成员/Core/对象/字段范围，回调返回前复验；只停Core可保留原收据读权。
   * link要求本域明确关联权与当前引用版本；read_original_result不能变成新写入许可。
   * fields必须逐项获权，缺项拒绝；不返回额外字段、URL或隐式候选资料。 */
  withObject<T>(transaction: Tx, request: CollaborationObjectRequest,
    work: (observation: CollaborationObjectObservation) => Promise<T>): Promise<T>;
}
