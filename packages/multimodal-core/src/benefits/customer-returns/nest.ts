/** 原宿主身份、只读服务与no-store响应；不新建Guard、身份或权限。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { CUSTOMER_BENEFIT_RETURN_HTTP as HTTP, createCustomerBenefitReturnHttpHandlers } from "./http";
import type { CustomerBenefitReturnServices } from "./services";
@Controller("cores/multimodal")
export class CustomerBenefitReturnController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly services: CustomerBenefitReturnServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.selfBenefitReturns.path) @Header("Cache-Control", "no-store")
  selfBenefitReturns(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, principal => createCustomerBenefitReturnHttpHandlers(this.services).selfBenefitReturns(principal, params, query));
  }
}
