/** 只转换原Webhook结果中已知的字段选择及标量字典；运行时仍使用原严格schema。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { z } from "zod";
import { CARRIER_WEBHOOK_SUBSCRIPTION } from "./carrier-webhooks/subscription";
import { CarrierWebhookOriginalResult, CarrierWebhookResultRequest } from "./carrier-webhook-results/contracts";

export function carrierWebhookResultOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === CarrierWebhookResultRequest) {
    const result = coreOpenApiSchema(CarrierWebhookResultRequest.omit({ fields: true }));
    const fields = CarrierWebhookResultRequest.shape.fields.innerType();
    (result.properties as Record<string, unknown>).fields = { type: "array", uniqueItems: true,
      minItems: fields._def.minLength!.value, maxItems: fields._def.maxLength!.value,
      items: { type: "string", enum: [...CARRIER_WEBHOOK_SUBSCRIPTION.fields] }, "x-required-values": ["orderId"] };
    result.required = [...result.required as string[], "fields"];
    return result;
  }
  if (schema !== CarrierWebhookOriginalResult) return undefined;
  const [available, pending, unavailable] = CarrierWebhookOriginalResult.options;
  const result = coreOpenApiSchema(available.omit({ source: true })), source = coreOpenApiSchema(available.shape.source.omit({ values: true }));
  const values = available.shape.source.shape.values.innerType();
  (source.properties as Record<string, unknown>).values = { type: "object", maxProperties: CARRIER_WEBHOOK_SUBSCRIPTION.fields.length,
    "x-property-name-schema": { type: "string", enum: [...CARRIER_WEBHOOK_SUBSCRIPTION.fields] },
    additionalProperties: { anyOf: values.valueSchema.options.map(value => value instanceof z.ZodNull
      ? { type: "string", nullable: true, enum: [null] } : coreOpenApiSchema(value)) } };
  source.required = [...source.required as string[], "values"];
  (result.properties as Record<string, unknown>).source = source;
  result.required = [...result.required as string[], "source"];
  return { oneOf: [result, coreOpenApiSchema(pending), coreOpenApiSchema(unavailable)] };
}
