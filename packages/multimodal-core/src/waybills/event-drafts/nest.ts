/** 原物流材料的薄控制器；同一静态声明提供Guard元数据，身份和错误映射继续由原宿主提供。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP as HTTP, createTransportEventDraftHandlers } from "./http";
import type { MultimodalTransportEventDraftService } from "./service";
export const TRANSPORT_EVENT_DRAFT_SERVICE = Symbol("multimodal.transport-event-drafts");

@Controller("cores/multimodal")
export class TransportEventDraftController {
  private readonly handlers: ReturnType<typeof createTransportEventDraftHandlers>;
  constructor(@Inject(TRANSPORT_EVENT_DRAFT_SERVICE) service: MultimodalTransportEventDraftService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {
    this.handlers = createTransportEventDraftHandlers(service);
  }
  @Get(HTTP.eventDraftSource.path) @Header("Cache-Control", "no-store")
  source(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftSource(who, params)); }
  @Get(HTTP.eventDraftPage.path) @Header("Cache-Control", "no-store")
  page(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftPage(who, params, query)); }
  @Get(HTTP.eventDraftGet.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftGet(who, params)); }
  @Post(HTTP.eventDraftSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  save(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftSave(who, params, body)); }
  @Post(HTTP.eventDraftWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  withdraw(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftWithdraw(who, params, body)); }
  @Get(HTTP.eventDraftReceipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftReceipt(who, params)); }
  @Get(HTTP.eventDraftPreview.path) @Header("Cache-Control", "no-store")
  preview(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftPreview(who, params)); }
  @Post(HTTP.eventDraftSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  submit(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftSubmit(who, params, body)); }
  @Post(HTTP.eventDraftObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  observe(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.eventDraftObserve(who, params, body)); }
}
