/** 最终退回薄控制器，仅沿同源声明转交原服务和当前Guard。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { EXCEPTIONS_SERVICE } from "./nest";
import { REVERSE_RETURN_HTTP as HTTP, createReverseReturnHandlers } from "./reverse-return-http";
import type { MultimodalExceptionsService } from "./service";
@Controller("cores/multimodal")
export class ReverseReturnController {
  private readonly handlers: ReturnType<typeof createReverseReturnHandlers>;
  constructor(@Inject(EXCEPTIONS_SERVICE) service: MultimodalExceptionsService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createReverseReturnHandlers(service); }
  @Get(HTTP.exceptionsReverseReturnSendingRecord.path) @Header("Cache-Control", "no-store")
  exceptionsReverseReturnSendingRecord(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseReturnSendingRecord(who, params)); }
  @Get(HTTP.customerExceptionsReverseReturnPreparation.path) @Header("Cache-Control", "no-store")
  customerExceptionsReverseReturnPreparation(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsReverseReturnPreparation(who, params)); }
  @Get(HTTP.exceptionsReverseReturnSending.path) @Header("Cache-Control", "no-store")
  exceptionsReverseReturnSending(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseReturnSending(who, params, query)); }
  @Post(HTTP.exceptionsReverseReturnHandover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsReverseReturnHandover(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseReturnHandover(who, params, body)); }
  @Post(HTTP.exceptionsReverseReturnObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsReverseReturnObserve(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseReturnObserve(who, params, body)); }
  @Post(HTTP.customerExceptionsReverseReturn.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsReverseReturn(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsReverseReturn(who, params, body)); }
}
