/** 普通待办只访问根同一服务；主体、Guard、ALS和错误映射沿原HTTP接点。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import type { EventWorkItemsModuleContext } from "./module";
import { MULTIMODAL_EVENT_WORK_ITEMS_HTTP as HTTP, callEventWorkItemsEndpoint } from "./http";

@Controller("cores/multimodal")
export class EventWorkItemsController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: EventWorkItemsModuleContext,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  private call(key: keyof typeof HTTP, params: unknown, query?: unknown) {
    return invokeMultimodalHttp(this.principal, who => callEventWorkItemsEndpoint(this.service.eventConsumers, key, who, { params, query }));
  }
  @Get(HTTP.messageWorkItems.path) @Header("Cache-Control", "no-store")
  messageWorkItems(@Param() params: unknown, @Query() query: unknown) { return this.call("messageWorkItems", params, query); }
  @Get(HTTP.customerMessageWorkItems.path) @Header("Cache-Control", "no-store")
  customerMessageWorkItems(@Param() params: unknown) { return this.call("customerMessageWorkItems", params); }
  @Get(HTTP.supervisionWorkItems.path) @Header("Cache-Control", "no-store")
  supervisionWorkItems(@Param() params: unknown, @Query() query: unknown) { return this.call("supervisionWorkItems", params, query); }
  @Get(HTTP.supervisionCaseWorkItems.path) @Header("Cache-Control", "no-store")
  supervisionCaseWorkItems(@Param() params: unknown, @Query() query: unknown) { return this.call("supervisionCaseWorkItems", params, query); }
}
