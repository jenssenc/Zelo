/** 薄控制器沿原认证主体与错误映射，财务确认及同Native权威由原服务决定。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { ADDITIONAL_CHARGE_HTTP as HTTP, createAdditionalChargeHttpHandlers } from "./http";
import type { AdditionalChargeBasisService } from "./service";
export const ADDITIONAL_CHARGE_SERVICE = Symbol("multimodal.additional-charge-bases");
@Controller("cores/multimodal")
export class AdditionalChargeController {
  constructor(@Inject(ADDITIONAL_CHARGE_SERVICE) private readonly service: AdditionalChargeBasisService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.additionalChargeList.path) @Header("Cache-Control", "no-store")
  list(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createAdditionalChargeHttpHandlers(this.service).additionalChargeList(who, params, query)); }
  @Post(HTTP.prepareAdditionalCharge.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createAdditionalChargeHttpHandlers(this.service).prepareAdditionalCharge(who, params, body)); }
  @Post(HTTP.confirmAdditionalCharge.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createAdditionalChargeHttpHandlers(this.service).confirmAdditionalCharge(who, params, body)); }
  @Get(HTTP.additionalChargeHistory.path) @Header("Cache-Control", "no-store")
  history(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createAdditionalChargeHttpHandlers(this.service).additionalChargeHistory(who, params, query)); }
  @Get(HTTP.additionalChargeReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createAdditionalChargeHttpHandlers(this.service).additionalChargeReceipt(who, params)); }
}
