/** Core 事件的静态声明与最小事实信封。登记不证明业务提交，不授予订阅者对象/字段权限。
 * 原业务事务或带持久游标的原收据负责交接；本模块不扫描业务表、不加载执行代码。 */
import { z } from "zod";
import { CoreIdSchema, corePermissionCode, type CoreManifest } from "./manifest";
import { CoreReleaseVersionSchema } from "./version";
import { CoreObjectReferenceSchema } from "./reference";

export const CORE_EVENT_FORMAT = "zelo-core-event-1" as const;
/** 单个 Core 可聚合多个业务子域；总目录仍保持原 100 × 100 的资源上限。 */
export const CORE_EVENT_DEFINITION_LIMIT = 256;
export const CORE_EVENT_REGISTRY_LIMIT = 10_000;
export const CoreEventNameSchema = z.string().min(1).max(80).regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$(?![\s\S])/);
export const CoreEventIdSchema = z.string().min(1).max(128).regex(/^[a-z0-9][a-z0-9_.:-]*$(?![\s\S])/);
export const CoreEventFieldNameSchema = z.string().min(1).max(64)
  .regex(/^(?!(?:constructor|prototype)$)[a-z][a-zA-Z0-9_]*$(?![\s\S])/);
export const CoreEventValueSchema = z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()]);
export type CoreEventValue = z.infer<typeof CoreEventValueSchema>;
export const CoreEventPermissionSchema = z.object({ resource: CoreEventNameSchema, action: CoreEventNameSchema }).strict();
export const CoreEventFieldSchema = z.object({
  id: CoreEventFieldNameSchema,
  type: z.enum(["text", "number", "boolean"]),
  required: z.boolean(),
  nullable: z.boolean(),
  /** 字符串仍受信封总大小限制；无嵌套业务正文或任意 JSON。 */
  maxLength: z.number().int().min(1).max(2000).optional(),
  choices: z.array(CoreEventValueSchema).min(1).max(40).optional()
}).strict();
export type CoreEventField = z.infer<typeof CoreEventFieldSchema>;
export const CoreEventDefinitionSchema = z.object({
  type: CoreEventNameSchema,
  version: z.number().int().min(1).max(65535),
  objectType: CoreEventNameSchema,
  title: z.string().min(1).max(100),
  fields: z.array(CoreEventFieldSchema).max(32),
  readPermissions: z.array(CoreEventPermissionSchema).min(1).max(16),
  /** ordered 流的序号从 1 开始，断档/迟到须核原事实，不按到达时间覆盖对象。 */
  ordering: z.enum(["unordered", "object_sequence"])
}).strict();
export type CoreEventDefinition = z.infer<typeof CoreEventDefinitionSchema>;
export const CoreEventContributionSchema = z.object({
  coreId: CoreIdSchema,
  implementationVersion: CoreReleaseVersionSchema,
  events: z.array(CoreEventDefinitionSchema).max(CORE_EVENT_DEFINITION_LIMIT)
}).strict();
export type CoreEventContribution = z.infer<typeof CoreEventContributionSchema>;

export const CoreEventEnvelopeSchema = z.object({
  format: z.literal(CORE_EVENT_FORMAT),
  id: CoreEventIdSchema,
  tenantId: z.string().min(1).max(191),
  coreId: CoreIdSchema,
  coreVersion: CoreReleaseVersionSchema,
  type: CoreEventNameSchema,
  version: z.number().int().min(1).max(65535),
  object: CoreObjectReferenceSchema.extend({ objectType: CoreEventNameSchema, objectId: z.string().min(1).max(191),
    revision: z.string().min(1).max(128), sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable() }),
  occurredAt: z.string().datetime({ precision: 3 }),
  rootEventId: CoreEventIdSchema,
  causeEventId: CoreEventIdSchema.nullable(),
  depth: z.number().int().min(0).max(8),
  payload: z.record(CoreEventValueSchema)
}).strict();
export type CoreEventEnvelope = z.infer<typeof CoreEventEnvelopeSchema>;

export interface RegisteredCoreEvent extends CoreEventDefinition {
  readonly coreId: string;
  readonly implementationVersion: string;
  readonly permissionCodes: readonly string[];
}
export interface CoreEventRegistry {
  readonly entries: readonly RegisteredCoreEvent[];
  resolve(coreId: string, type: string, version: number): RegisteredCoreEvent | undefined;
}

