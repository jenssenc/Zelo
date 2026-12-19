/** 原服务凭据查询委托Webhook结果；静态绑定原事件读权，不派发委托、不发送或重投。 */
import { HttpException } from "@nestjs/common";
import { z, ZodError } from "zod";
import type { ServiceHttpOperation } from "@rental-os/platform-server/service-identities";
import { MultimodalError } from "../contracts";
import type { CarrierSourceNative } from "./carrier-sources/ports";
import { CARRIER_WEBHOOK_OPERATION } from "./carrier-webhooks/subscription";
import { CarrierWebhookOriginalResult, CarrierWebhookResultRequest } from "./carrier-webhook-results/contracts";
import type { createCarrierWebhookResultReader } from "./carrier-webhook-results/service";
import { CarrierWebhookHistoryRequest, CarrierWebhookHistoryPage } from "./carrier-logistics/webhook-read-contracts";
import type { createCarrierWebhookHistoryReader } from "./carrier-logistics/webhook-history";

export const CarrierWebhookServiceHistoryRequest = CarrierWebhookHistoryRequest.extend({ kind: z.literal("history") }).strict();
export const CarrierWebhookServiceReadRequest = z.union([CarrierWebhookResultRequest, CarrierWebhookServiceHistoryRequest]);
export const CarrierWebhookServiceReadResult = z.union([CarrierWebhookOriginalResult, CarrierWebhookHistoryPage]);

export const CARRIER_WEBHOOK_RESULT_HTTP = {
  operation: CARRIER_WEBHOOK_OPERATION.id, version: CARRIER_WEBHOOK_OPERATION.version,
  method: "POST", path: "/api/integrations/services/multimodal/commission.issued/v1",
  summary: "读取原委托Webhook结果及合同历史",
  description: "原四引用请求保持；kind=history读取原合同固定有界窗口。沿同一commission.issued服务范围和original_receipt用途逐合同及字段复权；接收回执不等于委托完成，unknown只回读原引用，不重投。",
  body: CarrierWebhookServiceReadRequest, response: CarrierWebhookServiceReadResult
} as const;

function failure(error: unknown): never {
  if (error instanceof ZodError) throw new HttpException({ code: "input_invalid", message: "请核对原Webhook结果定位与字段" }, 400);
  if (error instanceof MultimodalError) throw new HttpException({ code: error.code, message: error.message },
    error.code === "denied" ? 403 : error.code === "not_found" ? 404 : 409);
  throw error;
}

export function createCarrierWebhookResultOperation<Native extends CarrierSourceNative>(
  reader: ReturnType<typeof createCarrierWebhookResultReader<Native>>,
  history?: Pick<ReturnType<typeof createCarrierWebhookHistoryReader<Native>>, "readIn">
): ServiceHttpOperation<Native> {
  return {
    coreId: "multimodal", operation: CARRIER_WEBHOOK_OPERATION.id, version: CARRIER_WEBHOOK_OPERATION.version,
    parse(input) {
      try {
        const value = CarrierWebhookServiceReadRequest.parse(input);
        return { value, target: { objectId: value.contractId, fields: value.fields, purpose: "original_receipt" } };
      } catch (error) { return failure(error); }
    },
    async invoke(native, lease, input) {
      try {
        const value = CarrierWebhookServiceReadRequest.parse(input);
        if ("kind" in value) {
          if (!history) throw new MultimodalError("state_conflict", "原Webhook服务历史读取器尚未装配");
          const { kind: _kind, ...query } = value;
          return await history.readIn(native, lease, query);
        }
        return await reader.readIn(native, lease, value);
      } catch (error) { return failure(error); }
    }
  };
}
