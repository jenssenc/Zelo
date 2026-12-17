/** 原物流HTTP的薄控制器；身份、权限、事务及MM20受理由原宿主和领域服务核验。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import type { MultimodalService } from "../../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_CARRIER_LOGISTICS_HTTP as HTTP, createCarrierLogisticsHttpHandlers } from "./http";

@Controller("cores/multimodal")
export class CarrierLogisticsController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: MultimodalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.carrierLogisticsCatalog.path) @Header("Cache-Control", "no-store")
  carrierLogisticsCatalog(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsCatalog(who, params));
  }
  @Get(HTTP.carrierLogisticsChoices.path) @Header("Cache-Control", "no-store")
  carrierLogisticsChoices(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsChoices(who, params, query));
  }
  @Post(HTTP.carrierLogisticsAnchor.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsAnchor(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsAnchor(who, params, body));
  }
  @Post(HTTP.carrierLogisticsQuery.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsQuery(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsQuery(who, params, body));
  }
  @Post(HTTP.carrierLogisticsOriginal.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsOriginal(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsOriginal(who, params, body));
  }
  @Post(HTTP.carrierLogisticsExchanges.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsExchanges(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsExchanges(who, params, body));
  }
  @Post(HTTP.carrierLogisticsReview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsReview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsReview(who, params, body));
  }
  @Post(HTTP.carrierLogisticsOutbound.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsOutbound(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsOutbound(who, params, body));
  }
  @Post(HTTP.carrierLogisticsOutboundOriginal.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsOutboundOriginal(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsOutboundOriginal(who, params, body));
  }
  @Post(HTTP.carrierLogisticsOutboundCommands.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsOutboundCommands(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsOutboundCommands(who, params, body));
  }
  @Post(HTTP.carrierLogisticsOutboundCommandOriginal.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsOutboundCommandOriginal(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsOutboundCommandOriginal(who, params, body));
  }
  @Post(HTTP.carrierLogisticsIntake.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierLogisticsIntake(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, async who => createCarrierLogisticsHttpHandlers(this.service.carrierLogistics).carrierLogisticsIntake(who, params, body));
  }
}
