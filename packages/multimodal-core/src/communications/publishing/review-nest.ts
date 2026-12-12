/** 两个动作调用根同一publishing实例及主体绑定器；事务、权限、原号恢复仍在原服务。 */
import { Body, Controller, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import type { MultimodalService } from "../../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { MULTIMODAL_NOTIFICATION_REVIEW_HTTP as HTTP, createNotificationReviewHttpHandlers } from "./review-http";

@Controller("cores/multimodal")
export class NotificationReviewController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: Pick<MultimodalService, "publishing">,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Post(HTTP.notificationReviewSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  notificationReviewSubmit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createNotificationReviewHttpHandlers(this.service.publishing).notificationReviewSubmit(who, params, body));
  }
  @Post(HTTP.notificationReviewReturn.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  notificationReviewReturn(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createNotificationReviewHttpHandlers(this.service.publishing).notificationReviewReturn(who, params, body));
  }
}
