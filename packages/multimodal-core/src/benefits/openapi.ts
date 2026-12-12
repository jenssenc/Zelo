/** 权益试算复用计费待核金额的明确投影，其他合同仍由原公共转换器验证。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { BillingCalculationSchema } from "../billing/contracts";
import { billingOpenApiSchema } from "../billing/openapi";
import { BenefitPreviewSchema, BenefitReservationSchema, BenefitReservationViewSchema } from "./contracts";
export function benefitsOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === BenefitReservationViewSchema) {
    const result = coreOpenApiSchema(BenefitReservationViewSchema.omit({ reservation: true }));
    const reservation = coreOpenApiSchema(BenefitReservationSchema.omit({ snapshot: true }));
    (reservation.properties as Record<string, unknown>).snapshot = benefitsOpenApiSchema(BenefitPreviewSchema);
    reservation.required = [...reservation.required as string[], "snapshot"];
    (result.properties as Record<string, unknown>).reservation = reservation;
    result.required = [...result.required as string[], "reservation"]; return result;
  }
  if (schema !== BenefitPreviewSchema) return;
  const result = coreOpenApiSchema(BenefitPreviewSchema.omit({ calculation: true }));
  (result.properties as Record<string, unknown>).calculation = billingOpenApiSchema(BillingCalculationSchema);
  result.required = [...result.required as string[], "calculation"]; return result;
}
