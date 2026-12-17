import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SupportCase } from "../contracts";
import { SupportReplyContent, SupportReplySource, type SupportReplyDraft } from "./contracts";
export const supportReplySource = (value: SupportCase) => SupportReplySource.parse({ id: value.id, revision: value.revision,
  enterpriseId: value.enterpriseId, requesterUserId: value.requesterUserId, requesterAudience: value.requesterAudience,
  customerId: value.customerId, source: value.source });
export const supportReplySourceVersion = (value: SupportCase) => requestFingerprint(supportReplySource(value));
export const supportReplyContentHash = (input: SupportReplyContent) => requestFingerprint(SupportReplyContent.parse(input));
export function assertSupportReplyDraftIntegrity(value: SupportReplyDraft) {
  if (value.caseId !== value.source.id || value.enterpriseId !== value.source.enterpriseId
    || value.sourceVersion !== requestFingerprint(value.source) || value.contentHash !== supportReplyContentHash(value.content)
    || (value.state === "sent") !== Boolean(value.sent) || value.sent && value.sent.caseRevision !== value.source.revision + 1
    || new Set(value.content.attachments).size !== value.content.attachments.length) throw new Error("客服答复草稿与原版本、摘要或发送引用不符");
}
