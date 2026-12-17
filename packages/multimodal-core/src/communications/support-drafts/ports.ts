/** 所有仓储和发送参加者都由原执行器注入同一个 Native；不在本域打开事务、插入事件或写另一份操作账。 */
import type { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../../service";
import type { CommunicationAccess, CommunicationContext, CommunicationStore } from "../ports";
import type { SupportAction } from "../contracts";
import type { MultimodalCommunicationService } from "../service";
import type { OriginalSupportReplyReceipt, SendSupportReplyDraft, SupportReplyDraft, SupportReplyDraftReceipt } from "./contracts";
export type SupportReplyDraftStore = CommunicationStore & { supportReplyDrafts: SupportReplyDraftRepository };
export interface SupportReplyDraftContext extends CommunicationContext { store: SupportReplyDraftStore }
export interface SupportReplyDraftExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: "support:read" | "support:manage" },
    work: (store: SupportReplyDraftStore, access: CommunicationAccess) => Promise<T>): Promise<T>;
}
export interface StoredSupportReplyDraftReceipt extends SupportReplyDraftReceipt { actorId: string; fingerprint: string }
export interface SupportReplyDraftOperations {
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredSupportReplyDraftReceipt }>;
  /** 原 multimodal_operations.communications_result 及原审计；与草稿写入同事务。 */
  saveReceipt(receipt: StoredSupportReplyDraftReceipt): Promise<void>;
}
export interface SupportReplyDraftRepository extends SupportReplyDraftOperations {
  draft(id: string): Promise<SupportReplyDraft | undefined>;
  version(id: string, revision: number): Promise<SupportReplyDraft | undefined>;
  candidates(caseId: string): Promise<SupportReplyDraft[]>;
  save(value: SupportReplyDraft, expectedRevision: number): Promise<void>;
}
export type SupportReplyAuthority = Pick<MultimodalCommunicationService, "assertSupport" | "sources">;
export interface PreparedSupportReply {
  readonly caseId: string;
  readonly command: Readonly<z.infer<typeof SupportAction>>;
}
export interface SupportReplyDraftSender {
  /** 原回复执行器：原操作重放→prepareReplyIn→原reply主体/事件/收据→recordSentIn→原flush/revalidate/commit。 */
  send(principal: CorePrincipal, input: SendSupportReplyDraft): Promise<OriginalSupportReplyReceipt>;
}
export function supportReplyDraftAuditProjection(receipt: StoredSupportReplyDraftReceipt) {
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: "multimodal-support-reply-draft", targetId: receipt.communications.id, revision: receipt.communications.revision,
    fingerprint: receipt.fingerprint, state: receipt.communications.state };
}
