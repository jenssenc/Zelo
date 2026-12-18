/** 把一个不可变分群版本映射到原每日规则；公共执行者只调用固定CRM动作，不解释客户SQL。 */
import { z } from "zod";
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema, AutomationScheduleSchema } from "@rental-os/core-contracts/automation";
import type { CoreManifest } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_CORE_VERSION, CrmError, CrmIdSchema, CrmRevisionSchema } from "./contracts";
const ConfigSchema = z.object({ name: z.string().trim().min(1).max(100), segmentId: CrmIdSchema, version: CrmRevisionSchema,
  definitionHash: z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/), schedule: AutomationScheduleSchema }).strict();
export function crmSegmentAutomationDefinition(input: z.infer<typeof ConfigSchema>) {
  const value = ConfigSchema.parse(input);
  return AutomationRuleDefinitionSchema.parse({ name: value.name, trigger: { kind: "schedule", schedule: value.schedule }, conditions: [],
    action: { kind: "core", coreId: CRM_CORE_ID, id: "customer.segment.evaluate", version: 1, input: {
      segmentId: { kind: "literal", value: value.segmentId }, version: { kind: "literal", value: value.version },
      definitionHash: { kind: "literal", value: value.definitionHash }
    } }, limits: { maxAttempts: 1, backoffSeconds: 60, maxBackoffSeconds: 60, concurrency: 1, backlog: 14, maxDepth: 1, perMinute: 2 } });
}
export function crmSegmentAutomationConfig(input: unknown) {
  const definition = AutomationRuleDefinitionSchema.parse(input);
  if (definition.action.kind !== "core" || definition.trigger.kind !== "schedule") throw new CrmError("denied", "分群只接原每日定时动作");
  const literal = (key: string) => definition.action.kind === "core" && definition.action.input[key]?.kind === "literal" ? definition.action.input[key].value : undefined;
  const config = ConfigSchema.parse({ name: definition.name, segmentId: literal("segmentId"), version: literal("version"),
    definitionHash: literal("definitionHash"), schedule: definition.trigger.schedule });
  if (requestFingerprint(definition) !== requestFingerprint(crmSegmentAutomationDefinition(config)))
    throw new CrmError("denied", "分群公共规则不是原受控有限模板");
  return config;
}
export function createCrmSegmentAutomationActions(manifest: CoreManifest) {
  return registerCoreAutomationActions([{ manifest, contribution: { coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION, actions: [{
    id: "customer.segment.evaluate", version: 1, title: "按原版本核定本人维护分群及入退组事实", approval: "not_required", retry: "never",
    permissions: [{ resource: "segment", action: "read" }, { resource: "segment", action: "run" },
      { resource: "automation", action: "run" }, { resource: "customer", action: "read" }],
    input: [{ id: "segmentId", type: "text", maxLength: 36, required: true, nullable: false },
      { id: "version", type: "number", required: true, nullable: false },
      { id: "definitionHash", type: "text", maxLength: 64, required: true, nullable: false }]
  }] } }]);
}
