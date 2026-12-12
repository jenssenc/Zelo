/** 双磅附件只走原公共文件实例；具体原发管理/到站确认权由同事务原交接参加者核定。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import type { MultimodalService } from "../service";
import { MultimodalError } from "../contracts";
import { AttachmentUpload, AttachmentOriginalUpload, AttachmentOriginalUploadKey, AttachmentCompletion,
  AttachmentDownload, AttachmentProof, AttachmentList, AttachmentFilePage } from "./contracts";
import { AttachmentUploadReceipt, AttachmentUploadLookup, MULTIMODAL_ATTACHMENT_HTTP } from "./http";

const operator = { method: "POST", audience: "operator", permission: "handovers:read", purpose: "business", startsNewBusiness: false } as const;
// 声明引用原 schema，避免公共后台消费时重复展开每个磅单路由的完整 Zod 类型。
type WeighingAttachmentRoute<Body extends z.ZodTypeAny, Response extends z.ZodTypeAny, Action extends string, Starts extends boolean = false> = Readonly<{
  method: "POST"; audience: "operator"; permission: "handovers:read"; purpose: "business"; startsNewBusiness: Starts;
  path: string; summary: string; body: Body; response: Response; action: Action;
}>;
type WeighingAttachmentHttp = Readonly<{
  weighingAttachmentList: WeighingAttachmentRoute<typeof AttachmentList, typeof AttachmentFilePage, "list">;
  weighingAttachmentCreateUpload: WeighingAttachmentRoute<typeof AttachmentUpload, typeof AttachmentUploadReceipt, "createUpload", true>;
  weighingAttachmentReadUpload: WeighingAttachmentRoute<typeof AttachmentOriginalUpload, typeof AttachmentUploadReceipt, "readUpload">;
  weighingAttachmentReadUploadKey: WeighingAttachmentRoute<typeof AttachmentOriginalUploadKey, typeof AttachmentUploadLookup, "readUploadKey">;
  weighingAttachmentCompleteUpload: WeighingAttachmentRoute<typeof AttachmentCompletion, typeof MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceCompleteUpload.response, "completeUpload">;
  weighingAttachmentInspect: WeighingAttachmentRoute<typeof AttachmentDownload, typeof AttachmentProof, "inspect">;
  weighingAttachmentDownload: WeighingAttachmentRoute<typeof AttachmentDownload, typeof MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, "download">;
}>;
export const WEIGHING_ATTACHMENT_HTTP: WeighingAttachmentHttp = {
  weighingAttachmentList: { ...operator, path: "attachments/handover-weighing/files", summary: "读取本行本阶段磅单文件", body: AttachmentList, response: AttachmentFilePage, action: "list" },
  weighingAttachmentCreateUpload: { ...operator, startsNewBusiness: true, path: "attachments/handover-weighing/uploads", summary: "准备本行本阶段原磅单上传", body: AttachmentUpload, response: AttachmentUploadReceipt, action: "createUpload" },
  weighingAttachmentReadUpload: { ...operator, path: "attachments/handover-weighing/upload-observation", summary: "观察原磅单上传会话", body: AttachmentOriginalUpload, response: AttachmentUploadReceipt, action: "readUpload" },
  weighingAttachmentReadUploadKey: { ...operator, path: "attachments/handover-weighing/upload-key-observation", summary: "按原号观察磅单上传", body: AttachmentOriginalUploadKey, response: AttachmentUploadLookup, action: "readUploadKey" },
  weighingAttachmentCompleteUpload: { ...operator, path: "attachments/handover-weighing/upload-completion", summary: "冻结原磅单文件", body: AttachmentCompletion, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceCompleteUpload.response, action: "completeUpload" },
  weighingAttachmentInspect: { ...operator, path: "attachments/handover-weighing/inspect", summary: "核对本行本阶段磅单原件", body: AttachmentDownload, response: AttachmentProof, action: "inspect" },
  weighingAttachmentDownload: { ...operator, path: "attachments/handover-weighing/download", summary: "读取原交接获权磅单", body: AttachmentDownload, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, action: "download" }
} as const;
export type WeighingAttachmentServices = Pick<MultimodalService, "attachments">;
export async function invokeWeighingAttachmentHttp(service: WeighingAttachmentServices, principal: CorePrincipal, name: keyof typeof WEIGHING_ATTACHMENT_HTTP, input: unknown): Promise<z.output<WeighingAttachmentHttp[keyof WeighingAttachmentHttp]["response"]>> {
  const route = WEIGHING_ATTACHMENT_HTTP[name], command = route.body.parse(input);
  if (principal.audience !== route.audience || command.target.scene !== "handover_weighing") throw new MultimodalError("denied", "磅单附件入口与受众或原场景不符");
  return route.response.parse(await service.attachments[route.action](command) ?? null);
}
