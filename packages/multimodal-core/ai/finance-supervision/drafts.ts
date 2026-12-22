/** T22/T23消费原内容/通知服务与唯一操作收据；不发布、不发送，也不自建客服草稿账。 */
import type { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { PortalContent, PortalContentFields, PortalReceipt, SaveContentDraft } from "../../src/portal/contracts";
import type { MultimodalPortalService } from "../../src/portal/service";
import { PublishingReceipt } from "../../src/communications/publishing/contracts";
import { publishingReceiptReference, type MultimodalPublishingService } from "../../src/communications/publishing/service";
import { ContentDraftInput, FinanceDraftReference, FinanceNotificationDraft, NotificationDraftInput } from "./contracts";
import type { FinanceToolServices } from "./ports";

type ContentInput = z.infer<typeof ContentDraftInput>;
export type FinanceSupportReplyInput = Extract<ContentInput, { category: "support_reply" }>;
export interface FinanceSupportReplyDrafts {
  /** 必须由原MM20持久化未发送答复并返回其原收据；不能调用正式 reply 动作模拟草稿。 */
  saveDraft(principal: CorePrincipal, input: FinanceSupportReplyInput): Promise<z.infer<typeof FinanceDraftReference>>;
}
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const fields = (value: z.infer<typeof PortalContentFields>) => PortalContentFields.parse(Object.fromEntries(
  Object.keys(PortalContentFields.shape).map(key => [key, value[key as keyof z.infer<typeof PortalContentFields>]])));
function operator(principal: CorePrincipal) {
  if (principal.audience !== "operator") throw new MultimodalError("denied", "草稿须经原运营或企业客服身份办理");
}
async function contentVersion(portal: MultimodalPortalService, principal: CorePrincipal, id: string, revision: number) {
  return portal.runtime.run(principal, "portal:read", async context => {
    // 历史版本先复核当前对象可见性；重试仍读指定版本，避免当前分类/许可替换首次命令。
    await portal.runtime.get(context, "content", id);
    const value = await context.store.portal.version("content", id, revision);
    if (!value) return conflict("原内容版本不存在，请回原内容页核对");
    return PortalContent.parse(await portal.runtime.visible(context, value));
  });
}
export function createFinanceContentDraftPort(portal: MultimodalPortalService, supportReplies?: FinanceSupportReplyDrafts): NonNullable<FinanceToolServices["content"]> {
  return { async saveDraft(principal, raw) {
    operator(principal); const input = ContentDraftInput.parse(raw);
    if (input.category === "support_reply") {
      if (!supportReplies) return conflict("MM20尚未提供未发送客服答复的持久草稿入口");
      const result = FinanceDraftReference.parse(await supportReplies.saveDraft(principal, input));
      if (result.operationId !== input.operationId) return conflict("客服草稿原收据操作号不一致");
      return result;
    }
    const source = await contentVersion(portal, principal, input.source.id, input.source.revision);
    if (source.data.kind !== (input.category === "news" ? "news" : "announcement")) return conflict("原内容类别与本次草稿不一致");
    const command = SaveContentDraft.parse({ ...fields(source), operationId: input.operationId,
      ...(input.mode === "revise" ? { id: source.id } : {}), expectedRevision: input.mode === "revise" ? source.revision : 0,
      title: input.title, summary: input.summary, body: input.text, changeReason: input.evidence });
    const receipt = PortalReceipt.parse(await portal.saveContentDraft(principal, command)), ref = receipt.records[0];
    if (receipt.operationId !== input.operationId || receipt.tenantId !== principal.tenantId || receipt.actorAudience !== "operator"
      || receipt.action !== "save_content_draft" || receipt.enterpriseId !== source.enterpriseId || receipt.records.length !== 1
      || ref.kind !== "content" || ref.revision !== command.expectedRevision + 1 || command.id && ref.id !== command.id)
      return conflict("原内容草稿收据范围或版本不一致");
    const persisted = await contentVersion(portal, principal, ref.id, ref.revision);
    if (persisted.state !== "draft" || requestFingerprint(fields(persisted)) !== requestFingerprint(fields(command)))
      return conflict("原持久草稿与本次文案不一致");
    return FinanceDraftReference.parse({ operationId: receipt.operationId, recordId: ref.id, revision: ref.revision, state: "draft",
      sourceVersion: requestFingerprint(fields(persisted)), receiptReference: publishingReceiptReference(receipt.operationId) });
  } };
}

export function createFinanceNotificationDraftPort(publishing: Pick<MultimodalPublishingService, "saveNotificationDraft" | "readNotificationPreview">): NonNullable<FinanceToolServices["notifications"]> {
  return { async saveDraft(principal, raw) {
    operator(principal); const input = NotificationDraftInput.parse(raw);
    const receipt = PublishingReceipt.parse(await publishing.saveNotificationDraft(principal, { ...input, content: null })), result = receipt.communications;
    if (receipt.operationId !== input.operationId || receipt.tenantId !== principal.tenantId || receipt.enterpriseId !== input.enterpriseId
      || result.kind !== "notification" || result.action !== "notification.saved" || result.actorAudience !== "operator"
      || result.state !== "draft" || result.revision !== input.expectedRevision + 1 || input.draftId && result.id !== input.draftId || !result.sourceVersion)
      return conflict("原通知草稿收据范围或版本不一致");
    const preview = await publishing.readNotificationPreview(principal, result.id);
    // 原服务重核来源、接收人、订阅和渠道；发生并发修订时不把新预览冒充本次草稿。
    if (preview.lifecycle !== "draft" || preview.preview.draftId !== result.id || preview.preview.revision !== result.revision
      || preview.preview.enterpriseId !== input.enterpriseId || preview.preview.sourceVersion !== result.sourceVersion)
      return conflict("原通知草稿已变化，请按原操作号核对并重新读取");
    return FinanceNotificationDraft.parse({ operationId: receipt.operationId, recordId: result.id, revision: result.revision,
      state: "draft", sourceVersion: result.sourceVersion, receiptReference: publishingReceiptReference(receipt.operationId), preview });
  } };
}
