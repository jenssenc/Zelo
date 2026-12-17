/** 节点交接与有据更正静态路由；只消费原 Guard/ALS 主体与同 Native 服务。 */
import { Body, Controller, Get, Header, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { createPickupHandoversHttpHandlers, MULTIMODAL_PICKUP_HANDOVERS_HTTP as HTTP } from "./pickup-http";
import type { PickupHandoversPort } from "./pickup-services";
export const PICKUP_HANDOVERS_SERVICE = Symbol("multimodal.pickup-handovers");
@Controller("cores/multimodal")
export class PickupHandoversController {
  private readonly handlers: ReturnType<typeof createPickupHandoversHttpHandlers>;
  constructor(@Inject(PICKUP_HANDOVERS_SERVICE) service: PickupHandoversPort,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createPickupHandoversHttpHandlers(service); }
  @Get(HTTP.pickupHandoverSuccessors.path) @Header("Cache-Control", "no-store")
  successors(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoverSuccessors(who, params)); }
  @Get(HTTP.pickupHandoverPreparation.path) @Header("Cache-Control", "no-store")
  preparation(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoverPreparation(who, params, query)); }
  @Post(HTTP.pickupHandoversSave.path) @Header("Cache-Control", "no-store")
  save(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversSave(who, params, body)); }
  @Post(HTTP.pickupHandoversSubmit.path) @Header("Cache-Control", "no-store")
  submit(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversSubmit(who, params, body)); }
  @Post(HTTP.pickupHandoversConfirm.path) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversConfirm(who, params, body)); }
  @Post(HTTP.pickupHandoversReject.path) @Header("Cache-Control", "no-store")
  reject(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversReject(who, params, body)); }
  @Post(HTTP.pickupHandoversWithdraw.path) @Header("Cache-Control", "no-store")
  withdraw(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversWithdraw(who, params, body)); }

  @Post(HTTP.pickupHandoversRequestReversal.path) @Header("Cache-Control", "no-store")
  requestReversal(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversRequestReversal(who, params, body)); }
  @Post(HTTP.pickupHandoversRejectReversal.path) @Header("Cache-Control", "no-store")
  rejectReversal(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversRejectReversal(who, params, body)); }
  @Post(HTTP.pickupHandoversWithdrawReversal.path) @Header("Cache-Control", "no-store")
  withdrawReversal(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversWithdrawReversal(who, params, body)); }
  @Post(HTTP.pickupHandoversReverse.path) @Header("Cache-Control", "no-store")
  reverse(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.pickupHandoversReverse(who, params, body)); }
}
