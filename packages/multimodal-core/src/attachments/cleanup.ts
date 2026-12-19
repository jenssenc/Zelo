/** 仅为原清理器增加本Core保留约束；不扫描、不派发、不创建清理许可或绕过原清理收据。 */
import type { FileCleanupParticipants, FileCleanupTransaction } from "@rental-os/platform-server/files";
import { attachmentDenied, attachmentTarget, frozenAttachmentProof } from "./shared";
export type AttachmentCleanupBoundary = Parameters<FileCleanupParticipants<FileCleanupTransaction>["transaction"]>[1];
export function assertAttachmentCleanupRetention(tenantId: string, boundary: AttachmentCleanupBoundary) {
  if (boundary.asset.businessModule !== "multimodal") return;
  if (boundary.asset.tenantId !== tenantId || boundary.session && boundary.session.tenantId !== tenantId) return attachmentDenied("清理租户不匹配");
  attachmentTarget(boundary.asset);
  // 已派发/未知结果仍必须按原收据核对；保留策略不得把原结果记录当成新的DELETE准入。
  if (boundary.phase === "result" || boundary.phase === "observe") return;
  if (boundary.operation === "pending_delete") return attachmentDenied("本Core业务文件保留原证据；缺少逐历史引用释放来源，不能删除原内容");
  if (boundary.operation === "completed_staging") {
    frozenAttachmentProof(boundary.asset);
    if (boundary.session.status !== "completed" || boundary.session.fileAssetId !== boundary.asset.id) return attachmentDenied("原暂存清理会话不符");
    return;
  }
  if (!["pending_upload", "failed"].includes(boundary.asset.status) || !(boundary.phase === "prepare" ? ["cleanup_in_progress"] : ["pending_upload", "failed"]).includes(boundary.session.status)
    || boundary.session.fileAssetId !== boundary.asset.id) return attachmentDenied("过期暂存不能清理已冻结或未知内容");
}
