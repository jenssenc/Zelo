/** 显式映射委托内原计费的待核金额；运行时仍保持原严格合同，不改公共OpenAPI转换器。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { BillingCalculationSchema } from "../billing/contracts";
import { billingOpenApiSchema } from "../billing/openapi";
import { CommissionSchema, PlanRecordSchema, PlansPage } from "./contracts";

const property = (schema: Record<string, unknown>, name: string, value: unknown) => {
  (schema.properties as Record<string, unknown>)[name] = value; schema.required = [...schema.required as string[] ?? [], name]; return schema;
};
export function plansOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === CommissionSchema) return property(coreOpenApiSchema(CommissionSchema.omit({ calculation: true })), "calculation", { ...billingOpenApiSchema(BillingCalculationSchema), nullable: true });
  if (schema === PlanRecordSchema) return { discriminator: { propertyName: "kind" }, oneOf: PlanRecordSchema.options.map(option =>
    property(coreOpenApiSchema(option.omit({ value: true })), "value", plansOpenApiSchema(option.shape.value) ?? coreOpenApiSchema(option.shape.value))) };
  if (schema === PlansPage) return property(coreOpenApiSchema(PlansPage.omit({ rows: true })), "rows", { type: "array", items: plansOpenApiSchema(PlanRecordSchema) });
}
