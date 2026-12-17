/** 与原附件HTTP贡献对应的浏览器路由；不导入服务端或存储配置。 */
import type { AttachmentHttpRoutes, AttachmentTarget } from "./client";
export function attachmentHttpRoutes(target: AttachmentTarget, audience: "operator" | "client"): AttachmentHttpRoutes {
  if(target.scene==="customer_verification") {
    const base=audience==="client"?"/my/profile/verification/files":"/customer-verifications/files";
    const post=(suffix:string)=>({path:base+"/"+suffix,method:"post" as const});
    return audience==="client"?{createUpload:post("uploads"),readUpload:post("upload-observation"),
      readUploadKey:post("upload-key-observation"),completeUpload:post("upload-completion"),inspect:post("inspect")}
      :{inspect:post("inspect"),download:post("download")};
  }
  const scope = target.scene.startsWith("invoice_") ? "invoices" : target.scene === "merchant" ? "merchants"
    : target.scene === "closeout_business" ? "closeouts" : target.scene === "delivery_receipt" ? "delivery-receipts"
    : target.scene === "handover_weighing" ? "handover-weighing" : target.scene === "support_case" ? "support" : "portal";
  if (audience === "client" && !["invoices", "portal", "delivery-receipts", "support"].includes(scope) || audience === "client" && target.scene === "portal_content"
    || audience === "operator" && target.scene === "portal_application") return {};
  const base = "/attachments/" + (audience === "client" ? "my/" : "") + scope;
  const read = { list: { path: base + "/files", method: "post" as const }, inspect: { path: base + "/inspect", method: "post" as const }, download: { path: base + "/download", method: "post" as const } };
  if (audience === "client" && ["invoices", "delivery-receipts"].includes(scope)) return read;
  return { ...read, createUpload: { path: base + "/uploads", method: "post" },
    readUpload: { path: base + "/upload-observation", method: "post" }, readUploadKey: { path: base + "/upload-key-observation", method: "post" },
    completeUpload: { path: base + "/upload-completion", method: "post" } };
}
