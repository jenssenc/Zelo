/** 薄控制器沿宿主原身份与错误映射；不开放收入、金额核准或税票执行。 */
import { Controller, Get, Header, Inject, Param } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { REVENUE_PERFORMANCE_HTTP as HTTP, createRevenuePerformanceHttpHandlers } from "./http";
import type { RevenuePerformanceServices } from "./services";

@Controller("cores/multimodal")
export class RevenuePerformanceController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: RevenuePerformanceServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.settlementRevenuePerformance.path) @Header("Cache-Control", "no-store")
  read(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createRevenuePerformanceHttpHandlers(this.service).settlementRevenuePerformance(who, params));
  }
}
