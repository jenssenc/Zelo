/** 将一个CRM业务模板映射为正式公共规则；不增加表达式、任意对象绑定或通用编排。 */
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import type { CoreManifest } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_CORE_VERSION, CrmError } from "./contracts";
import { CrmFirstFollowUpInputSchema, type CrmFirstFollowUpInput } from "./automation-contracts";

export function createCrmAutomationActions(manifest: CoreManifest) {
  return registerCoreAutomationActions([{ manifest, contribution: { coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION, actions: [{
    id: "customer.first-follow-up", version: 1, title: "为新客户建立本人首次跟进待办", approval: "not_required", retry: "never",
    permissions: [{ resource: "automation", action: "run" }, { resource: "customer", action: "read" },
      { resource: "task", action: "read" }, { resource: "task", action: "create" }, { resource: "task", action: "process" }],
    // 公共object_id绑定的传输上限为191；执行仍由原CRM对象和36字符ID合同核定。
    input: [{ id: "customerId", type: "text", maxLength: 191, required: true, nullable: false },
      { id: "title", type: "text", maxLength: 160, required: true, nullable: false },
      { id: "delayHours", type: "number", required: true, nullable: false }]
  }] } }]);
}
export function crmFirstFollowUpDefinition(input: CrmFirstFollowUpInput): AutomationRuleDefinition {
  const fields = CrmFirstFollowUpInputSchema.parse(input);
  return AutomationRuleDefinitionSchema.parse({ name: fields.name,
    trigger: { kind: "event", coreId: CRM_CORE_ID, type: "customer.created", version: 1 }, conditions: [],
    action: { kind: "core", coreId: CRM_CORE_ID, id: "customer.first-follow-up", version: 1,
      input: { customerId: { kind: "object_id" }, title: { kind: "literal", value: fields.title }, delayHours: { kind: "literal", value: fields.delayHours } } },
    limits: { maxAttempts: 1, backoffSeconds: 60, maxBackoffSeconds: 60, concurrency: 1, backlog: 100, maxDepth: 1, perMinute: 10 }
  });
}
export function crmFirstFollowUpConfig(input: unknown): CrmFirstFollowUpInput {
  const definition = AutomationRuleDefinitionSchema.parse(input), action = definition.action;
  if (action.kind !== "core") throw new CrmError("denied", "该规则不是CRM首次跟进模板");
  const fields = CrmFirstFollowUpInputSchema.parse({ name: definition.name,
    title: action.input.title?.kind === "literal" ? action.input.title.value : undefined,
    delayHours: action.input.delayHours?.kind === "literal" ? action.input.delayHours.value : undefined });
  if (requestFingerprint(definition) !== requestFingerprint(crmFirstFollowUpDefinition(fields)))
    throw new CrmError("denied", "CRM首次跟进只接受已登记的固定业务模板");
  return fields;
}
