/** 草稿确认与原客服回复共用一次执行、同一Native和唯一操作收据；事件交接失败整笔回滚。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalExecution } from "./service";
import type { MultimodalCommunicationService } from "./communications/service";
import { OriginalSupportReplyReceipt, SendSupportReplyDraft } from "./communications/support-drafts/contracts";
import type { SupportReplyDraftContext, SupportReplyDraftSender } from "./communications/support-drafts/ports";
import type { MultimodalSupportReplyDraftService } from "./communications/support-drafts/service";

export function createSupportReplyDraftSender(execution: MultimodalExecution, original: MultimodalCommunicationService,
  drafts: () => MultimodalSupportReplyDraftService): SupportReplyDraftSender {
  return { async send(principal, input) {
    const command = SendSupportReplyDraft.parse(input);
    if (principal.audience !== "operator") throw new MultimodalError("denied", "仅当前受权客服可以确认发送答复草稿");
    const fingerprint = requestFingerprint({ principal, action: "send-support-reply-draft", command });
    return execution.run({ principal, permission: "support:manage", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context: SupportReplyDraftContext = { principal, store, access };
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId
        || !access.communicationPermissions.includes("support:read") || !access.communicationPermissions.includes("support:manage"))
        throw new MultimodalError("denied", "当前客服权限已变化");
      const previous = await store.communications.operation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "操作号已用于其他办理，请核对原结果");
        await original.assertReceipt(context, previous.receipt);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt;
        return OriginalSupportReplyReceipt.parse(receipt);
      }
      const prepared = await drafts().prepareReplyIn(context, command);
      const receipt = OriginalSupportReplyReceipt.parse(await original.actSupportIn(context, prepared.caseId, prepared.command));
      await store.communications.saveReceipt({ ...receipt, actorId: access.userId, fingerprint });
      // prepare/record必须使用同一context实例，不能把一次确认移动到另一事务。
      await drafts().recordSentIn(context, prepared, receipt);
      return receipt;
    });
  } };
}
