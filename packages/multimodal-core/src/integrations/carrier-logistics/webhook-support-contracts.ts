/** 标准Webhook工单仅保存原投递定位与MM20创建号；材料不声明接收端决定或财务结清。 */
import { z } from "zod";
import { Id, Revision } from "../../enterprise-contracts";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";

export const CarrierWebhookSupportCommand = z.object({ operationId: Id, request: CarrierWebhookManagementRequest }).strict();
export const CarrierWebhookSupportBinding = z.object({ supportId: Id, creationOperationId: Id, initialRevision: z.literal(1),
  request: CarrierWebhookManagementRequest, issueOperationId: Id, issueRevision: Revision }).strict();
export type CarrierWebhookSupportIntakeBinding = z.infer<typeof CarrierWebhookSupportBinding>;
// 原MM20关闭来源识别该标记；未接齐真实业务与财务依据时不能按普通订单直接关单。
export const CARRIER_WEBHOOK_SUPPORT_PENDING = JSON.stringify({ schema: "carrier-exchange-review-webhook-v1",
  description: "原承运接口投递待核对，办理依据已关联原工单，请继续补证及处理。" });
