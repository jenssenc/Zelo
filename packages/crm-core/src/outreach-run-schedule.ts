/** 人类和公开规则在同一CRM观察边界登记原run；这里只提交事实，不运输或替代来源/当前委托核验。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { ScheduleCrmOutreachSchema, CrmOutreachRunSchema, CrmOutreachRunReceiptSchema,
  type CrmOutreachRun, type CrmOutreachRunReceipt } from "./outreach-run-contracts";
import type { PostgresCrmOutreachRuns } from "./outreach-run-postgres";
import type { CrmOutreachTemplateService } from "./outreach-template-service";
import type { CrmOutreachTemplateDefinition } from "./outreach-template-contracts";
import type { z } from "zod";
export const crmOutreachProductionKey = (tenantId: string, scope: { customerId: string; contactId?: string }, purpose: CrmOutreachTemplateDefinition["purpose"], at: string) =>
  requestFingerprint([tenantId, "crm.outreach.original-period", scope.customerId, scope.contactId ?? null, purpose, at]);

export async function commitCrmOutreachSchedule<Tx extends CoreHostSqlTransaction>(input: {
  store: PostgresCrmOutreachRuns<Tx>; templates: CrmOutreachTemplateService; principal: CorePrincipal;
  scope: { customerId: string; contactId?: string }; authorizationId: string;
  command: z.infer<typeof ScheduleCrmOutreachSchema>; fingerprint: string; delegationHash: string;
  productionAvailable: boolean; at: Date; source?: CrmOutreachRun["source"];
}): Promise<CrmOutreachRunReceipt> {
  const { store, templates, principal, scope, authorizationId, command, at } = input;
  const previous = await store.receipt(command.operationId);
  if (previous) {
    const run = (await store.read(previous.result.runId))?.value;
    if (previous.actorId !== principal.subjectId || previous.fingerprint !== input.fingerprint)
      throw new CrmError("operation_conflict", "原触达登记键已用于其他请求");
    if (!run || run.ownerId !== principal.subjectId || run.customerId !== scope.customerId || run.contactId !== scope.contactId)
      throw new CrmError("not_found", "原触达结果不在当前本人关系范围");
    return previous.result;
  }
  const detail = await templates.read(principal, scope.customerId, authorizationId, { contactId: scope.contactId }), authorization = detail.authorization;
  if (detail.eligibility !== "eligible" || authorization.revision !== command.expectedAuthorizationRevision
    || authorization.definitionHash !== command.definitionHash || !authorization.publication
    || command.occurrences > authorization.definition.totalIntentLimit - detail.consumedIntents)
    throw new CrmError("state_conflict", "原模板、当前关系或剩余额度不允许该有限委托");
  if (!Number.isFinite(at.getTime()) || Date.parse(command.firstAt) < at.getTime()
    || Date.parse(command.firstAt) + (command.occurrences - 1) * command.intervalHours * 3600000 >= Date.parse(authorization.definition.expiresAt))
    throw new CrmError("state_conflict", "有限排期须在当前时刻及原授权期限内，不能补发积压");
  const key = input.productionAvailable ? crmOutreachProductionKey(principal.tenantId, scope, authorization.definition.purpose,
    input.source?.scheduledFor ?? command.firstAt) : undefined;
  if (key) {
    await store.assertProductionOwner(key, principal.subjectId, input.source?.ruleId);
    if (await store.production(key) || await store.hasLegacyProduction(scope, authorization.definition.purpose, input.source?.scheduledFor ?? command.firstAt))
      throw new CrmError("state_conflict", "同一关系、目的和原期间已有触达结果，只能核原委托");
  }
  const iso = at.toISOString(), run = CrmOutreachRunSchema.parse({ ...scope, id: randomUUID(), ownerId: principal.subjectId, authorizationId,
    publishedRevision: authorization.publication.revision, definitionHash: authorization.definitionHash, mode: authorization.definition.mode,
    revision: 1, state: "running", notice: "none", firstAt: command.firstAt, nextAt: command.firstAt, intervalHours: command.intervalHours,
    occurrences: command.occurrences, confirmed: 0, expiresAt: authorization.definition.expiresAt, createdAt: iso, updatedAt: iso,
    delegationHash: input.delegationHash, reason: command.reason, ...(input.source ? { source: input.source } : {}) });
  await store.insert(run, key);
  const receipt = CrmOutreachRunReceiptSchema.parse({ operationId: command.operationId, runId: run.id, revision: run.revision, action: "scheduled" });
  await store.saveReceipt(principal.subjectId, input.fingerprint, receipt, command.reason);
  return receipt;
}
