/** 客户评价薄控制器复用原主体、根实例与错误映射。无独立服务、权限或事务。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { CUSTOMER_EVALUATION_HTTP as HTTP, createCustomerEvaluationHttpHandlers } from "./evaluation-http";
import type { CustomerEvaluationModuleContext } from "./evaluation-module";

@Controller("cores/multimodal")
export class CustomerEvaluationController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: CustomerEvaluationModuleContext,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.customerEvaluationHistory.path) @Header("Cache-Control", "no-store")
  history(@Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createCustomerEvaluationHttpHandlers(this.service.customerEvaluations).customerEvaluationHistory(who, query)); }
  @Get(HTTP.customerEvaluationPreparation.path) @Header("Cache-Control", "no-store")
  preparation(@Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createCustomerEvaluationHttpHandlers(this.service.customerEvaluations).customerEvaluationPreparation(who, query)); }
  @Post(HTTP.customerEvaluationSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  submit(@Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createCustomerEvaluationHttpHandlers(this.service.customerEvaluations).customerEvaluationSubmit(who, body)); }
  @Get(HTTP.customerEvaluation.path) @Header("Cache-Control", "no-store")
  record(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createCustomerEvaluationHttpHandlers(this.service.customerEvaluations).customerEvaluation(who, params)); }
  @Get(HTTP.customerEvaluationOperation.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createCustomerEvaluationHttpHandlers(this.service.customerEvaluations).customerEvaluationOperation(who, params)); }
}
