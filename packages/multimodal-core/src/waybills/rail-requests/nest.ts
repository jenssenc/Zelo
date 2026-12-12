/** 请车薄控制器沿原静态声明与Guard元数据；不在宿主复制业务实现或创建第二个事务。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_RAILWAY_REQUESTS_HTTP as HTTP, createRailwayRequestsHttpHandlers } from "./http";
import type { RailwayBookingRequests } from "./service";
export const RAILWAY_REQUESTS_SERVICE = Symbol("multimodal.railway-requests");

@Controller("cores/multimodal")
export class RailwayRequestsController {
  private readonly handlers: ReturnType<typeof createRailwayRequestsHttpHandlers>;
  constructor(@Inject(RAILWAY_REQUESTS_SERVICE) service: RailwayBookingRequests,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createRailwayRequestsHttpHandlers(service); }
  @Post(HTTP.railwayPrepare.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayPrepare(who, params, body)); }
  @Get(HTTP.railwayPage.path) @Header("Cache-Control", "no-store")
  page(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayPage(who, params, query)); }
  @Get(HTTP.railwayGet.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayGet(who, params)); }
  @Post(HTTP.railwayCreate.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  create(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayCreate(who, params, body)); }
  @Post(HTTP.railwayArrival.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  arrival(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayArrival(who, params, body)); }
  @Post(HTTP.railwayPlan.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  plan(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayPlan(who, params, body)); }
  @Post(HTTP.railwaySubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  submit(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwaySubmit(who, params, body)); }
  @Post(HTTP.railwayObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  observe(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayObserve(who, params, body)); }
  @Post(HTTP.railwayAllocation.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  allocation(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayAllocation(who, params, body)); }
  @Post(HTTP.railwayLoading.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  loading(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayLoading(who, params, body)); }
  @Post(HTTP.railwayCancel.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  cancel(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayCancel(who, params, body)); }
  @Post(HTTP.railwayRelease.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  release(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayRelease(who, params, body)); }
  @Post(HTTP.railwayOperation.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  operation(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayOperation(who, params, body)); }
  @Get(HTTP.railwayReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.railwayReceipt(who, params)); }
  @Get(HTTP.customerRailwayGet.path) @Header("Cache-Control", "no-store")
  customerGet(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.customerRailwayGet(who, params)); }
  @Get(HTTP.customerRailwayPage.path) @Header("Cache-Control", "no-store")
  customerPage(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.customerRailwayPage(who, params, query)); }
}
