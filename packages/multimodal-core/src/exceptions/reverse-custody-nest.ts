/** 保管答复薄控制器；当前身份与Native沿原宿主，未知结果只调用原观察。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { EXCEPTIONS_SERVICE } from "./nest";
import { REVERSE_CUSTODY_HTTP as HTTP, createReverseCustodyHandlers } from "./reverse-custody-http";
import type { MultimodalExceptionsService } from "./service";
@Controller("cores/multimodal")
export class ReverseCustodyController {
  private readonly handlers: ReturnType<typeof createReverseCustodyHandlers>;
  constructor(@Inject(EXCEPTIONS_SERVICE) service: MultimodalExceptionsService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createReverseCustodyHandlers(service); }
  @Get(HTTP.exceptionsReverseCustodyChoices.path) @Header("Cache-Control", "no-store")
  exceptionsReverseCustodyChoices(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseCustodyChoices(who, params)); }
  @Get(HTTP.exceptionsReverseCustodyPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsReverseCustodyPreparation(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseCustodyPreparation(who, params)); }
  @Post(HTTP.exceptionsReverseCustodyRespond.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsReverseCustodyRespond(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseCustodyRespond(who, params, body)); }
  @Post(HTTP.exceptionsReverseCustodyObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsReverseCustodyObserve(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseCustodyObserve(who, params, body)); }
}
