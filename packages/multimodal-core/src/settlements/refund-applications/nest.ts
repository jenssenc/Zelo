/** 退款申请薄控制器，复用宿主同一服务与当前主体；不提供占额、支付或确认到账入口。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import type { MultimodalService } from "../../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_REFUND_APPLICATION_HTTP as HTTP, createRefundApplicationHttpHandlers } from "./module-http";

@Controller("cores/multimodal")
export class RefundApplicationController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: MultimodalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.refundDraftMaterial.path) @Header("Cache-Control", "no-store")
  refundDraftMaterial(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).refundDraftMaterial(who, params)); }
  @Get(HTTP.refundApplicationReceipt.path) @Header("Cache-Control", "no-store")
  refundApplicationReceipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).refundApplicationReceipt(who, params)); }
  @Get(HTTP.refundApplications.path) @Header("Cache-Control", "no-store")
  refundApplications(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).refundApplications(who, params, query)); }
  @Get(HTTP.refundApplication.path) @Header("Cache-Control", "no-store")
  refundApplication(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).refundApplication(who, params)); }
  @Post(HTTP.prepareRefundApplication.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepareRefundApplication(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).prepareRefundApplication(who, params, body)); }
  @Post(HTTP.submitRefundApplication.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  submitRefundApplication(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).submitRefundApplication(who, params, body)); }
  @Post(HTTP.reviewRefundApplication.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  reviewRefundApplication(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).reviewRefundApplication(who, params, body)); }
  @Post(HTTP.withdrawRefundApplication.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  withdrawRefundApplication(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).withdrawRefundApplication(who, params, body)); }
  @Get(HTTP.customerRefundApplications.path) @Header("Cache-Control", "no-store")
  customerRefundApplications(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).customerRefundApplications(who, params, query)); }
  @Get(HTTP.customerRefundDraftMaterial.path) @Header("Cache-Control", "no-store")
  customerRefundDraftMaterial(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).customerRefundDraftMaterial(who, params)); }
  @Get(HTTP.customerRefundApplicationReceipt.path) @Header("Cache-Control", "no-store")
  customerRefundApplicationReceipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).customerRefundApplicationReceipt(who, params)); }
  @Get(HTTP.customerRefundApplication.path) @Header("Cache-Control", "no-store")
  customerRefundApplication(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).customerRefundApplication(who, params)); }
  @Post(HTTP.prepareCustomerRefundApplication.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepareCustomerRefundApplication(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).prepareCustomerRefundApplication(who, params, body)); }
  @Post(HTTP.submitCustomerRefundApplication.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  submitCustomerRefundApplication(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).submitCustomerRefundApplication(who, params, body)); }
  @Post(HTTP.withdrawCustomerRefundApplication.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  withdrawCustomerRefundApplication(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createRefundApplicationHttpHandlers(this.service.refundApplications).withdrawCustomerRefundApplication(who, params, body)); }
}
