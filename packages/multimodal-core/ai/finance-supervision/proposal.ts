/** T30只从原持久通知预览形成公共C05提案；此文件不批准、不投递，也不消费资金或税票额度。 */
import { z } from "zod";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { NotificationPreview } from "../../src/communications/publishing/contracts";
import { NotificationSendInput } from "./contracts";
export const OriginalNotificationPreview = NotificationPreview;
export const OriginalNotificationInput = z.object({ version: z.literal("multimodal-notification-send-1"), command: NotificationSendInput, preview: OriginalNotificationPreview }).strict();
export function createFinanceNotificationProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalNotificationInput.parse(input.original), { command, preview } = original;
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), contentHash: z.string().regex(/^[0-9a-f]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.string().datetime().parse(input.expiresAt); z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision);
  if (input.scope.kind !== "tenant" || !input.scope.tenantId || command.enterpriseId !== preview.enterpriseId || command.draftId !== preview.draftId || command.expectedRevision !== preview.revision
    || command.previewHash !== requestFingerprint(preview) || input.source.contentHash !== requestFingerprint(original) || new Set(preview.recipientIds).size !== preview.recipientIds.length
    || preview.channelStatus !== "available") throw new Error("原通知预览、持久摘要或渠道与本次提案不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision,
    audience: "operator", scope: input.scope, actions: [{ actionId: input.actionId, toolCode: "multimodal.notification.send", toolVersion: "1", input: { ...input.source }, preview: { ...input.source },
      target: { resourceType: "multimodal-notification", resourceId: preview.draftId, version: String(preview.revision) } }],
    atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}
