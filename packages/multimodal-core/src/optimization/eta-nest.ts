/** ETA薄控制器沿原Guard、ALS和HTTP主体验证；仅观察或保存原计划的预计到达。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { MULTIMODAL_PLAN_ETA_HTTP as HTTP, createPlanEtaHandlers } from "./eta-http";
import type { MultimodalPlanEtaService } from "./eta-service";
export const PLAN_ETA_SERVICE = Symbol("multimodal.plan-eta");
@Controller("cores/multimodal")
export class PlanEtaController {
  constructor(@Inject(PLAN_ETA_SERVICE) private readonly service: MultimodalPlanEtaService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.planEtaPrepare.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createPlanEtaHandlers(this.service).planEtaPrepare(who, params, body));
  }
  @Get(HTTP.planEtaPage.path) @Header("Cache-Control", "no-store")
  page(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => createPlanEtaHandlers(this.service).planEtaPage(who, params, query));
  }
  @Get(HTTP.planEtaGet.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createPlanEtaHandlers(this.service).planEtaGet(who, params));
  }
  @Post(HTTP.planEtaPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  preview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createPlanEtaHandlers(this.service).planEtaPreview(who, params, body));
  }
  @Post(HTTP.planEtaSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  save(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createPlanEtaHandlers(this.service).planEtaSave(who, params, body));
  }
}
