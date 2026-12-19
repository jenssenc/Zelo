/** 原合同条件解除的薄控制器；保留原主体、权限、领域实例和原号读取，不自动发起新动作。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import type { MultimodalService } from "../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { MULTIMODAL_TRUNK_FAILURE_HTTP as HTTP, createTrunkFailureHttpHandlers } from "./trunk-failure-http";

@Controller("cores/multimodal")
export class TrunkFailureController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: Pick<MultimodalService, "orders">,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.ordersTrunkFailureChoices.path) @Header("Cache-Control", "no-store")
  choices(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createTrunkFailureHttpHandlers(this.service.orders).ordersTrunkFailureChoices(who, params));
  }
  @Post(HTTP.ordersTrunkFailureRelease.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  release(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createTrunkFailureHttpHandlers(this.service.orders).ordersTrunkFailureRelease(who, params, body));
  }
  @Get(HTTP.ordersTrunkFailureReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createTrunkFailureHttpHandlers(this.service.orders).ordersTrunkFailureReceipt(who, params));
  }
}
