/** 只消费原Guard/ALS主体及本合同原凭据；GET不生成或重发受理动作。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { ORDER_ACCEPTANCE_HTTP as HTTP, createOrderAcceptanceHttpHandlers } from "./acceptance-http";
import type { OrderAcceptancePort } from "./acceptance-services";
export const ORDER_ACCEPTANCE_SERVICE = Symbol("multimodal.order-acceptance");
@Controller("cores/multimodal")
export class OrderAcceptanceController {
  private readonly handlers: ReturnType<typeof createOrderAcceptanceHttpHandlers>;
  constructor(@Inject(ORDER_ACCEPTANCE_SERVICE) service: OrderAcceptancePort,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createOrderAcceptanceHttpHandlers(service); }
  @Get(HTTP.orderAcceptance.path) @Header("Cache-Control", "no-store")
  read(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.orderAcceptance(who, params, query)); }
}
