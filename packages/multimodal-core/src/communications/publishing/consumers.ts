/** MM23 T23/T30 的原业务消费者。这里只适配草稿与原C05消费，不发布工具、不建Runner、不接受模型正文动作。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { NotificationSelection, NotificationSource, PreviewView, SaveNotificationDraft, SendNotification, parsePublishingReceipt } from "./contracts";
import type { PublishingApprovedCall } from "./ports";
import { publishingReceiptReference, type MultimodalPublishingService } from "./service";
const AgentNotificationDraft = z.object({ enterpriseId: z.string().uuid(), operationId: z.string().uuid(),
  source: NotificationSource, recipientIds: z.array(z.string().min(1).max(191)).min(1).max(50),
  templateId: NotificationSelection.shape.templateId, channel: NotificationSelection.shape.channel, intent: z.string().min(1).max(2000) }).strict();
const SourceNotificationDraft = SaveNotificationDraft.omit({ content: true }).extend({ source: NotificationSource }).strict();
type DraftIdentity = Pick<z.infer<typeof SaveNotificationDraft>, "operationId" | "enterpriseId" | "draftId" | "expectedRevision">;

/** 只核原调用返回的对象与结果，不替代原服务权限、Native或操作号索引。 */
function savedDraftResult(tenantId: string, command: DraftIdentity, input: unknown) {
  try {
    const receipt = parsePublishingReceipt(input), value = receipt.communications;
    if (receipt.tenantId !== tenantId || receipt.operationId !== command.operationId || receipt.enterpriseId !== command.enterpriseId
      || value.action !== "notification.saved" || value.revision !== command.expectedRevision + 1
      || command.draftId !== undefined && value.id !== command.draftId || !value.sourceVersion)
      throw new Error("原通知草稿结果不符");
    return { operationId: receipt.operationId, recordId: value.id, revision: value.revision, state: "draft" as const,
      sourceVersion: value.sourceVersion, receiptReference: publishingReceiptReference(receipt.operationId) };
  } catch { throw new MultimodalError("operation_conflict", "原通知草稿结果与本次范围、动作或版本尚不能完整核对，请保留原操作号"); }
}

function sourceDraftPreview(command: z.infer<typeof SourceNotificationDraft>, original: ReturnType<typeof savedDraftResult>, input: unknown) {
  try {
    const view = PreviewView.parse(input), value = view.preview;
    const selected = new Set(command.recipientIds), represented = [...view.recipients.map(row => row.userId), ...view.excludedRecipients.map(row => row.userId)];
    if (view.lifecycle !== "draft" || value.draftId !== original.recordId || value.enterpriseId !== command.enterpriseId || value.revision !== original.revision
      || value.sourceVersion !== original.sourceVersion || value.templateId !== command.templateId || value.channel !== command.channel
      || view.previewHash !== requestFingerprint(value)
      || value.recipientIds.length !== view.recipients.length || view.recipients.some((row, index) => row.userId !== value.recipientIds[index])
      || represented.length !== selected.size || new Set(represented).size !== represented.length || represented.some(id => !selected.has(id))
      || view.recipients.some(row => {
        const requested = command.recipients?.find(value => value.userId === row.userId);
        return requested !== undefined && requested.audience !== row.audience;
      })) throw new Error("原通知草稿与当前预览不符");
    return view;
  } catch { throw new MultimodalError("operation_conflict", "原通知草稿与当前完整预览尚不能对应，请保留原操作号核对并重新读取"); }
}

export function createPublishingNotificationConsumers(service: Pick<MultimodalPublishingService,
  "saveNotificationDraft" | "readNotificationPreview" | "sendApprovedNotification" | "originalReceipt" | "originalApprovedNotificationReceipt">) {
  return {
    /** 企业首稿引用的兼容入口；完整T23预览使用下方saveDraftWithPreview。 */
    async saveDraft(principal: CorePrincipal, input: unknown) {
      const parsed = AgentNotificationDraft.parse(input), tenantId = principal.tenantId;
      const command = { ...parsed, expectedRevision: 0, content: null, correction: null };
      return savedDraftResult(tenantId, command, await service.saveNotificationDraft(principal, command));
    },
    /** 当前T23业务来源合同；公共范围与修订仍由同一原发布服务复权，不接受模型手写正文。 */
    async saveDraftWithPreview(principal: CorePrincipal, input: unknown) {
      const parsed = SourceNotificationDraft.parse(input), tenantId = principal.tenantId;
      const original = savedDraftResult(tenantId, parsed, await service.saveNotificationDraft(principal, { ...parsed, content: null }));
      const preview = sourceDraftPreview(parsed, original, await service.readNotificationPreview(principal, original.recordId));
      return { ...original, preview };
    },
    readPreview: (principal: CorePrincipal, draftId: string) => service.readNotificationPreview(principal, draftId, true),
    /** 仅原宿主构造的 C05 held-effect 可调用；HTTP里没有批准字段。 */
    async sendApproved(principal: CorePrincipal, call: PublishingApprovedCall) {
      const command = SendNotification.parse(call.command), tenantId = principal.tenantId;
      const original = await service.sendApprovedNotification(principal, call);
      let receipt: ReturnType<typeof parsePublishingReceipt>;
      try {
        receipt = parsePublishingReceipt(original);
        if (receipt.tenantId !== tenantId || receipt.operationId !== command.operationId || receipt.enterpriseId !== command.enterpriseId
          || receipt.communications.action !== "notification.sent" || receipt.communications.id !== command.draftId
          || receipt.communications.revision !== command.expectedRevision + 1 || !receipt.communications.sourceVersion)
          throw new Error("原批准通知结果不符");
      } catch { throw new MultimodalError("operation_conflict", "原通知投递结果与本次批准操作、对象或版本尚不能完整核对，请保留原操作号"); }
      return { receiptReference: publishingReceiptReference(receipt.operationId), operationId: receipt.operationId,
        state: receipt.communications.state, channel: receipt.communications.channel, recipients: receipt.communications.recipients, receipt };
    },
    /** T30恢复持原C05调用，只回读已提交批准和原站内投递。 */
    observeApproved: service.originalApprovedNotificationReceipt.bind(service),
    /** 普通原号核对不证明C05已提交。 */
    readOriginal: service.originalReceipt.bind(service)
  };
}
