/** 原Guard和ALS主体的静态子域入口，收据只准GET。 */
import { Body, Controller, Get, Header, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { CONTAINER_USAGE_HTTP as HTTP, createContainerUsageHandlers } from "./http";
import type { ContainerUsagePort } from "./services";

export const CONTAINER_USAGE_SERVICE = Symbol("multimodal.container-usage");
@Controller("cores/multimodal")
export class ContainerUsageController {
  private readonly handlers: ReturnType<typeof createContainerUsageHandlers>;
  constructor(@Inject(CONTAINER_USAGE_SERVICE) service: ContainerUsagePort,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createContainerUsageHandlers(service); }
  @Get(HTTP.containerUsagePage.path) @Header("Cache-Control", "no-store")
  list(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.list(who, params, query)); }
  @Get(HTTP.containerUsageGet.path) @Header("Cache-Control", "no-store")
  read(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.read(who, params)); }
  @Get(HTTP.containerUsageReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.receipt(who, params)); }
  @Post(HTTP.containerUsageIssue.path)
  issue(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.issue(who, params, body)); }
  @Post(HTTP.containerUsagePresent.path)
  present(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.present(who, params, body)); }
  @Post(HTTP.containerUsageDecide.path)
  decide(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.decide(who, params, body)); }
}
