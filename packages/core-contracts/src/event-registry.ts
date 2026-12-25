/** 事件与动作只索引静态声明。宿主可替换登记器，每次交接仍按原信封核对实际返回的定义。 */
import type { AutomationEventEnvelope, RegisteredAutomationEvent } from "./platform-events";

export function indexedDefinitions<T extends object>(definitions: ReadonlyMap<string, T>) {
  return Object.freeze({
    get entries() { return structuredClone([...definitions.values()]); },
    resolve(source: string, name: string, version: number) {
      if (typeof source !== "string" || typeof name !== "string" || typeof version !== "number") return undefined;
      const found = definitions.get(`${source}:${name}:${version}`);
      return found && structuredClone(found);
    }
  });
}

export function registeredEventFields(event: AutomationEventEnvelope, definition: RegisteredAutomationEvent | undefined) {
  const matches = definition && definition.type === event.type && definition.version === event.version
    && definition.objectType === event.object.objectType && event.object.tenantId === event.tenantId;
  if ("coreId" in event) {
    if (!matches || !("coreId" in definition) || definition.coreId !== event.coreId
      || definition.implementationVersion !== event.coreVersion || event.object.coreId !== event.coreId)
      throw new Error("event_version_not_registered");
  } else if (!matches || !("source" in definition) || definition.source !== event.source
    || definition.implementationVersion !== event.sourceVersion || event.object.source !== event.source) {
    throw new Error("platform_event_version_not_registered");
  }
  if (definition.ordering === "object_sequence" ? event.object.sequence === null : event.object.sequence !== null)
    throw new Error("event_sequence_policy_invalid");
  if (event.depth === 0 ? event.causeEventId !== null || event.rootEventId !== event.id
    : event.causeEventId === null || event.causeEventId === event.id || event.rootEventId === event.id)
    throw new Error("event_causation_invalid");
  return definition.fields;
}
