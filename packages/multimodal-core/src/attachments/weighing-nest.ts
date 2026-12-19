/** 原双磅文件控制器只转交原身份和附件服务；不另建文件账或业务事务。 */
import { Body, Controller, Header, Inject, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { WEIGHING_ATTACHMENT_HTTP as HTTP, invokeWeighingAttachmentHttp, type WeighingAttachmentServices } from "./weighing-http";

@Controller("cores/multimodal")
export class WeighingAttachmentController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: WeighingAttachmentServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  private invoke(name: keyof typeof HTTP, input: unknown) { return invokeMultimodalHttp(this.principal, who => invokeWeighingAttachmentHttp(this.service, who, name, input)); }
  @Post(HTTP.weighingAttachmentList.path) @Header("Cache-Control", "no-store")
  list(@Body() input: unknown) { return this.invoke("weighingAttachmentList", input); }
  @Post(HTTP.weighingAttachmentCreateUpload.path) @Header("Cache-Control", "no-store")
  createUpload(@Body() input: unknown) { return this.invoke("weighingAttachmentCreateUpload", input); }
  @Post(HTTP.weighingAttachmentReadUpload.path) @Header("Cache-Control", "no-store")
  readUpload(@Body() input: unknown) { return this.invoke("weighingAttachmentReadUpload", input); }
  @Post(HTTP.weighingAttachmentReadUploadKey.path) @Header("Cache-Control", "no-store")
  readUploadKey(@Body() input: unknown) { return this.invoke("weighingAttachmentReadUploadKey", input); }
  @Post(HTTP.weighingAttachmentCompleteUpload.path) @Header("Cache-Control", "no-store")
  completeUpload(@Body() input: unknown) { return this.invoke("weighingAttachmentCompleteUpload", input); }
  @Post(HTTP.weighingAttachmentInspect.path) @Header("Cache-Control", "no-store")
  inspect(@Body() input: unknown) { return this.invoke("weighingAttachmentInspect", input); }
  @Post(HTTP.weighingAttachmentDownload.path) @Header("Cache-Control", "no-store")
  download(@Body() input: unknown) { return this.invoke("weighingAttachmentDownload", input); }
}
