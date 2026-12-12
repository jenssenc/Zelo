/** 短信薄控制器只消费宿主同一smsDelivery实例；当前身份及错误映射沿原HTTP接点，不补缺失根服务。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import type { SmsDeliveryModuleContext } from "./module";
import { MULTIMODAL_SMS_DELIVERY_HTTP as HTTP, createSmsDeliveryModuleHttpHandlers } from "./module-http";

@Controller("cores/multimodal")
export class SmsDeliveryController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: SmsDeliveryModuleContext,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.smsDeliveryPage.path) @Header("Cache-Control", "no-store")
  smsDeliveryPage(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createSmsDeliveryModuleHttpHandlers(this.service.smsDelivery).smsDeliveryPage(who, params)); }
  @Post(HTTP.prepareSmsDelivery.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepareSmsDelivery(@Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createSmsDeliveryModuleHttpHandlers(this.service.smsDelivery).prepareSmsDelivery(who, body)); }
  @Post(HTTP.dispatchSmsDelivery.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  dispatchSmsDelivery(@Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createSmsDeliveryModuleHttpHandlers(this.service.smsDelivery).dispatchSmsDelivery(who, body)); }
  @Post(HTTP.querySmsDelivery.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  querySmsDelivery(@Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createSmsDeliveryModuleHttpHandlers(this.service.smsDelivery).querySmsDelivery(who, body)); }
}
