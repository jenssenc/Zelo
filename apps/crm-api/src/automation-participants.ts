/** 宿主合并所选Core的真实事件/动作参加者，不另建队列、授权或业务规则。
 * 同Core的不同事实按原类型/版本回到原权威；跨参加者的新组合未获定义者确认时拒绝。 */
import { ForbiddenException } from "@nestjs/common";
import type { CoreManifest } from "@rental-os/core-contracts";
import { registerCoreEvents, type CoreEventDefinition } from "@rental-os/core-contracts/events";
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema, type CoreAutomationAction, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import { readAutomationExecution, readAutomationVersion, parseAutomationJson,
  type AutomationCoreParticipants, type AutomationIdentityTransaction } from "@rental-os/platform-server/automation";

export function composeSelectedAutomationParticipants<Tx extends AutomationIdentityTransaction>(
  manifests: readonly CoreManifest[], participants: readonly AutomationCoreParticipants<Tx>[]
): AutomationCoreParticipants<Tx> {
  const selected = new Map(manifests.map(manifest => [manifest.id, manifest]));
  if (selected.size !== manifests.length || manifests.length > 100 || participants.length > 100)
    throw new Error("crm_automation_selected_sources_invalid");
  const events = new Map<string, CoreEventDefinition[]>(), actions = new Map<string, CoreAutomationAction[]>();
  const eventOwners = new Map<string, AutomationCoreParticipants<Tx>>(), actionOwners = new Map<string, AutomationCoreParticipants<Tx>>();
  const sourceOwners = new Map<AutomationCoreParticipants<Tx>, Map<string, AutomationCoreParticipants<Tx>["sources"][number]>>();
  const actionParticipants = participants.flatMap(provider => [...provider.participants]);
  const key = (coreId: string, name: string, version: number) => `${coreId}:${name}:${version}`;
  for (const provider of participants) {
    const sources = new Map(provider.sources.map(source => [source.coreId, source]));
    if (sources.size !== provider.sources.length) throw new Error("crm_automation_duplicate_source");
    sourceOwners.set(provider, sources);
    for (const source of sources.values()) {
      if (!selected.has(source.coreId) || typeof source.authority.confirm !== "function"
        || !provider.events.entries.some(event => event.coreId === source.coreId))
        throw new Error("crm_automation_source_not_selected");
    }
    for (const entry of provider.events.entries) {
      const { coreId, implementationVersion, permissionCodes: _permissions, ...definition } = entry;
      const identity = key(coreId, entry.type, entry.version);
      if (selected.get(coreId)?.version !== implementationVersion || eventOwners.has(identity) || !sources.has(coreId))
        throw new Error("crm_automation_event_owner_invalid");
      eventOwners.set(identity, provider); events.set(coreId, [...events.get(coreId) ?? [], definition]);
    }
    for (const entry of provider.actions.entries) {
      const { coreId, implementationVersion, permissionCodes: _permissions, ...definition } = entry;
      const identity = key(coreId, entry.id, entry.version);
      if (selected.get(coreId)?.version !== implementationVersion || actionOwners.has(identity)
        || provider.participants.filter(action => key(action.coreId, action.actionId, action.version) === identity).length !== 1)
        throw new Error("crm_automation_action_owner_invalid");
      actionOwners.set(identity, provider); actions.set(coreId, [...actions.get(coreId) ?? [], definition]);
    }
    if (provider.participants.some(action => actionOwners.get(key(action.coreId, action.actionId, action.version)) !== provider))
      throw new Error("crm_automation_action_not_registered");
  }
  const registeredEvents = registerCoreEvents(manifests.filter(manifest => events.has(manifest.id)).map(manifest => ({
    manifest, contribution: { coreId: manifest.id, implementationVersion: manifest.version, events: events.get(manifest.id)! }
  })));
  const registeredActions = registerCoreAutomationActions(manifests.filter(manifest => actions.has(manifest.id)).map(manifest => ({
    manifest, contribution: { coreId: manifest.id, implementationVersion: manifest.version, actions: actions.get(manifest.id)! }
  })));
  const owner = (definition: AutomationRuleDefinition) => {
    const event = definition.trigger.kind === "event"
      ? eventOwners.get(key(definition.trigger.coreId, definition.trigger.type, definition.trigger.version)) : undefined;
    const action = definition.action.kind === "core"
      ? actionOwners.get(key(definition.action.coreId, definition.action.id, definition.action.version)) : undefined;
    if (definition.trigger.kind === "event" && !event || definition.action.kind === "core" && !action
      || event && action && event !== action || !event && !action)
      throw new ForbiddenException("当前宿主未提供这个事件与动作组合的原业务权威");
    return (action ?? event)!;
  };
  return {
    events: registeredEvents, actions: registeredActions, participants: actionParticipants,
    sources: [...events.keys()].map(coreId => ({ coreId, authority: { async confirm(tx, event, reference) {
      const provider = eventOwners.get(key(event.coreId, event.type, event.version));
      const source = provider && sourceOwners.get(provider)?.get(coreId);
      if (event.coreId !== coreId || !source) throw new ForbiddenException("原事件未取得所选Core的事实权威");
      await source.authority.confirm(tx, event, reference);
    } } })),
    async eventFields(tx, actor, event, purpose) {
      const provider = eventOwners.get(key(event.coreId, event.type, event.version));
      if (!provider) throw new ForbiddenException("当前事件没有所选Core的字段权威");
      return provider.eventFields(tx, actor, event, purpose);
    },
    assertDefinition: (tx, user, definition) => owner(definition).assertDefinition(tx, user, definition),
    async assertExecution(tx, user, id, purpose) {
      const execution = await readAutomationExecution(tx, user.tenantId, id);
      if (!execution) throw new ForbiddenException("原执行不在当前组合范围");
      const version = await readAutomationVersion(tx, user.tenantId, execution.ruleId, execution.ruleVersion);
      const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      await owner(definition).assertExecution(tx, user, id, purpose);
    }
  };
}
