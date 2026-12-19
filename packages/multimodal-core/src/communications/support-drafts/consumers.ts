/** T22只消费原saveDraft窄口；核同次输入、主体及未发送收据后返回原引用，不发送或新开事务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError, Revision } from "../../contracts";
import type { MultimodalSupportReplyDraftService } from "./service";
import { SupportReplyDraftReceipt } from "./contracts";
import { supportReplyContentHash } from "./rules";
const SupportReplyInputSchema = z.object({
  operationId: Id,
  category: z.literal("support_reply"),
  enterpriseId: Id.nullable(),
  source: z.object({ kind: z.literal("support"), id: Id, revision: Revision }).strict(),
  text: z.string().trim().min(1).max(2000),
  evidence: z.string().trim().min(1).max(1000),
  visibility: z.enum(["shared", "internal"])
}).strict();
const SupportReplyDraftReferenceSchema = z.object({
  operationId: Id,
  recordId: Id,
  revision: Revision,
  state: z.literal("draft"),
  sourceVersion: z.string().min(1).max(128),
  receiptReference: z.string().min(1).max(191)
}).strict();
type SupportReplyInput = z.infer<typeof SupportReplyInputSchema>;
export function createFinanceSupportReplyDrafts(service: Pick<MultimodalSupportReplyDraftService, "saveDraft">) {
  return {
    async saveDraft(principal: CorePrincipal, input: SupportReplyInput): Promise<z.infer<typeof SupportReplyDraftReferenceSchema>> {
      const value = SupportReplyInputSchema.parse(input);
      if (principal.audience !== "operator" || value.category !== "support_reply") throw new MultimodalError("denied", "仅原客服权限可准备答复草稿");
      const { tenantId, subjectId, audience } = principal;
      const command = { operationId: value.operationId, expectedRevision: 0,
        caseId: value.source.id, caseRevision: value.source.revision, enterpriseId: value.enterpriseId,
        text: value.text, evidence: value.evidence, visibility: value.visibility, attachments: [], revisionReason: null };
      const expectedRevision = command.expectedRevision + 1;
      const contentHash = supportReplyContentHash({ text: command.text, evidence: command.evidence,
        visibility: command.visibility, attachments: command.attachments });
      const originalReceipt = await service.saveDraft(principal, command);
      if (principal.tenantId !== tenantId || principal.subjectId !== subjectId || principal.audience !== audience)
        throw new MultimodalError("denied", "原客服草稿办理主体已变化，请按原操作号核对");
      const receipt = SupportReplyDraftReceipt.parse(originalReceipt), result = receipt.communications;
      // 本分支只新建：不能把另一工单、修订回执或不同正文投影成这次草稿。来源hash仍由原服务完整快照证明。
      if (receipt.operationId !== value.operationId || receipt.tenantId !== tenantId || receipt.enterpriseId !== value.enterpriseId
        || result.actorAudience !== audience || result.caseId !== value.source.id || result.caseRevision !== value.source.revision
        || result.action !== "save" || result.revision !== expectedRevision || result.contentHash !== contentHash)
        throw new MultimodalError("state_conflict", "原客服草稿收据与本次来源、内容或版本不一致，请按原操作号核对");
      return SupportReplyDraftReferenceSchema.parse({ operationId: receipt.operationId, recordId: result.id,
        revision: result.revision, state: result.state, sourceVersion: result.sourceVersion,
        receiptReference: `multimodal:operation:${receipt.operationId}` });
    }
  };
}
