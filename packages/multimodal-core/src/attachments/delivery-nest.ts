/** 纸签文件控制器只转交宿主原身份与附件实例；不创建事务、文件身份或签收事实。 */
import { Body, Controller, Header, Inject, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { DELIVERY_ATTACHMENT_HTTP as HTTP, invokeDeliveryAttachmentHttp, type DeliveryAttachmentServices } from "./delivery-http";

@Controller("cores/multimodal")
export class DeliveryAttachmentController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: DeliveryAttachmentServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  private invoke(name: keyof typeof HTTP, input: unknown) {
    return invokeMultimodalHttp(this.principal, who => invokeDeliveryAttachmentHttp(this.service, who, name, input));
  }
  @Post(HTTP.deliveryAttachmentList.path) @Header("Cache-Control", "no-store")
  list(@Body() input: unknown) { return this.invoke("deliveryAttachmentList", input); }
  @Post(HTTP.deliveryAttachmentCreateUpload.path) @Header("Cache-Control", "no-store")
  createUpload(@Body() input: unknown) { return this.invoke("deliveryAttachmentCreateUpload", input); }
  @Post(HTTP.deliveryAttachmentReadUpload.path) @Header("Cache-Control", "no-store")
  readUpload(@Body() input: unknown) { return this.invoke("deliveryAttachmentReadUpload", input); }
  @Post(HTTP.deliveryAttachmentReadUploadKey.path) @Header("Cache-Control", "no-store")
  readUploadKey(@Body() input: unknown) { return this.invoke("deliveryAttachmentReadUploadKey", input); }
  @Post(HTTP.deliveryAttachmentCompleteUpload.path) @Header("Cache-Control", "no-store")
  completeUpload(@Body() input: unknown) { return this.invoke("deliveryAttachmentCompleteUpload", input); }
  @Post(HTTP.deliveryAttachmentInspect.path) @Header("Cache-Control", "no-store")
  inspect(@Body() input: unknown) { return this.invoke("deliveryAttachmentInspect", input); }
  @Post(HTTP.deliveryAttachmentDownload.path) @Header("Cache-Control", "no-store")
  download(@Body() input: unknown) { return this.invoke("deliveryAttachmentDownload", input); }
  @Post(HTTP.clientDeliveryAttachmentList.path) @Header("Cache-Control", "no-store")
  clientList(@Body() input: unknown) { return this.invoke("clientDeliveryAttachmentList", input); }
  @Post(HTTP.clientDeliveryAttachmentInspect.path) @Header("Cache-Control", "no-store")
  clientInspect(@Body() input: unknown) { return this.invoke("clientDeliveryAttachmentInspect", input); }
  @Post(HTTP.clientDeliveryAttachmentDownload.path) @Header("Cache-Control", "no-store")
  clientDownload(@Body() input: unknown) { return this.invoke("clientDeliveryAttachmentDownload", input); }
}
