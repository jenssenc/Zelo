/** 原Guard／ALS的薄入口；读取与工单受理分别调用唯一根实例，不在控制器持有事务。 */
import { Body, Controller, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import type { MultimodalService } from "../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "./http-runtime";
import { CARRIER_WEBHOOK_READ_HTTP as HTTP, CARRIER_WEBHOOK_SUPPORT_HTTP, createCarrierWebhookReadHttpHandlers, createCarrierWebhookSupportHttpHandlers } from "./carrier-webhook-reads-http";

@Controller("cores/multimodal")
export class CarrierWebhookReadsController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: MultimodalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Post(CARRIER_WEBHOOK_SUPPORT_HTTP.carrierWebhookSupportCreate.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  carrierWebhookSupportCreate(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal,
      who => createCarrierWebhookSupportHttpHandlers(this.service.carrierWebhookSupport).carrierWebhookSupportCreate(who, params, body));
  }

  @Post(HTTP.carrierWebhookOriginal.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  carrierWebhookOriginal(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal,
      who => createCarrierWebhookReadHttpHandlers(this.service.carrierWebhookReads).carrierWebhookOriginal(who, params, body));
  }
  @Post(HTTP.carrierWebhookHistory.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  carrierWebhookHistory(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal,
      who => createCarrierWebhookReadHttpHandlers(this.service.carrierWebhookReads).carrierWebhookHistory(who, params, body));
  }
}
