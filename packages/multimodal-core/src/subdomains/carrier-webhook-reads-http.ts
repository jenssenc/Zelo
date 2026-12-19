/** 原结果和历史读取不重投；独立人工受理动作将准确引用交原MM20，路径范围重新核对。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { CarrierWebhookOriginalResult } from "../integrations/carrier-webhook-results/contracts";
import { CarrierWebhookManagementRequest } from "../integrations/carrier-webhook-management/contracts";
import { CarrierWebhookOperatorHistoryRequest, CarrierWebhookOperatorHistoryRead } from "../integrations/carrier-logistics/webhook-read-contracts";
import type { CarrierWebhookReadApi } from "./carrier-webhook-reads-services";
import type { CarrierWebhookSupportApi } from "./carrier-webhook-support-services";
import { CommunicationReceipt } from "../communications/contracts";

export const CarrierWebhookReadParams = z.object({ enterpriseId: Id, connectionId: Id }).strict();
export const CarrierWebhookOriginalBody = CarrierWebhookManagementRequest.omit({ enterpriseId: true, connectionId: true });
export const CarrierWebhookHistoryBody = CarrierWebhookOperatorHistoryRequest.omit({ enterpriseId: true, connectionId: true });
export const CarrierWebhookSupportBody = CarrierWebhookOriginalBody.extend({ operationId: Id }).strict();
const path = "enterprises/:enterpriseId/carrier-webhooks/:connectionId";
const read = { method: "POST", permission: "carrier-integrations:read", purpose: "original_receipt",
  startsNewBusiness: false, audience: "operator", params: CarrierWebhookReadParams } as const;
export const CARRIER_WEBHOOK_READ_HTTP = {
  carrierWebhookOriginal: { ...read, path: `${path}/original`, body: CarrierWebhookOriginalBody,
    response: CarrierWebhookOriginalResult, summary: "核对原委托Webhook投递与接收结果" },
  carrierWebhookHistory: { ...read, path: `${path}/history`, body: CarrierWebhookHistoryBody,
    response: CarrierWebhookOperatorHistoryRead, summary: "读取原合同Webhook的有界历史窗口" }
} as const;

export const CARRIER_WEBHOOK_SUPPORT_HTTP = {
  carrierWebhookSupportCreate: { method: "POST", path: `${path}/support`, permission: "support:create", purpose: "business",
    startsNewBusiness: true, audience: "operator", params: CarrierWebhookReadParams, body: CarrierWebhookSupportBody,
    response: CommunicationReceipt, summary: "将原投递依据关联原客服工单" }
} as const;

export function createCarrierWebhookSupportHttpHandlers(service: CarrierWebhookSupportApi) {
  return { carrierWebhookSupportCreate(principal: CorePrincipal, raw: unknown, body: unknown) {
    const params = CarrierWebhookReadParams.parse(raw), { operationId, ...value } = CarrierWebhookSupportBody.parse(body);
    return service.accept(principal, { operationId, request: CarrierWebhookManagementRequest.parse({ ...value, ...params }) });
  } };
}

export function createCarrierWebhookReadHttpHandlers(service: CarrierWebhookReadApi) {
  return {
    carrierWebhookOriginal(principal: CorePrincipal, raw: unknown, body: unknown) {
      const params = CarrierWebhookReadParams.parse(raw), value = CarrierWebhookOriginalBody.parse(body);
      return service.original(principal, CarrierWebhookManagementRequest.parse({ ...value, ...params }));
    },
    carrierWebhookHistory(principal: CorePrincipal, raw: unknown, body: unknown) {
      const params = CarrierWebhookReadParams.parse(raw), value = CarrierWebhookHistoryBody.parse(body);
      return service.history(principal, CarrierWebhookOperatorHistoryRequest.parse({ ...value, ...params }));
    }
  };
}
