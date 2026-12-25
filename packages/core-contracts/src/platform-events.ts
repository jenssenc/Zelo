/** 平台能力事件与Core事件显式区分。静态登记只描述合同，不构造Core清单或授予对象/字段权限。 */
import { z } from "zod";
import { CoreEventEnvelopeSchema, CoreEventFieldSchema, CoreEventIdSchema, CoreEventNameSchema,
  assertCoreEventFields, parseCoreEventValues,
  type CoreEventEnvelope, type CoreEventRegistry, type RegisteredCoreEvent } from "./events";
import { CoreReleaseVersionSchema } from "./version";
import { indexedDefinitions, registeredEventFields } from "./event-registry";

export const PLATFORM_EVENT_FORMAT = "zelo-platform-event-1" as const;
export const PlatformEventSourceSchema = z.string().min(1).max(48).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$(?![\s\S])/);
export const PlatformEventDefinitionSchema = z.object({
  type: CoreEventNameSchema, version: z.number().int().min(1).max(65535), objectType: CoreEventNameSchema,
  title: z.string().min(1).max(100), fields: z.array(CoreEventFieldSchema).max(32),
  readPermissions: z.array(z.string().min(1).max(191).regex(/^[a-z][a-z0-9.-]*(?::[a-z][a-z0-9.-]*)+$(?![\s\S])/)).min(1).max(16),
  ordering: z.enum(["unordered", "object_sequence"])
}).strict();
export const PlatformEventContributionSchema = z.object({ source: PlatformEventSourceSchema,
  implementationVersion: CoreReleaseVersionSchema, events: z.array(PlatformEventDefinitionSchema).max(100) }).strict();
export type PlatformEventContribution = z.infer<typeof PlatformEventContributionSchema>;
export const PlatformEventEnvelopeSchema = z.object({
  format: z.literal(PLATFORM_EVENT_FORMAT), id: CoreEventIdSchema, tenantId: z.string().min(1).max(191),
  source: PlatformEventSourceSchema, sourceVersion: CoreReleaseVersionSchema,
  type: CoreEventNameSchema, version: z.number().int().min(1).max(65535),
  object: z.object({ source: PlatformEventSourceSchema, tenantId: z.string().min(1).max(191), objectType: CoreEventNameSchema,
    objectId: z.string().min(1).max(191), revision: z.string().min(1).max(128),
    sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable() }).strict(),
  occurredAt: z.string().datetime({ precision: 3 }), rootEventId: CoreEventIdSchema,
  causeEventId: CoreEventIdSchema.nullable(), depth: z.number().int().min(0).max(8),
  payload: CoreEventEnvelopeSchema.shape.payload
}).strict();
export type PlatformEventEnvelope = z.infer<typeof PlatformEventEnvelopeSchema>;
export const AutomationEventEnvelopeSchema = z.discriminatedUnion("format", [CoreEventEnvelopeSchema, PlatformEventEnvelopeSchema]);
export type AutomationEventEnvelope = CoreEventEnvelope | PlatformEventEnvelope;
export interface RegisteredPlatformEvent extends z.infer<typeof PlatformEventDefinitionSchema> {
  readonly source: string; readonly implementationVersion: string; readonly permissionCodes: readonly string[];
}
export interface PlatformEventRegistry {
  readonly entries: readonly RegisteredPlatformEvent[];
  resolve(source: string, type: string, version: number): RegisteredPlatformEvent | undefined;
}
export type RegisteredAutomationEvent = RegisteredCoreEvent | RegisteredPlatformEvent;
/** sourceKey只用于兼容原内部索引，公开信封绝不把platform来源投影成Core ID。 */
export interface AutomationEventRegistry {
  readonly entries: readonly RegisteredAutomationEvent[];
  resolve(sourceKey: string, type: string, version: number): RegisteredAutomationEvent | undefined;
}
export const isPlatformEvent = (event: AutomationEventEnvelope): event is PlatformEventEnvelope => event.format === PLATFORM_EVENT_FORMAT;
export function automationEventSourceKey(event: AutomationEventEnvelope): string {
  return isPlatformEvent(event) ? `platform:${event.source}` : event.coreId;
}
export function automationTriggerSourceKey(trigger: { kind: string; coreId?: string; source?: string }): string | null {
  return trigger.kind === "event" ? trigger.coreId ?? null : trigger.kind === "platform_event" ? `platform:${trigger.source}` : null;
}
export function registerPlatformEvents(inputs: readonly PlatformEventContribution[]): PlatformEventRegistry {
  if (inputs.length > 16) throw new Error("platform_event_source_limit");
  const definitions = new Map<string, RegisteredPlatformEvent>(), sources = new Set<string>();
  for (const input of inputs) {
    const contribution = PlatformEventContributionSchema.parse(input);
    if (sources.has(contribution.source)) throw new Error("platform_event_source_duplicate");
    sources.add(contribution.source);
    for (const event of contribution.events) {
      assertCoreEventFields(event.fields);
      const key = `${contribution.source}:${event.type}:${event.version}`;
      if (definitions.has(key) || new Set(event.readPermissions).size !== event.readPermissions.length) throw new Error("platform_event_registration_invalid");
      definitions.set(key, { ...event, source: contribution.source,
        implementationVersion: contribution.implementationVersion, permissionCodes: event.readPermissions });
    }
  }
  return indexedDefinitions(definitions);
}
export function combineAutomationEvents(cores: CoreEventRegistry, platform: PlatformEventRegistry): AutomationEventRegistry {
  return Object.freeze({ get entries() { return [...cores.entries, ...platform.entries]; }, resolve(sourceKey: string, type: string, version: number) {
    return sourceKey.startsWith("platform:") ? platform.resolve(sourceKey.slice(9), type, version) : cores.resolve(sourceKey, type, version);
  } });
}
export function parseRegisteredAutomationEvent(registry: AutomationEventRegistry, input: unknown): AutomationEventEnvelope {
  const event = AutomationEventEnvelopeSchema.parse(input);
  // 联合合同已按 format 解析过原信封。交接只读这一个版本，保留字段顺序和历史指纹。
  const definition = registry.resolve(automationEventSourceKey(event), event.type, event.version);
  return { ...event, payload: parseCoreEventValues(registeredEventFields(event, definition), event.payload) };
}
