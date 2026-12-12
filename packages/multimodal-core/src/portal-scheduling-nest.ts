/** 内容预约沿原宿主Guard与当前会话；不公开调度执行入口。 */
import { Body, Controller, Get, Header, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "./subdomains/http-runtime";
import type { MultimodalService } from "./service";
import { PORTAL_SCHEDULING_HTTP as HTTP, createPortalSchedulingHttpHandlers } from "./portal-scheduling-http";
@Controller("cores/multimodal")
export class PortalSchedulingController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: Pick<MultimodalService, "scheduledPublishing">,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.portalScheduleConfirm.path) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, principal => createPortalSchedulingHttpHandlers(this.service).portalScheduleConfirm(principal, params, body));
  }
  @Post(HTTP.portalScheduleCancel.path) @Header("Cache-Control", "no-store")
  cancel(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, principal => createPortalSchedulingHttpHandlers(this.service).portalScheduleCancel(principal, body));
  }
  @Get(HTTP.portalScheduleRead.path) @Header("Cache-Control", "no-store")
  read(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, principal => createPortalSchedulingHttpHandlers(this.service).portalScheduleRead(principal, params));
  }
  @Get(HTTP.portalContentSchedules.path) @Header("Cache-Control", "no-store")
  forContent(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, principal => createPortalSchedulingHttpHandlers(this.service).portalContentSchedules(principal, params));
  }
}
