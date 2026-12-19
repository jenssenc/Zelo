/** 未选 CRM 时仍交接 Rental 原结算事件。只接原事件和站内通知，未登记任何行业写动作。 */
import { ForbiddenException } from "@nestjs/common";
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { AutomationRuleDefinitionSchema, registerCoreAutomationActions, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { parseAutomationJson, readAutomationEventRecord, readAutomationExecution, readAutomationVersion, type AutomationCoreParticipants } from "@rental-os/platform-server/automation";
import type { RentalHostCoreContext } from "@rental-os/rental-api/additional-cores";
import type { createRentalServiceCompletion } from "@rental-os/rental-core/collaboration";

type Tx = Parameters<NonNullable<RentalHostCoreContext["deploymentForTransaction"]>>[0];
export function createRentalAutomationParticipants(
  source: ReturnType<typeof createRentalServiceCompletion>,
  options: { readEvent?: (tx: Tx, tenantId: string, eventId: string) => Promise<{ envelope: unknown; fingerprint: string } | null> } = {}
): AutomationCoreParticipants<Tx> {
  const readEvent = options.readEvent ?? ((tx: Tx, tenantId: string, eventId: string) => readAutomationEventRecord(tx, tenantId, eventId));
  const requireDefinition = (rule: AutomationRuleDefinition) => {
    if (rule.trigger.kind !== "event" || rule.trigger.coreId !== source.manifest.id
      || !source.events.resolve(rule.trigger.coreId, rule.trigger.type, rule.trigger.version) || rule.action.kind !== "notification")
      throw new ForbiddenException("当前Rental事件只提供已登记的站内通知");
  };
  return { events: source.events, actions: registerCoreAutomationActions([]),
    sources: [{ coreId: source.manifest.id, authority: source.authority }], participants: [], eventFields: source.eventFields,
    async assertDefinition(tx, user, rule) {
      requireDefinition(rule);
      await source.assertAccess(tx, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, "business");
    },
    async assertExecution(tx, user, id, purpose) {
      const execution = await readAutomationExecution(tx, user.tenantId, id);
      if (!execution?.eventId || purpose !== (execution.dispatchedAt ? "original_receipt" : "business"))
        throw new ForbiddenException("Rental原事件执行用途不符");
      const version = await readAutomationVersion(tx, user.tenantId, execution.ruleId, execution.ruleVersion);
      const rule = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      requireDefinition(rule);
      if (version.delegateUserId !== user.id) throw new ForbiddenException("Rental原通知只向当前原委托人开放");
      const record = await readEvent(tx, user.tenantId, execution.eventId);
      if (!record) throw new ForbiddenException("Rental原事件不可用");
      const event = CoreEventEnvelopeSchema.parse(parseAutomationJson(record.envelope));
      if (event.id !== execution.eventId || event.tenantId !== user.tenantId || rule.trigger.kind !== "event"
        || event.coreId !== rule.trigger.coreId || event.type !== rule.trigger.type || event.version !== rule.trigger.version
        || requestFingerprint(event) !== record.fingerprint) throw new ForbiddenException("Rental原事件与执行来源不一致");
      const actor = { tenantId: user.tenantId, userId: user.id, audience: "operator" as const };
      await source.assertAccess(tx, actor, purpose);
      await source.eventFields(tx, actor, event, purpose);
    }
  };
}
