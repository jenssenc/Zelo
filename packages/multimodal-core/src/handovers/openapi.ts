/** 公共转换器暂不支持ZodNull；只映射场站无订单这一闭合合同，运行时保留原null校验。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { HandoverExecutionReference } from "./execution-contracts";
import { PickupHandoverPreparation, PickupHandoverSchema, SavePickupHandover, HandoverRecordSchema, HandoversPage } from "./contracts";
import { StationSchema } from "./station-contracts";
function required(schema: Record<string, unknown>, key: string, value: Record<string, unknown>) {
  (schema.properties as Record<string, unknown>)[key] = value;
  schema.required = [...schema.required as string[] ?? [], key]; return schema;
}
export function handoversOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  const pickups = [[PickupHandoverPreparation, PickupHandoverPreparation.omit({ receiverExecution: true })],
    [PickupHandoverSchema, PickupHandoverSchema.omit({ receiverExecution: true })], [SavePickupHandover, SavePickupHandover.omit({ receiverExecution: true })]];
  for (const [original, projected] of pickups) if (schema === original)
    return required(coreOpenApiSchema(projected), "receiverExecution",
      { oneOf: HandoverExecutionReference.options.map(option => coreOpenApiSchema(option)) });
  if (schema === StationSchema) return required(coreOpenApiSchema(StationSchema.omit({ orderId: true })), "orderId", { nullable: true, enum: [null], description: "场站经营能力不属于某张订单，业务订单关系仅在存储和作业记录上建立。" });
  if (schema === HandoverRecordSchema) return { discriminator: { propertyName: "kind" }, oneOf: HandoverRecordSchema.options.map(option =>
    required(coreOpenApiSchema(option.omit({ value: true })), "value", handoversOpenApiSchema(option.shape.value) ?? coreOpenApiSchema(option.shape.value))) };
  if (schema === HandoversPage) return required(coreOpenApiSchema(HandoversPage.omit({ rows: true })), "rows", { type: "array", items: handoversOpenApiSchema(HandoverRecordSchema) });
}
