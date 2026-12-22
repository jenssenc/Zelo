import { Body, Controller, Get, Header, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { createDeliveredUnpackingHandlers, DELIVERED_UNPACKING_HTTP as H } from "./http";
import type { DeliveredUnpackingPort } from "./services";

export const DELIVERED_UNPACKING_SERVICE = Symbol("multimodal.delivered-unpacking");
@Controller("cores/multimodal")
export class DeliveredUnpackingController {
  private readonly handler: ReturnType<typeof createDeliveredUnpackingHandlers>;
  constructor(@Inject(DELIVERED_UNPACKING_SERVICE) service: DeliveredUnpackingPort,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handler = createDeliveredUnpackingHandlers(service); }
  @Get(H.deliveredUnpackingPreparation.path) @Header("Cache-Control", "no-store")
  preparation(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handler.preparation(who, params)); }
  @Post(H.deliveredUnpackingAuthorize.path)
  authorize(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handler.authorize(who, params, body)); }
  @Post(H.deliveredUnpackingRevoke.path)
  revoke(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handler.revoke(who, params, body)); }
  @Get(H.deliveredUnpackingReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handler.receipt(who, params)); }
  @Get(H.deliveredUnpackingOperator.path) @Header("Cache-Control", "no-store")
  operator(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handler.operator(who, params)); }
  @Post(H.deliveredUnpackingRecord.path)
  record(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handler.record(who, params, body)); }
}
