/** 两条本人权益GET使用宿主原身份和同一服务引用；没有企业全量或权益写动作。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP as HTTP, createBenefitCustomerReadHttpHandlers } from "./module-http";
import type { BenefitCustomerReadServices } from "./services";

@Controller("cores/multimodal")
export class BenefitCustomerReadController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: BenefitCustomerReadServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.selfBenefitPointsLedger.path) @Header("Cache-Control", "no-store")
  selfBenefitPointsLedger(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => createBenefitCustomerReadHttpHandlers(this.service).selfBenefitPointsLedger(who, params, query));
  }
  @Get(HTTP.selfSuggestionRewards.path) @Header("Cache-Control", "no-store")
  selfSuggestionRewards(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createBenefitCustomerReadHttpHandlers(this.service).selfSuggestionRewards(who, params));
  }
}
