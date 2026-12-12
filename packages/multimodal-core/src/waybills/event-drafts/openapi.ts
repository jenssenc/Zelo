/** 只为本子域已知单项收据提供OpenAPI投影；原运行时元组、字段校验和公共转换器不变。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { TransportEventDraftReceipt, TransportEventDraftReceiptLookup } from "./contracts";

// OpenAPI 3.0用单项数组表示该元组，逐项字段继续来自原元组成员。
const receipt = TransportEventDraftReceipt.extend({
  records: z.array(TransportEventDraftReceipt.shape.records.items[0]).min(1).max(1)
});
const lookup = z.discriminatedUnion("status", [
  TransportEventDraftReceiptLookup.options[0].extend({ receipt }),
  TransportEventDraftReceiptLookup.options[1]
]);

export function transportEventDraftOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === TransportEventDraftReceipt) return coreOpenApiSchema(receipt);
  if (schema === TransportEventDraftReceiptLookup) return coreOpenApiSchema(lookup);
  return undefined;
}
