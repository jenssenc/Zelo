/** 普通客户及企业报价议价的薄控制器；不改变原会话、主体或数据范围。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { QUOTE_NEGOTIATION_HTTP as HTTP, parseQuoteNegotiationQuery } from "./http";
import type { QuoteNegotiationService } from "./service";

export const QUOTE_NEGOTIATION_SERVICE = Symbol("multimodal.quote-negotiation");
@Controller("cores/multimodal")
export class QuoteNegotiationController {
  constructor(@Inject(QUOTE_NEGOTIATION_SERVICE) private readonly service: QuoteNegotiationService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.customerQuoteNegotiations.path) @Header("Cache-Control", "no-store")
  customerPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, principal => this.service.customerPage(principal,
      HTTP.customerQuoteNegotiations.params.parse(params).quoteId, parseQuoteNegotiationQuery(query)));
  }
  @Post(HTTP.requestQuoteNegotiation.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  request(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, principal => this.service.request(principal, HTTP.requestQuoteNegotiation.params.parse(params).quoteId, body));
  }
  @Get(HTTP.customerQuoteNegotiationReceipt.path) @Header("Cache-Control", "no-store")
  customerReceipt(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, principal => {
      const { quoteId, operationId } = HTTP.customerQuoteNegotiationReceipt.params.parse(params);
      return this.service.lookup(principal, { quoteId }, operationId);
    });
  }
  @Get(HTTP.enterpriseQuoteNegotiations.path) @Header("Cache-Control", "no-store")
  enterprisePage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, principal => this.service.enterprisePage(principal,
      HTTP.enterpriseQuoteNegotiations.params.parse(params).enterpriseId, parseQuoteNegotiationQuery(query)));
  }
  @Get(HTTP.enterpriseQuoteNegotiation.path) @Header("Cache-Control", "no-store")
  enterpriseDetail(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, principal => {
      const { enterpriseId, negotiationId } = HTTP.enterpriseQuoteNegotiation.params.parse(params);
      return this.service.enterpriseDetail(principal, enterpriseId, negotiationId);
    });
  }
  @Post(HTTP.respondQuoteNegotiation.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  respond(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, principal => {
      const { enterpriseId, negotiationId } = HTTP.respondQuoteNegotiation.params.parse(params);
      return this.service.respond(principal, enterpriseId, negotiationId, body);
    });
  }
  @Get(HTTP.enterpriseQuoteNegotiationReceipt.path) @Header("Cache-Control", "no-store")
  enterpriseReceipt(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, principal => {
      const { enterpriseId, negotiationId, operationId } = HTTP.enterpriseQuoteNegotiationReceipt.params.parse(params);
      return this.service.lookup(principal, { enterpriseId, negotiationId }, operationId);
    });
  }
}
