import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { frozenFileContentHash } from "@rental-os/platform-contracts/file-content-binding";
import { readStoredFileAsset, type StoredFileAsset } from "@rental-os/platform-server/files";
import { MultimodalError } from "../contracts";
import { ATTACHMENT_BINDINGS, AttachmentProof, AttachmentTarget } from "./contracts";
import type { AttachmentContext, AttachmentFiles } from "./ports";
export const attachmentDenied = (message = "文件或原业务对象不存在或不可见"): never => { throw new MultimodalError("denied", message); };
export const attachmentUnavailable = (message: string): never => { throw new MultimodalError("state_conflict", `未接通：${message}`); };
export const attachmentSnapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value)));
export function attachmentTarget(asset: Pick<StoredFileAsset, "businessModule" | "businessType" | "businessId" | "uploadScene">): AttachmentTarget {
  const match = Object.entries(ATTACHMENT_BINDINGS).find(([, value]) => value.businessModule === asset.businessModule && value.businessType === asset.businessType && value.uploadScene === asset.uploadScene);
  if (!match || !asset.businessId) return attachmentDenied("未登记的本Core附件场景");
  const composite = ["invoice_business", "invoice_request", "invoice_book", "closeout_business", "customer_verification"].includes(match[0]);
  const parts = asset.businessId.split("/");
  const parsed = AttachmentTarget.safeParse(match[0] === "handover_weighing" ? { scene: match[0], recordedEnterpriseId: parts[0], id: parts.length === 4 ? parts[1] : "", positionId: parts[2], stage: parts[3] }
    : match[0] === "delivery_receipt" ? { scene: match[0], recordedEnterpriseId: parts[0], id: parts.length === 2 ? parts[1] : "" }
    : composite ? { scene: match[0], enterpriseId: parts[0], id: parts.length === 2 ? parts[1] : "" } : { scene: match[0], id: asset.businessId });
  if (!parsed.success) return attachmentDenied("原文件缺少准确业务对象绑定");
  return parsed.data;
}
export function currentAttachmentActor<Native>(context: AttachmentContext<Native>) {
  const { principal, access } = context;
  if (principal.tenantId !== context.tenantId || access.tenantId !== context.tenantId || principal.subjectId !== access.userId
    || access.principal && (access.principal.subjectId !== principal.subjectId || access.principal.audience !== principal.audience || access.principal.tenantId !== context.tenantId))
    attachmentDenied("原文件调用缺少匹配的当前业务主体");
}
export function frozenAttachmentProof(asset: StoredFileAsset) {
  const sha256 = frozenFileContentHash(asset);
  if (asset.status !== "active" || asset.storageProvider === "local_mock" || !sha256) return attachmentDenied("须使用原公共存储已冻结的真实active文件");
  return AttachmentProof.parse({ fileId: asset.id, fileName: asset.fileName, mimeType: asset.mimeType, sizeBytes: asset.sizeBytes, version: asset.updatedAt.toISOString(), sha256 });
}
export async function inspectAttachmentIn<Native>(files: AttachmentFiles<Native>, context: { native: Native; tenantId: string }, fileId: string,
  authorize: (asset: StoredFileAsset) => Promise<void>, hold = false) {
  const readAsset = () => files.readFileAssetIn
    ? files.readFileAssetIn(context.native, context.tenantId, fileId)
    : readStoredFileAsset(files.transaction(context.native), { id: fileId, tenantId: context.tenantId });
  const asset = await readAsset();
  if (!asset || asset.tenantId !== context.tenantId || asset.id !== fileId) return attachmentDenied();
  const proof = frozenAttachmentProof(asset); await authorize(asset);
  if (hold) {
    if (!files.holdActiveFileVersionIn) return attachmentUnavailable("公共文件准确版本持有 holdActiveFileVersionIn");
    await files.holdActiveFileVersionIn(context.native, context.tenantId, asset);
  }
  const after = await readAsset();
  if (!after || attachmentSnapshot(after) !== attachmentSnapshot(asset)) return attachmentDenied("原文件版本在读取期间变化");
  await authorize(after);
  const last = await readAsset();
  if (!last || attachmentSnapshot(last) !== attachmentSnapshot(asset)) return attachmentDenied("原文件在权限复核期间变化");
  return { asset, proof };
}
