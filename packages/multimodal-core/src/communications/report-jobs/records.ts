/** 只读原规则、不可变版本与AsyncJob；派发/领取/状态更新仍全部归原automation。 */
import { AutomationRuleDefinitionSchema, type AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { parseAutomationJson, previewAutomationSchedule, readAutomationExecution, readAutomationVersion,
  type AutomationTransaction, type StoredAutomationRule } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { confirmationFromDefinition, reportActionInput, reportPeriodOperationId } from "./plan";
import type { ReportJobPurpose } from "./ports";
export async function readReportRule(native: AutomationTransaction, tenantId: string, ruleId: string) {
  const rows = await native.$queryRaw<StoredAutomationRule[]>`SELECT * FROM automation_rules WHERE tenantId=${tenantId} AND id=${ruleId} FOR UPDATE`;
  if (rows.length !== 1) throw new MultimodalError("not_found", "原周期规则不可用"); return rows[0];
}
export async function readReportExecution(native: AutomationTransaction, invocation: AutomationAuthorityRequest, purpose: ReportJobPurpose) {
  const execution = await readAutomationExecution(native, invocation.actor.tenantId, invocation.executionId, true);
  if (!execution || invocation.actor.audience !== "operator" || execution.tenantId !== invocation.actor.tenantId
    || execution.actionKey !== invocation.actionKey || execution.ruleId !== invocation.ruleId || execution.ruleVersion !== invocation.ruleVersion
    || execution.attempt !== invocation.attempt || execution.eventId !== null || !execution.scheduledFor || invocation.actionVersion !== 1)
    throw new MultimodalError("denied", "原报告作业定位、版本或派发次数不符");
  const version = await readAutomationVersion(native, execution.tenantId, execution.ruleId, execution.ruleVersion);
  const definition = parseAutomationJson(version.definition), confirmation = confirmationFromDefinition(definition);
  if (requestFingerprint(definition) !== version.definitionHash || version.definitionHash !== invocation.ruleHash
    || version.delegateUserId !== invocation.actor.userId || confirmation.tenantId !== invocation.actor.tenantId || confirmation.userId !== invocation.actor.userId)
    throw new MultimodalError("denied", "报告原规则摘要或当前委托主体不符");
  const scheduledFor = execution.scheduledFor.toISOString(), triggerKey = requestFingerprint({ schedule: scheduledFor, request: "original" });
  if (execution.triggerKey !== triggerKey || execution.actionKey !== `automation:${requestFingerprint({ tenantId: execution.tenantId,
    ruleId: execution.ruleId, version: execution.ruleVersion, trigger: triggerKey })}`)
    throw new MultimodalError("denied", "报告必须来自原scheduler的稳定计划实例");
  const rule = await readReportRule(native, execution.tenantId, execution.ruleId);
  if (rule.createdBy !== confirmation.userId) throw new MultimodalError("denied", "报告规则不是本人创建的委托");
  const typed = AutomationRuleDefinitionSchema.parse(definition);
  if (typed.trigger.kind !== "schedule" || previewAutomationSchedule(typed.trigger.schedule,
    new Date(execution.scheduledFor.getTime() - 1).toISOString(), scheduledFor, 1).occurrences[0]?.at !== scheduledFor)
    throw new MultimodalError("state_conflict", "报告计划时刻不属于原已确认日历");
  if (purpose === "read_original_result") {
    if (!execution.dispatchedAt) throw new MultimodalError("denied", "尚无原持久派发，不能据此回读执行结果");
  } else {
    const controls = await native.$queryRaw<Array<{ paused: boolean | number }>>`SELECT paused FROM automation_tenants WHERE tenantId=${execution.tenantId}`;
    const dispatchValid = execution.dispatchedAt ? execution.attempt === 1 : purpose === "prepare" && execution.attempt === 0;
    if (!rule.enabled || rule.publishedVersion !== execution.ruleVersion || controls.length !== 1 || controls[0].paused
      || execution.status !== "running" || !dispatchValid || purpose === "execute" && !execution.dispatchedAt)
      throw new MultimodalError("denied", "原周期规则已暂停、替换或不在首次合法派发内");
  }
  return { execution, rule, version, confirmation, input: reportActionInput(confirmation), scheduledFor,
    operationId: reportPeriodOperationId(confirmation, scheduledFor) };
}
export type ReportExecution = Awaited<ReturnType<typeof readReportExecution>>;

/** 恢复/修订会产生新规则版，但不能绕过同期间已派发且结果未明的原作业。只查原账，不另记尝试。 */
export async function hasReportPeriodDispatch(native: AutomationTransaction, original: ReportExecution) {
  // 本域的日/周计划均固定08:00，同一完整期间必有同一scheduledFor；原租户锁阻止并发派发越过核对。
  const rows = await native.$queryRaw<Array<{ definition: unknown; definitionHash: string }>>`
    SELECT v.definition,v.definitionHash FROM automation_executions e
    JOIN automation_rule_versions v ON v.tenantId=e.tenantId AND v.ruleId=e.ruleId AND v.version=e.ruleVersion
    JOIN AsyncJob j ON j.tenantId=e.tenantId AND j.id=e.id
    WHERE e.tenantId=${original.confirmation.tenantId} AND e.id<>${original.execution.id}
      AND e.scheduledFor=${original.execution.scheduledFor} AND e.dispatchedAt IS NOT NULL AND j.jobType='automation.execute'
      AND v.delegateUserId=${original.confirmation.userId}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.coreId'))='multimodal'
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.id'))='report.subscription.generate'
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.input.subscriptionId.value'))=${original.confirmation.id}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.input.period.value'))=${original.confirmation.criteria.period}
    ORDER BY e.dispatchedAt,e.id LIMIT 1 FOR UPDATE`;
  if (!rows.length) return false;
  const definition = parseAutomationJson(rows[0].definition), confirmation = confirmationFromDefinition(definition);
  if (requestFingerprint(definition) !== rows[0].definitionHash || confirmation.tenantId !== original.confirmation.tenantId
    || confirmation.userId !== original.confirmation.userId || confirmation.id !== original.confirmation.id
    || reportPeriodOperationId(confirmation, original.scheduledFor) !== original.operationId)
    throw new MultimodalError("state_conflict", "同期间原派发与订阅不符，须核对原作业结果");
  return true;
}
