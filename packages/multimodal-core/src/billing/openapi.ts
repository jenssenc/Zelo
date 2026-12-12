/** 仅投影计费待核行的null金额；运行时保持严格null校验，不扩展公共转换器。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { BillingCalculatedLine, BillingCalculationSchema } from "./contracts";

export function billingOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema !== BillingCalculationSchema) return;
  const [ready, unavailable] = BillingCalculatedLine.options;
  const pending = coreOpenApiSchema(unavailable.omit({ amounts: true }));
  (pending.properties as Record<string, unknown>).amounts = { type: "object", nullable: true, enum: [null], description: "待核行金额只能为null，不能按零金额使用" };
  pending.required = [...pending.required as string[], "amounts"];
  const result = coreOpenApiSchema(BillingCalculationSchema.omit({ lines: true }));
  (result.properties as Record<string, unknown>).lines = { type: "array", items: {
    oneOf: [coreOpenApiSchema(ready), pending], discriminator: { propertyName: "status" }
  } };
  result.required = [...result.required as string[], "lines"];
  return result;
}
