/** 只核原报告、消息接收与唯一communications_result；缺结果保持unknown，不重算、不重投。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { PublishingReceipt, type ReportSubscription } from "../publishing/contracts";
import type { PublishingContext, ReportingSources } from "../publishing/ports";
import { reportSubscriptionQuery } from "../publishing/service";
import type { ReportExecution } from "./records";

export function assertReportOwner(context: PublishingContext, subscription: ReportSubscription) {
  if (context.principal.audience !== "operator" || subscription.audience !== "operator" || context.principal.tenantId !== context.access.tenantId
    || context.principal.subjectId !== context.access.userId || subscription.tenantId !== context.access.tenantId || subscription.userId !== context.access.userId)
    throw new MultimodalError("denied", "原报告订阅只能由当前本人后台身份办理");
}
export async function readReportPeriodResult(context: PublishingContext, original: ReportExecution, reporting: ReportingSources) {
  const subscription = await context.store.publishing.subscription(original.confirmation.id);
  if (!subscription) throw new MultimodalError("not_found", "原报告订阅不存在");
  assertReportOwner(context, subscription);
  if (!context.access.communicationPermissions.includes("messages:read")) throw new MultimodalError("denied", "当前消息结果不可读");
  const query = reportSubscriptionQuery(original.confirmation.criteria, original.scheduledFor);
  const periodOperation = await context.store.publishing.reportPeriodOperation(subscription.id, query.from, query.until);
  const operationId = periodOperation ?? original.operationId, result = await context.store.publishing.operation(operationId);
  if (result.status === "absent") {
    if (periodOperation) throw new MultimodalError("state_conflict", "原周期索引与操作结果不一致"); return undefined;
  }
  if (result.status !== "recorded") throw new MultimodalError("operation_conflict", "原报告业务号已被其他动作占用");
  const receipt = result.receipt, value = receipt.communications;
  if (receipt.operationId !== operationId || receipt.tenantId !== context.access.tenantId || receipt.actorId !== context.access.userId
    || value.actorAudience !== "operator" || value.kind !== "report_subscription" || value.id !== subscription.id
    || value.action !== "report.generated" || value.state !== "in_app_recorded" || value.channel !== "in_app" || value.recipients !== 1
    || !value.eventId || !value.report || receipt.enterpriseId !== original.confirmation.criteria.enterpriseId
    || value.report.enterpriseId !== receipt.enterpriseId || value.report.query.from !== query.from || value.report.query.until !== query.until)
    throw new MultimodalError("denied", "原报告结果与本人的订阅期间不符");
  // 原期间已办理时返回原版本，不能套用后来修改的过滤条件生成另一份。
  const projection = await reporting.readIn(context, value.report);
  if (requestFingerprint(projection) !== requestFingerprint(value.report)) throw new MultimodalError("denied", "报告原投影当前不可读");
  await context.store.publishing.assertReceived(value.eventId, [{ userId: context.access.userId, audience: "operator" }]);
  const { actorId: _actor, fingerprint: _fingerprint, ...publicReceipt } = receipt;
  return PublishingReceipt.parse(publicReceipt);
}
