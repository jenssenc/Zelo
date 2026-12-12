/** 纸签附件使用原文件服务；场景及受众固定，逐对象读权与上传办理权仍由原领域复核。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalService } from "../service";
import { MultimodalError } from "../contracts";
import { AttachmentUpload, AttachmentOriginalUpload, AttachmentOriginalUploadKey, AttachmentCompletion,
  AttachmentDownload, AttachmentProof, AttachmentList, AttachmentFilePage } from "./contracts";
import { AttachmentUploadReceipt, AttachmentUploadLookup, MULTIMODAL_ATTACHMENT_HTTP } from "./http";

const operator = { method: "POST", audience: "operator", permission: "exceptions:read", purpose: "business", startsNewBusiness: false } as const;
const client = { ...operator, audience: "client", permission: "orders:self" } as const;
export const DELIVERY_ATTACHMENT_HTTP = {
  deliveryAttachmentList: { ...operator, path: "attachments/delivery-receipts/files", summary: "读取本批纸签附件", body: AttachmentList, response: AttachmentFilePage, action: "list" },
  deliveryAttachmentCreateUpload: { ...operator, permission: "exceptions:manage", startsNewBusiness: true, path: "attachments/delivery-receipts/uploads", summary: "创建原纸签上传",
    body: AttachmentUpload, response: AttachmentUploadReceipt, action: "createUpload" },
  deliveryAttachmentReadUpload: { ...operator, path: "attachments/delivery-receipts/upload-observation", summary: "观察原纸签上传状态",
    body: AttachmentOriginalUpload, response: AttachmentUploadReceipt, action: "readUpload" },
  deliveryAttachmentReadUploadKey: { ...operator, path: "attachments/delivery-receipts/upload-key-observation", summary: "按原号观察纸签上传",
    body: AttachmentOriginalUploadKey, response: AttachmentUploadLookup, action: "readUploadKey" },
  deliveryAttachmentCompleteUpload: { ...operator, path: "attachments/delivery-receipts/upload-completion", summary: "冻结原纸签文件",
    body: AttachmentCompletion, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceCompleteUpload.response, action: "completeUpload" },
  deliveryAttachmentInspect: { ...operator, path: "attachments/delivery-receipts/inspect", summary: "核对本批纸签原文件",
    body: AttachmentDownload, response: AttachmentProof, action: "inspect" },
  deliveryAttachmentDownload: { ...operator, path: "attachments/delivery-receipts/download", summary: "读取本批获权纸签原件",
    body: AttachmentDownload, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, action: "download" },
  clientDeliveryAttachmentList: { ...client, path: "attachments/my/delivery-receipts/files", summary: "读取本人本批纸签附件",
    body: AttachmentList, response: AttachmentFilePage, action: "list" },
  clientDeliveryAttachmentInspect: { ...client, path: "attachments/my/delivery-receipts/inspect", summary: "核对本人本批纸签原文件",
    body: AttachmentDownload, response: AttachmentProof, action: "inspect" },
  clientDeliveryAttachmentDownload: { ...client, path: "attachments/my/delivery-receipts/download", summary: "读取本人获权纸签原件",
    body: AttachmentDownload, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, action: "download" }
} as const;
export type DeliveryAttachmentServices = Pick<MultimodalService, "attachments">;
export async function invokeDeliveryAttachmentHttp(service: DeliveryAttachmentServices, principal: CorePrincipal,
  name: keyof typeof DELIVERY_ATTACHMENT_HTTP, input: unknown) {
  const route = DELIVERY_ATTACHMENT_HTTP[name], command = route.body.parse(input);
  if (principal.audience !== route.audience || command.target.scene !== "delivery_receipt")
    throw new MultimodalError("denied", "纸签附件入口与当前受众或原业务场景不符");
  const value = await service.attachments[route.action](command);
  return route.response.parse(value ?? null);
}
