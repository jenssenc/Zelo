/** 薄控制器复用原主体与错误映射；服务仍持有原Native和逐退款权威。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { REFUND_FOLLOWUP_HTTP as HTTP, createRefundFollowupHttpHandlers } from "./http";
import type { RefundFollowupService } from "./service";
export const REFUND_FOLLOWUP_SERVICE = Symbol("multimodal.refund-followups");
@Controller("cores/multimodal")
export class RefundFollowupController {
  constructor(@Inject(REFUND_FOLLOWUP_SERVICE) private readonly service: RefundFollowupService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.refundFollowup.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundFollowupHttpHandlers(this.service).refundFollowup(who, params)); }
  @Post(HTTP.prepareRefundFollowup.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createRefundFollowupHttpHandlers(this.service).prepareRefundFollowup(who, params, body)); }
  @Post(HTTP.confirmRefundFollowup.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createRefundFollowupHttpHandlers(this.service).confirmRefundFollowup(who, params, body)); }
  @Get(HTTP.refundFollowupOperation.path) @Header("Cache-Control", "no-store")
  operation(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createRefundFollowupHttpHandlers(this.service).refundFollowupOperation(who, params)); }
}
