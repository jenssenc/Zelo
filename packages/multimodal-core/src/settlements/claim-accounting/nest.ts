/** 薄控制器沿原主体及错误映射，业务授权、Native及确认仍在原服务内。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { CLAIM_ACCOUNTING_HTTP as HTTP, createClaimAccountingHttpHandlers } from "./http";
import type { ClaimAccountingService } from "./service";
export const CLAIM_ACCOUNTING_SERVICE = Symbol("multimodal.claim-accounting");
@Controller("cores/multimodal")
export class ClaimAccountingController {
  constructor(@Inject(CLAIM_ACCOUNTING_SERVICE) private readonly service: ClaimAccountingService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.prepareClaimAccounting.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createClaimAccountingHttpHandlers(this.service).prepareClaimAccounting(who, params, body)); }
  @Post(HTTP.confirmClaimAccounting.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createClaimAccountingHttpHandlers(this.service).confirmClaimAccounting(who, params, body)); }
  @Get(HTTP.claimAccountingHistory.path) @Header("Cache-Control", "no-store")
  history(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal,
    who => createClaimAccountingHttpHandlers(this.service).claimAccountingHistory(who, params, query)); }
  @Get(HTTP.claimAccountingReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createClaimAccountingHttpHandlers(this.service).claimAccountingReceipt(who, params)); }
}
