/** 普通人工准备/发送/查回执的固定入口；正文、手机号、模板及Provider不来自HTTP。中心沿原Guard和operation union装配。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { PrepareSms, SmsAction, SmsPage, SmsReceipt } from "./contracts";
import type { MultimodalSmsService } from "./service";
const event = z.object({ eventId: z.string().min(1).max(191) }).strict();
const read = { method: "GET", purpose: "original_receipt", permission: "messages:read", targetAudience: "operator", startsNewBusiness: false } as const;
const write = { method: "POST", purpose: "business", permission: "messages:manage", targetAudience: "operator", startsNewBusiness: false } as const;
export const SMS_DELIVERY_HTTP = {
  page: { ...read, path: "sms-deliveries/events/:eventId", params: event, response: SmsPage, summary: "按原事件读取脱敏短信投递和真实回执状态" },
  prepare: { ...write, path: "sms-deliveries/prepare", body: PrepareSms, response: SmsReceipt, summary: "核当前受众和配置后准备原业务短信，不发送" },
  dispatch: { ...write, path: "sms-deliveries/dispatch", body: SmsAction, response: SmsReceipt, summary: "沿已核有限投递引用调用原公共短信运行" },
  query: { ...write, purpose: "original_receipt", path: "sms-deliveries/query", body: SmsAction, response: SmsReceipt, summary: "按原服务商和投递号核回执，不重发" }
} as const;
export function createSmsDeliveryHttpHandlers(service: MultimodalSmsService) {
  const operator = (principal: CorePrincipal) => { if (principal.audience !== "operator") throw new MultimodalError("denied", "该短信办理入口仅供当前获权业务岗位"); return principal; };
  return {
    page: (principal: CorePrincipal, input: unknown) => service.page(operator(principal), event.parse(input).eventId),
    prepare: (principal: CorePrincipal, input: unknown) => service.prepareSms(operator(principal), input),
    dispatch: (principal: CorePrincipal, input: unknown) => service.dispatchSms(operator(principal), input),
    query: (principal: CorePrincipal, input: unknown) => service.querySms(operator(principal), input)
  };
}
