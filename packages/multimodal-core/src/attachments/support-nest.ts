/** 原客服附件控制器只转交原身份和附件服务；不另建文件账或业务事务。 */
import { Body, Controller, Header, Inject, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { SUPPORT_ATTACHMENT_HTTP as HTTP, invokeSupportAttachmentHttp, type SupportAttachmentServices } from "./support-http";

@Controller("cores/multimodal")
export class SupportAttachmentController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: SupportAttachmentServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  private invoke(name: keyof typeof HTTP, input: unknown) { return invokeMultimodalHttp(this.principal, who => invokeSupportAttachmentHttp(this.service, who, name, input)); }
  @Post(HTTP.supportAttachmentList.path) @Header("Cache-Control", "no-store")
  list(@Body() input: unknown) { return this.invoke("supportAttachmentList", input); }
  @Post(HTTP.supportAttachmentCreateUpload.path) @Header("Cache-Control", "no-store")
  createUpload(@Body() input: unknown) { return this.invoke("supportAttachmentCreateUpload", input); }
  @Post(HTTP.supportAttachmentReadUpload.path) @Header("Cache-Control", "no-store")
  readUpload(@Body() input: unknown) { return this.invoke("supportAttachmentReadUpload", input); }
  @Post(HTTP.supportAttachmentReadUploadKey.path) @Header("Cache-Control", "no-store")
  readUploadKey(@Body() input: unknown) { return this.invoke("supportAttachmentReadUploadKey", input); }
  @Post(HTTP.supportAttachmentCompleteUpload.path) @Header("Cache-Control", "no-store")
  completeUpload(@Body() input: unknown) { return this.invoke("supportAttachmentCompleteUpload", input); }
  @Post(HTTP.supportAttachmentInspect.path) @Header("Cache-Control", "no-store")
  inspect(@Body() input: unknown) { return this.invoke("supportAttachmentInspect", input); }
  @Post(HTTP.supportAttachmentDownload.path) @Header("Cache-Control", "no-store")
  download(@Body() input: unknown) { return this.invoke("supportAttachmentDownload", input); }
  @Post(HTTP.clientSupportAttachmentList.path) @Header("Cache-Control", "no-store")
  clientList(@Body() input: unknown) { return this.invoke("clientSupportAttachmentList", input); }
  @Post(HTTP.clientSupportAttachmentCreateUpload.path) @Header("Cache-Control", "no-store")
  clientCreateUpload(@Body() input: unknown) { return this.invoke("clientSupportAttachmentCreateUpload", input); }
  @Post(HTTP.clientSupportAttachmentReadUpload.path) @Header("Cache-Control", "no-store")
  clientReadUpload(@Body() input: unknown) { return this.invoke("clientSupportAttachmentReadUpload", input); }
  @Post(HTTP.clientSupportAttachmentReadUploadKey.path) @Header("Cache-Control", "no-store")
  clientReadUploadKey(@Body() input: unknown) { return this.invoke("clientSupportAttachmentReadUploadKey", input); }
  @Post(HTTP.clientSupportAttachmentCompleteUpload.path) @Header("Cache-Control", "no-store")
  clientCompleteUpload(@Body() input: unknown) { return this.invoke("clientSupportAttachmentCompleteUpload", input); }
  @Post(HTTP.clientSupportAttachmentInspect.path) @Header("Cache-Control", "no-store")
  clientInspect(@Body() input: unknown) { return this.invoke("clientSupportAttachmentInspect", input); }
  @Post(HTTP.clientSupportAttachmentDownload.path) @Header("Cache-Control", "no-store")
  clientDownload(@Body() input: unknown) { return this.invoke("clientSupportAttachmentDownload", input); }
}
