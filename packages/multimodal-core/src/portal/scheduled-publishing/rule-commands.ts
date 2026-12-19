/** 同Native调用原RulesApplication；预约/取消不直接写公共规则表，也不创建第二事务。 */
import type { AutomationActor, CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import type { AutomationEventRegistry } from "@rental-os/core-contracts/platform-events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AutomationRulesApplication, assertAutomationTransaction, type AutomationManagementAuthority, type AutomationRuleAccess, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { ScheduledPublicationBinding, scheduledConfirmationFromDefinition } from "./plan";
import { findScheduledPublication, readScheduledBinding } from "./records";
import type { ScheduledPublishingRuleCommands } from "./ports";

/** authority由原CoreAutomationDelegation.management供给，access仍须核当前Core与准确已审核对象。 */
export function createScheduledPublishingRuleCommands<Native extends AutomationTransaction>(input: {
  authority: AutomationManagementAuthority<Native>; events: AutomationEventRegistry; actions: CoreAutomationRegistry; access: AutomationRuleAccess<Native>;
}): ScheduledPublishingRuleCommands<Native> {
  const joined = (native: Native, actor: AutomationActor) => {
    assertAutomationTransaction(native);
    if (requestFingerprint(actor) !== requestFingerprint(input.authority.current())) throw new MultimodalError("denied", "只能办理本人的原发布委托");
    return new AutomationRulesApplication<Native>({ $transaction: work => work(native) }, input.authority, input.events, input.actions, input.access);
  };
  return {
    async confirmIn(native, actor, definition) {
      const confirmation = scheduledConfirmationFromDefinition(definition), service = joined(native, actor);
      if (confirmation.tenantId !== actor.tenantId || confirmation.publisherId !== actor.userId)
        throw new MultimodalError("denied", "预约与真实发布者不符");
      if (await findScheduledPublication(native, actor.tenantId, confirmation.scheduleOperationId))
        throw new MultimodalError("state_conflict", "原预约号已有持久规则，只能核原确认结果");
      const saved = await service.save({ definition }), published = await service.publish(saved.id, saved.revision, requestFingerprint(definition));
      const binding = ScheduledPublicationBinding.parse({ kind: "automation", ruleId: published.id,
        version: published.publishedVersion, definitionHash: published.publishedHash });
      const original = await readScheduledBinding(native, actor.tenantId, binding);
      if (!published.enabled || published.delegateUserId !== actor.userId || !original.rule.enabled
        || requestFingerprint(original.confirmation) !== requestFingerprint(confirmation))
        throw new MultimodalError("state_conflict", "原单次计划没有持久发布结果");
      return binding;
    },
    async cancelIn(native, actor, confirmation, binding) {
      const service = joined(native, actor), original = await readScheduledBinding(native, actor.tenantId, binding);
      if (confirmation.publisherId !== actor.userId || confirmation.tenantId !== actor.tenantId
        || requestFingerprint(original.confirmation) !== requestFingerprint(confirmation)) throw new MultimodalError("denied", "取消只允许本人准确的原预约");
      if (!original.rule.enabled) return;
      const result = await service.disable(original.rule.id, original.rule.revision);
      if (result.enabled || result.id !== binding.ruleId || result.publishedVersion !== binding.version)
        throw new MultimodalError("state_conflict", "原预约未得到明确停用结果");
    }
  };
}
