/** 预收薄控制器只调用宿主同一服务；客户没有结转执行或后续核销入口。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import type { MultimodalService } from "../../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_PREPAID_BALANCE_HTTP as HTTP, bindPrepaidHttpHandlers } from "./module-http";

@Controller("cores/multimodal")
export class PrepaidBalanceController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: MultimodalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.prepaidSurplus.path) @Header("Cache-Control", "no-store")
  prepaidSurplus(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).prepaidSurplus(who, params, query)); }
  @Get(HTTP.prepaidCarryovers.path) @Header("Cache-Control", "no-store")
  prepaidCarryovers(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).prepaidCarryovers(who, params, query)); }
  @Get(HTTP.prepaidCarryoverOperation.path) @Header("Cache-Control", "no-store")
  prepaidCarryoverOperation(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).prepaidCarryoverOperation(who, params)); }
  @Get(HTTP.prepaidCarryover.path) @Header("Cache-Control", "no-store")
  prepaidCarryover(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).prepaidCarryover(who, params)); }
  @Get(HTTP.prepaidCarryoverHistory.path) @Header("Cache-Control", "no-store")
  prepaidCarryoverHistory(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).prepaidCarryoverHistory(who, params)); }
  @Post(HTTP.preparePrepaidCarryover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  preparePrepaidCarryover(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).preparePrepaidCarryover(who, params, body)); }
  @Post(HTTP.confirmPrepaidCarryover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirmPrepaidCarryover(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).confirmPrepaidCarryover(who, params, body)); }
  @Post(HTTP.cancelPrepaidCarryover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  cancelPrepaidCarryover(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).cancelPrepaidCarryover(who, params, body)); }
  @Post(HTTP.carryPrepaidBalance.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carryPrepaidBalance(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).carryPrepaidBalance(who, params, body)); }
  @Post(HTTP.usePrepaidBalance.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  usePrepaidBalance(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).usePrepaidBalance(who, params, body)); }
  @Post(HTTP.preparePrepaidRefund.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  preparePrepaidRefund(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).preparePrepaidRefund(who, params, body)); }
  @Get(HTTP.customerPrepaidSurplus.path) @Header("Cache-Control", "no-store")
  customerPrepaidSurplus(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).customerPrepaidSurplus(who, params, query)); }
  @Get(HTTP.customerPrepaidCarryovers.path) @Header("Cache-Control", "no-store")
  customerPrepaidCarryovers(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).customerPrepaidCarryovers(who, params, query)); }
  @Get(HTTP.customerPrepaidCarryoverOperation.path) @Header("Cache-Control", "no-store")
  customerPrepaidCarryoverOperation(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).customerPrepaidCarryoverOperation(who, params)); }
  @Get(HTTP.customerPrepaidCarryover.path) @Header("Cache-Control", "no-store")
  customerPrepaidCarryover(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).customerPrepaidCarryover(who, params)); }
  @Get(HTTP.customerPrepaidCarryoverHistory.path) @Header("Cache-Control", "no-store")
  customerPrepaidCarryoverHistory(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).customerPrepaidCarryoverHistory(who, params)); }
  @Post(HTTP.prepareCustomerPrepaidCarryover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepareCustomerPrepaidCarryover(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).prepareCustomerPrepaidCarryover(who, params, body)); }
  @Post(HTTP.confirmCustomerPrepaidCarryover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirmCustomerPrepaidCarryover(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).confirmCustomerPrepaidCarryover(who, params, body)); }
  @Post(HTTP.cancelCustomerPrepaidCarryover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  cancelCustomerPrepaidCarryover(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).cancelCustomerPrepaidCarryover(who, params, body)); }
  @Post(HTTP.prepareCustomerPrepaidRefund.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepareCustomerPrepaidRefund(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => bindPrepaidHttpHandlers(this.service.prepaidBalances).prepareCustomerPrepaidRefund(who, params, body)); }
}
