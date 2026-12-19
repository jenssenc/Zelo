import { crmPlatformData } from "./platform-data-port";
/** 有限run和手工派发共用原维护来源观察；条件/规则/归属变化立即阻止后继，原运输结果仍可核对。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { readAutomationExecution, readAutomationVersion, parseAutomationJson, previewAutomationSchedule, type StoredAutomationRule } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { PostgresCrmMaintenance } from "./maintenance-postgres";
import { PostgresCrmMaintenanceEffects } from "./maintenance-effect-postgres";
import { crmMaintenanceAutomationDefinition } from "./maintenance-definition";
import { readCrmMaintenanceMatches } from "./maintenance-evaluation";
import { CrmOutreachRunReceiptSchema, type CrmOutreachRun } from "./outreach-run-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { readCrmMaintenanceExecutionSignature } from "./maintenance-platform";
export async function assertCrmMaintenanceRunAuthority<Tx extends PlatformCoreTransaction>(tx: Tx, access: PlatformCoreAccess<Tx>, user: SystemUserRow, run: CrmOutreachRun) {
  if (run.source?.kind !== "maintenance") return;
  if (!run.source.recipeId || !run.source.recipeVersion || user.id !== run.ownerId) throw new CrmError("denied", "原维护委托不属于当前身份");
  const publication = await new PostgresCrmMaintenance(tx, user.tenantId, user.id).version(run.source.recipeId, run.source.recipeVersion);
  if (!publication.delegationHash || await readCrmMaintenanceExecutionSignature(tx, access, user, publication.definition) !== publication.delegationHash)
    throw new CrmError("denied", "原维护动作委托已撤回或修订，必须明确重新发布");
}
export async function assertCrmMaintenanceRunDispatch(tx: CoreHostSqlTransaction, tenantId: string, run: CrmOutreachRun, at: Date) {
  const source = run.source;
  if (!source || source.kind !== "maintenance" || !source.recipeId || !source.recipeVersion || !source.triggerId || !source.evaluationId)
    throw new CrmError("denied", "维护触达缺少原发布、触发和领域映射");
  const store = new PostgresCrmMaintenance(tx, tenantId, run.ownerId), recipe = await store.read(source.recipeId), publication = await store.version(source.recipeId, source.recipeVersion);
  const action = publication.definition.action, target = action?.kind === "outreach" && action.targets.find(item => item.customerId === run.customerId);
  const [rule] = await crmPlatformData(tx).readAutomationRule2<StoredAutomationRule[]>([tenantId, source.ruleId]);
  if (!recipe || recipe.state !== "active" || requestFingerprint(recipe.publication) !== requestFingerprint(publication)
    || recipe.definitionHash !== publication.definitionHash || !target || target.contactId !== run.contactId || target.authorizationId !== run.authorizationId
    || target.definitionHash !== run.definitionHash || publication.ruleId !== source.ruleId || publication.ruleVersion !== source.ruleVersion
    || publication.ruleHash !== source.ruleHash || !rule || rule.createdBy !== run.ownerId || !Boolean(rule.enabled)
    || rule.revision !== recipe.ruleRevision || rule.publishedVersion !== source.ruleVersion || requestFingerprint(parseAutomationJson(rule.draft)) !== source.ruleHash
    || at.toISOString() >= publication.endsAt || at.toISOString() < publication.startsAt || !publication.schedule)
    throw new CrmError("state_conflict", "原维护规则已停用、变化、过期或不再覆盖该关系");
  const version = await readAutomationVersion(tx, tenantId, source.ruleId, source.ruleVersion);
  const expected = crmMaintenanceAutomationDefinition({ name: publication.definition.name, recipeId: recipe.id, version: publication.version,
    definitionHash: publication.definitionHash, schedule: publication.schedule, startsAt: publication.startsAt, endsAt: publication.endsAt });
  const period = source.scheduledFor, triggerKey = requestFingerprint({ schedule: period, request: "original" });
  const actionKey = `automation:${requestFingerprint({ tenantId, ruleId: source.ruleId, version: source.ruleVersion, trigger: triggerKey })}`;
  const execution = await readAutomationExecution(tx, tenantId, source.executionId);
  if (version.delegateUserId !== run.ownerId || version.definitionHash !== source.ruleHash || requestFingerprint(parseAutomationJson(version.definition)) !== requestFingerprint(expected)
    || previewAutomationSchedule(publication.schedule, new Date(Date.parse(period) - 1).toISOString(), period, 1).occurrences[0]?.at !== period
    || !execution || execution.ruleId !== source.ruleId || execution.ruleVersion !== source.ruleVersion || execution.actionKey !== actionKey || source.actionKey !== actionKey
    || execution.triggerKey !== triggerKey || execution.eventId !== null || execution.scheduledFor?.toISOString() !== period || execution.dispatchedAt === null
    || !["running", "unknown", "manual", "success"].includes(execution.status)) throw new CrmError("state_conflict", "维护触达缺少原公共期间及执行围栏");
  const trigger = (await store.triggers(recipe.id, publication.version)).find(value => value.id === source.triggerId);
  const effect = trigger && await new PostgresCrmMaintenanceEffects(tx, tenantId, run.ownerId).read(trigger, publication);
  const matches = await readCrmMaintenanceMatches(tx, tenantId, run.ownerId, publication.definition, at);
  if (!trigger || trigger.state !== "pending" || trigger.customerId !== run.customerId || !effect || effect.runId !== run.id
    || effect.state !== "outreach_scheduled" || effect.evaluationId !== source.evaluationId || effect.authorizationId !== run.authorizationId
    || !matches.some(value => value.customerId === run.customerId && value.basisHash === trigger.basisHash))
    throw new CrmError("state_conflict", "维护原依据已改期、转交、退出或不再符合当前条件");
  const [row] = await tx.$queryRaw<Array<{ actorId: string; result: unknown }>>`SELECT "actor_id" AS "actorId",result FROM "crm_outreach_run_operations"
    WHERE "tenant_id"=${tenantId} AND "operation_id"=${effect.operationId}`;
  const result = row && CrmOutreachRunReceiptSchema.parse(parseAutomationJson(row.result));
  if (!result || row.actorId !== run.ownerId || result.runId !== run.id || result.action !== "scheduled" || result.revision !== 1)
    throw new CrmError("state_conflict", "维护触达缺少原领域登记收据");
}
