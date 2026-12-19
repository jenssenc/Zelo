/** 阶段核准的薄控制器；原 Guard、财务服务和同 Native 决定主体、金额及结果。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { REVENUE_STAGE_APPROVAL_HTTP as HTTP, createRevenueStageApprovalHttpHandlers } from "./http";
import type { RevenueStageApprovalService } from "./service";

export const REVENUE_STAGE_APPROVAL_SERVICE = Symbol("multimodal.revenue-stage-approvals");
@Controller("cores/multimodal")
export class RevenueStageApprovalController {
  constructor(@Inject(REVENUE_STAGE_APPROVAL_SERVICE) private readonly service: RevenueStageApprovalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.revenueStageApprovalView.path) @Header("Cache-Control", "no-store")
  view(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createRevenueStageApprovalHttpHandlers(this.service).revenueStageApprovalView(who, params));
  }
  @Post(HTTP.confirmRevenueStageApproval.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createRevenueStageApprovalHttpHandlers(this.service).confirmRevenueStageApproval(who, params, body));
  }
  @Get(HTTP.revenueStageApprovalOperation.path) @Header("Cache-Control", "no-store")
  operation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createRevenueStageApprovalHttpHandlers(this.service).revenueStageApprovalOperation(who, params));
  }
}
