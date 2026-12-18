/** 客服工单附件只走原公共文件实例；客户与责任方逐工单读写权仍由同事务原客服参加者核定。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import type { MultimodalService } from "../service";
import { MultimodalError } from "../contracts";
import { AttachmentUpload, AttachmentOriginalUpload, AttachmentOriginalUploadKey, AttachmentCompletion,
  AttachmentDownload, AttachmentProof, AttachmentList, AttachmentFilePage } from "./contracts";
import { AttachmentUploadReceipt, AttachmentUploadLookup, MULTIMODAL_ATTACHMENT_HTTP } from "./http";

const operator = { method: "POST", audience: "operator", permission: "support:read", purpose: "business", startsNewBusiness: false } as const;
const client = { method: "POST", audience: "client", permission: "support:read", purpose: "business", startsNewBusiness: false } as const;
type SupportAttachmentRoute<Audience extends "operator" | "client", Permission extends "support:read" | "support:create", Body extends z.ZodTypeAny, Response extends z.ZodTypeAny, Action extends string, Starts extends boolean = false> = Readonly<{
  method: "POST"; audience: Audience; permission: Permission; purpose: "business"; startsNewBusiness: Starts;
  path: string; summary: string; body: Body; response: Response; action: Action;
}>;
type SupportAttachmentHttp = Readonly<{
  supportAttachmentList: SupportAttachmentRoute<"operator", "support:read", typeof AttachmentList, typeof AttachmentFilePage, "list">;
  supportAttachmentCreateUpload: SupportAttachmentRoute<"operator", "support:read", typeof AttachmentUpload, typeof AttachmentUploadReceipt, "createUpload", true>;
  supportAttachmentReadUpload: SupportAttachmentRoute<"operator", "support:read", typeof AttachmentOriginalUpload, typeof AttachmentUploadReceipt, "readUpload">;
  supportAttachmentReadUploadKey: SupportAttachmentRoute<"operator", "support:read", typeof AttachmentOriginalUploadKey, typeof AttachmentUploadLookup, "readUploadKey">;
  supportAttachmentCompleteUpload: SupportAttachmentRoute<"operator", "support:read", typeof AttachmentCompletion, typeof MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceCompleteUpload.response, "completeUpload">;
  supportAttachmentInspect: SupportAttachmentRoute<"operator", "support:read", typeof AttachmentDownload, typeof AttachmentProof, "inspect">;
  supportAttachmentDownload: SupportAttachmentRoute<"operator", "support:read", typeof AttachmentDownload, typeof MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, "download">;
  clientSupportAttachmentList: SupportAttachmentRoute<"client", "support:read", typeof AttachmentList, typeof AttachmentFilePage, "list">;
  clientSupportAttachmentCreateUpload: SupportAttachmentRoute<"client", "support:create", typeof AttachmentUpload, typeof AttachmentUploadReceipt, "createUpload", true>;
  clientSupportAttachmentReadUpload: SupportAttachmentRoute<"client", "support:read", typeof AttachmentOriginalUpload, typeof AttachmentUploadReceipt, "readUpload">;
  clientSupportAttachmentReadUploadKey: SupportAttachmentRoute<"client", "support:read", typeof AttachmentOriginalUploadKey, typeof AttachmentUploadLookup, "readUploadKey">;
  clientSupportAttachmentCompleteUpload: SupportAttachmentRoute<"client", "support:create", typeof AttachmentCompletion, typeof MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceCompleteUpload.response, "completeUpload">;
  clientSupportAttachmentInspect: SupportAttachmentRoute<"client", "support:read", typeof AttachmentDownload, typeof AttachmentProof, "inspect">;
  clientSupportAttachmentDownload: SupportAttachmentRoute<"client", "support:read", typeof AttachmentDownload, typeof MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, "download">;
}>;
export const SUPPORT_ATTACHMENT_HTTP: SupportAttachmentHttp = {
  supportAttachmentList: { ...operator, path: "attachments/support/files", summary: "读取获权客服工单附件", body: AttachmentList, response: AttachmentFilePage, action: "list" },
  supportAttachmentCreateUpload: { ...operator, startsNewBusiness: true, path: "attachments/support/uploads", summary: "准备原客服工单附件上传", body: AttachmentUpload, response: AttachmentUploadReceipt, action: "createUpload" },
  supportAttachmentReadUpload: { ...operator, path: "attachments/support/upload-observation", summary: "观察原客服附件上传会话", body: AttachmentOriginalUpload, response: AttachmentUploadReceipt, action: "readUpload" },
  supportAttachmentReadUploadKey: { ...operator, path: "attachments/support/upload-key-observation", summary: "按原号观察客服附件上传", body: AttachmentOriginalUploadKey, response: AttachmentUploadLookup, action: "readUploadKey" },
  supportAttachmentCompleteUpload: { ...operator, path: "attachments/support/upload-completion", summary: "冻结原客服工单附件", body: AttachmentCompletion, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceCompleteUpload.response, action: "completeUpload" },
  supportAttachmentInspect: { ...operator, path: "attachments/support/inspect", summary: "核对原客服工单附件版本", body: AttachmentDownload, response: AttachmentProof, action: "inspect" },
  supportAttachmentDownload: { ...operator, path: "attachments/support/download", summary: "读取获权客服工单附件", body: AttachmentDownload, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, action: "download" },
  clientSupportAttachmentList: { ...client, path: "attachments/my/support/files", summary: "读取本人客服工单附件", body: AttachmentList, response: AttachmentFilePage, action: "list" },
  clientSupportAttachmentCreateUpload: { ...client, permission: "support:create", startsNewBusiness: true, path: "attachments/my/support/uploads", summary: "准备本人工单证据上传", body: AttachmentUpload, response: AttachmentUploadReceipt, action: "createUpload" },
  clientSupportAttachmentReadUpload: { ...client, path: "attachments/my/support/upload-observation", summary: "观察本人工单附件上传会话", body: AttachmentOriginalUpload, response: AttachmentUploadReceipt, action: "readUpload" },
  clientSupportAttachmentReadUploadKey: { ...client, path: "attachments/my/support/upload-key-observation", summary: "按原号观察本人工单附件上传", body: AttachmentOriginalUploadKey, response: AttachmentUploadLookup, action: "readUploadKey" },
  clientSupportAttachmentCompleteUpload: { ...client, permission: "support:create", path: "attachments/my/support/upload-completion", summary: "冻结本人工单证据文件", body: AttachmentCompletion, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceCompleteUpload.response, action: "completeUpload" },
  clientSupportAttachmentInspect: { ...client, path: "attachments/my/support/inspect", summary: "核对本人工单附件原文件", body: AttachmentDownload, response: AttachmentProof, action: "inspect" },
  clientSupportAttachmentDownload: { ...client, path: "attachments/my/support/download", summary: "读取本人工单获权附件", body: AttachmentDownload, response: MULTIMODAL_ATTACHMENT_HTTP.attachmentInvoiceDownload.response, action: "download" }
} as const;
export type SupportAttachmentServices = Pick<MultimodalService, "attachments">;
export async function invokeSupportAttachmentHttp(service: SupportAttachmentServices, principal: CorePrincipal, name: keyof typeof SUPPORT_ATTACHMENT_HTTP, input: unknown): Promise<z.output<SupportAttachmentHttp[keyof SupportAttachmentHttp]["response"]>> {
  const route = SUPPORT_ATTACHMENT_HTTP[name], command = route.body.parse(input);
  if (principal.audience !== route.audience || command.target.scene !== "support_case") throw new MultimodalError("denied", "客服附件入口与受众或原场景不符");
  return route.response.parse(await service.attachments[route.action](command) ?? null);
}
