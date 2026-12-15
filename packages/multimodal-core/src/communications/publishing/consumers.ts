/** MM23 T23/T30 的原业务消费者。这里只适配草稿与原C05消费，不发布工具、不建Runner、不接受模型正文动作。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { NotificationSelection, NotificationSource } from "./contracts";
import type { PublishingApprovedCall } from "./ports";
import { MultimodalPublishingService, publishingReceiptReference } from "./service";
const AgentNotificationDraft = z.object({ enterpriseId: z.string().uuid(), operationId: z.string().uuid(),
  source: NotificationSource, recipientIds: z.array(z.string().min(1).max(191)).min(1).max(50),
  templateId: NotificationSelection.shape.templateId, channel: NotificationSelection.shape.channel, intent: z.string().min(1).max(2000) }).strict();
export function createPublishingNotificationConsumers(service: MultimodalPublishingService) {
  return {
    /** 可直接供给 FinanceToolServices.notifications。intent只存准备说明，通知正文由原对象产生。 */
    async saveDraft(principal: CorePrincipal, input: unknown) {
      const parsed = AgentNotificationDraft.parse(input);
      const receipt = await service.saveNotificationDraft(principal, { ...parsed, expectedRevision: 0, content: null, correction: null });
      if (!receipt.communications.sourceVersion) throw new Error("通知原草稿缺少来源摘要");
      return { operationId: receipt.operationId, recordId: receipt.communications.id, revision: receipt.communications.revision, state: "draft" as const,
        sourceVersion: receipt.communications.sourceVersion, receiptReference: publishingReceiptReference(receipt.operationId) };
    },
    readPreview: (principal: CorePrincipal, draftId: string) => service.readNotificationPreview(principal, draftId, true),
    /** 仅原宿主构造的 C05 held-effect 可调用；HTTP里没有批准字段。 */
    async sendApproved(principal: CorePrincipal, call: PublishingApprovedCall) {
      const receipt = await service.sendApprovedNotification(principal, call);
      return { receiptReference: publishingReceiptReference(receipt.operationId), operationId: receipt.operationId,
        state: receipt.communications.state, channel: receipt.communications.channel, recipients: receipt.communications.recipients, receipt };
    },
    readOriginal: service.originalReceipt.bind(service)
  };
}
