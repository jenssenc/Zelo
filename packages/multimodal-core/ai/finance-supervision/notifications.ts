/** T30供原MM21/C05装配的业务参加者；只读已审核预览、消费原批准及回读原投递，不建立Runner或批准账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { PublishingReceipt, PublishingReceiptLookup, type SendNotification } from "../../src/communications/publishing/contracts";
import type { PublishingApprovedCall } from "../../src/communications/publishing/ports";
import { publishingReceiptReference, type MultimodalPublishingService } from "../../src/communications/publishing/service";
import { NotificationSendInput } from "./contracts";
import { financeManualEntry } from "./navigation";
import { OriginalNotificationInput } from "./proposal";
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
function operator(principal: CorePrincipal) {
  if (principal.audience !== "operator") throw new MultimodalError("denied", "通知确认只能由原运营发送岗位办理");
}
function originalResult(principal: CorePrincipal, command: SendNotification, raw: unknown) {
  const receipt = PublishingReceipt.parse(raw), value = receipt.communications;
  if (receipt.tenantId !== principal.tenantId || receipt.enterpriseId !== command.enterpriseId || receipt.operationId !== command.operationId
    || value.kind !== "notification" || value.action !== "notification.sent" || value.actorAudience !== "operator" || value.id !== command.draftId
    || value.revision !== command.expectedRevision + 1 || value.state !== "in_app_recorded" || value.channel !== "in_app" || !value.eventId || value.recipients < 1)
    return conflict("原通知结果与本次批准操作、版本或站内接收事实不一致");
  return { status: "recorded" as const, operationId: receipt.operationId, recordId: value.id, revision: value.revision, state: value.state,
    channel: value.channel, recipients: value.recipients, sourceVersion: value.sourceVersion, receiptReference: publishingReceiptReference(receipt.operationId),
    manualEntry: financeManualEntry("multimodal.notification.send", principal, command, receipt) };
}
export function createFinanceNotificationParticipant(publishing: Pick<MultimodalPublishingService, "readNotificationPreview" | "sendApprovedNotification" | "originalReceipt">) {
  return {
    /** 原快照持久化由MM21承担；返回准备材料不代表批准，也没有发送副作用。 */
    async prepare(principal: CorePrincipal, raw: unknown) {
      operator(principal); const command = NotificationSendInput.parse(raw), view = await publishing.readNotificationPreview(principal, command.draftId, true);
      if (view.lifecycle !== "reviewed" || view.preview.enterpriseId !== command.enterpriseId || view.preview.draftId !== command.draftId
        || view.preview.revision !== command.expectedRevision || view.previewHash !== command.previewHash || view.previewHash !== requestFingerprint(view.preview)
        || view.preview.channelStatus !== "available") return conflict("须重新读取原已审核通知及可用渠道预览");
      const original = OriginalNotificationInput.parse({ version: "multimodal-notification-send-1", command, preview: view.preview });
      return { original, fingerprint: requestFingerprint(original), manualEntry: financeManualEntry("multimodal.notification.send", principal, command, original) };
    },
    /** call只能由原createPostgresPublishingApprovedCall与真实attachEffect构造，不接受HTTP或模型approved字段。 */
    async execute(principal: CorePrincipal, call: PublishingApprovedCall) {
      operator(principal); const context = call.context;
      if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
        || context.audience !== "operator" || context.actor.kind !== "user" || context.actor.userId !== principal.subjectId
        || context.scope.kind !== "tenant" || context.scope.tenantId !== principal.tenantId || !("access" in context)
        || context.access.locationScope.mode !== "all" || context.access.dataScope === "store"
        || context.access.dataScope === "organization" && !context.access.organizationId)
        throw new MultimodalError("denied", "原通知批准与当前租户用户、地点或组织范围不一致");
      const command = NotificationSendInput.parse(call.command);
      return originalResult(principal, command, await publishing.sendApprovedNotification(principal, call));
    },
    /** 未取得收据仍是unavailable；不得换operationId、重发或把它当作未执行。 */
    async observe(principal: CorePrincipal, raw: unknown) {
      operator(principal); const command = NotificationSendInput.parse(raw), result = PublishingReceiptLookup.parse(await publishing.originalReceipt(principal, command.operationId));
      return result.status === "recorded" ? originalResult(principal, command, result.receipt) : { status: "unavailable" as const };
    }
  };
}
