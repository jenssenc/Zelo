/** 两个只读双磅控制器沿原Guard／ALS与原服务实例；POST预览不产生业务操作或外部请求。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { createHandoverWeighingHttpHandlers } from "./http";
import { MULTIMODAL_HANDOVER_WEIGHING_HTTP as HTTP } from "./http-contracts";
import type { HandoverWeighings } from "./service";
export const HANDOVER_WEIGHING_SERVICE = Symbol("multimodal.handover-weighing");

@Controller("cores/multimodal")
export class HandoverWeighingController {
  private readonly handlers: ReturnType<typeof createHandoverWeighingHttpHandlers>;
  constructor(@Inject(HANDOVER_WEIGHING_SERVICE) service: HandoverWeighings,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createHandoverWeighingHttpHandlers(service); }
  @Get(HTTP.handoverWeighingGet.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.handoverWeighingGet(who, params)); }
  @Post(HTTP.handoverWeighingPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  preview(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.handoverWeighingPreview(who, params, body)); }
}
