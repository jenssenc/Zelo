/** 子域薄控制器使用原当前主体和错误映射；原企业服务只提供已绑定的逐行对账服务。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { STATEMENT_DISPUTE_HTTP as HTTP, createStatementDisputeHttpHandlers } from "./http";
import type { StatementDisputeService } from "./service";
export const STATEMENT_DISPUTE_SERVICE = Symbol("multimodal.statement-disputes");
@Controller("cores/multimodal")
export class StatementDisputeController {
  constructor(@Inject(STATEMENT_DISPUTE_SERVICE) private readonly service: StatementDisputeService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.statementLineReview.path) @Header("Cache-Control", "no-store")
  view(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).statementLineReview(who, params, query)); }
  @Get(HTTP.statementVersionExport.path) @Header("Cache-Control", "no-store")
  exportStatement(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).statementVersionExport(who, params, query)); }
  @Post(HTTP.decideStatementLines.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  decide(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).decideStatementLines(who, params, body)); }
  @Post(HTTP.respondStatementLines.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  respond(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).respondStatementLines(who, params, body)); }
  @Post(HTTP.applyStatementResolution.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  apply(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).applyStatementResolution(who, params, body)); }
  @Get(HTTP.statementLineReviewReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).statementLineReviewReceipt(who, params)); }
  @Get(HTTP.customerStatementLineReview.path) @Header("Cache-Control", "no-store")
  customerView(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).customerStatementLineReview(who, params, query)); }
  @Post(HTTP.decideCustomerStatementLines.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerDecide(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).decideCustomerStatementLines(who, params, body)); }
  @Get(HTTP.customerStatementLineReviewReceipt.path) @Header("Cache-Control", "no-store")
  customerReceipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createStatementDisputeHttpHandlers(this.service).customerStatementLineReviewReceipt(who, params)); }
}
