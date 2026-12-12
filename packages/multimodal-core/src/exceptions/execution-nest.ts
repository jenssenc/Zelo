/** 原逆向双边接点的薄控制器，当前授权与事务仍由原计划、运单、交接服务执行。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { EXCEPTION_EXECUTION_HTTP as HTTP, createExceptionExecutionHandlers, type ExceptionExecutionServices } from "./execution-http";
export const EXCEPTION_EXECUTION_SERVICE = Symbol("multimodal.exception-execution");
@Controller("cores/multimodal")
export class ExceptionExecutionController {
  private readonly handlers: ReturnType<typeof createExceptionExecutionHandlers>;
  constructor(@Inject(EXCEPTION_EXECUTION_SERVICE) service: ExceptionExecutionServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {
    this.handlers = createExceptionExecutionHandlers(service);
  }
  @Get(HTTP.reversePlansChangeSource.path) @Header("Cache-Control", "no-store")
  reversePlansChangeSource(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.reversePlansChangeSource(who, params));
  }
  @Get(HTTP.reversePlansPrepare.path) @Header("Cache-Control", "no-store")
  reversePlansPrepare(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.reversePlansPrepare(who, params));
  }
  @Post(HTTP.reversePlansSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  reversePlansSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.reversePlansSave(who, params, body));
  }
  @Post(HTTP.reversePlansConfirm.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  reversePlansConfirm(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.reversePlansConfirm(who, params, body));
  }
  @Post(HTTP.reversePlansObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  reversePlansObserve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.reversePlansObserve(who, params, body));
  }
  @Post(HTTP.commissionsObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  commissionsObserve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.commissionsObserve(who, params, body));
  }
  @Get(HTTP.waybillsReverseTask.path) @Header("Cache-Control", "no-store")
  waybillsReverseTask(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.waybillsReverseTask(who, params, query));
  }
  @Get(HTTP.handoversReverseReceiving.path) @Header("Cache-Control", "no-store")
  handoversReverseReceiving(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.handoversReverseReceiving(who, params, query));
  }
  @Get(HTTP.handoversReverseSending.path) @Header("Cache-Control", "no-store")
  handoversReverseSending(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.handoversReverseSending(who, params, query));
  }
  @Get(HTTP.handoversReverseStationTask.path) @Header("Cache-Control", "no-store")
  handoversReverseStationTask(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.handoversReverseStationTask(who, params, query));
  }
}
