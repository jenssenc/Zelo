import { crmPlatformData } from "./platform-data-port";
/** 派发前观察原公共规则、冻结版本/执行和CRM映射。停用阻止后继，不丢失已跨围栏的运输结果。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { readAutomationExecution, readAutomationVersion, parseAutomationJson, type StoredAutomationRule } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { crmOutreachAutomationConfig, crmOutreachAutomationDefinition } from "./outreach-automation-definition";
import type { CrmOutreachRuleRequest } from "./outreach-automation-contracts";
import type { CrmOutreachRun } from "./outreach-run-contracts";
import { CrmOutreachRunReceiptSchema } from "./outreach-run-contracts";
import { PostgresCrmOutreachRules } from "./outreach-automation-postgres";
import { assertCrmMaintenanceRunDispatch } from "./maintenance-action-observation";
export const crmOutreachRuleOperationId = (actionKey: string) => {
  if (!/^automation:[a-f0-9]{64}$/u.test(actionKey)) throw new CrmError("denied", "触达生产必须沿原公共动作键");
  return `op${requestFingerprint(["crm.outreach.public-rule", actionKey]).slice(0, 32)}`;
};
export const crmOutreachRuleInput = (value: CrmOutreachRuleRequest) => {
  const { id: _id, ownerId: _owner, revision: _revision, enabled: _enabled, publishedVersion: _version, publishedHash: _hash,
    productionKey: _key, delegationHash: _delegation, createdAt: _created, updatedAt: _updated, ...input } = value;
  return input;
};
export function crmOutreachRuleSourceFingerprint(value: CrmOutreachRuleRequest) {
  return requestFingerprint(crmOutreachAutomationDefinition(crmOutreachRuleInput(value)));
}
export async function readCrmOutreachPublicRule(tx: CoreHostSqlTransaction, tenantId: string, mapping: CrmOutreachRuleRequest) {
  const rows = await crmPlatformData(tx).readAutomationRule2<StoredAutomationRule[]>([tenantId, mapping.id]);
  if (rows.length !== 1 || rows[0].tenantId !== tenantId || rows[0].id !== mapping.id || rows[0].createdBy !== mapping.ownerId)
    throw new CrmError("state_conflict", "原公共触达规则不可核定");
  return rows[0];
}
export async function crmOutreachPublicSourceState(tx: CoreHostSqlTransaction, tenantId: string, mapping: CrmOutreachRuleRequest) {
  const row = await readCrmOutreachPublicRule(tx, tenantId, mapping);
  if (!mapping.enabled || !Boolean(row.enabled)) return "disabled" as const;
  const version = await readAutomationVersion(tx, tenantId, mapping.id, mapping.publishedVersion);
  if (row.revision !== mapping.revision || row.publishedVersion !== mapping.publishedVersion || version.delegateUserId !== mapping.ownerId
    || version.definitionHash !== mapping.publishedHash || requestFingerprint(parseAutomationJson(version.definition)) !== crmOutreachRuleSourceFingerprint(mapping)
    || requestFingerprint(parseAutomationJson(row.draft)) !== crmOutreachRuleSourceFingerprint(mapping)) return "changed" as const;
  return "current" as const;
}
export async function assertCrmOutreachRuleDispatch(tx: CoreHostSqlTransaction, tenantId: string, run: CrmOutreachRun, at = new Date()) {
  const source = run.source;
  if (!source) return;
  if (source.kind === "maintenance") return assertCrmMaintenanceRunDispatch(tx, tenantId, run, at);
  const mapping = await new PostgresCrmOutreachRules(tx, tenantId, async () => { throw Error("Rule source read only"); }).read(source.ruleId);
  if (!mapping || mapping.ownerId !== run.ownerId || mapping.customerId !== run.customerId || mapping.contactId !== run.contactId
    || mapping.authorizationId !== run.authorizationId || mapping.definitionHash !== run.definitionHash || mapping.publishedVersion !== source.ruleVersion
    || mapping.publishedHash !== source.ruleHash || mapping.firstAt !== source.scheduledFor
    || await crmOutreachPublicSourceState(tx, tenantId, mapping) !== "current")
    throw new CrmError("state_conflict", "原公共触达规则已停用、变化或不再属于该原委托");
  const execution = await readAutomationExecution(tx, tenantId, source.executionId), triggerKey = requestFingerprint({ schedule: mapping.firstAt, request: "original" });
  const actionKey = `automation:${requestFingerprint({ tenantId, ruleId: mapping.id, version: mapping.publishedVersion, trigger: triggerKey })}`;
  if (!execution || execution.ruleId !== mapping.id || execution.ruleVersion !== mapping.publishedVersion || execution.actionKey !== actionKey
    || source.actionKey !== actionKey || execution.triggerKey !== triggerKey || execution.eventId !== null
    || execution.scheduledFor?.toISOString() !== mapping.firstAt || execution.dispatchedAt === null
    || !["running", "unknown", "manual", "success"].includes(execution.status))
    throw new CrmError("state_conflict", "有限触达缺少原公共执行围栏或原执行已停止");
  const version = await readAutomationVersion(tx, tenantId, mapping.id, mapping.publishedVersion);
  crmOutreachAutomationConfig(parseAutomationJson(version.definition));
  const [receipt] = await tx.$queryRaw<Array<{ actorId: string; runId: string; result: unknown }>>`SELECT "actor_id" AS "actorId","run_id" AS "runId",result
    FROM "crm_outreach_run_operations" WHERE "tenant_id"=${tenantId} AND "operation_id"=${crmOutreachRuleOperationId(actionKey)}`;
  const result = receipt && CrmOutreachRunReceiptSchema.parse(parseAutomationJson(receipt.result));
  if (!result || receipt.actorId !== run.ownerId || receipt.runId !== run.id || result.runId !== run.id || result.action !== "scheduled" || result.revision !== 1)
    throw new CrmError("state_conflict", "有限触达缺少原公共动作的已提交收据");
}
