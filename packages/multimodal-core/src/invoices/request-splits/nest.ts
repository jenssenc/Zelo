/** 薄分票控制器沿原主体、错误映射和no-store；金额、身份及原Native由原服务核实。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { INVOICE_REQUEST_SPLIT_HTTP as HTTP, createInvoiceRequestSplitHttpHandlers } from "./http";
import type { InvoiceRequestSplitService } from "./service";

export const INVOICE_REQUEST_SPLIT_SERVICE = Symbol("multimodal.invoice-request-split");
@Controller("cores/multimodal")
export class InvoiceRequestSplitController {
  constructor(@Inject(INVOICE_REQUEST_SPLIT_SERVICE) private readonly service: InvoiceRequestSplitService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.prepareInvoiceRequestSplit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createInvoiceRequestSplitHttpHandlers(this.service).prepareInvoiceRequestSplit(who, params, body)); }
  @Post(HTTP.commitInvoiceRequestSplit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  split(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal,
    who => createInvoiceRequestSplitHttpHandlers(this.service).commitInvoiceRequestSplit(who, params, body)); }
  @Get(HTTP.invoiceRequestSplitFamily.path) @Header("Cache-Control", "no-store")
  family(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createInvoiceRequestSplitHttpHandlers(this.service).invoiceRequestSplitFamily(who, params)); }
  @Get(HTTP.invoiceRequestSplitReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createInvoiceRequestSplitHttpHandlers(this.service).invoiceRequestSplitReceipt(who, params)); }
  @Get(HTTP.customerInvoiceRequestSplitFamily.path) @Header("Cache-Control", "no-store")
  customer(@Param() params: unknown) { return invokeMultimodalHttp(this.principal,
    who => createInvoiceRequestSplitHttpHandlers(this.service).customerInvoiceRequestSplitFamily(who, params)); }
}
