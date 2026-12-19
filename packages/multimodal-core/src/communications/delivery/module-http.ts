/** 原业务短信四入口的静态贡献；只复用原schema、身份限制和处理器，不增加渠道、收据或发送权限。 */
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import type { MultimodalSmsService } from "./service";
import { SMS_DELIVERY_HTTP as HTTP, createSmsDeliveryHttpHandlers } from "./http";

export const MULTIMODAL_SMS_DELIVERY_HTTP = {
  smsDeliveryPage: { ...HTTP.page, audience: "operator" },
  prepareSmsDelivery: { ...HTTP.prepare, audience: "operator" },
  dispatchSmsDelivery: { ...HTTP.dispatch, audience: "operator" },
  querySmsDelivery: { ...HTTP.query, audience: "operator" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export function createSmsDeliveryModuleHttpHandlers(service: MultimodalSmsService) {
  const handlers = createSmsDeliveryHttpHandlers(service);
  return {
    smsDeliveryPage: handlers.page,
    prepareSmsDelivery: handlers.prepare,
    dispatchSmsDelivery: handlers.dispatch,
    querySmsDelivery: handlers.query
  };
}
