/** 复用公共日历的一次明确时点，不增加CRM调度语言、来源或外发引擎。 */
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import type { CoreManifest } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_CORE_VERSION, CrmError } from "./contracts";
import { CrmOutreachAutomationInputSchema, type CrmOutreachAutomationInput } from "./outreach-automation-contracts";

export function createCrmOutreachAutomationActions(manifest: CoreManifest) {
  return registerCoreAutomationActions([{ manifest, contribution: { coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION, actions: [{
    id: "outreach.schedule-template", version: 1, title: "按原模板建立一个有限触达委托", approval: "original_authority", retry: "never",
    permissions: [{ resource: "automation", action: "run" }, { resource: "outreach-run", action: "schedule" },
      { resource: "outreach-template", action: "read" }, { resource: "outreach-template", action: "use" },
      { resource: "outreach", action: "read" }, { resource: "outreach", action: "prepare" }, { resource: "outreach", action: "send" },
      { resource: "customer", action: "read" }, { resource: "contact-point", action: "read" }],
    input: [
      { id: "customerId", type: "text", maxLength: 36, required: true, nullable: false },
      { id: "contactId", type: "text", maxLength: 36, required: true, nullable: true },
      { id: "authorizationId", type: "text", maxLength: 36, required: true, nullable: false },
      { id: "expectedAuthorizationRevision", type: "number", required: true, nullable: false },
      { id: "definitionHash", type: "text", maxLength: 64, required: true, nullable: false },
      { id: "firstAt", type: "text", maxLength: 24, required: true, nullable: false },
      { id: "occurrences", type: "number", required: true, nullable: false },
      { id: "intervalHours", type: "number", required: true, nullable: false },
      { id: "reason", type: "text", maxLength: 240, required: true, nullable: false }
    ]
  }] } }]);
}
export function crmOutreachAutomationDefinition(input: CrmOutreachAutomationInput): AutomationRuleDefinition {
  const value = CrmOutreachAutomationInputSchema.parse(input), at = new Date(value.firstAt);
  if (!Number.isFinite(at.getTime()) || at.getUTCSeconds() !== 0 || at.getUTCMilliseconds() !== 0)
    throw new CrmError("state_conflict", "公共规则的首次时点须精确到分钟");
  const { name: _name, customerId: _customer, authorizationId: _authorization, ...schedule } = value;
  return AutomationRuleDefinitionSchema.parse({ name: value.name,
    trigger: { kind: "schedule", schedule: { kind: "daily", timeZone: "UTC", localTime: value.firstAt.slice(11, 16),
      weekdays: [at.getUTCDay()], startsAt: value.firstAt, endsAt: new Date(at.getTime() + 60_000).toISOString(),
      missingTime: "skip", repeatedTime: "earlier", catchUp: "skip", catchUpLimit: 1, catchUpHours: 1, overlap: "skip" } },
    conditions: [], action: { kind: "core", coreId: CRM_CORE_ID, id: "outreach.schedule-template", version: 1,
      input: Object.fromEntries(Object.entries({ ...schedule, customerId: value.customerId, authorizationId: value.authorizationId,
        contactId: value.contactId ?? null }).map(([key, entry]) => [key, { kind: "literal", value: entry }])) },
    limits: { maxAttempts: 1, backoffSeconds: 60, maxBackoffSeconds: 60, concurrency: 1, backlog: 1, maxDepth: 1, perMinute: 1 }
  });
}
export function crmOutreachAutomationConfig(input: unknown): CrmOutreachAutomationInput {
  const definition = AutomationRuleDefinitionSchema.parse(input), action = definition.action;
  if (action.kind !== "core") throw new CrmError("denied", "当前规则不是CRM有限触达动作");
  const fields = Object.fromEntries(Object.entries(action.input).map(([key, binding]) => {
    if (binding.kind !== "literal") throw new CrmError("denied", "有限触达只接受原本人关系的固定规则参数");
    return [key, binding.value];
  }));
  if (fields.contactId === null) delete fields.contactId;
  const value = CrmOutreachAutomationInputSchema.parse({ ...fields, name: definition.name });
  if (requestFingerprint(definition) !== requestFingerprint(crmOutreachAutomationDefinition(value)))
    throw new CrmError("denied", "规则不得扩展原时点、对象、动作或有限执行政策");
  return value;
}
