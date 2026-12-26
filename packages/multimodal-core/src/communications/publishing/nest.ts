/** 增量读口沿宿主同一发布服务、当前主体和错误映射；旧控制器及所有业务写入保持原入口。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import type { MultimodalService } from "../../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_PUBLISHING_READ_HTTP as HTTP, createPublishingReadHttpHandlers } from "./module-http";

@Controller("cores/multimodal")
export class PublishingReadController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: MultimodalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.notificationCategories.path) @Header("Cache-Control", "no-store")
  notificationCategories(@Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).notificationCategories(who, query)); }
  @Get(HTTP.notificationRecipients.path) @Header("Cache-Control", "no-store")
  notificationRecipients(@Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).notificationRecipients(who, query)); }
  @Get(HTTP.notificationVersions.path) @Header("Cache-Control", "no-store")
  notificationVersions(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).notificationVersions(who, params, query)); }
  @Get(HTTP.notificationControls.path) @Header("Cache-Control", "no-store")
  notificationControls(@Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).notificationControls(who, query)); }
  @Get(HTTP.notificationControl.path) @Header("Cache-Control", "no-store")
  notificationControl(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).notificationControl(who, params)); }
  @Get(HTTP.reportCalendar.path) @Header("Cache-Control", "no-store")
  reportCalendar(@Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).reportCalendar(who, query)); }
  @Get(HTTP.reportScheduleCheck.path) @Header("Cache-Control", "no-store")
  reportScheduleCheck(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).reportScheduleCheck(who, params, query));
  }
  @Get(HTTP.reportVersions.path) @Header("Cache-Control", "no-store")
  reportVersions(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).reportVersions(who, params, query)); }
  @Get(HTTP.reportSubscriptionControls.path) @Header("Cache-Control", "no-store")
  reportSubscriptionControls() { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).reportSubscriptionControls(who)); }
  @Get(HTTP.reportSubscriptionControl.path) @Header("Cache-Control", "no-store")
  reportSubscriptionControl(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).reportSubscriptionControl(who, params)); }
  @Get(HTTP.reportDeliveries.path) @Header("Cache-Control", "no-store")
  reportDeliveries(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).reportDeliveries(who, params, query)); }
  @Get(HTTP.newsSubscriptionControl.path) @Header("Cache-Control", "no-store")
  newsSubscriptionControl() { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).newsSubscriptionControl(who)); }
  @Get(HTTP.selfReportSubscriptionControls.path) @Header("Cache-Control", "no-store")
  selfReportSubscriptionControls() { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).selfReportSubscriptionControls(who)); }
  @Get(HTTP.selfReportSubscriptionControl.path) @Header("Cache-Control", "no-store")
  selfReportSubscriptionControl(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).selfReportSubscriptionControl(who, params)); }
  @Get(HTTP.selfReportDeliveries.path) @Header("Cache-Control", "no-store")
  selfReportDeliveries(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).selfReportDeliveries(who, params, query)); }
  @Get(HTTP.selfNewsSubscriptionControl.path) @Header("Cache-Control", "no-store")
  selfNewsSubscriptionControl() { return invokeMultimodalHttp(this.principal, who => createPublishingReadHttpHandlers(this.service.publishing).selfNewsSubscriptionControl(who)); }
}
