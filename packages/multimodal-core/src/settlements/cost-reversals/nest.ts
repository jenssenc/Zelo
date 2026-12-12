/** 薄HTTP控制器只取原主体并映射错误；归零仍在原财务事务完成。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { COST_REVERSAL_HTTP as HTTP, createCostReversalHttpHandlers } from "./http";
import type { CostReversalService } from "./service";
export const COST_REVERSAL_SERVICE = Symbol("multimodal.cost-reversals");
@Controller("cores/multimodal")
export class CostReversalController {
  constructor(@Inject(COST_REVERSAL_SERVICE) private readonly service: CostReversalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.costReversal.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createCostReversalHttpHandlers(this.service).costReversal(who, params)); }
  @Post(HTTP.prepareCostReversal.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createCostReversalHttpHandlers(this.service).prepareCostReversal(who, params, body)); }
  @Post(HTTP.reverseCost.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  reverse(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createCostReversalHttpHandlers(this.service).reverseCost(who, params, body)); }
}
