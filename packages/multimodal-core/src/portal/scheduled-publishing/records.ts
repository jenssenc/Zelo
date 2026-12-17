/** 只核原规则、AsyncJob及Portal收据；缺原号正文保持unknown，不写另一份预约/执行状态。 */
import type { AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { assertAutomationTransaction, parseAutomationJson, readAutomationExecution, readAutomationVersion,
  type AutomationTransaction, type StoredAutomationRule } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { PortalContent, PortalContentFields, PortalReceipt } from "../contracts";
import type { PortalContext } from "../ports";
import { ScheduledPublicationBinding, scheduledConfirmationFromDefinition, scheduledPublicationFingerprint } from "./plan";
import type { ScheduledPublicationConfirmation } from "./plan";
import type { ScheduledPublishingPurpose } from "./ports";

export async function readScheduledRule(native: AutomationTransaction, tenantId: string, ruleId: string) {
  assertAutomationTransaction(native);
  const rows = await native.$queryRaw<StoredAutomationRule[]>`SELECT * FROM automation_rules WHERE tenantId=${tenantId} AND id=${ruleId} FOR UPDATE`;
  if (rows.length !== 1 || rows[0].tenantId !== tenantId || rows[0].id !== ruleId)
    throw new MultimodalError("not_found", "原定时发布规则不存在");
  return rows[0];
}
export async function readScheduledBinding(native: AutomationTransaction, tenantId: string, input: ScheduledPublicationBinding, current = true) {
  const binding = ScheduledPublicationBinding.parse(input), rule = await readScheduledRule(native, tenantId, binding.ruleId);
  const version = await readAutomationVersion(native, tenantId, binding.ruleId, binding.version);
  const definition = parseAutomationJson<unknown>(version.definition), confirmation = scheduledConfirmationFromDefinition(definition);
  if (version.tenantId !== tenantId || version.ruleId !== binding.ruleId || version.version !== binding.version
    || confirmation.tenantId !== tenantId || version.delegateUserId !== confirmation.publisherId || rule.createdBy !== confirmation.publisherId
    || version.definitionHash !== binding.definitionHash || requestFingerprint(definition) !== binding.definitionHash
    || !(version.publishedAt instanceof Date) || version.publishedAt.getTime() >= Date.parse(confirmation.publishAt)
    || current && rule.publishedVersion !== binding.version)
    throw new MultimodalError("denied", "原预约规则、持久委托或发布版本不符");
  return { rule, version, binding, confirmation };
}
type BindingRow = { ruleId: string; version: number; definitionHash: string };
export async function findScheduledPublication(native: AutomationTransaction, tenantId: string, scheduleOperationId: string) {
  assertAutomationTransaction(native);
  const rows = await native.$queryRaw<BindingRow[]>`SELECT v.ruleId,v.version,v.definitionHash FROM automation_rule_versions v
    WHERE v.tenantId=${tenantId}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.coreId'))='multimodal'
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.id'))='portal.content.publish'
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.input.scheduleOperationId.value'))=${scheduleOperationId}
    ORDER BY v.ruleId,v.version LIMIT 2 FOR UPDATE`;
  if (rows.length > 1) throw new MultimodalError("state_conflict", "原预约号关联了多份规则，须核原记录");
  if (!rows.length) return undefined;
  const value = await readScheduledBinding(native, tenantId, ScheduledPublicationBinding.parse({ kind: "automation", ...rows[0] }), false);
  if (value.confirmation.scheduleOperationId !== scheduleOperationId) throw new MultimodalError("denied", "原预约号与规则正文不符");
  return value;
}
/** 全租户仅作同版本发布围栏，不释放其他发布者的正文或规则；超界整体拒绝。 */
export async function scheduledPublicationsForContent(native: AutomationTransaction, tenantId: string, id: string, revision: number) {
  assertAutomationTransaction(native);
  const rows = await native.$queryRaw<BindingRow[]>`SELECT v.ruleId,v.version,v.definitionHash FROM automation_rule_versions v
    WHERE v.tenantId=${tenantId}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.coreId'))='multimodal'
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.id'))='portal.content.publish'
      AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.input.id.value'))=${id}
      AND JSON_EXTRACT(v.definition,'$.action.input.revision.value')=${revision}
    ORDER BY v.ruleId,v.version LIMIT 101 FOR UPDATE`;
  if (rows.length > 100) throw new MultimodalError("state_conflict", "原内容定时规则超出公共有界范围，须核原规则");
  const values: Awaited<ReturnType<typeof readScheduledBinding>>[] = [];
  for (const row of rows) {
    const value = await readScheduledBinding(native, tenantId, ScheduledPublicationBinding.parse({ kind: "automation", ...row }), false);
    if (value.confirmation.id !== id || value.confirmation.revision !== revision)
      throw new MultimodalError("denied", "原内容预约索引与正文不符");
    values.push(value);
  }
  return values;
}
export async function readScheduledConfirmationReceipt(context: PortalContext, confirmation: ScheduledPublicationConfirmation) {
  const result = await context.store.portal.operation(confirmation.scheduleOperationId);
  if (result.status !== "recorded") throw new MultimodalError("state_conflict", "原预约确认未持久成立，规则文字不能代替业务收据");
  const { actorId, fingerprint, ...body } = result.receipt, receipt = PortalReceipt.parse(body), ref = receipt.records[0];
  if (actorId !== confirmation.publisherId || fingerprint !== scheduledPublicationFingerprint(confirmation, "schedule_publish")
    || receipt.operationId !== confirmation.scheduleOperationId || receipt.tenantId !== confirmation.tenantId
    || receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== confirmation.enterpriseId || receipt.actorAudience !== "operator"
    || receipt.action !== "schedule_publish" || receipt.records.length !== 1 || ref.kind !== "content" || ref.id !== confirmation.id || ref.revision !== confirmation.revision)
    throw new MultimodalError("denied", "原预约收据与发布者、租户或批准版不符");
  const stored = await context.store.portal.version("content", confirmation.id, confirmation.revision);
  if (!stored) throw new MultimodalError("not_found", "缺少原已审核内容版本");
  const approved = PortalContent.parse(stored);
  if (approved.tenantId !== confirmation.tenantId || approved.id !== confirmation.id || approved.revision !== confirmation.revision
    || approved.enterpriseId !== confirmation.enterpriseId || approved.state !== "approved" || !approved.reviewedBy
    || requestFingerprint(approved) !== confirmation.approvedHash || Date.parse(approved.publishAt) !== Date.parse(confirmation.publishAt))
    throw new MultimodalError("denied", "原已审核版本或发布时间与预约不同");
  return { receipt, approved };
}
export async function readScheduledExecution(native: AutomationTransaction, invocation: AutomationAuthorityRequest, purpose: ScheduledPublishingPurpose) {
  assertAutomationTransaction(native);
  const execution = await readAutomationExecution(native, invocation.actor.tenantId, invocation.executionId, true);
  if (!execution || execution.id !== invocation.executionId || invocation.actor.audience !== "operator"
    || execution.tenantId !== invocation.actor.tenantId || execution.actionKey !== invocation.actionKey
    || execution.ruleId !== invocation.ruleId || execution.ruleVersion !== invocation.ruleVersion || execution.attempt !== invocation.attempt
    || execution.eventId !== null || !execution.scheduledFor || execution.maxAttempts !== 1 || invocation.actionVersion !== 1)
    throw new MultimodalError("denied", "原定时发布作业定位、版本或派发次数不符");
  const original = await readScheduledBinding(native, execution.tenantId,
    { kind: "automation", ruleId: execution.ruleId, version: 1, definitionHash: invocation.ruleHash }, purpose !== "read_original_result");
  const { confirmation, binding, rule } = original, scheduledFor = execution.scheduledFor.toISOString();
  const triggerKey = requestFingerprint({ schedule: scheduledFor, request: "original" });
  if (execution.ruleVersion !== binding.version || confirmation.publisherId !== invocation.actor.userId
    || scheduledFor !== confirmation.publishAt || execution.triggerKey !== triggerKey
    || execution.actionKey !== `automation:${requestFingerprint({ tenantId: execution.tenantId, ruleId: execution.ruleId, version: execution.ruleVersion, trigger: triggerKey })}`)
    throw new MultimodalError("denied", "发布须来自原scheduler的唯一准确时刻与持久委托");
  if (purpose === "read_original_result") {
    if (!execution.dispatchedAt) throw new MultimodalError("denied", "尚无原持久派发，不从缺结果推断可重发");
  } else {
    const controls = await native.$queryRaw<Array<{ paused: boolean | number }>>`SELECT paused FROM automation_tenants WHERE tenantId=${execution.tenantId}`;
    const dispatchValid = execution.dispatchedAt ? execution.attempt === 1 : purpose === "prepare" && execution.attempt === 0;
    if (!rule.enabled || controls.length !== 1 || controls[0].paused || execution.status !== "running" || !dispatchValid
      || purpose === "execute" && !execution.dispatchedAt) throw new MultimodalError("denied", "原定时规则已取消、替换或不在首次合法派发内");
  }
  return { ...original, execution, scheduledFor };
}
export async function hasScheduledDispatch(native: AutomationTransaction, value: Awaited<ReturnType<typeof readScheduledBinding>>, exceptId: string | null = null) {
  assertAutomationTransaction(native);
  const rows = await native.$queryRaw<Array<{ id: string; actionKey: string; attempt: number }>>`SELECT e.id,e.actionKey,j.attempt
    FROM automation_executions e JOIN AsyncJob j ON j.tenantId=e.tenantId AND j.id=e.id
    WHERE e.tenantId=${value.confirmation.tenantId} AND e.ruleId=${value.binding.ruleId} AND e.ruleVersion=${value.binding.version}
      AND e.dispatchedAt IS NOT NULL AND j.jobType='automation.execute' AND (${exceptId} IS NULL OR e.id<>${exceptId})
    ORDER BY e.dispatchedAt,e.id LIMIT 2 FOR UPDATE`;
  if (rows.length > 1) throw new MultimodalError("state_conflict", "原单次发布出现多个派发，须核原号");
  if (!rows.length) return false;
  await readScheduledExecution(native, { actor: { tenantId: value.confirmation.tenantId, userId: value.confirmation.publisherId, audience: "operator" },
    executionId: rows[0].id, actionKey: rows[0].actionKey, attempt: rows[0].attempt, ruleId: value.binding.ruleId,
    ruleVersion: value.binding.version, ruleHash: value.binding.definitionHash, actionVersion: 1 }, "read_original_result");
  return true;
}
export async function readScheduledPublicationResult(context: PortalContext, confirmation: ScheduledPublicationConfirmation) {
  const result = await context.store.portal.operation(confirmation.publishOperationId);
  if (result.status === "absent") return undefined;
  if (result.status !== "recorded") throw new MultimodalError("operation_conflict", "原发布号已被其他动作占用");
  const { actorId, fingerprint, ...body } = result.receipt, receipt = PortalReceipt.parse(body), ref = receipt.records[0];
  if (actorId !== confirmation.publisherId || fingerprint !== scheduledPublicationFingerprint(confirmation, "publish")
    || receipt.operationId !== confirmation.publishOperationId || receipt.tenantId !== confirmation.tenantId
    || receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== confirmation.enterpriseId || receipt.actorAudience !== "operator"
    || receipt.action !== "publish" || receipt.records.length !== 1 || ref.kind !== "content" || ref.id !== confirmation.id || ref.revision !== confirmation.revision + 1)
    throw new MultimodalError("denied", "原发布收据不属于本次批准版或原发布号");
  const { approved } = await readScheduledConfirmationReceipt(context, confirmation);
  const stored = await context.store.portal.version("content", confirmation.id, ref.revision);
  if (!stored) throw new MultimodalError("state_conflict", "原发布收据缺少实际内容版本");
  const content = PortalContent.parse(stored);
  if (content.id !== confirmation.id || content.tenantId !== confirmation.tenantId || content.enterpriseId !== confirmation.enterpriseId
    || content.revision !== ref.revision || content.state !== "published" || content.availability !== "live" || content.publishedRevision !== ref.revision
    || !content.publishedAt || Date.parse(content.publishedAt) < Date.parse(confirmation.publishAt)
    || content.updatedBy !== confirmation.publisherId || content.reviewedBy !== approved.reviewedBy || content.editedBy !== approved.editedBy
    || content.changeReason !== confirmation.note || requestFingerprint(PortalContentFields.strip().parse(content)) !== requestFingerprint(PortalContentFields.strip().parse(approved)))
    throw new MultimodalError("denied", "原发布内容与批准快照或实际生效时间不符");
  return receipt;
}
