/** 场景只转换原合同字段，资格/权限/审核与文件持有仍由原服务决定。 */
import { attachmentProof, type AttachmentProof, type AttachmentTarget } from "../../src/attachments/client";
import { AdminAttachmentField, type AdminAttachmentFieldProps } from "./field";
export type MerchantEvidencePurpose = "legal_entity" | "merchant_agreement" | "settlement_account" | "collection_limit";
export function merchantEvidenceSelection(raw: AttachmentProof, purposes: readonly MerchantEvidencePurpose[]) {
  const proof = attachmentProof(raw), allowed = ["legal_entity", "merchant_agreement", "settlement_account", "collection_limit"];
  if (!purposes.length || new Set(purposes).size !== purposes.length || purposes.some(value => !allowed.includes(value))) throw new Error("须选择原证据用途");
  return { reference: { fileId: proof.fileId, purposes: [...purposes] }, proof };
}
export function invoiceEvidenceSelection(raw: AttachmentProof) {
  const proof = attachmentProof(raw); return { reference: { attachmentId: proof.fileId, fileName: proof.fileName, sha256: proof.sha256 }, proof };
}
export function closeoutEvidenceSelection(raw: AttachmentProof) {
  const proof = attachmentProof(raw); return { reference: { attachmentId: proof.fileId, fileName: proof.fileName }, proof };
}
export function portalMediaSelection(raw: AttachmentProof, kind: "image" | "video" | "chart" | "document", caption: string) {
  const proof = attachmentProof(raw), valid = kind === "image" || kind === "chart" ? ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(proof.mimeType)
    : kind === "video" ? ["video/mp4", "video/webm"].includes(proof.mimeType) : kind === "document" && proof.mimeType === "application/pdf";
  if (!valid || !caption.trim() || caption.trim().length > 300) throw new Error("请选择匹配的门户媒体类型并填写说明");
  return { reference: { fileId: proof.fileId, version: proof.version, kind, caption: caption.trim() }, proof };
}
type SceneProps = Omit<AdminAttachmentFieldProps, "locator" | "title">;
export function MerchantEvidenceAttachments(props: SceneProps & { enterpriseId: string; merchantRecordId?: string }) {
  const { enterpriseId, merchantRecordId, ...field } = props;
  return <AdminAttachmentField {...field} title="企业商户原证据" locator={{ target: { scene: "merchant", id: enterpriseId }, selection: { merchantRecordId } }} />;
}
export function InvoiceAttachments(props: SceneProps & { target: Extract<AttachmentTarget, { scene: "invoice_business" | "invoice_request" | "invoice_book" }>; invoiceBookId?: string }) {
  const { target, invoiceBookId, ...field } = props;
  return <AdminAttachmentField {...field} title="账票原附件" locator={{ target, selection: { invoiceBookId } }} />;
}
export function CloseoutAttachments(props: SceneProps & { enterpriseId: string; businessId: string }) {
  const { enterpriseId, businessId, ...field } = props;
  return <AdminAttachmentField {...field} title="结单原证据" locator={{ target: { scene: "closeout_business", id: businessId, enterpriseId } }} />;
}
export function PortalAttachments(props: SceneProps & { target: Extract<AttachmentTarget, { scene: "portal_content" | "portal_cooperation" | "portal_application" }>; cooperationId?: string }) {
  const { target, cooperationId, ...field } = props;
  return <AdminAttachmentField {...field} title="门户原媒体与材料" locator={{ target, selection: { cooperationId } }} />;
}
