/** 原财务核准的薄 HTTP 控制器；金额、权限与原事务由领域服务核定。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { REFUND_CHANGE_APPROVAL_HTTP as HTTP, createRefundChangeApprovalHttpHandlers } from "./http";
import type { RefundChangeApprovalService } from "./service";

export const REFUND_CHANGE_APPROVAL_SERVICE = Symbol("multimodal.refund-change-approvals");
@Controller("cores/multimodal")
export class RefundChangeApprovalController {
  constructor(@Inject(REFUND_CHANGE_APPROVAL_SERVICE) private readonly service: RefundChangeApprovalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.refundChangeApprovalView.path) @Header("Cache-Control", "no-store")
  view(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createRefundChangeApprovalHttpHandlers(this.service).refundChangeApprovalView(who, params));
  }
  @Post(HTTP.confirmRefundChangeApproval.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createRefundChangeApprovalHttpHandlers(this.service).confirmRefundChangeApproval(who, params, body));
  }
  @Get(HTTP.refundChangeApprovalOperation.path) @Header("Cache-Control", "no-store")
  operation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createRefundChangeApprovalHttpHandlers(this.service).refundChangeApprovalOperation(who, params));
  }
}
