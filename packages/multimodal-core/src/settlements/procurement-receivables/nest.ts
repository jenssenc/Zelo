/** 薄控制器沿原主体及错误映射，业务授权、Native及确认仍在原服务内。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { PROCUREMENT_RECEIVABLE_HTTP as HTTP, createProcurementReceivableHttpHandlers } from "./http";
import type { ProcurementReceivableService } from "./service";
export const PROCUREMENT_RECEIVABLE_SERVICE = Symbol("multimodal.procurement-receivables");
@Controller("cores/multimodal")
export class ProcurementReceivableController {
  constructor(@Inject(PROCUREMENT_RECEIVABLE_SERVICE) private readonly service: ProcurementReceivableService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.prepareProcurementReceivable.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createProcurementReceivableHttpHandlers(this.service).prepareProcurementReceivable(who, params, body)); }
  @Post(HTTP.confirmProcurementReceivable.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createProcurementReceivableHttpHandlers(this.service).confirmProcurementReceivable(who, params, body)); }
  @Get(HTTP.procurementReceivableHistory.path) @Header("Cache-Control", "no-store")
  history(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal,
    who => createProcurementReceivableHttpHandlers(this.service).procurementReceivableHistory(who, params, query)); }
  @Get(HTTP.procurementReceivableReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createProcurementReceivableHttpHandlers(this.service).procurementReceivableReceipt(who, params)); }
}

