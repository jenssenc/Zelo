/** 不可变维护配方映射为原事件/每日规则；只登记有限触发动作，不解释任意表达式或发送内容。 */
import { z } from "zod";
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema, AutomationScheduleSchema } from "@rental-os/core-contracts/automation";
import type { CoreManifest } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_CORE_VERSION, CrmError, CrmIdSchema, CrmRevisionSchema } from "./contracts";
const ConfigSchema = z.object({ name: z.string().trim().min(1).max(100), recipeId: CrmIdSchema, version: CrmRevisionSchema,
  definitionHash: z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/), schedule: AutomationScheduleSchema.nullable(),
  startsAt: z.string().datetime({ precision: 3 }), endsAt: z.string().datetime({ precision: 3 }) }).strict();
export function crmMaintenanceAutomationDefinition(input: z.infer<typeof ConfigSchema>) {
  const value = ConfigSchema.parse(input);
  return AutomationRuleDefinitionSchema.parse({ name: value.name,
    trigger: value.schedule ? { kind: "schedule", schedule: value.schedule } : { kind: "event", coreId: CRM_CORE_ID, type: "customer.created", version: 1 },
    conditions: [], action: { kind: "core", coreId: CRM_CORE_ID, id: "customer.maintenance.evaluate", version: 1, input: {
      recipeId: { kind: "literal", value: value.recipeId }, version: { kind: "literal", value: value.version },
      definitionHash: { kind: "literal", value: value.definitionHash }, startsAt: { kind: "literal", value: value.startsAt }, endsAt: { kind: "literal", value: value.endsAt }
    } }, limits: { maxAttempts: 1, backoffSeconds: 60, maxBackoffSeconds: 60, concurrency: 1, backlog: value.schedule ? 14 : 100, maxDepth: 1, perMinute: 10 } });
}
export function crmMaintenanceAutomationConfig(input: unknown) {
  const definition = AutomationRuleDefinitionSchema.parse(input);
  if (definition.action.kind !== "core") throw new CrmError("denied", "维护只接原CRM动作");
  const literal = (key: string) => definition.action.kind === "core" && definition.action.input[key]?.kind === "literal" ? definition.action.input[key].value : undefined;
  const config = ConfigSchema.parse({ name: definition.name, recipeId: literal("recipeId"), version: literal("version"), definitionHash: literal("definitionHash"),
    startsAt: literal("startsAt"), endsAt: literal("endsAt"), schedule: definition.trigger.kind === "schedule" ? definition.trigger.schedule : null });
  if (requestFingerprint(definition) !== requestFingerprint(crmMaintenanceAutomationDefinition(config))) throw new CrmError("denied", "维护规则不是原固定有限模板");
  return config;
}
export function createCrmMaintenanceAutomationActions(manifest: CoreManifest) {
  return registerCoreAutomationActions([{ manifest, contribution: { coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION, actions: [{
    id: "customer.maintenance.evaluate", version: 1, title: "核定本人客户事件与时间维护触发依据", approval: "not_required", retry: "never",
    permissions: [{ resource: "maintenance", action: "read" }, { resource: "maintenance", action: "run" }, { resource: "automation", action: "run" }, { resource: "customer", action: "read" }],
    input: [{ id: "recipeId", type: "text", maxLength: 36, required: true, nullable: false },
      { id: "version", type: "number", required: true, nullable: false }, { id: "definitionHash", type: "text", maxLength: 64, required: true, nullable: false },
      { id: "startsAt", type: "text", maxLength: 24, required: true, nullable: false }, { id: "endsAt", type: "text", maxLength: 24, required: true, nullable: false }]
  }] } }]);
}