export function assertCoreEventFields(fields: readonly CoreEventField[]): void {
  const ids = new Set<string>();
  for (const field of fields) {
    if (ids.has(field.id)) throw new Error("event_field_duplicate");
    ids.add(field.id);
    if (field.maxLength !== undefined && field.type !== "text") throw new Error("event_field_length_type_invalid");
    if (field.choices?.some(value => !matchesField(field, value))) throw new Error("event_field_choice_type_invalid");
  }
}

function matchesField(field: CoreEventField, value: CoreEventValue): boolean {
  if (value === null) return field.nullable;
  return field.type === "text" ? typeof value === "string" && value.length <= (field.maxLength ?? 2000)
    : field.type === "number" ? typeof value === "number" && Number.isFinite(value) : typeof value === "boolean";
}

/** 同源字段白名单用于事件和动作输入；调用者仍须从原对象 ACL 取得可释放字段。 */
export function parseCoreEventValues(fields: readonly CoreEventField[], input: unknown): Record<string, CoreEventValue> {
  if (!input || typeof input !== "object" || Array.isArray(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) throw new Error("event_values_invalid");
  const definitions = new Map(fields.map(field => [field.id, field]));
  const result: Record<string, CoreEventValue> = {};
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)!;
    if (typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor)) throw new Error("event_values_invalid");
    const field = definitions.get(key), value = CoreEventValueSchema.parse(descriptor.value);
    if (!field || !matchesField(field, value) || field.choices && !field.choices.includes(value)) throw new Error("event_field_not_allowed");
    result[key] = value;
  }
  if (fields.some(field => field.required && !Object.hasOwn(result, field.id))) throw new Error("event_field_required");
  if (JSON.stringify(result).length > 8000) throw new Error("event_payload_too_large");
  return result;
}

export function registerCoreEvents(sources: readonly { manifest: CoreManifest; contribution: CoreEventContribution }[]): CoreEventRegistry {
  const entries: RegisteredCoreEvent[] = [], definitions = new Map<string, RegisteredCoreEvent>(), cores = new Set<string>();
  if (sources.length > 100) throw new Error("event_core_limit");
  for (const source of sources) {
    const contribution = CoreEventContributionSchema.parse(source.contribution);
    if (entries.length + contribution.events.length > CORE_EVENT_REGISTRY_LIMIT) throw new Error("event_definition_limit");
    if (contribution.coreId !== source.manifest.id || contribution.implementationVersion !== source.manifest.version
      || cores.has(contribution.coreId)) throw new Error("event_contribution_source_invalid");
    cores.add(contribution.coreId);
    const permissions = new Set(source.manifest.permissions.map(value => corePermissionCode(source.manifest.id, value)));
    for (const event of contribution.events) {
      assertCoreEventFields(event.fields);
      const key = `${contribution.coreId}:${event.type}:${event.version}`;
      const permissionCodes = event.readPermissions.map(value => corePermissionCode(contribution.coreId, value));
      if (definitions.has(key) || permissionCodes.some(value => !permissions.has(value))) throw new Error("event_contribution_registration_invalid");
      const registered = { ...event, coreId: contribution.coreId, implementationVersion: contribution.implementationVersion, permissionCodes };
      definitions.set(key, registered);
      entries.push(registered);
    }
  }
  return Object.freeze({ get entries() { return structuredClone(entries); },
    resolve(coreId: string, type: string, version: number) {
      if (typeof coreId !== "string" || typeof type !== "string" || typeof version !== "number") return undefined;
      const found = definitions.get(`${coreId}:${type}:${version}`);
      return found && structuredClone(found);
    } });
}

export function parseRegisteredCoreEvent(registry: CoreEventRegistry, input: unknown): CoreEventEnvelope {
  const event = CoreEventEnvelopeSchema.parse(input), definition = registry.resolve(event.coreId, event.type, event.version);
  if (!definition || definition.implementationVersion !== event.coreVersion || definition.objectType !== event.object.objectType
    || event.object.coreId !== event.coreId || event.object.tenantId !== event.tenantId)
    throw new Error("event_version_not_registered");
  if (definition.ordering === "object_sequence" ? event.object.sequence === null : event.object.sequence !== null)
    throw new Error("event_sequence_policy_invalid");
  if (event.depth === 0 ? event.causeEventId !== null || event.rootEventId !== event.id
    : event.causeEventId === null || event.causeEventId === event.id || event.rootEventId === event.id)
    throw new Error("event_causation_invalid");
  return { ...event, payload: parseCoreEventValues(definition.fields, event.payload) };
}
