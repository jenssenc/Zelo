/** 仅投影本模块已知的字段选择和历史结果；运行时仍使用原完整合同与读权。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { CARRIER_WEBHOOK_SUBSCRIPTION } from "../integrations/carrier-webhooks/subscription";
import { CarrierWebhookOriginalResult, CarrierWebhookResultRequest } from "../integrations/carrier-webhook-results/contracts";
import { carrierWebhookResultOpenApiSchema } from "../integrations/carrier-webhook-result-openapi";
import { CarrierWebhookHistoryPage, CarrierWebhookOperatorHistoryRead } from "../integrations/carrier-logistics/webhook-read-contracts";
import { CarrierWebhookServiceHistoryRequest, CarrierWebhookServiceReadRequest,
  CarrierWebhookServiceReadResult } from "../integrations/carrier-webhook-result-http";
import { CarrierWebhookOriginalBody, CarrierWebhookHistoryBody, CarrierWebhookSupportBody } from "./carrier-webhook-reads-http";

function requestSchema(schema: z.ZodObject<z.ZodRawShape>): Record<string, unknown> {
  const selected = schema.shape.fields;
  if (!(selected instanceof z.ZodEffects) || !(selected.innerType() instanceof z.ZodArray))
    throw new Error("multimodal_webhook_read_field_schema_changed");
  const fields = selected.innerType(), result = coreOpenApiSchema(schema.omit({ fields: true }));
  (result.properties as Record<string, unknown>).fields = { type: "array", uniqueItems: true,
    minItems: fields._def.minLength.value, maxItems: fields._def.maxLength.value,
    items: { type: "string", enum: [...CARRIER_WEBHOOK_SUBSCRIPTION.fields] }, "x-required-values": ["orderId"] };
  result.required = [...result.required as string[], "fields"];
  return result;
}
function historyPageSchema(): Record<string, unknown> {
  const page = CarrierWebhookHistoryPage;
  if (!(page instanceof z.ZodObject) || !(page.shape.rows instanceof z.ZodArray))
    throw new Error("multimodal_webhook_history_page_schema_changed");
  const result = coreOpenApiSchema(page.omit({ rows: true }));
  (result.properties as Record<string, unknown>).rows = { type: "array", maxItems: page.shape.rows._def.maxLength.value,
    items: carrierWebhookResultOpenApiSchema(CarrierWebhookOriginalResult) };
  result.required = [...result.required as string[], "rows"];
  return result;
}
export function carrierWebhookReadOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === CarrierWebhookOriginalBody || schema === CarrierWebhookHistoryBody || schema === CarrierWebhookServiceHistoryRequest || schema === CarrierWebhookSupportBody) {
    if (!(schema instanceof z.ZodObject)) throw new Error("multimodal_webhook_read_request_schema_changed");
    return requestSchema(schema);
  }
  if (schema === CarrierWebhookHistoryPage) return historyPageSchema();
  if (schema === CarrierWebhookOperatorHistoryRead) {
    if (!(schema instanceof z.ZodDiscriminatedUnion)) throw new Error("multimodal_webhook_operator_history_schema_changed");
    return { oneOf: schema.options.map((option: z.AnyZodObject) => {
      if (!option.shape.page) return coreOpenApiSchema(option);
      const result = coreOpenApiSchema(option.omit({ page: true }));
      (result.properties as Record<string, unknown>).page = historyPageSchema();
      result.required = [...result.required as string[], "page"];
      return result;
    }), discriminator: { propertyName: "availability" } };
  }
  if (schema === CarrierWebhookServiceReadRequest) return { oneOf: [
    carrierWebhookResultOpenApiSchema(CarrierWebhookResultRequest), requestSchema(CarrierWebhookServiceHistoryRequest)
  ] };
  if (schema === CarrierWebhookServiceReadResult) return { oneOf: [
    carrierWebhookResultOpenApiSchema(CarrierWebhookOriginalResult), historyPageSchema()
  ] };
  return carrierWebhookResultOpenApiSchema(schema);
}
