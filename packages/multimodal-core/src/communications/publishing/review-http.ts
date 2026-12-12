/** 原通知审核申请及退回的两项普通动作；复用原参数／收据，不开放C05、客户发送或作业执行。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { MultimodalError } from "../../contracts";
import { SubmitNotificationReview, ReturnNotificationReview } from "./contracts";
import { MULTIMODAL_PUBLISHING_HTTP } from "./http";
import type { MultimodalPublishingService } from "./service";

const original = MULTIMODAL_PUBLISHING_HTTP.notificationReview;
export const MULTIMODAL_NOTIFICATION_REVIEW_HTTP = {
  notificationReviewSubmit: { ...original, audience: "operator", path: "notifications/:recordId/submit-review",
    permission: "notifications:manage", startsNewBusiness: true, body: SubmitNotificationReview,
    summary: "按原固定预览提交通知审核申请，尚未审核或投递" },
  notificationReviewReturn: { ...original, audience: "operator", path: "notifications/:recordId/return-review",
    startsNewBusiness: false, body: ReturnNotificationReview,
    summary: "退回原待审核版本并保存补正理由，不发送或撤销已有业务" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export function createNotificationReviewHttpHandlers(service: MultimodalPublishingService) {
  const id = (params: unknown) => original.params.parse(params).recordId;
  const operator = (principal: CorePrincipal) => {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "通知审核动作只接受当前获权发布者");
    return principal;
  };
  return {
    notificationReviewSubmit: (principal: CorePrincipal, params: unknown, input: unknown) =>
      service.submitNotificationReview(operator(principal), id(params), input),
    notificationReviewReturn: (principal: CorePrincipal, params: unknown, input: unknown) =>
      service.returnNotificationReview(operator(principal), id(params), input)
  };
}
