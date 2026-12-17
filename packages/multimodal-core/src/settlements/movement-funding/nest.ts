/** 读取使用宿主原身份和已构造的同一服务；不增加client或财务写口。 */
import { Controller, Get, Header, Inject, Param } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { SETTLEMENT_MOVEMENT_FUNDING_HTTP as HTTP, createSettlementMovementFundingHttpHandlers } from "./http";
import type { SettlementMovementFundingServices } from "./services";

@Controller("cores/multimodal")
export class SettlementMovementFundingController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: SettlementMovementFundingServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.settlementMovementFunding.path) @Header("Cache-Control", "no-store")
  settlementMovementFunding(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createSettlementMovementFundingHttpHandlers(this.service).settlementMovementFunding(who, params));
  }
}
