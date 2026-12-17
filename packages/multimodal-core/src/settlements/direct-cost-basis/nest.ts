/** 原HTTP主体与错误映射的薄控制器；金额、角色、原Native及历史仍由领域服务核验。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { DIRECT_COST_BASIS_HTTP as HTTP, createDirectCostBasisHttpHandlers } from "./http";
import type { DirectCostBasisService } from "./service";
export const DIRECT_COST_BASIS_SERVICE = Symbol("multimodal.direct-cost-basis");
@Controller("cores/multimodal")
export class DirectCostBasisController {
  constructor(@Inject(DIRECT_COST_BASIS_SERVICE) private readonly service: DirectCostBasisService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.prepareDirectCostBasis.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createDirectCostBasisHttpHandlers(this.service).prepareDirectCostBasis(who, params, body)); }
  @Post(HTTP.confirmDirectCostBasis.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createDirectCostBasisHttpHandlers(this.service).confirmDirectCostBasis(who, params, body)); }
  @Get(HTTP.directCostBasis.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createDirectCostBasisHttpHandlers(this.service).directCostBasis(who, params)); }
  @Get(HTTP.directCostBasisSource.path) @Header("Cache-Control", "no-store")
  source(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createDirectCostBasisHttpHandlers(this.service).directCostBasisSource(who, params)); }
  @Get(HTTP.directCostBasisHistory.path) @Header("Cache-Control", "no-store")
  history(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal,
    who => createDirectCostBasisHttpHandlers(this.service).directCostBasisHistory(who, params, query)); }
  @Get(HTTP.directCostBasisReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createDirectCostBasisHttpHandlers(this.service).directCostBasisReceipt(who, params)); }
}
