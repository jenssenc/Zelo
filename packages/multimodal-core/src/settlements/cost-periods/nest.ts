/** 薄控制器沿原Guard、主体和错误映射调用成本期间服务。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { COST_PERIOD_HTTP as HTTP, createCostPeriodHttpHandlers } from "./http";
import type { CostPeriodService } from "./service";
export const COST_PERIOD_SERVICE = Symbol("multimodal.cost-periods");
@Controller("cores/multimodal")
export class CostPeriodController {
  constructor(@Inject(COST_PERIOD_SERVICE) private readonly service: CostPeriodService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.costPeriodView.path) @Header("Cache-Control", "no-store")
  view(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createCostPeriodHttpHandlers(this.service).costPeriodView(who, params)); }
  @Post(HTTP.confirmCostPeriods.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createCostPeriodHttpHandlers(this.service).confirmCostPeriods(who, params, body)); }
  @Get(HTTP.costPeriodOperation.path) @Header("Cache-Control", "no-store")
  operation(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createCostPeriodHttpHandlers(this.service).costPeriodOperation(who, params)); }
}
